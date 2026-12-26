#!/usr/bin/env node
import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { findChrome, which } from "../engine/env.mjs";
import { FORMATS, LOOKS, SIZES, createStarterProject } from "../engine/presets.mjs";
import { captureSite } from "../engine/capture.mjs";
import { recordSite } from "../engine/record.mjs";
import { renderProject } from "../engine/renderer.mjs";
import { checkVideo } from "../engine/check.mjs";
import { MUSIC_STYLES, SFX_PACKS, writeMusicWav } from "../engine/music.mjs";
import { detectBeats } from "../engine/beats.mjs";
import { VARIATION_AXES, createVariationPlan, runCatalogBatch } from "../engine/variation.mjs";
import { compareStyleImages } from "../scripts/compare_style.mjs";
import { extractStyleFromReference, generatePhotoRecreateHtml } from "../engine/photo_recreate.mjs";
import { buildMode1CStyleGalleryHtml, exportArtworkTrio, exportMode1CVideo, generateLookPreviews, generateStoryboardSheet } from "../engine/preview.mjs";
import { exportRemotionProject, exportHyperFramesManifest } from "../engine/backends.mjs";
import { assembleSemanticLayers, prepareLayersProject, renderParallaxProject } from "../engine/layers.mjs";
import { initBlenderProject, renderBlenderProject } from "../engine/blender.mjs";
import { collectDoctorChecks, doctorExitCode, formatDoctorReport } from "../engine/doctor.mjs";
import { narrateMode1a, writeMode1aSubtitles } from "../engine/mode1a.mjs";
import { PIPER_DEFAULT_VOICES, findPiperBinary, installPiperVoice, listPiperVoices, narrateToFile, piperVoiceDir } from "../engine/tts.mjs";

const PKG_VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const USAGE = `ShotFlow Native Engine (v${PKG_VERSION})

Usage:
  shotflow init <dir> [--format product-launch|narrated-explainer|vertical-short] [--look midnight|studio|editorial|blueprint] [--size 16:9|9:16|4:5|1:1] [--lang en|zh-TW] [--force]
  shotflow capture <url> --out <dir>
  shotflow record <url> --out <dir> [--steps steps.json] [--duration 6]
  shotflow render <dir> [--size 16:9|9:16|4:5|1:1] [--format mp4|gif|mov] [--transparent] [--fps 30] [--voice <voice>] [--no-tts] [--no-tts-cache] [--no-lufs] [--offline] [--workers <1-8>] [--quiet] [--keep-temp] [--gif-width <px>] [--gif-fps <n>]
  shotflow tts <text> --out <file.mp3> [--words <times.json>] [--file <text-file>] [--voice <voice>] [--pace 1.0] [--offline]
  shotflow voices [install <piper-voice>]
  shotflow narrate <mode-1a-dir> [--voice <voice>] [--pace 1.0] [--offline] [--force] [--default-sec 5]   (a01.txt... -> a01.mp3..., then subtitles.srt)
  shotflow subtitles <mode-1a-dir> [--default-sec 5]   (rebuilds subtitles.srt from the clips and their word times)
  shotflow music [--style <21-styles>] [--sfx digital|organico|cinematico|minimo|juguete] [--duration 20] [--seed 1024] [--out bgm.wav]
  shotflow beats <audio-file> [--count 8] [--min-gap 1.2] [--out beats.json]
  shotflow vary [--catalog items.json] [--variants 3] [--sensitive] [--prefer musica=tranquila,colores=claro] [--seed 2026] [--out variations.json] [--batch-out <dir>] [--options]
  shotflow compare <ref-image> <render-image> [--out compare.png]
  shotflow recreate <photo> [--style <35-styles>] [--out <dir>]
  shotflow style-from-ref <image> [--name custom] [--out <dir>]
  shotflow preview-look <dir> [--looks midnight,studio,editorial,blueprint] [--out <dir>]
  shotflow storyboard <dir> [--out <dir>]
  shotflow artwork <html-file> [--duration 4] [--fps 24] [--out <dir>]
  shotflow layers <image-or-dir> --out <dir> [--from-spec <spec.json>] [--layers 2] [--size 9:16|16:9|4:5|1:1] [--depth low|medium|high] [--camera orbit-lite|dolly-in|dolly-out|pan-left|pan-right|push-pull] [--particles dust|snow|bokeh|embers|fairy_motes|stars|rain|none] [--fps 60] [--duration 4] [--mask-dir <dir>] [--split-instances]
  shotflow parallax <dir> [--fps 60] [--out-name parallax.mp4] [--audio <bgm.wav|mp3>] [--rebuild]
  shotflow export-backend <dir> --backend remotion|hyperframes [--out <dir>]
  shotflow style-gallery [--out <html-or-dir>] [--style <kit-id>] [--aspect 9:16|4:5|1:1|16:9] [--from-spec <beats.json>] [--scene <scene.js>] [--styles <id,id,...>] [--new-scene <scene.js>] [--title <title>] [--duration 6] [--render] [--res 720|1080] [--voice <tts-voice>] [--music <style>] [--no-tts] [--offline] [--fps 24] [--pace 1.0]
  shotflow blender init <dir> [--from-spec <beats.json>] [--size 9:16|16:9|1:1|4:5] [--fps 30] [--title <title>] [--voice <voice>] [--pace 1.0] [--music <style>] [--no-tts] [--offline] [--force]
  shotflow master <audio-or-video> [--out <file>]
  shotflow blender render <dir> [--draft|--final] [--eevee] [--stills <sec,sec,...>] [--samples <n>] [--scale <10-100>] [--no-captions] [--export-glb] [--timeout <seconds>]
  shotflow check <video.mp4> [--lufs] [--strict-lufs] [--silent-ok] [--json] [--contact-sheet <out.jpg>] [--triplets <out.jpg>] [--ai-people] [--ai-disclosed] [--beats <beats.json>] [--cuts <t1,t2,...>]
  shotflow doctor [--json]
  shotflow --help

Narration voice: the edge-tts neural voice of the narration's language (English: en-US-AndrewNeural,
Chinese: zh-TW-HsiaoChenNeural) unless --voice or "voice" in video.json names another one. edge-tts sends
the narration text to an online service. A piper voice name (see 'shotflow voices', for example
en_US-lessac-high) is spoken by piper on this machine, and --offline always uses piper.
`;

