import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { POSIX_SKIP } from "./helpers.mjs";
import { FORMATS, LOOKS, SIZES, createStarterProject } from "../engine/presets.mjs";
import { buildSrt, estimateWordTimings, findTriggerTime, parseVttCues, enforceCharacterBudget } from "../engine/tts.mjs";
import { createAdaptiveStage } from "../engine/layout.mjs";
import { exportRemotionProject, exportHyperFramesManifest } from "../engine/backends.mjs";
import { runCatalogBatch } from "../engine/variation.mjs";
import { closedFormSpring, SHAPE_MORPH_TRANSITIONS, renderShapeMorph } from "../engine/motion.mjs";
import { extractStyleFromReference } from "../engine/photo_recreate.mjs";
import { buildMode1CStyleGalleryHtml, generateLookPreviews, generateStoryboardSheet } from "../engine/preview.mjs";
import { checkVideo, measureLufs, measureDuckingDb, checkTextOverArt } from "../engine/check.mjs";
import { SELF_REFERENTIAL_HUDS, VISUAL_GAGS, auditCatalogFacts } from "../engine/variation.mjs";
import { generatePhotoRecreateHtml } from "../engine/photo_recreate.mjs";
import { buildSceneHtml } from "../engine/renderer.mjs";
import { loadCachedFontCss, loadLucideIcon, renderKatex } from "../engine/assets.mjs";
import { STYLE_KITS, getStyleKit, createRNG } from "../engine/styles/index.mjs";
import { MUSIC_STYLES, SFX_PACKS, ACOUSTIC_INSTRUMENTS, writeMusicWav, auditMusicCraft } from "../engine/music.mjs";
import { detectBeats } from "../engine/beats.mjs";
import { createVariationPlan, wcagContrastRatio } from "../engine/variation.mjs";
import { organicBlob, constructionArc, watercolorMultiWash, variableInkPath, drawRiggedCharacter, drawOrganicShape, applyMediumPostProcess } from "../engine/styles/organic.mjs";
import { STYLES_3D, build3DStyleProfile, computeHybridStyleUniforms, desaturateHex, spring3D, computeBeatCameraPose } from "../engine/styles/scene3d.mjs";

