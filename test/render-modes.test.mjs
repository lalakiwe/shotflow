// Render-path tests for Mode 1C, parallax and site recording (split from render.test.mjs so files run in parallel).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { canRender, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

const RENDER = canRender() ? {} : { skip: "Chrome/Chromium or playwright-core not available" };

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

test("GN-7: Mode 1C captions wrap on word boundaries and English videos show the Latin style name", async () => {
  const { buildMode1CStyleGalleryHtml } = await import("../engine/preview.mjs");
  const dir = tmpDir("wrap");
  try {
    const out = path.join(dir, "index.html");
    buildMode1CStyleGalleryHtml(out, { defaultStyle: "riso", aspect: "9:16", beats: [{ id: "01", title: "Slow spiral", subtitle: "x", start: 0, end: 2 }] });
    const page = fs.readFileSync(out, "utf8");
    const src = (name) => {
      const start = page.indexOf(`  function ${name}(`);
      assert.ok(start >= 0, `${name} not found in generated HTML`);
      const end = page.indexOf("\n  }\n", start) + 4;
      return page.slice(start, end);
    };
    // Fake canvas context: every character is 10 px wide.
    const ctx = { save() {}, restore() {}, font: "", measureText: (t) => ({ width: Array.from(t).length * 10 }) };
    const wrapLines = new Function("ctx", `${src("wrapLines")}; return wrapLines;`)(ctx);
    const text = "Pour in a slow spiral and stop at two hundred and fifty grams.";
    const lines = wrapLines(text, 200, "12px x");
    assert.equal(lines.join(" "), text, `lines: ${JSON.stringify(lines)}`);
    assert.ok(lines.every((l) => l.length <= 20), "no line exceeds the width");
    const zh = wrapLines("自動依旁白長度切分段落，確保畫面與聲音零重疊。", 100, "12px x");
    assert.ok(zh.length >= 2 && zh.every((l) => Array.from(l).length <= 11), `zh lines: ${JSON.stringify(zh)}`);
    assert.deepEqual(wrapLines("Supercalifragilisticexpialidocious", 100, "x").join(""), "Supercalifragilisticexpialidocious");

    const styleLabelFor = new Function(`${src("styleLabelFor")}; return styleLabelFor;`)();
    assert.equal(styleLabelFor("孔版印刷 (Risograph)", { title: "Slow spiral", subtitle: "Pour slowly." }), "Risograph");
    assert.equal(styleLabelFor("孔版印刷 (Risograph)", { title: "慢慢注水", subtitle: "" }), "孔版印刷 (Risograph)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TS-1 / RL-7: capture reads a page's title, headings and colors and writes the screenshot", RENDER, async () => {
  const { captureSite } = await import("../engine/capture.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { pathToFileURL } = await import("node:url");
  const dir = tmpDir("capture");
  try {
    const page = path.join(dir, "site.html");
    fs.writeFileSync(page, `<html><head><title>Acme Notes</title><meta name="description" content="Notes that sync."></head>
      <body style="background:rgb(10, 20, 30);color:rgb(240, 240, 240);font-family:Georgia"><h1>Write once</h1><h2>Sync everywhere</h2></body></html>`);
    const res = await captureSite(pathToFileURL(page).href, path.join(dir, "assets"), { chromePath: findChrome() });
    assert.equal(res.title, "Acme Notes");
    assert.equal(res.description, "Notes that sync.");
    assert.deepEqual(res.headings, ["Write once", "Sync everywhere"]);
    assert.equal(res.backgroundColor, "rgb(10, 20, 30)");
    const shot = probe(res.screenshotPath).video;
    assert.deepEqual([shot.width, shot.height], [2880, 1800], "1440x900 viewport at 2x");
    assert.ok(fs.existsSync(path.join(dir, "assets", "brand.json")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-6: Mode 1C audio and video end together, with a keyframe every second", RENDER, async () => {
  const { exportMode1CVideo } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { keyframeTimes } = await import("./helpers.mjs");
  const dir = tmpDir("c-sync");
  try {
    // 2.2 s + 0.45 s tail -> 2.65 s -> 32 frames at 12 fps (2.667 s): the audio must be padded to the picture.
    const c = await exportMode1CVideo(dir, { beats: [{ id: "01", title: "One", narration: "x", durationSec: 2.2 }], style: "riso", aspect: "1:1", noTts: true, fps: 12, chromePath: findChrome() });
    const { video, audio } = probe(c.finalMp4);
    const delta = Number(audio.start_time) + Number(audio.duration) - (Number(video.start_time) + Number(video.duration));
    assert.ok(Math.abs(delta) < 0.005, `audio ends ${(delta * 1000).toFixed(1)} ms from video end`);
    const keys = keyframeTimes(c.finalMp4);
    for (let i = 1; i < keys.length; i++) assert.ok(keys[i] - keys[i - 1] <= 1.05, `keyframe gap ${(keys[i] - keys[i - 1]).toFixed(2)} s`);
    assert.ok(keys.length >= 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-11: the mux length guard does not leave audio longer than the picture", RENDER, async () => {
  const { muxDuration } = await import("../engine/encode.mjs");
  // Enough slack to survive six-decimal rounding of n/fps, far less than a millisecond.
  for (const [frames, fps] of [[715, 30], [382, 24], [480, 60], [10, 30], [1001, 24000 / 1001]]) {
    const exact = frames / fps;
    const t = Number(muxDuration(exact));
    assert.ok(t >= exact, `-t ${t} must not cut into the last frame (${exact})`);
    assert.ok(t - exact < 0.0001, `-t ${t} leaves ${(t - exact) * 1000} ms of extra audio`);
  }
  const { buildLayersManifest, renderParallaxProject } = await import("../engine/layers.mjs");
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("exactend");
  try {
    fs.mkdirSync(path.join(dir, "layers"), { recursive: true });
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=180x320", "-frames:v", "1", path.join(dir, "layers", "bg.png")]);
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=3:seed=2", "-af", "volume=0.2", path.join(dir, "bed.wav")]);
    fs.writeFileSync(path.join(dir, "layers.json"), JSON.stringify(buildLayersManifest(
      [{ id: "01", duration: 1.0, layers: [{ id: "bg", role: "background", src: "layers/bg.png", zDepth: 1, parallax: 0.2 }] }],
      { width: 180, height: 320, fps: 60, depthIntensity: "low", camera: "dolly-in", particles: "none" }
    )));
    const res = await renderParallaxProject(dir, { audio: path.join(dir, "bed.wav"), quiet: true });
    const { video, audio } = probe(res.outMp4);
    const delta = Number(audio.start_time) + Number(audio.duration) - (Number(video.start_time) + Number(video.duration));
    assert.ok(Math.abs(delta) < 0.0005, `audio ends ${(delta * 1000).toFixed(2)} ms from video end`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP-13: Mode 1C renders natively at 1080p with --res 1080 and keeps 720p as the documented default", RENDER, async () => {
  const { exportMode1CVideo } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("res");
  try {
    const beats = [{ id: "01", title: "Sharp edges", narration: "Fine lines and small text show the pixel density.", durationSec: 0.4 }];
    const common = { beats, style: "riso", aspect: "9:16", noTts: true, fps: 6, chromePath: findChrome() };
    const lo = await exportMode1CVideo(path.join(dir, "lo"), common);
    const hi = await exportMode1CVideo(path.join(dir, "hi"), { ...common, res: "1080" });
    assert.deepEqual([probe(lo.finalMp4).video.width, probe(lo.finalMp4).video.height], [720, 1280]);
    assert.deepEqual([probe(hi.finalMp4).video.width, probe(hi.finalMp4).video.height], [1080, 1920]);
    assert.equal(Number(probe(hi.finalMp4).video.nb_frames), Number(probe(lo.finalMp4).video.nb_frames));

    // Same picture, more detail: downscaled, the 1080p cover matches the 720p cover (layout unchanged)...
    const gray = (file, w, h) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `scale=${w}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-"]);
    const a = gray(lo.coverPath, 180, 320);
    const b = gray(hi.coverPath, 180, 320);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    assert.ok(diff / a.length < 3, `covers differ by ${(diff / a.length).toFixed(2)} gray levels on average`);
    // ...and it is drawn at 1080p, not upscaled. Detail that only exists at 1080p is lost by a
    // 1080 -> 720 -> 1080 round trip; an upscaled 720p frame loses almost nothing in the same round trip.
    const roundTripLoss = (file, pre) => {
      const out = execFileSync("ffmpeg", [
        "-v", "error", "-ss", "1.2", "-i", file, "-frames:v", "1",
        "-filter_complex", `[0]${pre}split[a][b];[b]scale=720:1280:flags=area,scale=1080:1920:flags=bicubic[c];[a][c]blend=all_mode=difference,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`,
        "-f", "null", "-",
      ], { encoding: "utf8" });
      return Number(out.match(/YAVG=([\d.]+)/)[1]);
    };
    const native = roundTripLoss(hi.finalMp4, "");
    const upscaled = roundTripLoss(lo.finalMp4, "scale=1080:1920:flags=bicubic,");
    assert.ok(native > upscaled * 1.3, `round-trip detail loss: native ${native} vs upscaled ${upscaled}`);
    await assert.rejects(() => exportMode1CVideo(path.join(dir, "bad"), { ...common, res: "4k" }), /Unsupported --res/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-12: --offline also keeps Mode 1C and Blender scaffolds on local voices", { skip: process.platform !== "darwin" ? "needs macOS say as the local voice" : false }, async () => {
  const dir = tmpDir("offline-modes");
  try {
    const venv = path.join(dir, "venv");
    const marker = path.join(dir, "edge-tts-was-called");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.writeFileSync(path.join(venv, "bin", "edge-tts"), `#!/bin/bash\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv };
    const spec = path.join(dir, "story.json");
    fs.writeFileSync(spec, JSON.stringify([{ id: "01", title: "Local", narration: "This line must be spoken by a local voice." }]));

    let res = runCli(["blender", "init", path.join(dir, "b"), "--from-spec", spec, "--offline"], { env });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.existsSync(marker), false, "blender init --offline must not start the online TTS engine");
    assert.match(JSON.parse(fs.readFileSync(path.join(dir, "b", "timeline.json"), "utf8")).beats[0].ttsEngine, /^macos-say/);

    if (canRender()) {
      res = runCli(["style-gallery", "--render", "--from-spec", spec, "--aspect", "1:1", "--fps", "6", "--out", path.join(dir, "c"), "--offline"], { env });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(fs.existsSync(marker), false, "style-gallery --render --offline must not start the online TTS engine");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
