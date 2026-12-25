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

test("EN-1 / MP-3 / MP-4 / MP-11: every encoder writes tagged limited-range BT.709 H.264 with <=2s GOP and faststart", RENDER, async () => {
  const { assertDeliveryProfile } = await import("./helpers.mjs");
  const { exportMode1CVideo } = await import("../engine/preview.mjs");
  const { buildLayersManifest, renderParallaxProject } = await import("../engine/layers.mjs");
  const { transcodeRecording } = await import("../engine/record.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("encode");
  try {
    // Mode 1B: light look (bright background + dark text exercises both ends of the range), one scene longer than 2 s
    const proj = path.join(dir, "b");
    writeProject(proj, { title: "Enc", look: "studio", size: "1:1" }, [
      { id: "a", layout: "hero", headline: "Encode profile", durationSec: 2.6 },
      { id: "b", layout: "cta", headline: "Second", ctaPill: "Go", durationSec: 0.4 },
    ]);
    const res = runCli(["render", proj, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assertDeliveryProfile(assert, path.join(proj, "out", "final.mp4"), { fps: "30/1", label: "mode 1B" });

    // Mode 1C
    const c = await exportMode1CVideo(path.join(dir, "c"), {
      beats: [{ id: "01", title: "One", narration: "x", durationSec: 2.2 }],
      style: "riso", aspect: "1:1", noTts: true, fps: 12, chromePath: findChrome(),
    });
    assertDeliveryProfile(assert, c.finalMp4, { label: "mode 1C" });

    // Parallax
    const par = path.join(dir, "p");
    fs.mkdirSync(path.join(par, "layers"), { recursive: true });
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=180x320", "-frames:v", "1", path.join(par, "layers", "bg.png")]);
    fs.writeFileSync(path.join(par, "layers.json"), JSON.stringify(buildLayersManifest(
      [{ id: "01", duration: 2.5, layers: [{ id: "bg", role: "background", src: "layers/bg.png", zDepth: 1, parallax: 0.2 }] }],
      { width: 180, height: 320, fps: 10, depthIntensity: "low", camera: "dolly-in", particles: "none" }
    )));
    const p = await renderParallaxProject(par, {});
    assertDeliveryProfile(assert, p.outMp4, { fps: "10/1", label: "parallax" });

    // Site recording transcode (synthetic VP8 WebM stands in for Playwright's capture)
    const webm = path.join(dir, "cap.webm");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=2.5", "-c:v", "libvpx", "-b:v", "1M", webm]);
    assertDeliveryProfile(assert, transcodeRecording(webm, path.join(dir, "rec.mp4")), { fps: "30/1", label: "record" });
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

test("PF-1: parallax frames are piped to FFmpeg (no frame files on disk) and the output is exact", RENDER, async () => {
  const { buildLayersManifest, renderParallaxProject } = await import("../engine/layers.mjs");
  const { execFileSync } = await import("node:child_process");
  const { frameTimes } = await import("./helpers.mjs");
  const dir = tmpDir("pipe");
  try {
    fs.mkdirSync(path.join(dir, "layers"), { recursive: true });
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=360x640", "-frames:v", "1", path.join(dir, "layers", "bg.png")]);
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=1:seed=2", "-af", "volume=0.2", path.join(dir, "bed.wav")]);
    fs.writeFileSync(path.join(dir, "layers.json"), JSON.stringify(buildLayersManifest(
      [{ id: "01", duration: 1.5, layers: [{ id: "bg", role: "background", src: "layers/bg.png", zDepth: 1, parallax: 0.2 }] }],
      { width: 360, height: 640, fps: 30, depthIntensity: "low", camera: "dolly-in", particles: "none" }
    )));
    let sawFrameDir = false;
    const watcher = setInterval(() => {
      if (fs.existsSync(path.join(dir, ".parallax_frames"))) sawFrameDir = true;
    }, 20);
    let res;
    try {
      res = await renderParallaxProject(dir, { audio: path.join(dir, "bed.wav"), quiet: true });
    } finally {
      clearInterval(watcher);
    }
    assert.equal(sawFrameDir, false, "no .parallax_frames directory may be created");
    const { video, audio } = probe(res.outMp4);
    assert.equal(Number(video.nb_frames), 45);
    const times = frameTimes(res.outMp4);
    for (let i = 1; i < times.length; i++) assert.ok(Math.abs(times[i] - times[i - 1] - 1 / 30) < 0.002);
    const delta = Number(audio.start_time) + Number(audio.duration) - (Number(video.start_time) + Number(video.duration));
    assert.ok(Math.abs(delta) < 1 / 30, `audio ends ${(delta * 1000).toFixed(1)} ms from video end`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-1: shotflow record captures a page, or explains exactly what is missing", RENDER, async () => {
  const { recordSite } = await import("../engine/record.mjs");
  const { assertDeliveryProfile } = await import("./helpers.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { pathToFileURL } = await import("node:url");
  const dir = tmpDir("record");
  try {
    const page = path.join(dir, "page.html");
    fs.writeFileSync(page, "<html><body style='background:#fff;color:#000;height:2000px'><h1>Record me</h1></body></html>");
    let result = null;
    let error = null;
    try {
      result = await recordSite(pathToFileURL(page).href, path.join(dir, "out"), { durationSec: 1.5, width: 320, height: 240, chromePath: findChrome() });
    } catch (err) {
      error = err;
    }
    if (error) {
      // Only acceptable failure: Playwright's ffmpeg is absent, reported with the install command.
      assert.match(error.message, /npx playwright-core install ffmpeg/);
    } else {
      assertDeliveryProfile(assert, result.mp4Path, { fps: "30/1", label: "record" });
      assert.ok(Number(probe(result.mp4Path).video.duration) >= 1.0);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
