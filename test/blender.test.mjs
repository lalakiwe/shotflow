import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { findBlenderBinary, initBlenderProject } from "../engine/blender.mjs";
import { CLI } from "./helpers.mjs";

test("findBlenderBinary returns structured detection result", () => {
  const info = findBlenderBinary();
  assert.equal(typeof info.found, "boolean");
  assert.ok(["METAL", "CUDA", "CPU"].includes(info.gpuBackend));
});

test("initBlenderProject scaffolds Audio-First timeline, valid Python bpy script, and preview.html", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-"));
  try {
    const res = initBlenderProject(dir, {
      title: "Blender Unit Test",
      size: "9:16",
      fps: 30,
      noTts: true,
      beats: [
        { id: "01", title: "Hook", narration: "Opening beat.", durationSec: 2.0 },
        { id: "02", title: "Payoff", narration: "Closing beat.", durationSec: 2.5 },
      ],
    });

    assert.equal(res.beatCount, 2);
    assert.ok(fs.existsSync(res.timelinePath));
    assert.ok(fs.existsSync(res.scriptPath));
    assert.ok(fs.existsSync(res.previewHtmlPath));
    assert.ok(fs.existsSync(res.bgmPath));
    assert.ok(fs.existsSync(res.narrationMaster));

    const timeline = JSON.parse(fs.readFileSync(res.timelinePath, "utf8"));
    assert.equal(timeline.width, 1080);
    assert.equal(timeline.height, 1920);
    assert.equal(timeline.beats.length, 2);
    assert.equal(timeline.beats[0].startFrame, 1);
    assert.ok(timeline.beats[1].startFrame >= timeline.beats[0].endFrame);

    // Ensure generated Python script has valid syntax (no Blender install required)
    execFileSync("python3", ["-m", "py_compile", res.scriptPath]);

    const preview = fs.readFileSync(res.previewHtmlPath, "utf8");
    assert.match(preview, /out\/draft\.mp4/);
    assert.match(preview, /9:16 Safe Zone/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI --help lists blender and --triplets, and doctor prints blender status", () => {
  const cli = path.resolve(import.meta.dirname, "../bin/shotflow.mjs");
  const help = execFileSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  assert.match(help, /shotflow blender init/);
  assert.match(help, /shotflow blender render/);
  assert.match(help, /--triplets/);

  const doc = execFileSync(process.execPath, [cli, "doctor"], { encoding: "utf8" });
  assert.match(doc, /blender/);
});

test("T7D-7-1: running blender init again keeps an edited scene_builder.py; --force replaces it and leaves a backup", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-keep-"));
  const opts = { title: "Keep", size: "9:16", fps: 30, noTts: true, beats: [{ id: "01", title: "Hook", narration: "Opening beat.", durationSec: 2.0 }] };
  try {
    const first = initBlenderProject(dir, opts);
    assert.equal(first.scriptKept, false);
    const template = fs.readFileSync(first.scriptPath, "utf8");
    const edited = `${template}\n# my scene: a cup lands on the scale\n`;
    fs.writeFileSync(first.scriptPath, edited);

    // Second init (for example after changing the narration): timeline and audio are rebuilt, the scene is not.
    const again = initBlenderProject(dir, { ...opts, beats: [{ id: "01", title: "Hook", narration: "A longer opening beat.", durationSec: 3.0 }] });
    assert.equal(again.scriptKept, true);
    assert.equal(fs.readFileSync(first.scriptPath, "utf8"), edited, "the edited scene script survives");
    assert.ok(again.totalSec > first.totalSec, "the timeline was still updated");

    // An untouched template is simply rewritten.
    fs.writeFileSync(first.scriptPath, template);
    assert.equal(initBlenderProject(dir, opts).scriptKept, false);

    // --force: template restored, the edit saved next to it.
    fs.writeFileSync(first.scriptPath, edited);
    const forced = initBlenderProject(dir, { ...opts, force: true });
    assert.equal(forced.scriptKept, false);
    assert.equal(fs.readFileSync(first.scriptPath, "utf8"), template);
    assert.equal(fs.readFileSync(`${first.scriptPath}.bak`, "utf8"), edited);

    // The command line says what it kept.
    fs.writeFileSync(first.scriptPath, edited);
    const cli = spawnSync(process.execPath, [CLI, "blender", "init", dir, "--no-tts"], { encoding: "utf8" });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stderr, /Kept your edited scene_builder\.py.*--force/);
    assert.equal(fs.readFileSync(first.scriptPath, "utf8"), edited);
    assert.match(spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" }).stdout, /blender init <dir>.*\[--force\]/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