/**
 * Reads a story beat spec (`[{ title, narration, ... }]` or `{ title, beats: [...] }`).
 * Rejects files that are not story specs, most commonly the audio-beat JSON written by `shotflow beats`.
 */
function loadBeatSpec(specPath) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(specPath), "utf8"));
  const beats = Array.isArray(raw) ? raw : raw.beats;
  if (!Array.isArray(beats) || beats.length === 0) {
    throw new Error(`${specPath}: expected a list of story beats ([{ "title": ..., "narration": ... }]).`);
  }
  const usable = beats.filter((b) => b && typeof b === "object" && (b.title || b.headline || b.narration || b.subtitle));
  if (usable.length === 0) {
    const hint = beats.some((b) => b && typeof b === "object" && "timeSec" in b) ? " This looks like the output of 'shotflow beats' (audio beat times), which is a different file." : "";
    throw new Error(`${specPath}: no beat has a title or narration, so there is nothing to show or say.${hint}`);
  }
  return { beats, title: !Array.isArray(raw) && raw.title ? raw.title : undefined };
}

async function runDoctor(asJson = false) {
  const checks = await collectDoctorChecks();
  console.log(asJson ? JSON.stringify({ checks, ok: doctorExitCode(checks) === 0 }, null, 2) : formatDoctorReport(checks));
  process.exitCode = doctorExitCode(checks);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(USAGE);
    process.exit(0);
  }

  const [command, ...rest] = args;

  if (command === "doctor") {
    await runDoctor(rest.includes("--json"));
    return;
  }

  if (command === "init") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        format: { type: "string", default: "product-launch" },
        look: { type: "string", default: "midnight" },
        size: { type: "string", default: "16:9" },
        lang: { type: "string", default: "en" },
        title: { type: "string", default: "My Product" },
        force: { type: "boolean", default: false },
      },
    });
    const dir = positionals[0];
    if (!dir) throw new Error("Missing target directory: shotflow init <dir>");
    if (!FORMATS[values.format]) throw new Error(`Unknown format '${values.format}'.`);
    if (!LOOKS[values.look]) throw new Error(`Unknown look '${values.look}'.`);
    if (!SIZES[values.size]) throw new Error(`Unknown size '${values.size}'.`);
    const created = createStarterProject(path.resolve(dir), values);
    console.log(`Initialized ShotFlow project (${values.format}, ${values.look}, ${values.size}) at ${created.dir}`);
    console.log("Created files:", created.files.join(", "));
    return;
  }

  if (command === "capture") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { out: { type: "string", default: "./capture_assets" } },
    });
    const url = positionals[0];
    if (!url) throw new Error("Missing URL: shotflow capture <url> --out <dir>");
    const result = await captureSite(url, path.resolve(values.out), { chromePath: findChrome() });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "record") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: "string", default: "./recorded_assets" },
        steps: { type: "string" },
        duration: { type: "string", default: "6" },
      },
    });
    const url = positionals[0];
    if (!url) throw new Error("Missing URL: shotflow record <url> --out <dir>");
    const steps = values.steps ? JSON.parse(fs.readFileSync(path.resolve(values.steps), "utf8")) : [];
    const result = await recordSite(url, path.resolve(values.out), {
      steps,
      durationSec: Number(values.duration),
      chromePath: findChrome(),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "render") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        size: { type: "string" },
        format: { type: "string", default: "mp4" },
        transparent: { type: "boolean", default: false },
        fps: { type: "string" },
        voice: { type: "string" },
        "no-tts": { type: "boolean", default: false },
        lufs: { type: "boolean", default: true },
        "no-lufs": { type: "boolean", default: false },
        quiet: { type: "boolean", default: false },
        "keep-temp": { type: "boolean", default: false },
        offline: { type: "boolean", default: false },
        "no-tts-cache": { type: "boolean", default: false },
        workers: { type: "string" },
        "gif-width": { type: "string" },
        "gif-fps": { type: "string" },
        "t0-cover": { type: "boolean", default: false },
      },
    });
    const dir = positionals[0] || ".";
    const out = await renderProject(path.resolve(dir), {
      size: values.size,
      format: values.format,
      transparent: values.transparent,
      fps: values.fps,
      voice: values.voice,
      noTts: values["no-tts"],
      normalizeLufs: values.lufs && !values["no-lufs"],
      t0Cover: values["t0-cover"],
      quiet: values.quiet,
      keepTemp: values["keep-temp"],
      offline: values.offline,
      ttsCache: !values["no-tts-cache"],
      workers: values.workers,
      gifWidth: values["gif-width"],
      gifFps: values["gif-fps"],
      chromePath: findChrome(),
    });
    console.log(`Rendered successfully:\n  Output:   ${out.videoPath}\n  Subtitles:${out.srtPath}\n  Cover:    ${out.coverPath}\n  Manifest: ${out.manifestPath}`);
    if (values.format !== "gif") {
      console.log(`  BGM:      ${out.bgmPath || "none (looked for assets/bgm.{mp3,wav,m4a,aac}, bgm.*, or \"bgm\" in video.json)"}`);
    }
    if (out.overflowWarnings.length > 0) {
      console.warn(`Layout warnings (${out.overflowWarnings.length}):`, out.overflowWarnings);
    }
    if (out.budgetWarnings.length > 0) {
      console.warn(`Narration budget notes (${out.budgetWarnings.length}): the text is longer than the scene's durationSec allows at speaking pace:`, out.budgetWarnings);
    }
    return;
  }

  if (command === "tts") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: "string" },
        file: { type: "string" },
        voice: { type: "string" },
        pace: { type: "string", default: "1.0" },
        offline: { type: "boolean", default: false },
        words: { type: "string" },
      },
    });
    const text = (values.file ? fs.readFileSync(path.resolve(values.file), "utf8") : positionals.join(" ")).trim();
    if (!text) throw new Error("Nothing to say: pass the narration as an argument or with --file <text-file>.");
    if (!values.out) throw new Error("Missing --out <file.mp3>.");
    const pace = Number(values.pace);
    if (!(pace >= 0.5 && pace <= 2)) throw new Error(`--pace must be between 0.5 and 2 (got '${values.pace}').`);
    const outPath = path.resolve(values.out);
    const res = narrateToFile(text, outPath, { voice: values.voice, pace, offline: values.offline });
    for (const notice of res.notices) console.error(`Note: ${notice}`);
    if (values.words) fs.writeFileSync(path.resolve(values.words), JSON.stringify(res.cues, null, 1));
    console.log(`${outPath}: ${res.engine} (${res.voiceUsed}), ${res.speechSec.toFixed(2)}s, timing: ${res.timing}`);
    return;
  }

  if (command === "narrate" || command === "subtitles") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        voice: { type: "string" },
        pace: { type: "string", default: "1.0" },
        offline: { type: "boolean", default: false },
        force: { type: "boolean", default: false },
        "default-sec": { type: "string", default: "5" },
      },
    });
    const dir = positionals[0];
    if (!dir) throw new Error(`Usage: shotflow ${command} <mode-1a-project-dir>`);
    if (command === "narrate") {
      const pace = Number(values.pace);
      if (!(pace >= 0.5 && pace <= 2)) throw new Error(`--pace must be between 0.5 and 2 (got '${values.pace}').`);
      for (const clip of narrateMode1a(dir, { voice: values.voice, pace, offline: values.offline, force: values.force })) {
        for (const notice of clip.notices || []) console.error(`Note: ${notice}`);
        console.log(clip.reused ? `a${clip.num}.mp3: kept (newer than a${clip.num}.txt; --force speaks it again)` : `a${clip.num}.mp3: ${clip.engine} (${clip.voiceUsed}), ${clip.speechSec.toFixed(2)}s, timing: ${clip.timing}`);
      }
    }
    // Narration usually comes first: the keyframes may still be on their way from an image model.
    if (command === "narrate" && !fs.readdirSync(dir).some((f) => /^p\d+\.(png|jpe?g|webp)$/i.test(f))) {
      console.log(`subtitles.srt is not written yet: there are no keyframe images (p01.png, p02.png, ...) in ${dir}. Add them, then run 'shotflow subtitles ${dir}'.`);
      return;
    }
    const res = writeMode1aSubtitles(dir, { defaultSec: Number(values["default-sec"]) || 5 });
    console.log(`${res.srtPath}: ${res.cueCount} cues over ${res.segments.length} segments (${(res.segments.at(-1).startSec + res.segments.at(-1).durationSec).toFixed(2)}s)`);
    return;
  }

  if (command === "voices") {
    if (rest[0] === "install") {
      const name = rest[1] || PIPER_DEFAULT_VOICES.en;
      console.log(`Downloading piper voice ${name} to ${piperVoiceDir()} ...`);
      installPiperVoice(name);
      console.log(`Installed ${name}.`);
      return;
    }
    const installed = listPiperVoices();
    console.log(`piper:      ${findPiperBinary() || "not installed (run ./scripts/setup.sh --mode 1b)"}`);
    console.log(`voices in ${piperVoiceDir()}: ${installed.length ? installed.join(", ") : "none"}`);
    for (const [lang, name] of Object.entries(PIPER_DEFAULT_VOICES)) {
      console.log(`local voice (${lang}): ${name}${installed.includes(name) ? "" : `  [not installed: shotflow voices install ${name}]`}  (used with --offline, by name, and as the fallback)`);
    }
    console.log(`edge-tts:   ${which("edge-tts") || "not installed"} (the default narration voice in every language; online)`);
    console.log("More piper voices: https://huggingface.co/rhasspy/piper-voices (install with 'shotflow voices install <name>')");
    return;
  }

  if (command === "master") {
    // Loudness for a mix made outside the engine: the same measured gain and limiter the renders use.
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { out: { type: "string" } } });
    const input = positionals[0];
    if (!input) throw new Error("Usage: shotflow master <audio-or-video> [--out <file>]");
    const ext = path.extname(input);
    const out = values.out || path.join(path.dirname(input), `${path.basename(input, ext)}_master${ext || ".wav"}`);
    const { masterFile } = await import("../engine/audio.mjs");
    console.log(JSON.stringify(masterFile(path.resolve(input), path.resolve(out)), null, 2));
    return;
  }

  if (command === "music") {
    const { values } = parseArgs({
      args: rest,
      options: {
        style: { type: "string", default: "lofi" },
        sfx: { type: "string", default: "organico" },
        duration: { type: "string", default: "20" },
        seed: { type: "string", default: "1024" },
        out: { type: "string", default: "bgm.wav" },
      },
    });
    if (!MUSIC_STYLES[values.style]) throw new Error(`Unknown music style '${values.style}'. Styles: ${Object.keys(MUSIC_STYLES).join(", ")}.`);
    if (!SFX_PACKS[values.sfx]) throw new Error(`Unknown SFX pack '${values.sfx}'.`);
    const res = writeMusicWav(path.resolve(values.out), {
      style: values.style,
      sfxPack: values.sfx,
      durationSec: Number(values.duration),
      seed: Number(values.seed),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "beats") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        count: { type: "string", default: "8" },
        "min-gap": { type: "string", default: "1.2" },
        out: { type: "string" },
      },
    });
    const audioPath = positionals[0];
    if (!audioPath) throw new Error("Missing audio file: shotflow beats <audio-file>");
    const res = detectBeats(path.resolve(audioPath), {
      count: Number(values.count),
      minGapSec: Number(values["min-gap"]),
    });
    if (values.out) fs.writeFileSync(path.resolve(values.out), JSON.stringify(res, null, 2));
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "vary") {
    const { values } = parseArgs({
      args: rest,
      options: {
        catalog: { type: "string" },
        variants: { type: "string", default: "3" },
        sensitive: { type: "boolean", default: false },
        prefer: { type: "string", default: "" },
        seed: { type: "string", default: "2026" },
        out: { type: "string" },
        "batch-out": { type: "string" },
        render: { type: "boolean", default: false },
        options: { type: "boolean", default: false },
      },
    });
    if (values.options) {
      console.log(JSON.stringify(VARIATION_AXES, null, 2));
      return;
    }
    const items = values.catalog
      ? JSON.parse(fs.readFileSync(path.resolve(values.catalog), "utf8"))
      : Array.from({ length: Number(values.variants) }, (_, i) => ({ id: `variant_${i + 1}`, title: `Variant ${i + 1}` }));
    if (values["batch-out"]) {
      const batch = await runCatalogBatch(items, path.resolve(values["batch-out"]), {
        renderMp4: values.render,
        chromePath: findChrome(),
        seed: Number(values.seed),
        sensitiveCategory: values.sensitive,
        preferences: values.prefer,
      });
      console.log(JSON.stringify(batch, null, 2));
      return;
    }
    const plans = createVariationPlan(items, {
      seed: Number(values.seed),
      sensitiveCategory: values.sensitive,
      preferences: values.prefer,
    });
    if (values.out) fs.writeFileSync(path.resolve(values.out), JSON.stringify(plans, null, 2));
    console.log(JSON.stringify(plans, null, 2));
    return;
  }

  if (command === "compare") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { out: { type: "string", default: "compare.png" } },
    });
    const [refImg, renImg] = positionals;
    if (!refImg || !renImg) throw new Error("Usage: shotflow compare <ref-image> <render-image> [--out compare.png]");
    const res = compareStyleImages(path.resolve(refImg), path.resolve(renImg), path.resolve(values.out));
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "recreate") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        style: { type: "string", default: "pencil-watercolour" },
        out: { type: "string", default: "./photo_recreate" },
      },
    });
    const photo = positionals[0];
    if (!photo) throw new Error("Usage: shotflow recreate <photo> [--style <style>] [--out <dir>]");
    const res = generatePhotoRecreateHtml(path.resolve(photo), path.resolve(values.out), { style: values.style });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "style-from-ref") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        name: { type: "string", default: "custom-ref" },
        out: { type: "string", default: "./style_ref" },
      },
    });
    const img = positionals[0];
    if (!img) throw new Error("Usage: shotflow style-from-ref <image> [--name custom] [--out <dir>]");
    const res = extractStyleFromReference(path.resolve(img), values.name, path.resolve(values.out));
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "preview-look") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        looks: { type: "string", default: "midnight,studio,editorial,blueprint" },
        out: { type: "string" },
      },
    });
    const dir = path.resolve(positionals[0] || ".");
    const outDir = path.resolve(values.out || path.join(dir, "previews"));
    const res = await generateLookPreviews(dir, outDir, {
      looks: values.looks.split(",").map((x) => x.trim()).filter(Boolean),
      chromePath: findChrome(),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "storyboard") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { out: { type: "string" } },
    });
    const dir = path.resolve(positionals[0] || ".");
    const outDir = path.resolve(values.out || path.join(dir, "storyboard"));
    const res = await generateStoryboardSheet(dir, outDir, { chromePath: findChrome() });
    for (const warning of res.warnings || []) console.error(`[warn] ${warning}`);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "artwork") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        duration: { type: "string", default: "4" },
        fps: { type: "string", default: "24" },
        out: { type: "string", default: "./artwork_trio" },
      },
    });
    const htmlFile = positionals[0];
    if (!htmlFile) throw new Error("Usage: shotflow artwork <html-file> [--duration 4] [--fps 24] [--out <dir>]");
    const res = await exportArtworkTrio(path.resolve(htmlFile), path.resolve(values.out), {
      durationSec: Number(values.duration),
      fps: Number(values.fps),
      chromePath: findChrome(),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "layers") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: "string", default: "./parallax_project" },
        "from-spec": { type: "string" },
        layers: { type: "string", default: "2" },
        size: { type: "string", default: "9:16" },
        depth: { type: "string", default: "medium" },
        camera: { type: "string", default: "orbit-lite" },
        particles: { type: "string", default: "dust" },
        fps: { type: "string", default: "60" },
        duration: { type: "string", default: "4" },
        "mask-dir": { type: "string" },
        "split-instances": { type: "boolean", default: false },
      },
    });
    const inputPath = positionals[0];
    if (!inputPath && !values["from-spec"]) {
      throw new Error("Usage: shotflow layers <image-or-dir> --out <dir> [--from-spec <spec.json>] [--size 9:16] [--depth medium] [--fps 60]");
    }
    const res = values["from-spec"]
      ? await assembleSemanticLayers(values["from-spec"], values.out, {
          size: values.size,
          depthIntensity: values.depth,
          camera: values.camera,
          particles: values.particles,
          fps: Number(values.fps),
          duration: Number(values.duration),
        })
      : await (() => {
          // One image holds two real layers: the subject and the background filled in behind it.
          if (Number(values.layers) > 2 && !values["mask-dir"]) {
            console.error(`Note: --layers ${Number(values.layers)} on a single image: only the foreground and the filled background are separate layers; the others are bands cut from the background and do not read as depth. For more planes give each object its own image with --from-spec.`);
          }
          return prepareLayersProject;
        })()(inputPath, values.out, {
          layers: Number(values.layers),
          size: values.size,
          depthIntensity: values.depth,
          camera: values.camera,
          particles: values.particles,
          fps: Number(values.fps),
          duration: Number(values.duration),
          maskDir: values["mask-dir"],
          splitInstances: values["split-instances"],
        });
    console.log(JSON.stringify({
      outDir: res.outDir,
      scenes: res.manifest.scenes.length,
      fps: res.manifest.fps,
      verifyReports: res.verifyReports.map((r) => ({
        scene: r.scene,
        passed: r.passed,
        compositeMae: r.compositeMae,
        warnings: r.warnings,
      })),
    }, null, 2));
    return;
  }

  if (command === "parallax") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        fps: { type: "string" },
        "out-name": { type: "string", default: "parallax.mp4" },
        audio: { type: "string" },
        rebuild: { type: "boolean", default: false },
      },
    });
    const dir = positionals[0] || ".";
    const res = await renderParallaxProject(dir, {
      fps: values.fps ? Number(values.fps) : undefined,
      outName: values["out-name"],
      audio: values.audio,
      rebuildHtml: values.rebuild,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "export-backend") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        backend: { type: "string", default: "remotion" },
        out: { type: "string" },
      },
    });
    const dir = path.resolve(positionals[0] || ".");
    const outDir = path.resolve(values.out || path.join(dir, `export_${values.backend}`));
    const res =
      values.backend === "hyperframes"
        ? exportHyperFramesManifest(dir, outDir)
        : exportRemotionProject(dir, outDir);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "style-gallery") {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: "string", default: "mode1c_gallery/index.html" },
        style: { type: "string" }, // default: the first of --styles, else pencil-watercolour
        aspect: { type: "string", default: "9:16" },
        "from-spec": { type: "string" },
        title: { type: "string" },
        duration: { type: "string" },
        render: { type: "boolean", default: false },
        voice: { type: "string" },
        music: { type: "string", default: "lofi" },
        "no-tts": { type: "boolean", default: false },
        offline: { type: "boolean", default: false },
        res: { type: "string", default: "720" },
        fps: { type: "string", default: "24" },
        scene: { type: "string" },
        styles: { type: "string" },
        "new-scene": { type: "string" },
        pace: { type: "string", default: "1.0" },
      },
    });

    if (values["new-scene"]) {
      // A starter scene file to edit: an example beat drawn with the scene toolkit.
      const target = path.resolve(values["new-scene"]);
      if (fs.existsSync(target)) throw new Error(`${target} already exists; choose another name or delete it first.`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(new URL("../engine/mode1c/scene_template.js", import.meta.url), target);
      console.log(`Wrote ${target}. Edit drawBeat(), then preview with: shotflow style-gallery --from-spec <beats.json> --scene ${values["new-scene"]} --out <dir>`);
      return;
    }
    if (values.scene && !fs.existsSync(path.resolve(values.scene))) throw new Error(`Scene file not found: ${values.scene}`);
    const sceneOpts = {
      scenePath: values.scene ? path.resolve(values.scene) : undefined,
      styles: values.styles ? values.styles.split(",").map((id) => id.trim()).filter(Boolean) : undefined,
    };

    let beats = null;
    let specTitle = values.title;
    if (values["from-spec"]) {
      const spec = loadBeatSpec(values["from-spec"]);
      beats = spec.beats;
      if (!specTitle && spec.title) specTitle = spec.title;
    }

    if (values.render) {
      const outDir = values.out.endsWith(".html") ? path.dirname(values.out) : values.out;
      const res = await exportMode1CVideo(outDir, {
        beats,
        style: values.style,
        aspect: values.aspect,
        title: specTitle,
        voice: values.voice,
        musicStyle: values.music,
        noTts: values["no-tts"],
        offline: values.offline,
        res: values.res,
        fps: Number(values.fps) || 24,
        pace: Number(values.pace) || 1.0,
        chromePath: findChrome(),
        ...sceneOpts,
      });
      for (const notice of res.notices || []) console.error(`Note: ${notice}`);
      for (const warning of res.warnings || []) console.error(`[warn] ${warning}`);
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    const outArg = values.out;
    const htmlOut = outArg.endsWith(".html") ? outArg : path.join(outArg, "index.html");
    const res = buildMode1CStyleGalleryHtml(htmlOut, {
      defaultStyle: values.style,
      aspect: values.aspect,
      title: specTitle,
      beats,
      durationSec: values.duration ? Number(values.duration) : undefined,
      ...sceneOpts,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "blender") {
    const sub = rest[0];
    const subArgs = rest.slice(1);
    if (sub === "init") {
      const { values, positionals } = parseArgs({
        args: subArgs,
        allowPositionals: true,
        options: {
          "from-spec": { type: "string" },
          size: { type: "string", default: "9:16" },
          fps: { type: "string", default: "30" },
          title: { type: "string" },
          voice: { type: "string" },
          pace: { type: "string", default: "1.0" },
          music: { type: "string", default: "lofi" },
          "no-tts": { type: "boolean", default: false },
          offline: { type: "boolean", default: false },
          force: { type: "boolean", default: false },
        },
      });
      const dir = positionals[0] || "blender_scene";
      let beats = null;
      let specTitle = values.title;
      if (values["from-spec"]) {
        const spec = loadBeatSpec(values["from-spec"]);
        beats = spec.beats;
        if (!specTitle && spec.title) specTitle = spec.title;
      }
      const res = initBlenderProject(dir, {
        beats,
        size: values.size,
        fps: Number(values.fps) || 30,
        title: specTitle,
        voice: values.voice,
        pace: Number(values.pace) || 1.0,
        musicStyle: values.music,
        noTts: values["no-tts"],
        offline: values.offline,
        force: values.force,
      });
      if (res.scriptKept) console.error("Note: Kept your edited scene_builder.py (timeline.json and audio were rebuilt). Pass --force to replace it with the template; the edited file is then saved as scene_builder.py.bak.");
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (sub === "render") {
      const { values, positionals } = parseArgs({
        args: subArgs,
        allowPositionals: true,
        options: {
          draft: { type: "boolean", default: false },
          final: { type: "boolean", default: false },
          "export-glb": { type: "boolean", default: false },
          timeout: { type: "string" },
          samples: { type: "string" },
          scale: { type: "string" },
          stills: { type: "string" },
          "no-captions": { type: "boolean", default: false },
          eevee: { type: "boolean", default: false },
        },
      });
      const dir = positionals[0] || ".";
      const mode = values.final ? "final" : "draft";
      const res = await renderBlenderProject(dir, {
        mode,
        exportGlb: values["export-glb"],
        timeoutSec: values.timeout,
        samples: values.samples === undefined ? undefined : Number(values.samples),
        scale: values.scale === undefined ? undefined : Number(values.scale),
        stills: values.stills,
        captions: !values["no-captions"],
        eevee: values.eevee,
      });
      // Blender's own log went to this terminal above; the result is also in out/<mode>_qc.json.
      // Text the scene script found hard to read (also in out/<mode>_scene_warnings.json).
      for (const warning of [...(res.sceneWarnings || []), ...(res.renderWarnings || [])]) console.error(`[warn] ${warning}`);
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error("Usage: shotflow blender <init|render> <dir> [options]");
  }

  if (command === "check") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        "contact-sheet": { type: "string" },
        triplets: { type: "string" },
        "ai-people": { type: "boolean", default: false },
        "ai-disclosed": { type: "boolean", default: false },
        beats: { type: "string" },
        cuts: { type: "string" },
        lufs: { type: "boolean", default: false },
        "strict-lufs": { type: "boolean", default: false },
        "silent-ok": { type: "boolean", default: false },
      },
    });
    const videoPath = positionals[0];
    if (!videoPath) throw new Error("Missing video path: shotflow check <video.mp4>");
    const beatsData = values.beats ? JSON.parse(fs.readFileSync(path.resolve(values.beats), "utf8")) : null;
    const cutTimes = values.cuts ? values.cuts.split(",").map(Number).filter((n) => !Number.isNaN(n)) : null;

    const report = checkVideo(path.resolve(videoPath), {
      contactSheetPath: values["contact-sheet"] ? path.resolve(values["contact-sheet"]) : null,
      tripletsPath: values.triplets ? path.resolve(values.triplets) : null,
      aiGeneratedPeople: values["ai-people"],
      aiDisclosed: values["ai-disclosed"],
      beats: beatsData?.beats || null,
      loudestMomentSec: beatsData?.loudestMomentSec ?? null,
      cutTimes,
      checkLufs: true,
      strictLufs: values["strict-lufs"],
      silentOk: values["silent-ok"],
    });
    if (values.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`=== ShotFlow QC Report: ${path.basename(videoPath)} ===`);
      console.log(`  Resolution: ${report.video.width}x${report.video.height} @ ${report.video.fps}fps (${report.video.durationSec}s)`);
      console.log(`  Audio:      ${report.audio.present ? `${report.audio.meanVolumeDb} dB mean / ${report.audio.maxVolumeDb} dB max` : "NO AUDIO STREAM"}`);
      if (report.audio.lufs) console.log(`  Loudness:   ${report.audio.lufs.integratedLufs} LUFS integrated, true peak ${report.audio.lufs.truePeakDbfs} dBFS`);
      if (report.sync.audioMinusVideoSec !== null) console.log(`  A/V end:    audio ${report.sync.audioMinusVideoSec >= 0 ? "+" : ""}${report.sync.audioMinusVideoSec}s vs video`);
      console.log(`  Format:     ${report.video.codec} ${report.video.pixFmt}, range ${report.video.colorRange || "untagged"}, matrix ${report.video.colorSpace || "untagged"}, max GOP ${report.video.maxKeyframeIntervalSec ?? "?"}s${report.video.variableFrameRate ? ", VARIABLE FRAME RATE" : ""}`);
      console.log(`  Black:      ${report.issues.blackSegments.length} segments`);
      console.log(`  Freeze:     ${report.issues.freezeSegments.length} segments`);
      if (report.beatAudit) console.log(`  Beats:      aligned=${report.beatAudit.aligned} (max offset ${report.beatAudit.maxOffsetSec}s)`);
      if (report.compliance.issues.length > 0) {
        console.log(`  Compliance: ${report.compliance.issues.join("; ")}`);
      }
      for (const issue of report.actionableIssues) console.log(`  [${issue.severity}] ${issue.code}: ${issue.fix}`);
      console.log(`  Status:     ${report.passed ? "PASS" : "ISSUES FOUND"}`);
      if (report.contactSheetPath) console.log(`  Sheet:      ${report.contactSheetPath}`);
      if (report.tripletsPath) {
        const { inspected, requested } = report.tripletCuts;
        console.log(`  Triplets:   ${report.tripletsPath} (${inspected} of ${requested} cuts${inspected < requested ? `; the sheet holds at most ${inspected}, run check again with the remaining --cuts` : ""})`);
      }
    }
    process.exitCode = report.passed ? 0 : 2;
    return;
  }

  throw new Error(`Unknown command '${command}'. Run 'shotflow --help'.`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
