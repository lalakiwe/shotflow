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
