/**
 * Audio assembly helpers shared by the renderers.
 * A video gets exactly one audio master: every clip is placed at its sample-accurate start
 * time and the result is encoded once, so nothing accumulates at scene cuts.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ENV_WITH_PATH } from "./env.mjs";
import { muxDuration } from "./encode.mjs";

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
 * Measures a file against the target (FFmpeg loudnorm in analysis mode). Returns null for silence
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

// Sample-peak ceiling of the limiter, this far under the true-peak target: inter-sample peaks and
// the AAC encoder add up to about 1 dB on top of the sample peaks.
const LIMITER_MARGIN_DB = 1.0;
const LIMITER_ATTACK_MS = 5;

/**
 * Second pass: one fixed gain that brings the measured mix to the target loudness, so the balance set by
 * the mix is kept. When that gain would push peaks past the ceiling, a look-ahead limiter catches them.
 * (FFmpeg's two-pass `loudnorm` was used here before. It silently switches to its dynamic mode when the
 * loudness range exceeds the target or the gain would exceed the peak target, and that mode rides the
 * gain and drops up to 100 ms of audio near the end.)
 * Returns null when there is nothing to normalize.
 */
export function loudnessFilter(measured, target = LOUDNESS_TARGET) {
  if (!measured) return null;
  const gainDb = target.I - Number(measured.input_i);
  if (!Number.isFinite(gainDb)) return null;
  const volume = `volume=${gainDb.toFixed(2)}dB`;
  if (Number(measured.input_tp) + gainDb <= target.TP) return volume;
  const limit = 10 ** ((target.TP - LIMITER_MARGIN_DB) / 20);
  // alimiter delays its output by the look-ahead (attack) minus one sample; pad and trim to keep the timing.
  const delaySamples = Math.round((LIMITER_ATTACK_MS / 1000) * MASTER_SAMPLE_RATE) - 1;
  return (
    `${volume},aresample=${MASTER_SAMPLE_RATE},apad=pad_dur=${LIMITER_ATTACK_MS / 1000},` +
    `alimiter=limit=${limit.toFixed(4)}:attack=${LIMITER_ATTACK_MS}:release=50:level=false,` +
    `atrim=start_sample=${delaySamples},asetpts=PTS-STARTPTS`
  );
}

// Ducking: the bed plays DUCK_GAP_GAIN louder than `volume` in pauses and is pulled back to
// roughly `volume` while the voice is present, so `bgmVolume` keeps meaning "level under speech".
/**
 * Masters a finished mix (audio file, or a video whose picture is copied unchanged) to the loudness target
 * the engine uses everywhere: one measured gain, plus a limiter only when peaks would pass the ceiling.
 * For mixes made outside the engine (a hand-written Mode 1C script, an edited soundtrack).
 */
export function masterFile(input, output, target = LOUDNESS_TARGET) {
  if (!fs.existsSync(input)) throw new Error(`File not found: ${input}`);
  if (path.resolve(input) === path.resolve(output)) throw new Error("Choose an output path different from the input.");
  const streams = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", input], { encoding: "utf8", env: ENV_WITH_PATH });
  const kinds = (streams.stdout || "").split(/\r?\n/).map((line) => line.trim());
  if (!kinds.includes("audio")) throw new Error(`${input} has no audio stream to master.`);
  const hasVideo = kinds.includes("video");
  const measured = measureLoudness(input, target);
  const filter = loudnessFilter(measured, target);
  if (!filter) throw new Error(`${input} is silent: there is nothing to bring to ${target.I} LUFS.`);
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  const lossless = /\.(wav|flac)$/i.test(output);
  const audioCodec = lossless ? ["-ar", String(MASTER_SAMPLE_RATE)] : ["-c:a", "aac", "-b:a", "192k", "-ar", "44100"];
  const args = ["-y", "-v", "error", "-i", input, "-af", filter, ...(hasVideo ? ["-c:v", "copy"] : ["-vn"]), ...audioCodec, ...(hasVideo ? ["-movflags", "+faststart"] : []), output];
  const run = spawnSync("ffmpeg", args, { encoding: "utf8", env: ENV_WITH_PATH });
  if (run.error || run.status !== 0) throw new Error(`ffmpeg could not master ${input}: ${(run.stderr || "").trim().split(/\r?\n/).slice(-2).join(" | ")}`);
  const after = measureLoudness(output, target);
  return {
    output,
    video: hasVideo ? "copied unchanged" : null,
    before: { lufs: Number(measured.input_i), truePeak: Number(measured.input_tp) },
    gainDb: Number((target.I - Number(measured.input_i)).toFixed(2)),
    limiter: filter.includes("alimiter"),
    after: after ? { lufs: Number(after.input_i), truePeak: Number(after.input_tp) } : null,
  };
}

