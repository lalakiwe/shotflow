/**
 * Audio assembly helpers shared by the renderers.
 * A video gets exactly one audio master: every clip is placed at its sample-accurate start
 * time and the result is encoded once, so nothing accumulates at scene cuts.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ENV_WITH_PATH } from "./env.mjs";

export const MASTER_SAMPLE_RATE = 48000;

/**
 * Builds a stereo 48 kHz PCM WAV of exactly `totalSec` seconds.
 * @param {{path: string, startSec: number}[]} tracks  audio files and where each one starts
 */
export function buildAudioMaster(tracks, totalSec, outWav) {
  const total = Math.max(0.01, Number(totalSec));
  const dur = total.toFixed(6);
  const list = (tracks || []).filter((t) => t && t.path);
  if (list.length === 0) {
    execFileSync(
      "ffmpeg",
      ["-y", "-v", "error", "-f", "lavfi", "-i", `anullsrc=r=${MASTER_SAMPLE_RATE}:cl=stereo`, "-t", dur, "-c:a", "pcm_s16le", outWav],
      { env: ENV_WITH_PATH }
    );
    return { outWav, totalSec: total, trackCount: 0 };
  }
  const args = ["-y", "-v", "error"];
  const chains = [];
  list.forEach((t, i) => {
    args.push("-i", t.path);
    const delaySamples = Math.max(0, Math.round(Number(t.startSec || 0) * MASTER_SAMPLE_RATE));
    chains.push(
      `[${i}:a]aresample=${MASTER_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delaySamples}S:all=1[t${i}]`
    );
  });
  const labels = list.map((_, i) => `[t${i}]`).join("");
  const mix = list.length === 1 ? `${labels}anull` : `${labels}amix=inputs=${list.length}:duration=longest:dropout_transition=0:normalize=0`;
  chains.push(`${mix},apad=whole_dur=${dur},atrim=0:${dur}[out]`);
  args.push("-filter_complex", chains.join(";"), "-map", "[out]", "-ar", String(MASTER_SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le", outWav);
  execFileSync("ffmpeg", args, { env: ENV_WITH_PATH });
  return { outWav, totalSec: total, trackCount: list.length };
}

export const BGM_EXTENSIONS = ["mp3", "wav", "m4a", "aac"];

/**
 * Locates the background music for a project: an explicit `bgm` path in video.json wins,
 * then `assets/bgm.<ext>`, then `bgm.<ext>` in the project root. Returns null when there is none.
 */
export function findBgm(projectDir, config = {}) {
  if (config.bgm) {
    const explicit = path.isAbsolute(config.bgm) ? config.bgm : path.join(projectDir, config.bgm);
    if (!fs.existsSync(explicit)) throw new Error(`video.json "bgm" points to a missing file: ${explicit}`);
    return explicit;
  }
  for (const dir of [path.join(projectDir, "assets"), projectDir]) {
    for (const ext of BGM_EXTENSIONS) {
      const candidate = path.join(dir, `bgm.${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export const LOUDNESS_TARGET = { I: -14, TP: -1.5, LRA: 11 };

/**
 * First loudnorm pass: measures a file against the target. Returns null for silence
 * (loudnorm reports -inf and, when applied to silence, emits NaN samples).
 */
export function measureLoudness(file, target = LOUDNESS_TARGET) {
  const run = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", `loudnorm=I=${target.I}:TP=${target.TP}:LRA=${target.LRA}:print_format=json`, "-f", "null", "-"],
    { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: 32 * 1024 * 1024 }
  );
  if (run.error || run.status !== 0) {
    throw new Error(`ffmpeg loudnorm measurement failed for ${file}: ${(run.stderr || "").trim().split(/\r?\n/).slice(-2).join(" | ")}`);
  }
  const match = (run.stderr || "").match(/\{[^{}]*"input_i"[^{}]*\}/);
  if (!match) return null;
  const json = JSON.parse(match[0]);
  const inputI = Number(json.input_i);
  if (!Number.isFinite(inputI) || inputI < -70) return null;
  return json;
}

/** Second loudnorm pass: linear gain from measured values (no dynamic pumping). Null when there is nothing to normalize. */
export function loudnormFilter(measured, target = LOUDNESS_TARGET) {
  if (!measured) return null;
  return (
    `loudnorm=I=${target.I}:TP=${target.TP}:LRA=${target.LRA}` +
    `:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}` +
    `:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`
  );
}

// Ducking: the bed plays DUCK_GAP_GAIN louder than `volume` in pauses and is pulled back to
// roughly `volume` while the voice is present, so `bgmVolume` keeps meaning "level under speech".
export const DUCK_GAP_GAIN = 2.5;
const DUCK_COMPRESSOR = "sidechaincompress=threshold=0.03:ratio=5:attack=15:release=350";

/**
 * Filter graph that mixes a voice track with a music bed ducked under it.
 * `voice` and `bgm` are input labels such as "[0:a]"; `out` is the output label.
 */
export function bgmDuckGraph({ voice = "[0:a]", bgm = "[1:a]", volume = 0.16, out = "[out]" } = {}) {
  const bedGain = (Number(volume) * DUCK_GAP_GAIN).toFixed(4);
  return (
    `${bgm}aresample=${MASTER_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${bedGain}[sfbed];` +
    `${voice}aresample=${MASTER_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=2[sfvox][sfkey];` +
    `[sfbed][sfkey]${DUCK_COMPRESSOR}[sfduck];` +
    `[sfvox][sfduck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0${out}`
  );
}

/** Mixes a looping music bed under the master (ducked while the master has signal). Output matches `totalSec`. */
export function mixWithBgm(masterWav, bgmPath, outWav, { volume = 0.16, totalSec } = {}) {
  execFileSync(
    "ffmpeg",
    [
      "-y", "-v", "error",
      "-i", masterWav,
      "-stream_loop", "-1", "-i", bgmPath,
      "-filter_complex", bgmDuckGraph({ voice: "[0:a]", bgm: "[1:a]", volume, out: "[out]" }),
      "-map", "[out]",
      "-t", Number(totalSec).toFixed(6),
      "-ar", String(MASTER_SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le",
      outWav,
    ],
    { env: ENV_WITH_PATH }
  );
  return outWav;
}
