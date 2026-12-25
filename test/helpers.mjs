// Shared helpers for media assertions in tests (ffprobe / FFmpeg based, no extra dependencies).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { findChrome } from "../engine/env.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const CLI = path.join(ROOT, "bin", "shotflow.mjs");

export function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `shotflow-${prefix}-`));
}

/** Rendering tests need a Chromium binary and playwright-core. */
export function canRender() {
  return Boolean(findChrome()) && fs.existsSync(path.join(ROOT, "node_modules", "playwright-core"));
}

export function runCli(args, opts = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", ...opts });
}

export function probe(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" });
  const data = JSON.parse(out);
  const video = data.streams.find((s) => s.codec_type === "video") || null;
  const audio = data.streams.find((s) => s.codec_type === "audio") || null;
  return { video, audio, format: data.format };
}

export function keyframeTimes(file) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries", "frame=pts_time", "-of", "csv=p=0", file],
    { encoding: "utf8" }
  );
  return out.split(/\s+/).map((x) => Number.parseFloat(x)).filter((n) => Number.isFinite(n));
}

export function frameTimes(file) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time", "-of", "csv=p=0", file],
    { encoding: "utf8" }
  );
  return out.split(/\s+/).map((x) => Number.parseFloat(x)).filter((n) => Number.isFinite(n));
}

/** Times (s) where audio rises above `threshold` (0..1) after at least `gapSec` of quiet. */
export function audioOnsets(file, threshold = 0.01, gapSec = 0.4) {
  const sr = 48000;
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(sr), "-f", "s16le", "-"], {
    maxBuffer: 256 * 1024 * 1024,
  });
  const limit = Math.round(threshold * 32768);
  const onsets = [];
  let lastLoud = -Infinity;
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    const s = pcm.readInt16LE(i);
    if (s > limit || s < -limit) {
      const idx = i / 2;
      if ((idx - lastLoud) / sr >= gapSec) onsets.push(idx / sr);
      lastLoud = idx;
    }
  }
  return onsets;
}

/** Stored Y, U, V (no range or matrix conversion) of one pixel at time `t`. */
export function pixelYuv(file, t, x, y) {
  const buf = execFileSync("ffmpeg", [
    "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1",
    "-vf", `crop=2:2:${x}:${y}`, "-pix_fmt", "yuv444p", "-f", "rawvideo", "-",
  ]);
  return { y: buf[0], u: buf[4], v: buf[8] };
}

/** Integrated loudness (LUFS) and true peak (dBFS) via ebur128. */
export function loudness(file) {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const log = res.stderr || "";
  const i = [...log.matchAll(/I:\s*([-\d.]+)\s*LUFS/g)].pop();
  const tp = [...log.matchAll(/Peak:\s*([-\d.]+)\s*dBFS/g)].pop();
  return { lufs: i ? Number(i[1]) : null, truePeak: tp ? Number(tp[1]) : null };
}

export function writeProject(dir, video, scenes) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "video.json"), JSON.stringify(video));
  fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify(scenes));
}