export const DUCK_GAP_GAIN = 2.5;
const DUCK_COMPRESSOR = "sidechaincompress=threshold=0.03:ratio=5:attack=15:release=350";

/** Length of the fade that ends a music bed with the video. */
export const BED_FADE_SEC = 0.5;
// A bed is played again only when at least this much of it would be heard; a shorter remainder stays silent.
const MIN_LOOP_TAIL_SEC = 1.0;

function audioDurationSec(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8", env: ENV_WITH_PATH });
  const sec = Number.parseFloat(out);
  if (!(sec > 0)) throw new Error(`Could not read the length of the music bed ${file}.`);
  return sec;
}

/**
 * Filter chain (after resampling to the master rate) that makes a bed of `bedSec` exactly `totalSec` long:
 * it is repeated when it is shorter (never for a last piece under a second), padded with silence, cut to
 * length, and faded out over the last half second so it does not stop dead.
 * Looping happens inside the filter graph; `-stream_loop` on the input restarted the bed for the last few
 * milliseconds and gave different tails from run to run.
 */
export function bedFitChain({ bedSec, totalSec }) {
  const total = Math.max(0.01, Number(totalSec));
  const dur = total.toFixed(6);
  const parts = [];
  if (bedSec > 0 && bedSec < total) {
    const fullPlays = Math.floor(total / bedSec);
    const plays = total - fullPlays * bedSec >= MIN_LOOP_TAIL_SEC ? fullPlays + 1 : fullPlays;
    if (plays > 1) parts.push(`aloop=loop=${plays - 1}:size=${Math.floor(bedSec * MASTER_SAMPLE_RATE)}`);
  }
  const fade = Math.min(BED_FADE_SEC, total / 2);
  parts.push(`apad=whole_dur=${dur}`, `atrim=0:${dur}`, `afade=t=out:st=${(total - fade).toFixed(6)}:d=${fade.toFixed(6)}`);
  return parts.join(",");
}

/**
 * Filter graph that mixes a voice track with a music bed ducked under it.
 * `voice` and `bgm` are input labels such as "[0:a]"; `out` is the output label. With `bedSec` and
 * `totalSec` the bed is first fitted to the video length (see bedFitChain).
 */
export function bgmDuckGraph({ voice = "[0:a]", bgm = "[1:a]", volume = 0.16, out = "[out]", bedSec, totalSec } = {}) {
  const bedGain = (Number(volume) * DUCK_GAP_GAIN).toFixed(4);
  const fit = totalSec ? `${bedFitChain({ bedSec, totalSec })},` : "";
  return (
    `${bgm}aresample=${MASTER_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,${fit}volume=${bedGain}[sfbed];` +
    // The key is padded so it always outlasts the bed: when the key ended first, the compressor dropped
    // whatever part of the bed it had not processed yet (one or two 4096-sample blocks, depending on timing).
    `${voice}aresample=${MASTER_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=2[sfvox][sfkeyraw];` +
    `[sfkeyraw]apad=pad_dur=2[sfkey];` +
    `[sfbed][sfkey]${DUCK_COMPRESSOR}[sfduck];` +
    `[sfvox][sfduck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0${out}`
  );
}

