import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FORMATS, LOOKS, SIZES, createStarterProject } from "../engine/presets.mjs";
import { buildSrt, estimateWordTimings, findTriggerTime, parseVttCues, enforceCharacterBudget } from "../engine/tts.mjs";
import { createAdaptiveStage } from "../engine/layout.mjs";
import { exportRemotionProject, exportHyperFramesManifest } from "../engine/backends.mjs";
import { runCatalogBatch } from "../engine/variation.mjs";
import { generatePhotoRecreateHtml } from "../engine/photo_recreate.mjs";
import { buildSceneHtml } from "../engine/renderer.mjs";
import { loadCachedFontCss, loadLucideIcon, renderKatex } from "../engine/assets.mjs";
import { STYLE_KITS, getStyleKit, createRNG } from "../engine/styles/index.mjs";
import { MUSIC_STYLES, SFX_PACKS, ACOUSTIC_INSTRUMENTS, writeMusicWav, auditMusicCraft } from "../engine/music.mjs";
import { detectBeats } from "../engine/beats.mjs";
import { createVariationPlan, wcagContrastRatio } from "../engine/variation.mjs";
import { organicBlob, constructionArc, watercolorMultiWash, variableInkPath, drawRiggedCharacter } from "../engine/styles/organic.mjs";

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
