/**
 * Audio assembly helpers shared by the renderers.
 * A video gets exactly one audio master: every clip is placed at its sample-accurate start
 * time and the result is encoded once, so nothing accumulates at scene cuts.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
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