/** Mixes a music bed under the master (ducked while the master has signal). Output is exactly `totalSec` long. */
export function mixWithBgm(masterWav, bgmPath, outWav, { volume = 0.16, totalSec } = {}) {
  const total = Number(totalSec);
  execFileSync(
    "ffmpeg",
    [
      "-y", "-v", "error",
      "-i", masterWav,
      "-i", bgmPath,
      "-filter_complex", bgmDuckGraph({ voice: "[0:a]", bgm: "[1:a]", volume, out: "[out]", bedSec: audioDurationSec(bgmPath), totalSec: total }),
      "-map", "[out]",
      "-t", total.toFixed(6),
      "-ar", String(MASTER_SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le",
      outWav,
    ],
    { env: ENV_WITH_PATH }
  );
  return outWav;
}

/**
 * Puts narration and/or a music bed on a finished, silent video: the audio is built to exactly the
 * picture's length (narration padded, bed looped or cut and faded, ducked under the voice), brought to
 * the target loudness with one fixed gain, and muxed as 44.1 kHz AAC while the picture is copied.
 * Used by renderers whose picture comes from elsewhere (Blender, parallax). With no audio inputs the
 * video is copied as it is.
 */
export function muxProgramAudio(videoIn, outPath, { narration = null, bgm = null, bgmVolume = 0.22, workDir, normalize = true } = {}) {
  const hasNarration = Boolean(narration) && fs.existsSync(narration);
  const hasBgm = Boolean(bgm) && fs.existsSync(bgm);
  if (!hasNarration && !hasBgm) {
    fs.copyFileSync(videoIn, outPath);
    return { outPath, normalized: false, tracks: 0 };
  }
  const probeOut = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration:format=duration", "-of", "csv=p=0", videoIn], { encoding: "utf8", env: ENV_WITH_PATH });
  const totalSec = Number.parseFloat(probeOut.split(/\s+/).find((v) => Number.parseFloat(v) > 0));
  if (!(totalSec > 0)) throw new Error(`Could not read the length of ${videoIn}.`);
  const dir = workDir || path.dirname(outPath);
  const tag = `${path.basename(outPath).replace(/\.[^.]+$/, "")}_${process.pid}`;
  const masterWav = path.join(dir, `.audio_master_${tag}.wav`);
  const programWav = path.join(dir, `.audio_program_${tag}.wav`);
  try {
    let program = masterWav;
    if (hasNarration) {
      buildAudioMaster([{ path: narration, startSec: 0 }], totalSec, masterWav);
      if (hasBgm) {
        mixWithBgm(masterWav, bgm, programWav, { volume: bgmVolume, totalSec });
        program = programWav;
      }
    } else {
      // Bed only: fitted to the picture at the level it would have in a pause.
      const dur = totalSec.toFixed(6);
      execFileSync(
        "ffmpeg",
        ["-y", "-v", "error", "-i", bgm, "-af", `aresample=${MASTER_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,${bedFitChain({ bedSec: audioDurationSec(bgm), totalSec })},volume=${Number(bgmVolume).toFixed(4)}`, "-t", dur, "-ar", String(MASTER_SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le", masterWav],
        { env: ENV_WITH_PATH }
      );
    }
    const filter = normalize ? loudnessFilter(measureLoudness(program)) : null;
    const args = ["-y", "-v", "error", "-i", videoIn, "-i", program, "-map", "0:v", "-map", "1:a"];
    if (filter) args.push("-af", filter);
    args.push("-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-t", muxDuration(totalSec), "-movflags", "+faststart", outPath);
    execFileSync("ffmpeg", args, { env: ENV_WITH_PATH });
    return { outPath, normalized: Boolean(filter), tracks: Number(hasNarration) + Number(hasBgm), totalSec };
  } finally {
    fs.rmSync(masterWav, { force: true });
    fs.rmSync(programWav, { force: true });
  }
}
