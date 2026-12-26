import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { findBlenderBinary, initBlenderProject } from "../engine/blender.mjs";
import { CLI, findPythonBin } from "./helpers.mjs";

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
    execFileSync(findPythonBin(), ["-m", "py_compile", res.scriptPath]);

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
    execFileSync(findPythonBin(), ["-m", "py_compile", res.scriptPath]);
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

test("T6-7-1 / T6-7-3: a Blender draft has burned-in captions, subtitles.srt, and its own cover and contact sheet", { skip: !findBlenderBinary().found ? "Blender is not installed" : process.env.SHOTFLOW_TEST_BLENDER !== "1" ? "set SHOTFLOW_TEST_BLENDER=1 to run full Blender render tests" : false }, () => {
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
    const draftQc = JSON.parse(fs.readFileSync(out("draft_qc.json"), "utf8"));
    assert.ok(draftQc.passed, "the draft passes check");
    // TR-8-14: the check says the file is a draft.
    assert.equal(draftQc.actionableIssues.find((i) => i.code === "DRAFT_RENDER")?.severity, "warn", JSON.stringify(draftQc.actionableIssues));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TR-7-2: Mode 1D Chinese titles stay legible: add_text has a bold weight, and an outline offset on Chinese text is reported", { skip: findBlenderBinary().found ? false : "Blender is not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-glyph-"));
  // How much of the text's bounding box is background enclosed by strokes: the counters of 續 and 航.
  // Fattened outlines merge and leave only slivers. (Counting the enclosed regions does not work: fused
  // strokes leave more small ones.) Measured on this render: regular 0.027, bold 0.041, fused 0.007.
  const enclosedArea = (png) => {
    const W = 640, H = 360;
    const raw = execFileSync("ffmpeg", ["-v", "error", "-i", png, "-vf", `scale=${W}:${H}`, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 });
    const ink = (x, y) => raw[y * W + x] > 110;
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    assert.ok(x1 > x0 && y1 > y0, `no text found in ${png}`);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const seen = new Uint8Array(bw * bh);
    let enclosed = 0;
    for (let sy = 0; sy < bh; sy++) for (let sx = 0; sx < bw; sx++) {
      if (seen[sy * bw + sx] || ink(x0 + sx, y0 + sy)) continue;
      const stack = [[sx, sy]];
      seen[sy * bw + sx] = 1;
      let size = 0, edge = false;
      while (stack.length) {
        const [cx, cy] = stack.pop();
        size++;
        if (cx === 0 || cy === 0 || cx === bw - 1 || cy === bh - 1) edge = true;
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh || seen[ny * bw + nx] || ink(x0 + nx, y0 + ny)) continue;
          seen[ny * bw + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      if (!edge) enclosed += size;
    }
    return { enclosed: Number((enclosed / (bw * bh)).toFixed(4)), width: bw, height: bh };
  };
  try {
    initBlenderProject(dir, { size: "16:9", fps: 24, title: "Glyphs", noTts: true, offline: true, beats: [{ title: "One", narration: "One." }] });
    fs.writeFileSync(path.join(dir, "glyph_driver.py"), `
import bpy, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scene_builder as sb
out = sys.argv[sys.argv.index("--") + 1]

def shoot(name, make):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sb._font_cache.clear()
    scene = bpy.context.scene
    obj = make()
    bpy.context.view_layer.update()
    cam_data = bpy.data.cameras.new("cam"); cam_data.type = "ORTHO"; cam_data.ortho_scale = 2.6
    cam = bpy.data.objects.new("cam", cam_data); scene.collection.objects.link(cam)
    cam.location = (0.0, -10.0, 0.0); cam.rotation_euler = (math.radians(90), 0.0, 0.0); scene.camera = cam
    world = bpy.data.worlds.new("w"); world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0); scene.world = world
    scene.render.engine = "CYCLES"; scene.cycles.samples = 8; scene.cycles.use_denoising = False
    scene.render.resolution_x = 640; scene.render.resolution_y = 360; scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"; scene.render.filepath = os.path.join(out, name + ".png")
    bpy.ops.render.render(write_still=True)
    print("GLYPH %s font=%s height=%.4f offset=%.4f warnings=%r" % (name, obj.data.font.name, obj.dimensions.y, obj.data.offset, sb.text_warnings()))

def fattened():
    obj = sb.add_text("續航", location=(0.0, 0.0, 0.0), size=1.0)
    obj.data.offset = 0.012
    return obj

first = lambda paths: next((p for p in paths if os.path.exists(p)), None)
print("GLYPHENV separate_bold=%s" % (first(sb.FONT_CANDIDATES["bold"]) not in (None, first(sb.FONT_CANDIDATES["regular"]))))
shoot("regular", lambda: sb.add_text("續航", location=(0.0, 0.0, 0.0), size=1.0))
shoot("bold", lambda: sb.add_text("續航", location=(0.0, 0.0, 0.0), size=1.0, weight="bold"))
shoot("fattened", fattened)
# A machine without a bold Chinese font: bold text falls back to the regular font, still without an offset.
sb.FONT_CANDIDATES["bold"] = []
shoot("nobold", lambda: sb.add_text("續航", location=(0.0, 0.0, 0.0), size=1.0, weight="bold"))
`);
    const run = spawnSync(findBlenderBinary().path, ["--background", "--factory-startup", "--python", path.join(dir, "glyph_driver.py"), "--", dir], { encoding: "utf8", timeout: 240000 });
    const lines = Object.fromEntries([...(run.stdout || "").matchAll(/^GLYPH (\w+) font=(.*?) height=([\d.]+) offset=([\d.]+) warnings=(.*)$/gm)].map((m) => [m[1], { font: m[2], height: Number(m[3]), offset: Number(m[4]), warnings: m[5] }]));
    assert.deepEqual(Object.keys(lines), ["regular", "bold", "fattened", "nobold"], `${(run.stdout || "").slice(-900)}\n${(run.stderr || "").slice(-900)}`);
    const seen = Object.fromEntries(["regular", "bold", "fattened", "nobold"].map((name) => [name, enclosedArea(path.join(dir, `${name}.png`))]));
    const label = JSON.stringify({ lines, seen });
    // The helper never fattens outlines, in either weight, and both stay legible.
    assert.equal(lines.regular.offset, 0, label);
    assert.equal(lines.bold.offset, 0, label);
    assert.ok(seen.regular.enclosed >= 0.018 && seen.bold.enclosed >= 0.018, `the counters of 續航 are open: ${label}`);
    // The control: an outline offset closes them, and the measurement sees it.
    assert.ok(seen.fattened.enclosed <= 0.012, `the measurement detects fused strokes: ${label}`);
    // Bold is a heavier font drawn at the same height, so swapping weights does not change the layout.
    // (On a machine whose only Chinese font is one file, bold and regular are that same font.)
    const separateBold = /^GLYPHENV separate_bold=True$/m.test(run.stdout || "");
    if (separateBold) assert.notEqual(lines.bold.font, lines.regular.font, label);
    if (process.platform === "darwin") assert.ok(separateBold, "macOS ships a bold Chinese font the template knows about");
    assert.ok(Math.abs(lines.bold.height / lines.regular.height - 1) <= 0.08, `bold and regular have the same height: ${label}`);
    // Without a bold font the regular one is used, at the regular size, legible, and the log says so.
    assert.equal(lines.nobold.font, lines.regular.font, label);
    assert.equal(lines.nobold.offset, 0, label);
    assert.ok(Math.abs(lines.nobold.height - lines.regular.height) < 0.001 && seen.nobold.enclosed >= 0.018, label);
    assert.match(run.stdout, /\[shotflow\] note: no bold font with Chinese glyphs was found; bold text uses the regular font\./);
    assert.equal(lines.nobold.warnings, "[]", label);
    // Only the fattened Chinese text is reported.
    assert.equal(lines.regular.warnings, "[]", label);
    assert.equal(lines.bold.warnings, "[]", label);
    assert.match(lines.fattened.warnings, /outline offset 0\.012 .*續航.*weight="bold"/, label);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TR-7-2: 'shotflow blender render' reports Chinese text with an outline offset, and only for the render that has it", { skip: findBlenderBinary().found ? false : "Blender is not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-warn-"));
  const script = path.join(dir, "scene_builder.py");
  const render = () => {
    const run = spawnSync(process.execPath, [CLI, "blender", "render", dir, "--draft", "--stills", "0.5"], { encoding: "utf8", timeout: 240000 });
    assert.equal(run.status, 0, (run.stderr || "").slice(-1200));
    const result = JSON.parse(run.stdout.slice(run.stdout.lastIndexOf("\n{") + 1));
    const report = JSON.parse(fs.readFileSync(path.join(dir, "out", "draft_scene_warnings.json"), "utf8"));
    return { warned: (run.stderr || "").split("\n").filter((line) => line.startsWith("[warn] ")), result, report };
  };
  try {
    initBlenderProject(dir, { size: "9:16", fps: 24, title: "Brew Buddy", noTts: true, offline: true, beats: [{ title: "One", narration: "One." }] });
    const clean = fs.readFileSync(script, "utf8");
    const anchor = "    setup_camera_rig(scene, markers)\n";
    assert.equal(clean.split(anchor).length, 2, "the scaffold builds the scene in main() as this test expects");

    // The scaffold as written: nothing to report.
    const first = render();
    assert.deepEqual([first.warned, first.result.sceneWarnings, first.report], [[], [], []]);
    assert.equal(first.result.stills.length, 1);

    // A hero tagline thickened with the curve offset, as an author might do for a heavier look.
    fs.writeFileSync(script, clean.replace(anchor, `${anchor}    tagline = add_text("30 天續航", location=(0.0, 0.0, 3.2), size=0.4, name="Tagline")\n    tagline.data.offset = 0.012\n`));
    const fat = render();
    assert.equal(fat.warned.length, 1, JSON.stringify(fat.warned));
    assert.match(fat.warned[0], /^\[warn\] text object "Tagline" has an outline offset 0\.012 on Chinese, Japanese or Korean text \("30 天續航"\): dense characters fill in\. Set offset to 0 and use add_text\(\.\.\., weight="bold"\) for a heavier title\.$/);
    assert.deepEqual(fat.result.sceneWarnings, fat.report);
    assert.equal(fat.report.length, 1);

    // The bold weight instead: the report is empty again, so an earlier render's finding is not repeated.
    fs.writeFileSync(script, clean.replace(anchor, `${anchor}    add_text("30 天續航", location=(0.0, 0.0, 3.2), size=0.4, name="Tagline", weight="bold")\n`));
    const bold = render();
    assert.deepEqual([bold.warned, bold.result.sceneWarnings, bold.report], [[], [], []]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-7-4 / TR-7-6: a Mode 1D final keeps render data between frames, denoises on the render device, reports its settings, and warns when it is smaller than the project", { skip: !findBlenderBinary().found ? "Blender is not installed" : process.env.SHOTFLOW_TEST_BLENDER !== "1" ? "set SHOTFLOW_TEST_BLENDER=1 to run full Blender render tests" : false }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-final-"));
  const render = (...flags) => {
    const run = spawnSync(process.execPath, [CLI, "blender", "render", dir, ...flags], { encoding: "utf8", timeout: 400000 });
    assert.equal(run.status, 0, (run.stderr || "").slice(-1200));
    return { run, result: JSON.parse(run.stdout.slice(run.stdout.lastIndexOf("\n{") + 1)), warned: (run.stderr || "").split("\n").filter((line) => line.startsWith("[warn] ")) };
  };
  try {
    initBlenderProject(dir, { size: "16:9", fps: 12, title: "Final", noTts: true, offline: true, beats: [{ title: "One", narration: "One.", durationSec: 2 }] });

    // Full-size final stills: the settings are reported, nothing to warn about, and the scene still moves.
    const full = render("--final", "--stills", "0.2,1.6");
    const s = full.result.renderSettings;
    assert.deepEqual([s.mode, s.engine, s.width, s.height, s.percentage, s.samples], ["final", "CYCLES", 1920, 1080, 100, 48], JSON.stringify(s));
    assert.equal(s.persistentData, true, "render data is kept between frames");
    assert.equal(s.denoiseOnGpu, s.device === "GPU", "the denoiser runs on the GPU whenever the render does");
    assert.match(full.run.stdout, /\[shotflow\] final render settings: \{"mode": "final"/);
    if (s.device === "CPU") assert.match(full.run.stdout, /Cycles found no GPU device/);
    assert.deepEqual([full.warned, full.result.renderWarnings], [[], []]);
    assert.equal(full.result.stills.length, 2);
    const hash = (file) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "scale=96:54,format=gray", "-f", "md5", "-"], { encoding: "utf8" }).trim();
    assert.notEqual(hash(full.result.stills[0]), hash(full.result.stills[1]), "frames at different times differ with render data kept");

    // A reduced final is reported, in the stills and in the video.
    const small = render("--final", "--stills", "0.2", "--scale", "50");
    assert.equal(small.warned.length, 1, JSON.stringify(small.warned));
    assert.match(small.warned[0], /^\[warn\] the final is 960x540 \(50%\), smaller than the 1920x1080 this project asks for in timeline\.json\. Render at full size; if that cannot be done in the time available, tell the user and get their agreement before delivering a smaller video\.$/);
    assert.deepEqual(small.result.renderWarnings.length, 1);
    const video = render("--final", "--scale", "25", "--samples", "4");
    assert.equal(video.result.renderSettings.width, 480);
    assert.match(video.warned.join("\n"), /the final is 480x270 \(25%\)/);
    const size = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", video.result.videoPath], { encoding: "utf8" }).trim();
    assert.equal(size, "480,270", "the warning describes the file that was written");

    // A draft is half size by design: no warning.
    const draft = render("--draft", "--stills", "0.2");
    assert.deepEqual([draft.warned, draft.result.renderWarnings], [[], []]);
    assert.equal(draft.result.renderSettings.percentage, 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T14-8-1: 'blender render --final --eevee' gives a full-size, full-frame-rate final when Cycles does not fit the time", { skip: !findBlenderBinary().found ? "Blender is not installed" : process.env.SHOTFLOW_TEST_BLENDER !== "1" ? "set SHOTFLOW_TEST_BLENDER=1 to run full Blender render tests" : false }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-blender-eevee-"));
  try {
    initBlenderProject(dir, { size: "16:9", fps: 30, title: "Fast final", noTts: true, offline: true, beats: [{ title: "One", narration: "One.", durationSec: 1 }] });
    const run = spawnSync(process.execPath, [CLI, "blender", "render", dir, "--final", "--eevee"], { encoding: "utf8", timeout: 400000 });
    assert.equal(run.status, 0, (run.stderr || "").slice(-1200));
    const result = JSON.parse(run.stdout.slice(run.stdout.lastIndexOf("\n{") + 1));
    const s = result.renderSettings;
    assert.match(s.engine, /EEVEE/);
    assert.deepEqual([s.mode, s.width, s.height, s.percentage, s.fps], ["final", 1920, 1080, 100, 30], JSON.stringify(s));
    assert.deepEqual(result.renderWarnings, [], "full size, so nothing to warn about");
    const probe = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "csv=p=0", result.videoPath], { encoding: "utf8" }).trim();
    assert.equal(probe, "1920,1080,30/1");
    assert.match(path.basename(result.videoPath), /^final\.mp4$/);
    // The help and the skill name the option and say what it trades.
    const help = execFileSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
    assert.match(help, /shotflow blender render [^\n]*\[--eevee\]/);
    const skill = fs.readFileSync(path.join(import.meta.dirname, "..", "SKILL.md"), "utf8");
    const final = skill.slice(skill.indexOf("  5. **Final.**"), skill.indexOf("  6. **QC.**"));
    assert.match(final, /--final --eevee/);
    assert.match(final, /full size and full frame rate/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
