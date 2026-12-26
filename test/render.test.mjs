// Render-path tests: each renders a short real clip and asserts on ffprobe / FFmpeg measurements.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { normalizeScenes } from "../engine/project.mjs";
import { POSIX_SKIP, canRender, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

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

test("TR-8-20: the Mode 1B wipe has a leading edge in the look's accent colour, so the transition is visible on its own background", async () => {
  const { buildSceneHtml } = await import("../engine/renderer.mjs");
  const { LOOKS, SIZES } = await import("../engine/presets.mjs");
  const look = LOOKS.studio;
  const at = (transition, sec) => buildSceneHtml({ id: "w", layout: "hero", headline: "Wipe", transition }, look, SIZES["16:9"], sec, 4.0, [], process.cwd(), { fps: 30 });
  for (const [transition, shape] of [["wipe", /inset\(0 ([\d.]+)% 0 0\)/g], ["diagonal", /polygon\(0 0, ([\d.]+)% 0/g], ["iris", /circle\(([\d.]+)% at/g]]) {
    // Find a moment inside the wipe (it occupies the end of the scene).
    let html = "";
    for (let sec = 3.95; sec > 3.0 && !/sf-morph/.test(html); sec -= 0.05) html = await at(transition, sec);
    const edge = new RegExp(`<div class="sf-morph-edge"[^>]*background:${look.accent}`);
    assert.match(html, edge, `${transition}: an accent-coloured edge is drawn`);
    assert.ok(html.indexOf("sf-morph-edge") < html.indexOf('class="sf-morph"'), "the edge sits under the panel, so only its leading band shows");
    const sizes = [...html.matchAll(shape)].map((m) => Number(m[1]));
    assert.equal(sizes.length, 2, `${transition}: ${JSON.stringify(sizes)}`);
    // The edge reaches further than the panel (for the inset wipe a smaller inset means further).
    assert.ok(transition === "wipe" ? sizes[0] < sizes[1] : sizes[0] > sizes[1], `${transition}: edge ${sizes[0]}, panel ${sizes[1]}`);
  }
  assert.doesNotMatch(await at("wipe", 1.0), /sf-morph/);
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

test("SE-4: --offline keeps a render off the network (no web fonts, no online TTS) and the README lists every network path", { ...RENDER, skip: RENDER.skip || POSIX_SKIP }, async () => {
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

test("EN-2: Mode 1B frames reach the encoder losslessly (no JPEG step, no frame files) and stay close to the page", RENDER, async () => {
  const { execFileSync } = await import("node:child_process");
  const { chromium } = await import("playwright-core");
  const { findChrome } = await import("../engine/env.mjs");
  const { buildSceneHtml } = await import("../engine/renderer.mjs");
  const { LOOKS, SIZES } = await import("../engine/presets.mjs");
  const dir = tmpDir("lossless");
  try {
    const scene = { id: "s", layout: "code", headline: "Sharp text on a gradient", windowTitle: "term", codeLines: [{ text: "shotflow render ./launch --format mp4" }, { text: "Output: out/final.mp4 (1920x1080 @ 30fps)" }], durationSec: 1.5 };
    writeProject(dir, { title: "Q", look: "midnight", size: "16:9" }, [scene]);
    const res = runCli(["render", dir, "--no-tts", "--quiet", "--keep-temp"]);
    assert.equal(res.status, 0, res.stderr);
    const tmp = fs.readdirSync(path.join(dir, ".shotflow_build"), { recursive: true }).map(String);
    assert.deepEqual(tmp.filter((f) => /\.(jpe?g|png)$/i.test(f)), [], "no frame image files are written to disk");

    // Reference: the last frame's page, captured as PNG.
    const html = await buildSceneHtml(scene, LOOKS.midnight, SIZES["16:9"], 44 / 30, 1.5, [], dir, { fps: 30, variation: null });
    const browser = await chromium.launch({ headless: true, executablePath: findChrome() });
    const ref = path.join(dir, "ref.png");
    try {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      await page.setContent(html, { waitUntil: "load" });
      await page.screenshot({ path: ref, type: "png" });
    } finally {
      await browser.close();
    }
    const { spawnSync } = await import("node:child_process");
    const probe = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-sseof", "-0.05", "-i", path.join(dir, "out", "final.mp4"), "-i", ref, "-frames:v", "1",
      "-filter_complex", "[0:v]scale=in_range=tv:out_range=pc:in_color_matrix=bt709,format=gbrp[a];[1:v]format=gbrp[b];[a][b]ssim", "-f", "null", "-"], { encoding: "utf8" });
    const log = probe.stderr;
    const m = /SSIM .*All:([0-9.]+)/.exec(log);
    assert.ok(m, `ssim output: ${log.slice(-300)}`);
    if (process.env.SHOTFLOW_TEST_PRINT) console.log(`EN-2 ssim ${m[1]}`);
    // JPEG frames (the previous path) score about 0.985 here; lossless frames are limited only by the H.264 encode.
    assert.ok(Number(m[1]) >= 0.99, `final frame vs page SSIM ${m[1]}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PF-2: frames are captured by several browser processes, in order, for any --workers value", RENDER, async () => {
  const { spawnSync } = await import("node:child_process");
  const dir = tmpDir("workers");
  // Lowest per-frame PSNR (dB) between two videos; `shift` skips that many frames of the second one.
  const minPsnr = (a, b, shift = 0) => {
    const res = spawnSync("ffmpeg", ["-v", "error", "-i", a, "-i", b, "-lavfi", `[1:v]trim=start_frame=${shift},setpts=PTS-STARTPTS[b];[0:v][b]psnr=stats_file=-:shortest=1`, "-f", "null", "-"], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    const values = [...res.stdout.matchAll(/psnr_avg:(\S+)/g)].map((m) => (m[1] === "inf" ? Infinity : Number(m[1])));
    assert.ok(values.length >= 40, `compared ${values.length} frames`);
    return Math.min(...values);
  };
  const frameCount = (file) => Number(probe(file).video.nb_frames);
  try {
    writeProject(dir, { title: "W", look: "midnight", size: "1:1" }, [
      { id: "a", layout: "hero", headline: "Frames in order", subhead: "one", durationSec: 0.7 }, // 21 frames: not a multiple of 2 or 3
      { id: "b", layout: "bento", headline: "Second scene", cards: [{ title: "first", body: "one" }, { title: "second", body: "two" }, { title: "third", body: "three" }], durationSec: 0.8 },
    ]);
    const bad = runCli(["render", dir, "--no-tts", "--workers", "0"]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /--workers must be a whole number from 1 to 8/);
    assert.ok(!fs.existsSync(path.join(dir, "out")), "a refused option starts no work");

    const videos = {};
    for (const n of [1, 3]) {
      const res = runCli(["render", dir, "--no-tts", "--workers", String(n)]);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stderr, new RegExp(`\\[render\\] capturing with ${n} browser process\\(es\\)`));
      const clip = JSON.parse(fs.readFileSync(path.join(dir, "out", "render.json"), "utf8")).commands.find((c) => c.includes("image2pipe"));
      assert.match(clip, /-threads 1 -f image2pipe/, "single-threaded PNG decode");
      assert.match(clip, /-c:v libx264 .*-threads 4 /, "fixed encoder thread count");
      videos[n] = path.join(dir, `w${n}.mp4`);
      fs.copyFileSync(path.join(dir, "out", "final.mp4"), videos[n]);
      assert.equal(frameCount(videos[n]), 45);
    }
    // Chrome's rasteriser is not bit-exact from run to run (a few pixels move by one level), so compare with a
    // tolerance: measured 55 dB between worker counts, 24 dB when the frames are one position out of order.
    const same = minPsnr(videos[1], videos[3]);
    const shifted = minPsnr(videos[1], videos[3], 1);
    assert.ok(shifted < 40, `the comparison notices a one-frame shift (${shifted} dB)`);
    assert.ok(same >= 48, `every frame matches its counterpart (lowest ${same} dB)`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-13: formulas are drawn with KaTeX's own fonts, inlined so the page needs no files or network", RENDER, async () => {
  const { chromium } = await import("playwright-core");
  const { findChrome } = await import("../engine/env.mjs");
  const { buildSceneHtml } = await import("../engine/renderer.mjs");
  const { renderKatex } = await import("../engine/assets.mjs");
  const { LOOKS, SIZES } = await import("../engine/presets.mjs");

  const plain = await renderKatex("E = mc^2", true);
  assert.ok(!/url\((?!data:)/.test(plain.css), "no relative or remote font URLs are left in the stylesheet");
  assert.match(plain.css, /font-family:KaTeX_Main[^}]*src:url\(data:font\/woff2;base64,/);
  assert.match(plain.css, /font-family:KaTeX_Math[^}]*src:url\(data:font\/woff2;base64,/);
  assert.ok(!/@font-face\{[^}]*KaTeX_Fraktur/.test(plain.css), "fonts the formula does not use are left out");
  assert.ok(plain.css.length < 260_000, `stylesheet is ${plain.css.length} bytes`);
  const fraktur = await renderKatex("\\mathfrak{g} \\subset \\mathbb{R}^n", true);
  assert.match(fraktur.css, /font-family:KaTeX_Fraktur[^}]*src:url\(data:/);
  assert.match(fraktur.css, /font-family:KaTeX_AMS[^}]*src:url\(data:/);

  const scene = { id: "f", layout: "hero", headline: "Mass and energy", formula: "E = mc^2 + \\int_0^1 x\\,dx", durationSec: 2 };
  const html = await buildSceneHtml(scene, LOOKS.midnight, SIZES["16:9"], 1.9, 2, [], ".", { fps: 30, variation: null });
  const browser = await chromium.launch({ headless: true, executablePath: findChrome() });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, offline: true });
    const page = await context.newPage();
    const failed = [];
    page.on("requestfailed", (req) => failed.push(req.url()));
    await page.setContent(html, { waitUntil: "load" });
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replaceAll('"', ""));
      const el = document.querySelector(".katex .mathnormal");
      return { loaded, family: getComputedStyle(el).fontFamily, width: document.querySelector(".katex-html").getBoundingClientRect().width };
    });
    assert.deepEqual(failed, [], "the page asks for nothing it cannot get");
    assert.ok(fonts.loaded.includes("KaTeX_Main") && fonts.loaded.includes("KaTeX_Math"), `loaded fonts: ${fonts.loaded}`);
    assert.match(fonts.family, /KaTeX_Math/);
    assert.ok(fonts.width > 50, "the formula is laid out");
  } finally {
    await browser.close();
  }
});

test("T3-7-4: the zh-TW starter's trigger words occur in its narration, and a trigger that is never spoken is reported", RENDER, async () => {
  const dir = tmpDir("triggers");
  try {
    // Every trigger word of both starter projects is a word its scene actually says.
    for (const lang of ["zh-TW", "en"]) {
      const proj = path.join(dir, lang);
      assert.equal(runCli(["init", proj, "--lang", lang]).status, 0);
      const scenes = JSON.parse(fs.readFileSync(path.join(proj, "scenes.json"), "utf8"));
      for (const scene of scenes) {
        for (const item of [...(scene.codeLines || []), ...(scene.cards || []), ...(scene.bullets || [])]) {
          if (item && item.triggerWord) {
            assert.ok(scene.narration.toLowerCase().includes(item.triggerWord.toLowerCase()), `${lang} ${scene.id}: "${item.triggerWord}" is not in "${scene.narration}"`);
          }
        }
      }
    }
    // A trigger word that the narration never says: the render goes through and says so.
    const proj = path.join(dir, "typo");
    writeProject(proj, { title: "T", look: "studio", size: "1:1" }, [
      { id: "a", layout: "bento", headline: "Cards", narration: "Local rendering and quality checks.", cards: [{ title: "Local", body: "x", triggerWord: "local" }, { title: "Cloud", body: "y", triggerWord: "command" }], durationSec: 2 },
    ]);
    const res = runCli(["render", proj, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /a: trigger word "command" is not in the narration/);
    const manifest = JSON.parse(fs.readFileSync(path.join(proj, "out", "render.json"), "utf8"));
    assert.deepEqual(manifest.warnings.triggers, ['a: trigger word "command" is not in the narration, so that item appears by position instead']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T7B-7-2 / FU-6-11 / FU-7-3: content is fitted above the captions, and a scene that cannot fit is reported", RENDER, async () => {
  const dir = tmpDir("captionclash");
  try {
    const card = (n) => ({ title: `Card ${n}`, body: "Body text for this card" });
    const longCard = (n) => ({ title: `Card number ${n} with a long title`, body: "Body text for this card that goes on for quite a while so that it wraps over several lines" });
    const many = (count, make) => Array.from({ length: count }, (_, i) => make(i + 1));
    writeProject(dir, { title: "C", look: "studio", size: "9:16", captions: "bold" }, [
      // Six cards used to run into the captions at a fixed size; the layout fit now places them above the caption area.
      { id: "crowded", layout: "bento", headline: "Six cards and a caption", cards: many(6, card), narration: "Captions follow the narration line by line, on every scene.", durationSec: 2 },
      { id: "roomy", layout: "bento", headline: "Two cards", cards: many(2, card), narration: "There is room under these two cards.", durationSec: 2 },
      { id: "nocaption", layout: "bento", headline: "Six cards, no narration", cards: many(6, card), durationSec: 1 },
      // Twenty-four long cards cannot fit even at the smallest scale: that is reported.
      { id: "impossible", layout: "bento", headline: "Far too many cards for one frame", cards: many(24, longCard), narration: "Captions follow the narration line by line, on every scene.", durationSec: 2 },
    ]);
    const res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "out", "render.json"), "utf8"));
    const fit = Object.fromEntries(manifest.scenes.map((scene) => [scene.id, scene.layoutFit]));
    const layout = manifest.warnings.layout;
    // Only the impossible scene is reported, and the report names the caption area and what to do.
    assert.ok(layout.length >= 1 && layout.every((w) => w.startsWith("impossible: ")), JSON.stringify(layout));
    assert.ok(layout.some((w) => /^impossible: content reaches the caption area \(content ends at y=\d+, captions start at y=\d+\); remove an item, shorten the text, or split the scene/.test(w)), JSON.stringify(layout));
    assert.match(res.stderr + res.stdout, new RegExp(`Layout warnings \\(${layout.length}\\)`));
    assert.equal(fit.impossible.scale, 0.7, "the impossible scene was shrunk to the smallest scale before being reported");
    // The scenes with captions keep room for them; the one without narration reserves none.
    assert.ok(fit.crowded.captionReserve > 0 && fit.crowded.scale >= 1, JSON.stringify(fit.crowded));
    assert.ok(fit.roomy.captionReserve > 0 && fit.roomy.scale > fit.crowded.scale - 0.001, JSON.stringify(fit));
    assert.equal(fit.nocaption.captionReserve, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T8-8-1: a render says when a scene's text came out small, and a large picture no longer shrinks the text beside it", RENDER, async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("smalltext");
  try {
    fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1000x1000", "-frames:v", "1", path.join(dir, "assets", "big.png")]);
    const code = (n) => Array.from({ length: n }, (_, i) => ({ text: `const step${i + 1} = encode(counter + ${i});` }));
    writeProject(dir, { title: "S", look: "editorial", size: "16:9", captions: "subtle" }, [
      { id: "longcode", layout: "code", headline: "Ten lines of code", codeLines: code(10), narration: "Ten lines are a lot for one frame.", durationSec: 2 },
      { id: "shortcode", layout: "code", headline: "Three lines", codeLines: code(3), narration: "Three lines fit well.", durationSec: 2 },
      { id: "picture", layout: "feature", headline: "A picture beside the points", bullets: ["First point", "Second point", "Third point"], imagePath: "assets/big.png", narration: "The picture sits beside the points.", durationSec: 2 },
    ]);
    const res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "out", "render.json"), "utf8"));
    const fit = Object.fromEntries(manifest.scenes.map((s) => [s.id, s.layoutFit]));
    const layout = manifest.warnings.layout;
    assert.equal(layout.length, 1, JSON.stringify(layout));
    assert.match(layout[0], /^longcode: the text is small \(\d+ px on a 1920x1080 frame\) because the scene holds a lot; remove items, shorten the text, or split the scene/);
    assert.ok(fit.longcode.minTextPx < 32 && fit.shortcode.minTextPx >= 40, JSON.stringify(fit));
    // The picture is fitted into the free area, so the bullets keep a readable size.
    assert.ok(fit.picture.scale >= 1.2 && fit.picture.minTextPx >= 36, JSON.stringify(fit.picture));
    assert.match(res.stderr + res.stdout, /Layout warnings \(1\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T8-8-3 / T7B-7-7: the storyboard estimates each scene's length from its narration, draws the captions, and reports small text", RENDER, async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("storyboard");
  try {
    const code = Array.from({ length: 10 }, (_, i) => ({ text: `const step${i + 1} = encode(counter + ${i});` }));
    writeProject(dir, { title: "S", look: "studio", size: "16:9", captions: "bold" }, [
      { id: "talk", layout: "hero", headline: "A long line", narration: "A short link looks like magic, but it is a lookup table with a counter, a base sixty two encoder and a redirect that takes a few milliseconds." },
      { id: "zh", layout: "hero", headline: "中文", narration: "先建立專案，再逐格算出每一個畫面，最後檢查黑畫面與響度，總共只要三行指令。" },
      { id: "quiet", layout: "hero", headline: "No narration", durationSec: 3 },
      { id: "code", layout: "code", headline: "Ten lines", codeLines: code, narration: "Ten lines are a lot." },
    ]);
    const res = runCli(["storyboard", dir]);
    assert.equal(res.status, 0, res.stderr);
    const board = JSON.parse(fs.readFileSync(path.join(dir, "storyboard", "storyboard.json"), "utf8"));
    const panel = Object.fromEntries(board.panels.map((p) => [p.id, p]));
    const len = (p) => p.endSec - p.startSec;
    // 27 English words and 34 Chinese characters are not 4.5 s each.
    assert.ok(len(panel.talk) >= 7 && len(panel.talk) <= 13 && panel.talk.lengthFrom === "narration (estimate)", JSON.stringify(panel.talk));
    assert.ok(len(panel.zh) >= 6 && len(panel.zh) <= 12, JSON.stringify(panel.zh));
    assert.ok(Math.abs(len(panel.quiet) - 3) < 0.01 && panel.quiet.lengthFrom === "durationSec");
    assert.ok(Math.abs(board.totalSec - board.panels.at(-1).endSec) < 0.01);
    assert.match(board.note, /estimate/i, "the board says its lengths are estimates");
    // Captions are drawn on the thumbnails (bottom band differs from the same project without captions).
    const band = (file) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "crop=iw:ih*0.2:0:ih*0.76,scale=64:8,format=gray", "-f", "md5", "-"], { encoding: "utf8" }).trim();
    const withCaptions = band(path.join(dir, "storyboard", "thumb_01.png"));
    writeProject(dir, { title: "S", look: "studio", size: "16:9" }, JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8")));
    assert.equal(runCli(["storyboard", dir, "--out", path.join(dir, "plain")]).status, 0);
    assert.notEqual(withCaptions, band(path.join(dir, "plain", "thumb_01.png")), "the caption line is on the thumbnail");
    // The small-text report of the render is already in the storyboard.
    assert.ok((board.warnings || []).some((w) => /^code: the text is small \(\d+ px/.test(w)), JSON.stringify(board.warnings));
    assert.match(res.stderr, /\[warn\] code: the text is small/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