test("createStarterProject scaffolds video.json and scenes.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-test-"));
  try {
    const res = createStarterProject(dir, { format: "product-launch", look: "midnight", size: "16:9", lang: "zh-TW", title: "DemoApp" });
    assert.equal(res.dir, dir);
    const video = JSON.parse(fs.readFileSync(path.join(dir, "video.json"), "utf8"));
    const scenes = JSON.parse(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"));
    assert.equal(video.title, "DemoApp");
    assert.equal(video.voice, "zh-TW-HsiaoChenNeural");
    assert.ok(scenes.length >= 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("VTT cue parsing, trigger word matching, and SRT export", () => {
  const sampleVtt = `WEBVTT\n\n00:00:00.200 --> 00:00:01.000\nRun a single command\n\n00:00:01.100 --> 00:00:02.400\nand render your MP4\n`;
  const cues = parseVttCues(sampleVtt);
  assert.equal(cues.length, 2);
  assert.equal(findTriggerTime("MP4", cues, "Run a single command and render your MP4", 3.0), 1.1);

  const est = estimateWordTimings("hello world test", 3.0);
  assert.equal(est.length, 3);
  assert.ok(est[1].startSec > est[0].startSec);

  const srt = buildSrt([{ scene: { narration: "Hello world." }, durationSec: 2.5 }]);
  assert.match(srt, /00:00:00,100 --> 00:00:02,250/);
});

test("runtime asset loaders degrade gracefully when npm packages are not yet installed", async () => {
  const icon = loadLucideIcon("rocket");
  assert.equal(typeof icon, "string");
  const math = await renderKatex("E = mc^2");
  assert.match(math.html, /mc\^2|katex/);
  const fonts = loadCachedFontCss(["Inter"]);
  assert.match(fonts.headLinks, /fonts\.googleapis\.com/);
});

test("buildSceneHtml renders all layouts with formula, sketch, and transparent flags", async () => {
  const cues = estimateWordTimings("synced local quality platform", 6.0);
  for (const layout of ["hero", "code", "bento", "feature", "cta"]) {
    const html = await buildSceneHtml(
      {
        id: `s_${layout}`,
        layout,
        icon: "rocket",
        headline: "Headline",
        subheadline: "Sub",
        badge: "NEW",
        formula: layout === "hero" ? "a^2 + b^2 = c^2" : undefined,
        sketch: layout === "bento",
        codeLines: [{ text: "shotflow render .", triggerWord: "local" }],
        cards: [{ title: "A", body: "B", icon: "zap", triggerWord: "synced" }],
        bullets: [{ text: "Bullet 1", icon: "check", triggerWord: "quality" }],
        ctaPill: "Try Now",
        narration: "synced local quality platform",
      },
      LOOKS.midnight,
      SIZES["16:9"],
      2.5,
      6.0,
      cues,
      process.cwd(),
      { transparent: layout === "cta" }
    );
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /Headline/);
    if (layout === "cta") assert.match(html, /background:\s*transparent/);
  }
});

test("CLI --help exposes record, gif/mov, transparent, and doctor runs cleanly", () => {
  const cli = path.resolve(import.meta.dirname, "../bin/shotflow.mjs");
  const helpOut = execFileSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  assert.match(helpOut, /shotflow record/);
  assert.match(helpOut, /--transparent/);
  const docOut = execFileSync(process.execPath, [cli, "doctor"], { encoding: "utf8" });
  assert.match(docOut, /ShotFlow Engine Doctor/);
  assert.ok(Object.keys(FORMATS).length >= 3);
});

test("Mode 1C procedural style kits implement all 35 styles with deterministic RNG", () => {
  const keys = Object.keys(STYLE_KITS);
  assert.equal(keys.length, 35);
  for (const key of keys) {
    const kit = getStyleKit(key);
    assert.equal(kit.id, key);
    assert.equal(typeof kit.label, "string");
    assert.ok(Array.isArray(kit.mediumOrder) && kit.mediumOrder.length >= 3);
    assert.equal(typeof kit.drawBackground, "function");
  }
  const rng = createRNG(42);
  assert.equal(rng(), createRNG(42)());
});

test("Procedural music synthesizer, beat detector, variation planner, and organic primitives work", () => {
  assert.ok(Object.keys(MUSIC_STYLES).length >= 10);
  assert.ok(Object.keys(SFX_PACKS).length >= 5);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-music-"));
  try {
    const wavPath = path.join(dir, "bgm.wav");
    const res = writeMusicWav(wavPath, { style: "lofi", sfxPack: "organico", durationSec: 4, seed: 99, cutTimes: [1.0, 2.5] });
    assert.ok(res.bytes > 44);
    assert.equal(fs.readFileSync(wavPath).subarray(0, 4).toString("ascii"), "RIFF");

    const beats = detectBeats(wavPath, { count: 3, minGapSec: 0.6 });
    assert.ok(beats.durationSec >= 3.9);
    assert.ok(beats.beats.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const plans = createVariationPlan([{ title: "A" }, { title: "B" }], { seed: 2026 });
  assert.equal(plans.length, 2);
  assert.ok(plans[0].theme.wcagPass);
  assert.ok(wcagContrastRatio("#FFFFFF", "#000000") >= 20);

  const calmPlans = createVariationPlan([{ title: "Sensitive" }], { sensitiveCategory: true });
  assert.equal(calmPlans[0].transition, "crossfade");
  assert.equal(calmPlans[0].musicStyle, "piano");

  assert.equal(typeof organicBlob, "function");
  assert.equal(typeof constructionArc, "function");
  assert.equal(typeof watercolorMultiWash, "function");
  assert.equal(typeof variableInkPath, "function");
  assert.equal(typeof drawRiggedCharacter, "function");
  assert.equal(typeof drawOrganicShape, "function");
  assert.equal(typeof applyMediumPostProcess, "function");
});

test("All 21 music styles, adaptive layout, catalog batch, character budget, photo recreate, and multi-backend exports work", async () => {
  assert.equal(Object.keys(MUSIC_STYLES).length, 21);

  const stagePortrait = createAdaptiveStage("9:16");
  const stageWide = createAdaptiveStage("16:9");
  assert.ok(stagePortrait.height > stagePortrait.width);
  assert.ok(stageWide.width > stageWide.height);
  assert.ok(stagePortrait.safeRect().h > 0);

  const budget = enforceCharacterBudget("This is a very long narration sentence that exceeds the budget", 2, 10);
  assert.equal(budget.truncated, true);
  assert.ok(budget.text.endsWith("…"));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-full-"));
  try {
    assert.equal(ACOUSTIC_INSTRUMENTS.length, 8);
    assert.equal(auditMusicCraft({ style: "lofi", durationSec: 12, duckingDb: 8 }).passed, true);
    const batch = await runCatalogBatch([{ title: "Cup" }, { title: "Kettle" }], path.join(dir, "batch"), {
      preferences: "musica=tranquila,colores=claro",
      durationSec: 2,
    });
    assert.equal(batch.count, 2);
    assert.ok(fs.existsSync(batch.items[0].bgmPath));

    const rem = exportRemotionProject(batch.items[0].dir, path.join(dir, "remotion_out"));
    assert.ok(fs.existsSync(rem.rootPath));
    const hf = exportHyperFramesManifest(batch.items[0].dir, path.join(dir, "hf_out"));
    assert.ok(fs.existsSync(hf.manifestPath));

    // Create a tiny 16x16 PNG via ffmpeg and run photo_recreate
    const samplePng = path.join(dir, "sample.png");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=orange:s=32x32", "-frames:v", "1", samplePng]);
    const rec = generatePhotoRecreateHtml(samplePng, path.join(dir, "recreate_out"), { style: "embroidery", gridW: 16, gridH: 16 });
    assert.ok(fs.existsSync(rec.outHtml));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Closed-form spring, 13 shape-morphs, style-from-ref, 3-gate previews, LUFS/ducking/text-over-art, and catalog fact audit work", async () => {
  // 1. Closed-form spring & 13 shape-morphs
  assert.equal(closedFormSpring(0, { from: 0, to: 100 }), 0);
  const settled = closedFormSpring(2.0, { from: 0, to: 100, stiffness: 180, damping: 18 });
  assert.ok(settled > 98 && settled < 102);
  assert.equal(SHAPE_MORPH_TRANSITIONS.length, 13);
  assert.equal(typeof renderShapeMorph, "function");

  // 2. Self-referential HUDs, visual gags & catalog fact audit
  assert.equal(SELF_REFERENTIAL_HUDS.length, 4);
  assert.equal(VISUAL_GAGS.length, 4);
  const factAudit = auditCatalogFacts([{ id: "p1", price: "$29", specs: "50m" }, { id: "p2" }]);
  assert.equal(factAudit[0].status, "confirmed");
  assert.equal(factAudit[1].status, "pending");
  assert.deepEqual(factAudit[1].pendingFields, ["price", "specs"]);

  // 3. Text-over-art overlap check
  const overlapOk = checkTextOverArt([{ id: "t1", x: 10, y: 10, w: 100, h: 40 }], [{ id: "a1", x: 200, y: 200, w: 100, h: 100 }]);
  assert.equal(overlapOk.passed, true);
  const overlapBad = checkTextOverArt([{ id: "t1", x: 10, y: 10, w: 100, h: 40 }], [{ id: "a1", x: 50, y: 20, w: 100, h: 100 }]);
  assert.equal(overlapBad.passed, false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-gap-"));
  try {
    // 4. Style-from-ref & multi-style photo recreate
    const samplePng = path.join(dir, "ref.png");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=teal:s=32x32", "-frames:v", "1", samplePng]);
    const refKit = extractStyleFromReference(samplePng, "teal-ref", path.join(dir, "ref_out"));
    assert.equal(refKit.id, "teal-ref");
    assert.ok(fs.existsSync(path.join(dir, "ref_out", "style.json")));

    const risoHtml = generatePhotoRecreateHtml(samplePng, path.join(dir, "riso_out"), { style: "riso", gridW: 12, gridH: 12 });
    assert.equal(risoHtml.mode, "halftone");

    // 5. Acoustic sample mixing + custom motif/chords
    const sampleWav = path.join(dir, "piano.wav");
    writeMusicWav(sampleWav, { style: "piano", durationSec: 1.0, seed: 7 });
    const mixedWav = path.join(dir, "mixed.wav");
    const mRes = writeMusicWav(mixedWav, {
      style: "lofi",
      durationSec: 2.0,
      motif: [0, 2, 4, 7],
      chords: [0, 3, 4],
      sampleMap: { piano: sampleWav },
    });
    assert.ok(mRes.bytes > 44);

    // 6. Real LUFS & Ducking dB measurement
    const lufs = measureLufs(mixedWav);
    assert.equal(typeof lufs.integratedLufs, "number");
    const quietWav = path.join(dir, "quiet.wav");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", mixedWav, "-af", "volume=-10dB", quietWav]);
    const duckDb = measureDuckingDb(mixedWav, quietWav);
    assert.ok(duckDb >= 8.0);

    // 7. 3-Gate Previews (Look Check + Storyboard)
    const projDir = path.join(dir, "proj");
    createStarterProject(projDir, { format: "product-launch", look: "midnight", size: "16:9", title: "GapTest" });
    const looks = await generateLookPreviews(projDir, path.join(dir, "looks"), { looks: ["midnight", "studio"], renderPng: false });
    assert.equal(looks.count, 2);
    assert.ok(fs.existsSync(looks.items[0].htmlPath));

    const sb = await generateStoryboardSheet(projDir, path.join(dir, "sb"), { renderThumbnails: false });
    const hudHtml = await buildSceneHtml(
      { id: "s_hud", layout: "hero", headline: "HUD Test", hud: "frame-counter", visualGag: "diagonal-tilt", transition: "circle-iris" },
      LOOKS.midnight, SIZES["16:9"], 4.3, 4.5, [], projDir, {}
    );
    assert.match(hudHtml, /FRAME 0129/);
    assert.match(hudHtml, /rotate\(-3\.5deg\)/);
    assert.match(hudHtml, /sf-morph/);
    assert.ok(sb.panelCount >= 4);
    assert.ok(fs.existsSync(sb.htmlPath));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("3D style profile mapping, curated 10 STYLES_3D, spring3D, and camera pose helpers work", () => {
  assert.equal(STYLES_3D.length, 10);
  for (const s3d of STYLES_3D) {
    const p = build3DStyleProfile(s3d);
    assert.equal(p.id, s3d.id);
    assert.ok(["toon", "flat", "pbr", "blueprint"].includes(p.shading));
    const u = computeHybridStyleUniforms(s3d.id);
    assert.equal(typeof u.mode, "number");
    assert.equal(u.meshSegs.length, 2);
  }
  assert.equal(desaturateHex("#ff0000", 1.0), "#4c4c4c");
  for (const key of Object.keys(STYLE_KITS)) {
    const kit = getStyleKit(key);
    const p = build3DStyleProfile(kit);
    assert.equal(p.id, key);
    assert.ok(["toon", "flat", "pbr", "blueprint"].includes(p.shading));
  }
  assert.equal(spring3D(0), 0);
  assert.equal(spring3D(1), 1);
  const cam = computeBeatCameraPose(1.5, 5.0);
  assert.equal(cam.position.length, 3);
});

test("buildMode1CStyleGalleryHtml generates self-contained 35-style Mode 1C HTML with custom beats, aspect, and CLI", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-1c-gallery-"));
  try {
    const outHtml = path.join(dir, "index.html");
    const customBeats = [
      { id: "01", title: "Beat One", subtitle: "First narration", shotCaptions: ["Shot 1A", "Shot 1B"], motif: "network", start: 0, end: 2.5 },
      { id: "02", title: "Beat Two", subtitle: "Second narration", motif: "blade", start: 2.5, end: 5.0 },
    ];
    const res = buildMode1CStyleGalleryHtml(outHtml, { defaultStyle: "riso", aspect: "9:16", beats: customBeats });
    assert.equal(res.styleCount, 35);
    assert.equal(res.defaultStyle, "riso");
    assert.equal(res.aspect, "9:16");
    assert.equal(res.beatCount, 2);
    assert.equal(res.durationSec, 5);
    assert.ok(fs.existsSync(outHtml));

    const html = fs.readFileSync(outHtml, "utf8");
    assert.match(html, /window\.renderAtTime/);
    assert.match(html, /window\.setAspect/);
    assert.match(html, /style-swatch/);
    assert.match(html, /Beat One/);
    assert.match(html, /Shot 1A/);
    assert.match(html, /noLeadPunc/);
    assert.match(html, /window\.__ready1c\s*=\s*true/);
    assert.doesNotMatch(html, /\bexport\s+const\s+STYLE_KITS/);
    for (const id of Object.keys(STYLE_KITS)) {
      assert.ok(html.includes(id), `Expected style kit ${id} in generated HTML`);
    }

    // Synthetic MP4 transition-triplets + actionableIssues QC check
    const sampleMp4 = path.join(dir, "sample.mp4");
    const tripletsJpg = path.join(dir, "triplets.jpg");
    execFileSync("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "color=c=navy:s=160x120:d=2:r=10",
      "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
      "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
      sampleMp4,
    ]);
    const qc = checkVideo(sampleMp4, { cutTimes: [1.0], tripletsPath: tripletsJpg });
    assert.ok(fs.existsSync(tripletsJpg));
    assert.equal(qc.tripletsPath, tripletsJpg);
    assert.ok(Array.isArray(qc.actionableIssues));

    const helpOut = execFileSync(process.execPath, [path.resolve(import.meta.dirname, "../bin/shotflow.mjs"), "--help"], {
      encoding: "utf8",
    });
    assert.match(helpOut, /style-gallery/);
    assert.match(helpOut, /--from-spec/);
    assert.match(helpOut, /--triplets/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("render_ffmpeg.sh handles paths with spaces/apostrophes, odd-dim clamping, and temp cleanup", { skip: POSIX_SKIP }, () => {
  const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-render-"));
  try {
    const projDir = path.join(rootTmp, "Vince's test");
    fs.mkdirSync(projDir, { recursive: true });

    // Generate two synthetic 361x641 PNG keyframes (odd dimensions to verify even clamping)
    for (const [name, color] of [["p01.png", "navy"], ["p02.png", "teal"]]) {
      execFileSync("ffmpeg", [
        "-y", "-v", "error",
        "-f", "lavfi", "-i", `color=c=${color}:s=361x641`,
        "-frames:v", "1",
        path.join(projDir, name),
      ]);
    }
    // Generate two synthetic 0.5s sine WAV segments
    for (const [name, freq] of [["a01.wav", "440"], ["a02.wav", "554"]]) {
      execFileSync("ffmpeg", [
        "-y", "-v", "error",
        "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=0.5`,
        "-ar", "44100", "-ac", "1",
        path.join(projDir, name),
      ]);
    }

    const scriptPath = path.resolve(import.meta.dirname, "../scripts/render_ffmpeg.sh");
    execFileSync("bash", [scriptPath, projDir, "9:16"], {
      env: { ...process.env, SHOTFLOW_WIDTH: "361", SHOTFLOW_HEIGHT: "641", SHOTFLOW_CACHE_DIR: path.join(os.tmpdir(), "shotflow-test-cache") },
      stdio: "pipe",
    });

    const finalMp4 = path.join(projDir, "final.mp4");
    assert.ok(fs.existsSync(finalMp4), "final.mp4 should be created");
    assert.ok(fs.statSync(finalMp4).size > 0, "final.mp4 should be non-empty");
    assert.equal(fs.existsSync(path.join(projDir, ".shotflow_tmp")), false, ".shotflow_tmp should be removed");

    const probeOut = execFileSync(
      "ffprobe",
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,pix_fmt",
        "-of", "json",
        finalMp4,
      ],
      { encoding: "utf8" }
    );
    const stream = JSON.parse(probeOut).streams?.[0];
    assert.ok(stream, "final.mp4 should contain a video stream");
    assert.equal(stream.width, 360);
    assert.equal(stream.height, 640);
    assert.equal(stream.pix_fmt, "yuv420p");
  } finally {
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
});

test("estimateWordTimings and findTriggerTime handle CJK and Japanese Kana text", () => {
  const zhText = "中文旁白測試";
  const zhCues = estimateWordTimings(zhText, 3.0);
  assert.equal(zhCues.length, 6);
  assert.equal(zhCues.map((c) => c.word).join(""), zhText);
  for (let i = 0; i < zhCues.length; i++) {
    assert.ok(zhCues[i].endSec > zhCues[i].startSec, `zh cue ${i} should have positive span`);
    if (i > 0) {
      assert.ok(zhCues[i].startSec > zhCues[i - 1].startSec, `zh cue ${i} startSec should strictly increase`);
      assert.ok(zhCues[i].endSec > zhCues[i - 1].endSec, `zh cue ${i} endSec should strictly increase`);
    }
  }

  const triggerTime = findTriggerTime("測試", zhCues, zhText, 3.0);
  assert.ok(triggerTime > 1.0 && triggerTime < 2.5, `Expected mid-sentence triggerTime, got ${triggerTime}`);

  const jaText = "テスト音声です";
  const jaCues = estimateWordTimings(jaText, 3.5);
  assert.equal(jaCues.length, 7);
  assert.equal(jaCues.map((c) => c.word).join(""), jaText);
  for (let i = 1; i < jaCues.length; i++) {
    assert.ok(jaCues[i].startSec > jaCues[i - 1].startSec, `ja cue ${i} startSec should strictly increase`);
  }
});

test("checkVideo handles silent video-only MP4 and catches EOF-open freeze segments", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-silent-qc-"));
  try {
    const movingMp4 = path.join(dir, "moving_silent.mp4");
    execFileSync("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "testsrc=s=160x120:r=10:d=1.5",
      "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p",
      movingMp4,
    ]);
    const movingQc = checkVideo(movingMp4);
    assert.equal(movingQc.audio.present, false);
    assert.equal(movingQc.probeErrors.length, 0);
    assert.equal(movingQc.issues.freezeSegments.length, 0);
    assert.equal(movingQc.passed, true);

    const staticMp4 = path.join(dir, "static_silent.mp4");
    execFileSync("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "color=c=navy:s=160x120:d=4:r=10",
      "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p",
      staticMp4,
    ]);
    const staticQc = checkVideo(staticMp4);
    assert.equal(staticQc.audio.present, false);
    assert.equal(staticQc.probeErrors.length, 0);
    assert.ok(staticQc.issues.freezeSegments.length >= 1, "EOF-open freeze_start should be detected");
    assert.ok(Number(staticQc.issues.freezeSegments[0].duration) > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T7B-7-8: code lines keep their indentation", async () => {
  const { buildSceneHtml } = await import("../engine/renderer.mjs");
  const { LOOKS, SIZES } = await import("../engine/presets.mjs");
  const scene = { id: "c", layout: "code", headline: "Indented", codeLines: [{ text: "{" }, { text: '  "layout": "hero",' }, { text: "\t\"nested\": true" }, { text: "}" }], durationSec: 2 };
  const html = await buildSceneHtml(scene, LOOKS.midnight, SIZES["16:9"], 1.9, 2, [], ".", { fps: 30, variation: null });
  assert.match(html, /\.code-line \{[^}]*white-space: pre-wrap/, "leading spaces are not collapsed by the browser");
  // The leading whitespace is emitted as text in front of the line's first word (words are wrapped so a long line breaks between them).
  assert.match(html, /<div class="code-line[^>]*>  <span class="tok">&quot;layout&quot;:<\/span> <span class="tok">&quot;hero&quot;,<\/span><\/div>/, "the leading spaces reach the page");
  assert.match(html, /<div class="code-line[^>]*>\t<span class="tok">&quot;nested&quot;:<\/span>/, "a leading tab reaches the page");
  // And it shows: the indented lines start two characters to the right of the braces.
  const { chromium } = await import("playwright-core");
  const { findChrome } = await import("../engine/env.mjs");
  const browser = await chromium.launch({ headless: true, executablePath: findChrome(), timeout: 30000 });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.setContent(html, { waitUntil: "load" });
    const seen = await page.evaluate(() => {
      const first = [...document.querySelectorAll(".code-line")].map((line) => line.querySelector(".tok").getBoundingClientRect());
      return { starts: first.map((box) => box.left), ch: first[0].width };
    });
    const [open, spaces, tab, close] = seen.starts;
    assert.ok(Math.abs(open - close) < 0.5, JSON.stringify(seen));
    for (const indented of [spaces, tab]) {
      assert.ok(indented - open > 1.5 * seen.ch && indented - open < 2.5 * seen.ch, `indented by about two characters: ${JSON.stringify(seen)}`);
    }
  } finally {
    await browser.close();
  }
});

test("T2-8-2: s.said() finds a Chinese word that the voice service split over several timed entries", async () => {
  const vm = await import("node:vm");
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "engine", "mode1c", "scene_api.js"), "utf8");
  const sandbox = { W: 1080, H: 1920, ctx: {}, clamp: (v, a, b) => Math.max(a, Math.min(b, v)), easeOutExpo: (x) => x, springOut: (x) => x, createRNG: () => () => 0.5, slicePolyline: (p) => p, drawAdaptiveStroke() {}, drawAdaptiveWash() {}, wrapLines: (t) => [t] };
  vm.createContext(sandbox);
  vm.runInContext(`${source}\nthis.createSceneApi = createSceneApi;`, sandbox);
  const words = [..."春水堂把粉圓加進奶茶"].map((ch, i) => ({ text: ch, startSec: 10 + i, endSec: 11 + i }));
  words.splice(5, 0, { text: "MP4", startSec: 14.5, endSec: 14.9 });
  const at = (local) => sandbox.createSceneApi({ kit: {}, beat: { start: 10, words }, index: 0, local, dur: 12, t: 10 + local, boil: 0, pal: {}, dark: false });
  // "加進" starts with the 7th entry (16 s in the video, 6 s into the beat); each = 1 s so progress is linear.
  assert.equal(at(5.9).said("加進", 0.3, 1), 0);
  assert.ok(Math.abs(at(6.5).said("加進", 0.3, 1) - 0.5) < 0.01);
  assert.ok(Math.abs(at(2.5).said("堂把", 0.3, 1) - 0.5) < 0.01, "a word that spans two entries");
  assert.ok(Math.abs(at(5.0).said("mp4", 0.3, 1) - 0.5) < 0.01, "a single entry still matches, whatever its case");
  // A word that is never said falls back to the given time.
  assert.ok(Math.abs(at(0.8).said("珍珠", 0.3, 1) - 0.5) < 0.01);
});
