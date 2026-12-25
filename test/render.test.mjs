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
