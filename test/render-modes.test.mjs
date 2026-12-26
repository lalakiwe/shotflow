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
    // TR-8-13: a parallax render without --audio is silent on purpose, and the default check accepts it.
    const { checkVideo } = await import("../engine/check.mjs");
    const quiet = checkVideo(p.outMp4);
    assert.equal(quiet.passed, true, JSON.stringify(quiet.actionableIssues));
    assert.equal(quiet.actionableIssues.find((i) => i.code === "AUDIO_SILENT")?.severity, "info");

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
    // FU-6-6 / TR-6-5: the bed goes through the shared audio path (44.1 kHz, no leftover work files).
    assert.equal(audio.sample_rate, "44100");
    assert.deepEqual(fs.readdirSync(path.join(dir, "out")).filter((f) => f.startsWith(".")), [], "no temporary files are left in out/");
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

test("GN-7 / FU-6-3: Mode 1C captions wrap on word boundaries; the picture shows the title, not beat numbers or style names", async () => {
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

    // The heading above each beat is the video's title; tool vocabulary is not drawn into the frame.
    assert.match(page, /const VIDEO_TITLE = "";/, "no title given: no heading");
    assert.ok(!/fillText\(beat\.tag/.test(page), "beat numbers are not drawn");
    assert.ok(!/styleLabelFor|kit\.label, beat/.test(page), "style names are not drawn");
    assert.match(page, /wrapLines\(VIDEO_TITLE,/);
    buildMode1CStyleGalleryHtml(out, { defaultStyle: "riso", aspect: "9:16", title: 'Why "pour-over" tastes sweeter </script>', beats: [{ id: "01", title: "Slow spiral", subtitle: "x", start: 0, end: 2 }] });
    const titled = fs.readFileSync(out, "utf8");
    assert.ok(titled.includes('const VIDEO_TITLE = "Why \\"pour-over\\" tastes sweeter \\u003c/script>";') || /const VIDEO_TITLE = "Why \\"pour-over\\" tastes sweeter [^\n]*script/.test(titled), "the title is embedded safely");
    assert.ok(!titled.includes('sweeter </script>";'), "a title cannot close the script element");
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

test("TR-6-2 / FU-6-3: a Mode 1C beat change dissolves without a one-frame pop, and the title is in the picture", RENDER, async () => {
  const { exportMode1CVideo } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { execFileSync, spawnSync } = await import("node:child_process");
  const dir = tmpDir("c-beatchange");
  const beats = [
    { id: "01", title: "First beat", narration: "The first card has its own line of text.", durationSec: 2.4, motif: "wave" },
    { id: "02", title: "Second beat", narration: "The second card replaces it without a pop.", durationSec: 2.4, motif: "network" },
  ];
  // Mean luma change from each frame to the next, at 160 px wide.
  const frameSteps = (file) => {
    const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vf", "scale=160:-2,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"], { encoding: "utf8" });
    return [...res.stdout.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
  };
  const topBand = (file, out) => execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", "1.5", "-i", file, "-frames:v", "1", "-vf", "crop=iw:ih*0.08:0:ih*0.07,format=gray", "-f", "rawvideo", out]);
  try {
    const titled = await exportMode1CVideo(path.join(dir, "titled"), { title: "Kicker Title", beats, style: "riso", aspect: "9:16", noTts: true, fps: 24, chromePath: findChrome() });
    const steps = frameSteps(titled.finalMp4);
    // Beat 2 starts near frame 69 of 136. Around it the largest single-frame change used to be 2.3 (the card
    // vanishing in one frame) against 0.5 for normal motion; a dissolve stays close to normal motion.
    const around = steps.slice(60, 95);
    const normal = steps.slice(30, 60).reduce((a, b) => a + b, 0) / 30;
    assert.ok(Math.max(...around) < Math.max(1.2, normal * 2.2), `largest frame-to-frame change at the beat change is ${Math.max(...around)} (normal motion ${normal.toFixed(2)})`);

    const plain = await exportMode1CVideo(path.join(dir, "plain"), { beats, style: "riso", aspect: "9:16", noTts: true, fps: 24, chromePath: findChrome() });
    topBand(titled.finalMp4, path.join(dir, "titled.gray"));
    topBand(plain.finalMp4, path.join(dir, "plain.gray"));
    const a = fs.readFileSync(path.join(dir, "titled.gray"));
    const b = fs.readFileSync(path.join(dir, "plain.gray"));
    let darkerWithTitle = 0;
    for (let i = 0; i < a.length; i++) if (b[i] - a[i] > 40) darkerWithTitle++;
    assert.ok(darkerWithTitle > 150, `the title is drawn in the top band (${darkerWithTitle} pixels differ)`);
    const spread = (buf) => Math.max(...buf) - Math.min(...buf);
    assert.ok(spread(b) < 40, `without a title the top band is empty (luma spread ${spread(b)})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T2-7-1: Mode 1C renders 4:5 and refuses an aspect it does not know instead of silently using 9:16", RENDER, async () => {
  const { exportMode1CVideo, buildMode1CStyleGalleryHtml } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const dir = tmpDir("c-45");
  const beats = [{ id: "01", title: "One", narration: "x", durationSec: 1.2 }];
  try {
    const bad = runCli(["style-gallery", "--out", path.join(dir, "bad"), "--aspect", "2:1"]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /Unsupported --aspect '2:1'.*9:16, 4:5, 1:1, 16:9/);
    await assert.rejects(() => exportMode1CVideo(path.join(dir, "bad2"), { beats, aspect: "21:9", noTts: true, chromePath: findChrome() }), /Unsupported --aspect '21:9'/);

    const html = path.join(dir, "g.html");
    buildMode1CStyleGalleryHtml(html, { defaultStyle: "riso", aspect: "4:5", beats: [{ id: "01", title: "One", subtitle: "x", start: 0, end: 2 }] });
    const page = fs.readFileSync(html, "utf8");
    assert.match(page, /data-aspect="4:5"/, "the preview offers 4:5");
    assert.match(page, /"4:5":\s*\{ w: 720, h: 900 \}/);

    const draft = await exportMode1CVideo(path.join(dir, "draft"), { beats, style: "riso", aspect: "4:5", noTts: true, fps: 12, chromePath: findChrome() });
    assert.deepEqual([probe(draft.finalMp4).video.width, probe(draft.finalMp4).video.height], [720, 900]);
    const full = await exportMode1CVideo(path.join(dir, "full"), { beats, style: "riso", aspect: "4:5", res: "1080", noTts: true, fps: 12, chromePath: findChrome() });
    assert.deepEqual([probe(full.finalMp4).video.width, probe(full.finalMp4).video.height], [1080, 1350]);
    assert.match(runCli(["--help"]).stdout, /style-gallery .*--aspect 9:16\|4:5\|1:1\|16:9/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T6-7-1: captions are burned into a finished video on the exact frames of their cues", RENDER, async () => {
  const { burnCaptions, captionGeometry } = await import("../engine/captions.mjs");
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { findChrome } = await import("../engine/env.mjs");
  const { frameTimes, assertDeliveryProfile } = await import("./helpers.mjs");
  const dir = tmpDir("burn");
  try {
    const src = path.join(dir, "src.mp4");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x202830:s=640x360:r=30:d=4", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:seed=3,volume=0.2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-ar", "44100", "-shortest", src]);
    const out = path.join(dir, "out.mp4");
    const cues = [{ text: "First line of captions", startSec: 0.5, endSec: 1.5 }, { text: "第二行字幕，中文也可以。", startSec: 2.0, endSec: 3.0 }];
    const res = await burnCaptions(src, out, cues, { chromePath: findChrome() });
    assert.equal(res.frames, 120);
    assert.equal(frameTimes(out).length, 120, "no frame is added or dropped");

    // Brightest pixel of the caption band, per frame: white text only while a cue is active.
    const g = captionGeometry(640, 360, "bold");
    const bandTop = 360 - g.bottom - Math.round(g.fontPx * 2.2);
    const stats = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", out, "-vf", `crop=640:${Math.round(g.fontPx * 2.2)}:0:${bandTop},signalstats,metadata=print:key=lavfi.signalstats.YMAX:file=-`, "-f", "null", "-"], { encoding: "utf8" });
    const ymax = [...stats.stdout.matchAll(/YMAX=(\d+)/g)].map((m) => Number(m[1]));
    assert.equal(ymax.length, 120);
    const shown = ymax.map((v) => v > 180);
    const expected = ymax.map((_, f) => (f >= 15 && f <= 44) || (f >= 60 && f <= 89));
    assert.deepEqual(shown, expected, `caption frames: ${shown.map((b, f) => (b ? f : null)).filter((f) => f !== null).join(",")}`);

    const { video, audio } = probe(out);
    assert.deepEqual([video.pix_fmt, video.color_range, video.color_space], ["yuv420p", "tv", "bt709"]);
    assert.equal(audio.codec_name, "aac");
    // The background keeps its level: the overlay must not shift the picture's colours.
    const before = spawnSync("ffmpeg", ["-v", "error", "-ss", "3.5", "-i", src, "-frames:v", "1", "-vf", "crop=8:8:10:10,format=gray", "-f", "rawvideo", "-"]).stdout;
    const after = spawnSync("ffmpeg", ["-v", "error", "-ss", "3.5", "-i", out, "-frames:v", "1", "-vf", "crop=8:8:10:10,format=gray", "-f", "rawvideo", "-"]).stdout;
    assert.ok(Math.abs(before[0] - after[0]) <= 2, `background luma ${before[0]} -> ${after[0]}`);
    void assertDeliveryProfile;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T2-7-2: a Mode 1C scene file draws the beats, the style list can be limited, and the render checks the scene", RENDER, async () => {
  const { exportMode1CVideo, buildMode1CStyleGalleryHtml, MODE1C_MIN_ELEMENTS } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { chromium } = await import("playwright-core");
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("c-scene");
  const beats = [
    { id: "01", title: "Water temperature", narration: "Water at ninety two degrees pulls the sugars out first. The bitter notes come later.", durationSec: 2.4 },
    { id: "02", title: "Bloom", narration: "Let it bloom for thirty seconds.", durationSec: 2.0 },
  ];
  const frameHash = (file, t) => execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=96:-2,format=gray", "-f", "md5", "-"], { encoding: "utf8" }).trim();
  try {
    // 1. The starter scene: written once, never overwritten.
    const scene = path.join(dir, "scene.js");
    assert.equal(runCli(["style-gallery", "--new-scene", scene]).status, 0);
    assert.match(fs.readFileSync(scene, "utf8"), /SHOTFLOW_SCENE = \{\s+drawBeat\(ctx, s\)/);
    const again = runCli(["style-gallery", "--new-scene", scene]);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /already exists/);

    // 2. The page: scene and toolkit inlined, style list limited to the ones asked for, unknown styles refused.
    const html = path.join(dir, "page", "index.html");
    buildMode1CStyleGalleryHtml(html, { defaultStyle: "pencil-watercolour", styles: ["pencil-watercolour", "riso", "ink-line-wash", "folk-tale-storybook"], aspect: "4:5", scenePath: scene, title: "Pour-over", beats });
    assert.throws(() => buildMode1CStyleGalleryHtml(html, { styles: ["riso", "oil-on-velvet"], beats }), /Unknown style 'oil-on-velvet'/);
    // With a style list and no --style, the first listed style opens and only the listed ones are counted.
    const listed = runCli(["style-gallery", "--scene", scene, "--styles", "riso,mid-century-gouache", "--out", path.join(dir, "listed")]);
    assert.equal(listed.status, 0, listed.stderr);
    const listedInfo = JSON.parse(listed.stdout);
    assert.equal(listedInfo.defaultStyle, "riso");
    assert.equal(listedInfo.styleCount, 2);
    assert.match(fs.readFileSync(listedInfo.htmlPath, "utf8"), /const ALLOWED_STYLES = \["riso","mid-century-gouache"\];/);
    const browser = await chromium.launch({ headless: true, executablePath: findChrome() });
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      const errors = [];
      page.on("pageerror", (err) => errors.push(String(err.message)));
      await page.goto(`file://${html}?aspect=4:5`, { waitUntil: "load" });
      const seen = await page.evaluate(() => ({
        cards: [...document.querySelectorAll(".style-card")].map((el) => el.dataset.styleId).sort(),
        audit: window.sceneAudit(2.2),
        riso: window.setStyleKit("riso"),
      }));
      assert.deepEqual(errors, []);
      assert.deepEqual(seen.cards, ["folk-tale-storybook", "ink-line-wash", "pencil-watercolour", "riso"]);
      assert.ok(seen.audit.elements >= MODE1C_MIN_ELEMENTS, `the starter scene draws ${seen.audit.elements} elements`);
      assert.equal(seen.riso, true, "the scene also draws in another style");
    } finally {
      await browser.close();
    }

    // 3. Render with the scene: it is what the video shows, captions are timed lines, nothing to warn about.
    const withScene = await exportMode1CVideo(path.join(dir, "with"), { title: "Pour-over", beats, style: "pencil-watercolour", aspect: "4:5", scenePath: scene, noTts: true, fps: 12, chromePath: findChrome() });
    const plain = await exportMode1CVideo(path.join(dir, "plain"), { title: "Pour-over", beats, style: "pencil-watercolour", aspect: "4:5", noTts: true, fps: 12, chromePath: findChrome() });
    assert.deepEqual(withScene.warnings, []);
    assert.notEqual(frameHash(withScene.finalMp4, 2.0), frameHash(plain.finalMp4, 2.0), "the scene replaces the built-in motif");
    const pageBeats = JSON.parse(/const BEATS = (\[.*?\]);\n/s.exec(fs.readFileSync(withScene.htmlPath, "utf8"))[1]);
    assert.ok(pageBeats[0].captions.length >= 2, "the long narration is shown as several timed lines");
    assert.ok(pageBeats[0].captions.every((c, i, all) => i === 0 || c.start >= all[i - 1].start), JSON.stringify(pageBeats[0].captions));

    // 4. A thin scene with text outside the free area is reported; a broken scene names its file.
    const thin = path.join(dir, "thin.js");
    fs.writeFileSync(thin, 'SHOTFLOW_SCENE = { drawBeat(ctx, s) { s.rect(s.area.x, s.area.y, 60, 60, {}); s.text("Way too low on the frame", s.area.cx, s.H - 10, { size: 30 }); } };\n');
    const sparse = await exportMode1CVideo(path.join(dir, "thin"), { beats, style: "riso", aspect: "9:16", scenePath: thin, noTts: true, fps: 12, chromePath: findChrome() });
    assert.equal(sparse.warnings.filter((w) => /draws 2 elements; a beat needs at least 12/.test(w)).length, 2, JSON.stringify(sparse.warnings));
    assert.ok(sparse.warnings.some((w) => /beat 01: the text "Way too low on the frame" leaves the free area/.test(w)), JSON.stringify(sparse.warnings));
    const broken = path.join(dir, "broken.js");
    fs.writeFileSync(broken, "SHOTFLOW_SCENE = { drawBeat(ctx, s) { s.noSuchHelper(); } };\n");
    await assert.rejects(() => exportMode1CVideo(path.join(dir, "broken"), { beats, scenePath: broken, noTts: true, fps: 12, chromePath: findChrome() }), /Mode 1C page failed while drawing \(check .*broken\.js\): .*noSuchHelper/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T5-7-3: 'shotflow layers' splits one image into two real layers by default and says what extra layers are", { ...RENDER, skip: RENDER.skip || (process.platform !== "darwin" ? "Automatic Vision segmentation requires macOS" : false) }, async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("layers-default");
  try {
    const plate = path.join(dir, "plate.png");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0xd8c9a8:s=540x960", "-vf", "drawbox=x=170:y=380:w=200:h=300:color=0x7a2e1f:t=fill,drawbox=x=0:y=800:w=540:h=160:color=0x6b7a4a:t=fill", "-frames:v", "1", plate]);
    const layersOf = (out) => JSON.parse(fs.readFileSync(path.join(out, "layers.json"), "utf8")).scenes[0].layers.map((l) => l.role);
    const def = runCli(["layers", plate, "--out", path.join(dir, "def")]);
    assert.equal(def.status, 0, def.stderr);
    assert.deepEqual(layersOf(path.join(dir, "def")), ["background", "foreground"], "one image gives a filled background and a foreground");
    assert.doesNotMatch(def.stderr, /Note: --layers/);
    const five = runCli(["layers", plate, "--out", path.join(dir, "five"), "--layers", "5"]);
    assert.equal(five.status, 0, five.stderr);
    assert.equal(layersOf(path.join(dir, "five")).length, 5);
    assert.match(five.stderr, /Note: --layers 5 on a single image: only the foreground and the filled background are separate layers; the others are bands cut from the background and do not read as depth\. For more planes give each object its own image with --from-spec\./);
    const help = runCli(["--help"]).stdout;
    assert.match(help, /shotflow layers [^\n]*\[--layers 2\]/);
    assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "SKILL.md"), "utf8"), /shotflow layers <image-or-dir> --out <dir> \[--from-spec <spec\.json>\] \[--layers 2\]/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-8-2 / T5-7-4 / TR-7-4: behind a cut-out subject the background continues the picture next to it, not a pale smear, and verify.json measures it", RENDER, async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("layers-fill");
  try {
    // A grainy dark background with a pale subject. The subject's glow reaches 16 px past its mask, as the
    // fur and outline of a painted character do past an automatic mask (T5-9-1).
    const W = 1080, H = 1920;
    const plate = path.join(dir, "plate.png");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x4a5562:s=${W}x${H}`, "-vf", "noise=alls=45:all_seed=7,drawbox=x=324:y=744:w=432:h=632:color=0xf2e6d0:t=fill", "-frames:v", "1", plate]);
    fs.mkdirSync(path.join(dir, "masks"));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=${W}x${H}`, "-vf", "drawbox=x=340:y=760:w=400:h=600:color=white:t=fill", "-frames:v", "1", path.join(dir, "masks", "plate_mask.png")]);
    const out = path.join(dir, "out");
    const res = runCli(["layers", plate, "--out", out, "--mask-dir", path.join(dir, "masks")]);
    assert.equal(res.status, 0, res.stderr);
    const bgRel = JSON.parse(fs.readFileSync(path.join(out, "layers.json"), "utf8")).scenes[0].layers.find((l) => l.role === "background").src;
    const gray = execFileSync("ffmpeg", ["-v", "error", "-i", path.join(out, bgRel), "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 });
    assert.equal(gray.length, W * H);
    // Columns just outside the subject's left edge, and columns just inside it (what a camera move uncovers).
    const stats = (x0, x1) => {
      let sum = 0, steps = 0, n = 0;
      for (let y = 820; y < 1300; y++) for (let x = x0; x < x1; x++) { const v = gray[y * W + x]; sum += v; steps += Math.abs(gray[y * W + x + 1] - v); n++; }
      return { mean: sum / n, texture: steps / n };
    };
    const outside = stats(270, 310);
    const inside = stats(345, 375);
    assert.ok(outside.texture > 4, `the test picture has grain (${outside.texture.toFixed(1)})`);
    assert.ok(inside.texture > outside.texture * 0.6, `the fill keeps the grain of the background: ${inside.texture.toFixed(1)} inside against ${outside.texture.toFixed(1)} outside`);
    assert.ok(Math.abs(inside.mean - outside.mean) < 8, `the fill has the background's brightness, not the subject's glow: ${inside.mean.toFixed(0)} inside against ${outside.mean.toFixed(0)} outside`);
    // The glow itself (the 16 columns between the mask and the end of the glow) is not left behind in the
    // background, where it would stay as a ghost outline when the subject moves away.
    const glow = stats(324, 339);
    assert.ok(Math.abs(glow.mean - outside.mean) < 8, `the subject's glow is not left in the background: ${glow.mean.toFixed(0)} against ${outside.mean.toFixed(0)}`);
    const report = JSON.parse(fs.readFileSync(path.join(out, "verify.json"), "utf8"))[0];
    assert.ok(report.fill && report.fill.textureRatio > 0.6 && report.fill.lumaStep < 8, `verify.json reports the fill: ${JSON.stringify(report.fill)}`);
    assert.equal(report.passed, true, JSON.stringify(report.warnings));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TR-8-5 / FU-8-12 / T5-7-7: a parallax pan travels across the picture, and snow is visible and unlike dust", RENDER, async () => {
  const { buildLayersManifest, buildParallaxHtml } = await import("../engine/layers.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { chromium } = await import("playwright-core");
  const { execFileSync } = await import("node:child_process");
  const dir = tmpDir("pan-snow");
  const W = 1080, H = 1920;
  try {
    fs.mkdirSync(path.join(dir, "layers"), { recursive: true });
    // A dark background with one white vertical stripe in the middle: its position shows how far the pan went.
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x202830:s=${W}x${H}`, "-vf", `drawbox=x=${W / 2 - 10}:y=0:w=20:h=${H}:color=white:t=fill`, "-frames:v", "1", path.join(dir, "layers", "bg.png")]);
    const page = (camera, particles) => {
      const file = path.join(dir, `${camera}-${particles}.html`);
      fs.writeFileSync(file, buildParallaxHtml(buildLayersManifest(
        [{ id: "01", duration: 4, layers: [{ id: "bg", role: "background", src: "layers/bg.png", zDepth: 1, parallax: 0.2 }] }],
        { width: W, height: H, fps: 30, camera, particles, vignette: 0, grain: 0 }
      ), { inlineAssets: { "layers/bg.png": `data:image/png;base64,${fs.readFileSync(path.join(dir, "layers", "bg.png")).toString("base64")}` } }));
      return file;
    };
    const browser = await chromium.launch({ headless: true, executablePath: findChrome(), timeout: 30000 });
    try {
      const tab = await browser.newPage({ viewport: { width: 540, height: 960 } });
      const open = async (file) => {
        await tab.goto(`file://${file}?render=1`, { waitUntil: "load" });
        await tab.waitForFunction(() => window.__parallaxReady === true, null, { timeout: 20000 });
      };
      // Centre of the stripe on the middle row, as a share of the width.
      const stripeAt = (t) => tab.evaluate((time) => {
        window.renderAtTime(time);
        const c = document.querySelector("canvas");
        const row = c.getContext("2d").getImageData(0, Math.round(c.height / 2), c.width, 1).data;
        let sum = 0, n = 0;
        for (let x = 0; x < c.width; x++) if (row[x * 4] > 200) { sum += x; n++; }
        return n ? sum / n / c.width : null;
      }, t);
      await open(page("pan-right", "none"));
      const right = (await stripeAt(3.99)) - (await stripeAt(0));
      assert.ok(right > 0.05, `pan-right carries the background ${(right * 100).toFixed(1)}% of the width to the right (it was under 1%)`);
      await open(page("pan-left", "none"));
      const left = (await stripeAt(3.99)) - (await stripeAt(0));
      assert.ok(left < -0.05, `pan-left carries it ${(left * 100).toFixed(1)}%`);

      // Share of the frame that particles light up, away from the stripe.
      const lit = () => tab.evaluate(() => {
        window.renderAtTime(1.5);
        const c = document.querySelector("canvas");
        const d = c.getContext("2d").getImageData(0, 0, Math.round(c.width * 0.4), c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 3 * 0x30 + 90) n++;
        return n / (d.length / 4);
      });
      await open(page("dolly-in", "snow"));
      const snow = await lit();
      await open(page("dolly-in", "dust"));
      const dust = await lit();
      assert.ok(snow > 0.004, `snow covers ${(snow * 100).toFixed(2)}% of the frame (it was 0.05%: a few specks)`);
      assert.ok(snow > dust * 4, `snow (${(snow * 100).toFixed(2)}%) is clearly more than dust (${(dust * 100).toFixed(2)}%)`);
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T2-8-3: a held Mode 1C picture keeps moving (slow push-in), so a scene that follows the motion rules passes the freeze check", RENDER, async () => {
  const { exportMode1CVideo } = await import("../engine/preview.mjs");
  const { checkVideo } = await import("../engine/check.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const dir = tmpDir("c-freeze");
  try {
    // A title card with two small drifting dots: the "at least two things that keep moving" of the scene header.
    const scene = path.join(dir, "scene.js");
    fs.writeFileSync(scene, `SHOTFLOW_SCENE = { drawBeat(ctx, s) {
  s.rect(s.area.x + s.area.w * 0.1, s.area.cy - s.unit * 0.2, s.area.w * 0.8, s.unit * 0.4, { fill: s.pal.primary });
  s.text("How this video was made", s.area.cx, s.area.cy, { size: s.unit * 0.07 });
  for (let i = 0; i < 12; i++) { const [dx, dy] = s.drift(i + 1, 3); s.circle(s.area.x + (s.area.w * (i + 0.5)) / 12 + dx, s.area.y + s.area.h * 0.9 + dy, 4, { fill: s.pal.secondary }); }
} };
`);
    const beats = [{ id: "01", title: "", narration: "", durationSec: 6 }, { id: "02", title: "", narration: "", durationSec: 6 }];
    const res = await exportMode1CVideo(path.join(dir, "out"), { beats, style: "flat-vector", aspect: "16:9", scenePath: scene, noTts: true, fps: 24, chromePath: findChrome() });
    const report = checkVideo(res.finalMp4, { silentOk: true });
    assert.ok(!report.actionableIssues.some((i) => i.code === "FREEZE_FRAMES"), JSON.stringify(report.actionableIssues.map((i) => i.code)));
    // A scene can switch the camera move off.
    fs.writeFileSync(scene, fs.readFileSync(scene, "utf8").replace("SHOTFLOW_SCENE = {", "SHOTFLOW_SCENE = { camera: false,"));
    const still = await exportMode1CVideo(path.join(dir, "still"), { beats, style: "flat-vector", aspect: "16:9", scenePath: scene, noTts: true, fps: 24, chromePath: findChrome() });
    assert.ok(checkVideo(still.finalMp4, { silentOk: true }).actionableIssues.some((i) => i.code === "FREEZE_FRAMES"), "without the move the same scene is flagged, as before");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T2-8-4: in a custom scene the pencil-watercolour style draws graphite pencil lines, not the ink line of the other styles", RENDER, async () => {
  const { buildMode1CStyleGalleryHtml } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { chromium } = await import("playwright-core");
  const dir = tmpDir("c-pencil");
  try {
    const scene = path.join(dir, "scene.js");
    fs.writeFileSync(scene, `SHOTFLOW_SCENE = { camera: false, drawBeat(ctx, s) { s.stroke([[s.area.x + 40, s.area.cy], [s.area.x + s.area.w - 40, s.area.cy]], { width: 3 }); } };\n`);
    const html = path.join(dir, "index.html");
    buildMode1CStyleGalleryHtml(html, { styles: ["pencil-watercolour", "ink-line-wash"], aspect: "16:9", scenePath: scene, beats: [{ id: "01", title: "", narration: "", durationSec: 3 }] });
    const browser = await chromium.launch({ headless: true, executablePath: findChrome(), timeout: 30000 });
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      await page.goto(`file://${html}?render=1`, { waitUntil: "load" });
      const darkest = async (style) => page.evaluate((id) => {
        window.setStyleKit(id);
        window.renderAtTime(2.5);
        const c = document.querySelector("canvas");
        const g = c.getContext("2d");
        const y = Math.round(c.height * 0.5), band = g.getImageData(Math.round(c.width * 0.3), y - 60, Math.round(c.width * 0.4), 120).data;
        let min = 255;
        for (let i = 0; i < band.length; i += 4) min = Math.min(min, (band[i] + band[i + 1] + band[i + 2]) / 3);
        return Math.round(min);
      }, style);
      const pencil = await darkest("pencil-watercolour");
      const ink = await darkest("ink-line-wash");
      assert.ok(pencil >= ink + 25, `the pencil line is lighter (graphite) than the ink line: pencil ${pencil}, ink ${ink}`);
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TR-8-4 / FU-8-7 / REG-8-1: in a custom scene a pencil-watercolour fill is a watercolour wash (uneven pigment, darker wet edge), and flat-vector stays flat", RENDER, async () => {
  const { buildMode1CStyleGalleryHtml } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { chromium } = await import("playwright-core");
  const dir = tmpDir("c-wash");
  try {
    const scene = path.join(dir, "scene.js");
    fs.writeFileSync(scene, `SHOTFLOW_SCENE = { camera: false, drawBeat(ctx, s) {
  const r = { x: s.area.cx - s.area.w * 0.25, y: s.area.cy - s.area.h * 0.3, w: s.area.w * 0.5, h: s.area.h * 0.6 };
  window.__rect = { ...r, W: s.W };
  s.rect(r.x, r.y, r.w, r.h, { fill: "#3b82f6" });
} };
`);
    const html = path.join(dir, "index.html");
    buildMode1CStyleGalleryHtml(html, { styles: ["pencil-watercolour", "flat-vector"], aspect: "16:9", scenePath: scene, beats: [{ id: "01", title: "", narration: "", durationSec: 3 }] });
    const browser = await chromium.launch({ headless: true, executablePath: findChrome(), timeout: 30000 });
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      await page.goto(`file://${html}?render=1`, { waitUntil: "load" });
      // Inside the filled rectangle: how uneven the colour is, and how much darker a band along its
      // edges is than its middle.
      const look = async (style) => page.evaluate((id) => {
        window.setStyleKit(id);
        window.renderAtTime(2.5);
        const c = document.querySelector("canvas");
        const k = c.width / window.__rect.W;
        const r = { x: window.__rect.x * k, y: window.__rect.y * k, w: window.__rect.w * k, h: window.__rect.h * k };
        const g = c.getContext("2d");
        const lumas = (x, y, w, h) => {
          const d = g.getImageData(Math.round(x), Math.round(y), Math.round(w), Math.round(h)).data;
          const out = [];
          for (let i = 0; i < d.length; i += 4) out.push(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
          return out;
        };
        const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
        const inner = lumas(r.x + r.w * 0.15, r.y + r.h * 0.15, r.w * 0.7, r.h * 0.7);
        const m = mean(inner);
        const sd = Math.sqrt(mean(inner.map((v) => (v - m) ** 2)));
        // A thin band just inside each of the four sides (corners left out).
        const d0 = r.h * 0.03, d = r.h * 0.04;
        const edge = mean([
          ...lumas(r.x + d0, r.y + r.h * 0.2, d, r.h * 0.6),
          ...lumas(r.x + r.w - d0 - d, r.y + r.h * 0.2, d, r.h * 0.6),
          ...lumas(r.x + r.w * 0.2, r.y + d0, r.w * 0.6, d),
          ...lumas(r.x + r.w * 0.2, r.y + r.h - d0 - d, r.w * 0.6, d),
        ]);
        return { sd: Number(sd.toFixed(1)), edgeDarker: Number((m - edge).toFixed(1)) };
      }, style);
      const water = await look("pencil-watercolour");
      const flat = await look("flat-vector");
      assert.ok(water.sd >= 6, `the wash is uneven like pigment on paper (luma spread ${water.sd}; flat colour is under 3)`);
      assert.ok(water.edgeDarker >= 5, `pigment pools at the edge of the wash (edge ${water.edgeDarker} darker than the middle)`);
      assert.ok(flat.sd < 4 && Math.abs(flat.edgeDarker) < 4, `flat-vector keeps flat colour: ${JSON.stringify(flat)}`);
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TR-8-7 / FU-8-13 (Mode 1C): a scene whose beat shows nothing for its first second is reported", RENDER, async () => {
  const { exportMode1CVideo } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const dir = tmpDir("c-empty-open");
  try {
    const beats = [{ id: "01", title: "One", narration: "x", durationSec: 5 }, { id: "02", title: "Two", narration: "y", durationSec: 5 }];
    // Fourteen elements, but in beat 1 all of them wait three seconds; beat 2 starts at once.
    const scene = path.join(dir, "late.js");
    fs.writeFileSync(scene, `SHOTFLOW_SCENE = { drawBeat(ctx, s) {
  const go = s.index === 0 ? s.said("no such word", 3) : s.reveal(0, 1);
  for (let i = 0; i < 14; i++) { const [dx, dy] = s.drift(i, 3); s.circle(s.area.x + (s.area.w * (i + 0.5)) / 14 + dx, s.area.cy + dy, s.unit * 0.03, { fill: s.pal.primary, progress: go }); }
} };
`);
    const res = await exportMode1CVideo(path.join(dir, "out"), { beats, style: "riso", aspect: "16:9", scenePath: scene, noTts: true, fps: 12, chromePath: findChrome() });
    assert.deepEqual(res.warnings.filter((w) => /one second in/.test(w)), ["beat 01: one second in, the picture is still empty (0 elements). Bring the background and the main subject in from the start of the beat (s.reveal(0, n)) and keep s.said() for the details the voice names."]);
    assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "engine", "mode1c", "scene_template.js"), "utf8"), /something on screen within the first second of every beat/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T2-8-9: at a Mode 1C beat change the caption card shows one text, not the old and the new on top of each other", RENDER, async () => {
  const { buildMode1CStyleGalleryHtml } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { chromium } = await import("playwright-core");
  const dir = tmpDir("c-overlap");
  try {
    const scene = path.join(dir, "scene.js");
    fs.writeFileSync(scene, "SHOTFLOW_SCENE = { camera: false, drawBeat() {} };\n");
    const html = path.join(dir, "index.html");
    buildMode1CStyleGalleryHtml(html, { styles: ["flat-vector"], aspect: "16:9", scenePath: scene, title: "One title", beats: [
      { id: "01", title: "First heading", narration: "The first caption line is here.", durationSec: 4 },
      { id: "02", title: "Second heading", narration: "A different second line.", durationSec: 4 },
    ] });
    const browser = await chromium.launch({ headless: true, executablePath: findChrome(), timeout: 30000 });
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      await page.goto(`file://${html}?render=1`, { waitUntil: "load" });
      // Lower third of the frame (the caption card) at three moments of beat 2: mid-dissolve, just after, settled.
      const card = (t) => page.evaluate((time) => {
        window.renderAtTime(time);
        const c = document.querySelector("canvas");
        const d = c.getContext("2d").getImageData(0, Math.round(c.height * 0.62), c.width, Math.round(c.height * 0.38)).data;
        const gray = new Array(d.length / 4);
        for (let i = 0; i < gray.length; i++) gray[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
        return gray;
      }, t);
      const diff = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
      const settled = await card(4 + 2.0);
      const mid = await card(4 + 0.2);
      const before = await card(3.9);
      assert.ok(diff(before, settled) > 0.3, "the two beats have different caption cards (the comparison can see text)");
      assert.ok(diff(mid, settled) < 0.05, `mid-dissolve the card already shows only the new text (difference ${diff(mid, settled).toFixed(3)})`);
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-8-3 / TR-8-9: the Mode 1C caption line is as large as the other modes' captions", RENDER, async () => {
  const { buildMode1CStyleGalleryHtml, MODE1C_CAPTION } = await import("../engine/preview.mjs");
  const { findChrome } = await import("../engine/env.mjs");
  const { chromium } = await import("playwright-core");
  assert.ok(MODE1C_CAPTION.fontShare >= 0.045, "at least 4.5% of the short side (49 px on 1080; it was 3.2%, 35 px)");
  const dir = tmpDir("c-capsize");
  try {
    const scene = path.join(dir, "scene.js");
    fs.writeFileSync(scene, "SHOTFLOW_SCENE = { camera: false, drawBeat() {} };\n");
    const html = path.join(dir, "index.html");
    buildMode1CStyleGalleryHtml(html, { styles: ["flat-vector"], aspect: "9:16", scenePath: scene, beats: [{ id: "01", title: "", narration: "一行中文字幕在這裡", durationSec: 4, captions: [{ text: "一行中文字幕在這裡", start: 0 }] }] });
    const browser = await chromium.launch({ headless: true, executablePath: findChrome(), timeout: 30000 });
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      await page.goto(`file://${html}?render=1`, { waitUntil: "load" });
      // Height of the caption glyphs: rows of the lower part of the frame that contain dark text pixels.
      const seen = await page.evaluate(() => {
        window.renderAtTime(2);
        const c = document.querySelector("canvas");
        const y0 = Math.round(c.height * 0.6);
        const d = c.getContext("2d").getImageData(Math.round(c.width * 0.2), y0, Math.round(c.width * 0.6), c.height - y0).data;
        const w = Math.round(c.width * 0.6);
        const rows = [];
        for (let y = 0; y < (c.height - y0); y++) { let dark = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 90) dark++; } if (dark > 3) rows.push(y); }
        return { glyphRows: rows.length ? rows[rows.length - 1] - rows[0] + 1 : 0, short: Math.min(c.width, c.height) };
      });
      assert.ok(seen.glyphRows >= 0.04 * seen.short, `caption glyphs are ${seen.glyphRows} px on a ${seen.short} px wide frame`);
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
