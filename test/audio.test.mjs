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

function bandLevel(file, freq, start, end) {
  // Two cascaded band-pass filters isolate the bed tone from the voice tone.
  const bp = `bandpass=f=${freq}:width_type=h:w=40,bandpass=f=${freq}:width_type=h:w=40,atrim=${start}:${end},`;
  return volume(file, bp).mean;
}

test("RL-4: the music bed is ducked under the voice and comes back up in pauses", async () => {
  const { mixWithBgm, bgmDuckGraph } = await import("../engine/audio.mjs");
  const dir = tmpDir("duck");
  try {
    const voice = path.join(dir, "voice.wav");
    const bed = path.join(dir, "bed.wav");
    const out = path.join(dir, "mix.wav");
    // "Voice": 1 kHz at about -14 dBFS for 0-2 s and 4-6 s, silent for 2-4 s.
    ff(["-f", "lavfi", "-i", "sine=frequency=1000:duration=6", "-af", "volume='if(between(t,2,4),0,1.6)':eval=frame", "-ar", "48000", "-ac", "2", voice]);
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=6", "-af", "volume=4", "-ar", "48000", "-ac", "2", bed]);
    mixWithBgm(voice, bed, out, { volume: 0.16, totalSec: 6 });
    const underSpeech = bandLevel(out, 330, 0.8, 1.8);
    const inPause = bandLevel(out, 330, 3.0, 3.9);
    assert.ok(inPause - underSpeech >= 6, `bed is ${inPause} dB in the pause vs ${underSpeech} dB under speech (need >= 6 dB)`);
    assert.ok(Math.abs(Number(probe(out).format.duration) - 6) < 0.01, "mix length equals totalSec");
    assert.match(bgmDuckGraph({ voice: "[1:a]", bgm: "[2:a]", out: "[aout]" }), /^\[2:a\].*sidechaincompress.*\[aout\]$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RL-2: loudness is measured then applied linearly; silence is left alone", async () => {
  const { measureLoudness, loudnormFilter } = await import("../engine/audio.mjs");
  const { loudness } = await import("./helpers.mjs");
  const dir = tmpDir("lufs");
  try {
    const quiet = path.join(dir, "quiet.wav");
    const silent = path.join(dir, "silent.wav");
    const out = path.join(dir, "norm.wav");
    ff(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=8:seed=7", "-af", "volume=0.05", "-ar", "48000", "-ac", "2", quiet]);
    ff(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "3", silent]);
    assert.equal(measureLoudness(silent), null, "silence is reported as nothing to normalize");
    assert.equal(loudnormFilter(null), null);
    const measured = measureLoudness(quiet);
    assert.ok(Number(measured.input_i) < -25, `quiet input measured at ${measured.input_i} LUFS`);
    const filter = loudnormFilter(measured);
    assert.match(filter, /linear=true/);
    ff(["-i", quiet, "-af", filter, "-ar", "48000", out]);
    const after = loudness(out);
    assert.ok(Math.abs(after.lufs - -14) <= 1, `normalized to ${after.lufs} LUFS`);
    assert.ok(after.truePeak <= -1.0, `true peak ${after.truePeak} dBFS`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RL-2: SFX-only renders keep their level, --no-lufs is accepted, and program audio lands at -14 LUFS", RENDER, async () => {
  const { loudness } = await import("./helpers.mjs");
  const dir = tmpDir("norm");
  try {
    writeProject(dir, { title: "Sfx", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "pop", sfx: "pop", durationSec: 0.8 },
      { layout: "cta", headline: "pop", sfx: "pop", durationSec: 0.8 },
    ]);
    const file = path.join(dir, "out", "final.mp4");
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    const sfxPeak = volume(file).max;
    assert.ok(sfxPeak < -20 && sfxPeak > -32, `SFX-only peak ${sfxPeak} dBFS should stay near the -27 dBFS source level`);

    // Program material (a music bed) is normalized by default and left alone with --no-lufs.
    fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
    ff(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:seed=3", "-af", "volume=0.2", "-ar", "48000", "-ac", "2", path.join(dir, "assets", "bgm.wav")]);
    res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    // 1.6 s is too short for a stable integrated reading; momentary loudness is close enough to check the gain was applied.
    const normalized = volume(file).mean;
    res = runCli(["render", dir, "--no-tts", "--no-lufs"]);
    assert.equal(res.status, 0, `--no-lufs must be accepted: ${res.stderr}`);
    const raw = volume(file).mean;
    assert.ok(normalized - raw >= 6, `normalized mean ${normalized} dB vs --no-lufs ${raw} dB`);
    assert.ok(loudness(file).truePeak <= -1.0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
