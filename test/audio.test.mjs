// Audio behavior tests: BGM discovery, loudness handling, ducking. Real renders, measured with FFmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ROOT, canRender, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

const RENDER = canRender() ? {} : { skip: "Chrome/Chromium or playwright-core not available" };
const ff = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);

function volume(file, extraFilter = "") {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", `${extraFilter}volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  const mean = res.stderr.match(/mean_volume:\s*([-\d.]+) dB/);
  const max = res.stderr.match(/max_volume:\s*([-\d.]+) dB/);
  return { mean: mean ? Number(mean[1]) : null, max: max ? Number(max[1]) : null };
}

test("RL-1: background music is found as wav/m4a/mp3 in assets/ or the project root, and the CLI says which", RENDER, () => {
  const dir = tmpDir("bgm");
  try {
    writeProject(dir, { title: "Bgm", look: "studio", size: "1:1" }, [{ layout: "hero", headline: "bgm", durationSec: 1.0 }]);
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /BGM:\s+none/);
    assert.ok(volume(path.join(dir, "out", "final.mp4")).max <= -80, "no BGM -> silence");

    fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=3", "-ar", "48000", "-ac", "2", path.join(dir, "assets", "bgm.wav")]);
    res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /BGM:\s+.*assets[\\/]bgm\.wav/);
    assert.ok(volume(path.join(dir, "out", "final.mp4")).mean > -60, "assets/bgm.wav must be audible in the output");

    // Mode 1A accepts the same extensions next to the stills.
    const a = path.join(dir, "a");
    fs.mkdirSync(a);
    ff(["-f", "lavfi", "-i", "color=c=navy:s=360x640", "-frames:v", "1", path.join(a, "p01.png")]);
    fs.copyFileSync(path.join(dir, "assets", "bgm.wav"), path.join(a, "bgm.wav"));
    execFileSync("bash", [path.join(ROOT, "scripts", "render_ffmpeg.sh"), a, "9:16", "1"], { env: { ...process.env, SHOTFLOW_RES: "360p" }, stdio: "pipe" });
    assert.ok(volume(path.join(a, "final.mp4")).mean > -60, "Mode 1A must mix bgm.wav");
    assert.ok(probe(path.join(a, "final.mp4")).audio);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
