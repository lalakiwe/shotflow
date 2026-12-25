// Render-path tests: each renders a short real clip and asserts on ffprobe / FFmpeg measurements.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeScenes } from "../engine/project.mjs";
import { canRender, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

const RENDER = canRender() ? {} : { skip: "Chrome/Chromium or playwright-core not available" };

test("MP-5 / SE-1: scene ids default, must be unique and path-safe", () => {
  const ok = normalizeScenes([{ headline: "a" }, { id: "x", headline: "b" }, { headline: "c" }]);
  assert.deepEqual(ok.map((s) => s.id), ["scene_01", "x", "scene_03"]);
  assert.throws(() => normalizeScenes([{ id: "a" }, { id: "a" }]), /duplicate scene id 'a'/i);
  assert.throws(() => normalizeScenes([{ id: "../../escaped" }]), /may only contain/);
  assert.throws(() => normalizeScenes([{ id: "a/b" }]), /may only contain/);
  assert.throws(() => normalizeScenes([]), /non-empty array/);
});

test("MP-5: scenes without ids render in order with the expected duration", RENDER, () => {
  const dir = tmpDir("noid");
  try {
    writeProject(dir, { title: "NoId", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "FIRST scene", durationSec: 1.5 },
      { layout: "cta", headline: "SECOND scene", durationSec: 0.5 },
      { layout: "hero", headline: "THIRD scene", durationSec: 0.5 },
    ]);
    const res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    const { video } = probe(path.join(dir, "out", "final.mp4"));
    assert.equal(Number(video.nb_frames), 75, "1.5s + 0.5s + 0.5s at 30 fps");

    fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify([{ id: "../../escaped", layout: "hero", headline: "x", durationSec: 0.5 }]));
    const bad = runCli(["render", dir, "--no-tts"]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /may only contain/);
    assert.equal(fs.existsSync(path.join(dir, "..", "escaped.mp4")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-2: a silent project (--no-tts, no SFX) renders reliably", RENDER, () => {
  const dir = tmpDir("silent");
  try {
    writeProject(dir, { title: "Silent", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "One", durationSec: 0.5 },
      { layout: "cta", headline: "Two", durationSec: 0.5 },
    ]);
    for (let run = 1; run <= 5; run++) {
      const res = runCli(["render", dir, "--no-tts"]);
      assert.equal(res.status, 0, `run ${run}: ${res.stderr}`);
    }
    const { audio } = probe(path.join(dir, "out", "final.mp4"));
    assert.ok(audio, "a silent AAC track is still written for player compatibility");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP-1: Mode 1B audio stays locked to the picture across cuts", RENDER, async () => {
  const { audioOnsets, frameTimes, keyframeTimes } = await import("./helpers.mjs");
  const dir = tmpDir("sync1b");
  try {
    const scenes = Array.from({ length: 8 }, (_, i) => ({
      id: `s${i + 1}`, layout: i % 2 ? "cta" : "hero", headline: `Scene ${i + 1}`, sfx: "pop", durationSec: 0.7,
    }));
    writeProject(dir, { title: "Sync", look: "studio", size: "1:1" }, scenes);
    const res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    const file = path.join(dir, "out", "final.mp4");
    const { video, audio } = probe(file);
    const frame = 1 / 30;

    // Scene starts are keyframes at k * 0.7 s (21 frames each); every pop must start within one frame of its cut.
    const times = frameTimes(file);
    const cuts = scenes.map((_, i) => times[i * 21]);
    const onsets = audioOnsets(file, 0.004, 0.4);
    assert.equal(onsets.length, scenes.length, `expected ${scenes.length} SFX onsets, got ${onsets.length}`);
    onsets.forEach((t, i) => {
      assert.ok(Math.abs(t - cuts[i]) < frame, `cut ${i + 1}: audio onset ${t.toFixed(4)} vs video ${cuts[i].toFixed(4)}`);
    });
    assert.ok(keyframeTimes(file).length >= scenes.length);

    // Constant frame interval and matching stream ends.
    for (let i = 1; i < times.length; i++) {
      assert.ok(Math.abs(times[i] - times[i - 1] - frame) < 0.002, `frame ${i} interval ${(times[i] - times[i - 1]).toFixed(4)}`);
    }
    const vEnd = Number(video.start_time) + Number(video.duration);
    const aEnd = Number(audio.start_time) + Number(audio.duration);
    assert.ok(Math.abs(aEnd - vEnd) < frame, `audio ends ${((aEnd - vEnd) * 1000).toFixed(1)} ms from video end`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP-8: fps comes from the CLI, then video.json; NTSC rates are exact; invalid values are rejected", RENDER, async () => {
  const { parseFps, resolveFps } = await import("../engine/project.mjs");
  const { buildSceneHtml } = await import("../engine/renderer.mjs");
  const { LOOKS, SIZES } = await import("../engine/presets.mjs");
  assert.deepEqual(parseFps("23.976"), { value: 24000 / 1001, arg: "24000/1001" });
  assert.deepEqual(parseFps(24), { value: 24, arg: "24" });
  assert.equal(parseFps("30000/1001").arg, "30000/1001");
  assert.equal(resolveFps(undefined, 24).arg, "24");
  assert.equal(resolveFps("60", 24).arg, "60");
  assert.equal(resolveFps(undefined, undefined).arg, "30");
  for (const bad of ["abc", "0", "-5", "1000", "30fps"]) assert.throws(() => parseFps(bad), /Invalid fps/);

  const hud = await buildSceneHtml({ id: "h", layout: "hero", headline: "HUD", hud: "frame-counter" }, LOOKS.midnight, SIZES["16:9"], 1.0, 2.0, [], process.cwd(), { fps: 24 });
  assert.match(hud, /FRAME 0024 \/ 0048/);

  const dir = tmpDir("fps");
  try {
    writeProject(dir, { title: "Fps", look: "studio", size: "1:1", fps: 24 }, [{ layout: "hero", headline: "fps", durationSec: 0.5 }]);
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(probe(path.join(dir, "out", "final.mp4")).video.avg_frame_rate, "24/1", "video.json fps is honored");
    res = runCli(["render", dir, "--no-tts", "--fps", "23.976"]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(probe(path.join(dir, "out", "final.mp4")).video.avg_frame_rate, "24000/1001");
    res = runCli(["render", dir, "--no-tts", "--fps", "abc"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Invalid fps 'abc'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP-9: --format and --transparent combinations produce what they say or fail clearly", RENDER, () => {
  const dir = tmpDir("formats");
  try {
    writeProject(dir, { title: "Fmt", look: "midnight", size: "1:1" }, [{ layout: "hero", badge: "EDGE", headline: "formats", durationSec: 0.4 }]);
    const out = (name) => path.join(dir, "out", name);

    let res = runCli(["render", dir, "--no-tts", "--format", "mov"]);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(out("final.mov")), "--format mov writes final.mov");
    assert.equal(probe(out("final.mov")).video.codec_name, "h264");

    res = runCli(["render", dir, "--no-tts", "--transparent"]);
    assert.equal(res.status, 1, "--transparent without --format mov must fail");
    assert.match(res.stderr, /--format mov/);

    res = runCli(["render", dir, "--no-tts", "--transparent", "--format", "mov"]);
    assert.equal(res.status, 0, res.stderr);
    const alpha = probe(out("final.mov")).video;
    assert.equal(alpha.codec_name, "prores");
    assert.match(alpha.pix_fmt, /^yuva/);

    res = runCli(["render", dir, "--no-tts", "--transparent", "--format", "gif"]);
    assert.equal(res.status, 1);
    res = runCli(["render", dir, "--no-tts", "--format", "avi"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Unsupported format 'avi'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("UX-1 / OB-1: render reports progress, writes a manifest that matches the file, and can keep its intermediates", RENDER, () => {
  const dir = tmpDir("manifest");
  try {
    writeProject(dir, { title: "Man", look: "studio", size: "1:1" }, [
      { id: "one", layout: "hero", headline: "One", sfx: "pop", durationSec: 0.5 },
      { id: "two", layout: "cta", headline: "Two", durationSec: 0.7 },
    ]);
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /\[tts\] one: silent/);
    assert.match(res.stderr, /\[render\] scene 1\/2 one: 15 frames/);
    assert.match(res.stderr, /\[render\] scene 2\/2 two: 21 frames/);
    assert.match(res.stderr, /\[audio\] 1 track\(s\), bgm: none/);
    assert.equal(fs.existsSync(path.join(dir, ".shotflow_build")), false, "intermediates are removed by default");

    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "out", "render.json"), "utf8"));
    const { video } = probe(path.join(dir, "out", "final.mp4"));
    assert.equal(manifest.output.totalFrames, Number(video.nb_frames));
    assert.equal(manifest.scenes.reduce((n, s) => n + s.frames, 0), Number(video.nb_frames));
    assert.deepEqual(manifest.scenes.map((s) => [s.id, s.startSec, s.ttsEngine]), [["one", 0, "silent"], ["two", 0.5, "silent"]]);
    assert.equal(manifest.options.fps, "30");
    assert.match(manifest.ffmpegVersion, /^ffmpeg version/);
    assert.ok(manifest.commands.length >= 3 && manifest.commands.every((c) => c.startsWith("ffmpeg ")));

    res = runCli(["render", dir, "--no-tts", "--quiet", "--keep-temp"]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr.trim(), "", "--quiet prints no progress");
    assert.ok(fs.existsSync(path.join(dir, ".shotflow_build", "audio_master.wav")), "--keep-temp keeps the audio master");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("UX-2: the starter project renders without warnings; narration that cannot fit is reported as a budget note, not a layout warning", RENDER, () => {
  const dir = tmpDir("budget");
  try {
    let res = runCli(["init", dir, "--size", "1:1"]);
    assert.equal(res.status, 0, res.stderr);
    const scenes = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8")).slice(0, 2).map((s) => ({ ...s, durationSec: Math.min(s.durationSec, 0.4) }));
    const starter = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"));
    for (const s of starter) assert.ok(s.narration.length <= Math.floor(s.durationSec * 15), `${s.id}: starter narration fits its durationSec`);
    fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify(scenes));
    res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    assert.doesNotMatch(res.stderr, /Layout warnings/);
    assert.match(res.stderr, /Narration budget notes \(2\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CQ-3: unknown layouts, looks and caption modes are rejected; unknown video.json keys are reported", RENDER, async () => {
  const { validateVideoConfig } = await import("../engine/project.mjs");
  assert.throws(() => normalizeScenes([{ layout: "heroo" }]), /unknown layout 'heroo'.*hero, code, bento, feature, cta/);
  assert.equal(normalizeScenes([{ headline: "no layout is still allowed" }]).length, 1);
  assert.throws(() => validateVideoConfig({ look: "neon" }), /unknown look 'neon'/);
  assert.throws(() => validateVideoConfig({ captions: "huge" }), /unknown captions mode/);
  assert.deepEqual(validateVideoConfig({ title: "t", look: "studio", size: "1:1", captons: "bold" }), ["video.json: unknown key 'captons' is ignored"]);

  const dir = tmpDir("schema");
  try {
    writeProject(dir, { title: "S", look: "studio", size: "1:1", captons: "bold" }, [{ layout: "hero", headline: "x", durationSec: 0.3 }]);
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /\[warn\] video\.json: unknown key 'captons' is ignored/);
    writeProject(dir, { title: "S", look: "neon", size: "1:1" }, [{ layout: "hero", headline: "x", durationSec: 0.3 }]);
    res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /unknown look 'neon'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-5: the frame rate stays exact when the total length is not a round number", RENDER, () => {
  const dir = tmpDir("exactfps");
  try {
    // 10 + 11 frames = 0.7 s: 21/30 s is not representable in six decimals, which used to trim the last frame.
    writeProject(dir, { title: "Fps", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "a", sfx: "pop", durationSec: 0.3334 },
      { layout: "cta", headline: "b", durationSec: 0.3667 },
    ]);
    const res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    const { video, audio } = probe(path.join(dir, "out", "final.mp4"));
    assert.equal(Number(video.nb_frames), 21);
    assert.equal(video.avg_frame_rate, "30/1");
    const delta = Number(audio.start_time) + Number(audio.duration) - (Number(video.start_time) + Number(video.duration));
    assert.ok(Math.abs(delta) < 1 / 30, `audio ends ${(delta * 1000).toFixed(1)} ms from video end`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("EN-3: GIF export keeps a 720 px long edge by default and accepts --gif-width / --gif-fps", RENDER, () => {
  const dir = tmpDir("gif");
  try {
    writeProject(dir, { title: "Gif", look: "studio", size: "9:16" }, [{ layout: "hero", headline: "gif", durationSec: 0.6 }]);
    let res = runCli(["render", dir, "--format", "gif", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    let gif = probe(path.join(dir, "out", "final.gif")).video;
    assert.deepEqual([gif.width, gif.height], [406, 720], "portrait GIF: 720 px long edge");
    res = runCli(["render", dir, "--format", "gif", "--quiet", "--gif-width", "270", "--gif-fps", "10"]);
    assert.equal(res.status, 0, res.stderr);
    gif = probe(path.join(dir, "out", "final.gif")).video;
    assert.deepEqual([gif.width, gif.height], [270, 480]);
    assert.equal(Number(gif.nb_frames), 6, "0.6 s at 10 fps");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-5: every frame lasts exactly one frame period, including the first frame of each scene", RENDER, async () => {
  const { execFileSync } = await import("node:child_process");
  const { h264Args, movieTimescaleArgs, COLOR_VF } = await import("../engine/encode.mjs");
  const dir = tmpDir("ticks");
  try {
    // 1. The muxing fault in isolation: a dark slide that fades in and then holds (typical scene content),
    //    61 frames = 2.0333 s. Without a frame-exact movie timescale the MP4 stores 2.033 s for the clip.
    const frames = path.join(dir, "f_%05d.jpg");
    const ff = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
    ff(["-f", "lavfi", "-i", "color=c=0x07090f:s=640x360:r=30,drawbox=x=200:y=150:w=240:h=40:c=white@0.8:t=fill,fade=t=in:d=0.5", "-frames:v", "61", "-q:v", "3", frames]);
    const clip = path.join(dir, "clip.mp4");
    ff(["-framerate", "30", "-i", frames, "-vf", COLOR_VF, ...h264Args({ fps: 30 }), ...movieTimescaleArgs("30"), "-an", clip]);
    const ticksPerFrame = Number(probe(clip).video.time_base.split("/")[1]) / 30;
    assert.equal(Number(probe(clip).video.duration_ts), 61 * ticksPerFrame, "a 61-frame clip must last exactly 61 frame periods");
    assert.deepEqual(movieTimescaleArgs("24000/1001"), ["-movie_timescale", "240000"]);
    assert.deepEqual(movieTimescaleArgs("30"), ["-movie_timescale", "30000"]);

    // 2. End to end: the starter scenes (fade-in reveals on the midnight look), cut after 61 and 13 frames.
    const proj = path.join(dir, "proj");
    assert.equal(runCli(["init", proj]).status, 0);
    const scenes = JSON.parse(fs.readFileSync(path.join(proj, "scenes.json"), "utf8")).slice(0, 3);
    [61, 13, 76].forEach((n, i) => { scenes[i].durationSec = n / 30 + 0.001; });
    fs.writeFileSync(path.join(proj, "scenes.json"), JSON.stringify(scenes));
    const res = runCli(["render", proj, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    const file = path.join(proj, "out", "final.mp4");
    const pts = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts", "-of", "csv=p=0", file], { encoding: "utf8" })
      .split(/\s+/).map((x) => Number.parseInt(x, 10)).filter(Number.isFinite);
    assert.equal(pts.length, 150);
    const deltas = new Set(pts.slice(1).map((p, i) => p - pts[i]));
    assert.equal(deltas.size, 1, `frame intervals in stream ticks: ${[...deltas].join(", ")}`);
    assert.equal(probe(file).video.avg_frame_rate, "30/1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SE-4: --offline keeps a render off the network (no web fonts, no online TTS) and the README lists every network path", RENDER, async () => {
  const readme = fs.readFileSync(path.join(import.meta.dirname, "..", "README.md"), "utf8");
  const section = readme.slice(readme.indexOf("## Network use"));
  assert.ok(readme.includes("## Network use"), "README needs a 'Network use' section");
  for (const term of ["edge-tts", "Google Fonts", "capture", "record", "yt-dlp", "--offline"]) {
    assert.ok(section.includes(term), `README 'Network use' section should mention ${term}`);
  }

  const dir = tmpDir("offline");
  try {
    // A stand-in edge-tts that records being called and then fails (so the local fallback takes over).
    const venv = path.join(dir, "venv");
    const marker = path.join(dir, "edge-tts-was-called");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.writeFileSync(path.join(venv, "bin", "edge-tts"), `#!/bin/bash\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv };
    const proj = path.join(dir, "proj");
    writeProject(proj, { title: "Off", look: "studio", size: "1:1", googleFonts: ["Inter"] }, [
      { layout: "hero", headline: "Offline", narration: "This narration must be spoken by a local voice.", durationSec: 0.5 },
    ]);

    const hasLocalVoice = process.platform === "darwin";
    const res = runCli(["render", proj, "--offline", ...(hasLocalVoice ? [] : ["--no-tts"])], { env });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.existsSync(marker), false, "--offline must not start the online TTS engine");
    const manifest = JSON.parse(fs.readFileSync(path.join(proj, "out", "render.json"), "utf8"));
    assert.equal(manifest.options.offline, true);
    assert.deepEqual(manifest.options.googleFonts, [], "web fonts are dropped in offline mode");
    if (hasLocalVoice) assert.match(manifest.scenes[0].ttsEngine, /^macos-say/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
