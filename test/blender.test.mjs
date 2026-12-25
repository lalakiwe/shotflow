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

test("T6-7-1 / T6-7-2: Mode 1D caption cues come from the timeline, and render options are checked before Blender starts", async () => {
  const { blenderCaptionCues, renderBlenderProject } = await import("../engine/blender.mjs");
  const timeline = {
    beats: [
      {
        id: "01", narration: "A pocket scale appears. It wakes up quietly.", startSec: 0, endSec: 5, narrationStartSec: 0.2, narrationEndSec: 4.0,
        words: [
          ["A", 0.2, 0.3], ["pocket", 0.3, 0.7], ["scale", 0.7, 1.1], ["appears.", 1.1, 1.7],
          ["It", 2.4, 2.6], ["wakes", 2.6, 3.0], ["up", 3.0, 3.2], ["quietly.", 3.2, 4.0],
        ].map(([text, startSec, endSec]) => ({ text, startSec, endSec })),
      },
      { id: "02", narration: "", startSec: 5, endSec: 7, narrationStartSec: null, narrationEndSec: null, words: [] },
      { id: "03", narration: "Two lines here.", shotCaptions: ["第一行", "第二行比較長一點"], startSec: 7, endSec: 11, narrationStartSec: 7.2, narrationEndSec: 10.2, words: [] },
    ],
  };
  const cues = blenderCaptionCues(timeline);
  assert.deepEqual(cues.map((c) => c.text), ["A pocket scale appears.", "It wakes up quietly.", "第一行", "第二行比較長一點"]);
  assert.ok(Math.abs(cues[0].startSec - 0.2) < 0.01 && Math.abs(cues[1].startSec - 2.4) < 0.01, JSON.stringify(cues));
  assert.ok(cues[1].endSec <= 5 && cues[2].startSec >= 7.2 && cues[3].endSec <= 10.2 + 0.001, JSON.stringify(cues));
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].startSec >= cues[i - 1].endSec - 1e-6, "cues do not overlap");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-opts-"));
  try {
    const res = initBlenderProject(dir, { title: "Opts", noTts: true, beats: [{ id: "01", title: "A", narration: "x", durationSec: 2 }] });
    const script = fs.readFileSync(res.scriptPath, "utf8");
    for (const piece of ['"--samples"', '"--scale"', '"--stills"', "def add_text(", "def make_material(", "def beat_frames(", "def word_time(", "PLACEHOLDER"]) {
      assert.ok(script.includes(piece), `scene template lacks ${piece}`);
    }
    assert.ok(!/\.use_nodes = True\n(?!\s)/.test(script.replace(/if mat\.node_tree is None:\n\s+mat\.use_nodes = True/, "")), "materials are created through make_material()");
    execFileSync("python3", ["-m", "py_compile", res.scriptPath]);
    if (findBlenderBinary().found) {
      await assert.rejects(() => renderBlenderProject(dir, { samples: 1.5 }), /--samples must be a whole number/);
      await assert.rejects(() => renderBlenderProject(dir, { scale: 5 }), /--scale is a resolution percentage from 10 to 100/);
      // A script from before these options existed is recognised instead of failing inside Blender.
      fs.writeFileSync(res.scriptPath, "import bpy\n");
      await assert.rejects(() => renderBlenderProject(dir, { stills: "1" }), /older ShotFlow and does not read --samples, --scale or --stills/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T6-7-1 / T6-7-3: a Blender draft has burned-in captions, subtitles.srt, and its own cover and contact sheet", { skip: findBlenderBinary().found ? false : "Blender is not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-real-"));
  try {
    // Stand-in voice: 1.0 s of tone, 0.4 s pause, 1.2 s of tone.
    const venv = path.join(dir, "venv");
    const voices = path.join(dir, "voices");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(voices, { recursive: true });
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx"), "stand-in");
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx.json"), "{}");
    fs.writeFileSync(path.join(venv, "bin", "piper"), `#!/bin/bash
out=""
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; esac; shift; done
ffmpeg -y -v error -f lavfi -i "sine=frequency=220:duration=2.6" -af "volume='if(between(t,1.0,1.4),0,1)':eval=frame" -ar 22050 -ac 1 "$out"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: voices };
    const proj = path.join(dir, "proj");
    const spec = path.join(dir, "beats.json");
    fs.writeFileSync(spec, JSON.stringify({ title: "Scale", beats: [{ id: "01", title: "Appear", narration: "A pocket scale appears. It wakes up quietly." }] }));
    const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
    assert.equal(run("blender", "init", proj, "--from-spec", spec, "--size", "9:16").status, 0);

    const stills = run("blender", "render", proj, "--stills", "0.5,2");
    assert.equal(stills.status, 0, stills.stderr.slice(-400));
    assert.deepEqual(fs.readdirSync(path.join(proj, "out", "stills")).sort(), ["draft_000.50s.png", "draft_002.00s.png"]);
    assert.ok(!fs.existsSync(path.join(proj, "out", "draft.mp4")), "--stills renders no video");

    const draft = run("blender", "render", proj, "--draft", "--scale", "25");
    assert.equal(draft.status, 0, draft.stderr.slice(-400));
    const out = (f) => path.join(proj, "out", f);
    for (const f of ["draft.mp4", "draft_cover.png", "draft_sheet.jpg", "cover.png", "sheet.jpg", "subtitles.srt", "draft_qc.json"]) assert.ok(fs.existsSync(out(f)), `${f} is missing`);
    assert.match(fs.readFileSync(out("subtitles.srt"), "utf8"), /A pocket scale appears\.[\s\S]*It wakes up quietly\./);
    const size = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", out("draft.mp4")], { encoding: "utf8" }).trim();
    assert.equal(size, "270,480", "--scale 25 of 1080x1920");
    // White caption text in the lower band while the voice speaks (1 s in), none in the tail after it.
    const bright = (t) => {
      const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-ss", String(t), "-i", out("draft.mp4"), "-frames:v", "1", "-vf", "crop=iw:ih*0.12:0:ih*0.74,signalstats,metadata=print:key=lavfi.signalstats.YMAX:file=-", "-f", "null", "-"], { encoding: "utf8" });
      return Number(/YMAX=(\d+)/.exec(res.stdout)[1]);
    };
    assert.ok(bright(1.0) > 180, `caption band at 1.0 s peaks at ${bright(1.0)}`);
    assert.ok(JSON.parse(fs.readFileSync(out("draft_qc.json"), "utf8")).passed, "the draft passes check");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
