/**
 * Project file loading and validation for Mode 1B (`video.json` + `scenes.json`).
 * Scene ids are used for temp file names, so they must be unique and path-safe.
 */
import fs from "node:fs";
import path from "node:path";
import { LOOKS, SIZES } from "./presets.mjs";
import { lucideIconExists } from "./assets.mjs";

export const LAYOUTS = ["hero", "code", "bento", "feature", "cta"];
const VIDEO_KEYS = new Set([
  "title", "format", "look", "size", "fps", "lang", "voice", "pace", "captions", "bgm", "bgmVolume", "charsPerSec", "googleFonts",
]);

/** Every key a scene in scenes.json may carry (documented in SKILL.md and the README). */
export const SCENE_KEYS = [
  "id", "layout", "headline", "subheadline", "badge", "icon", "narration", "durationSec", "targetDurationSec", "sfx",
  "formula", "sketch", "windowTitle", "codeLines", "cards", "bullets", "imagePath", "ctaPill", "hud", "transition", "visualGag",
];
export const SFX_NAMES = ["pop", "chime", "whoosh"];
/**
 * Corner read-outs. `scene-counter` tells the viewer where they are; the others print production read-outs
 * (what each prints is in PRODUCTION_HUDS) and only make sense in a video about making videos.
 */
export const PRODUCTION_HUDS = {
  "frame-counter": "FRAME 0123 / 0400",
  "stitch-line": "42 stitches",
  "tape-measure": "1.2s / 4.0s",
  "beat-pulse": "LIVE BEAT",
};
export const HUD_NAMES = ["scene-counter", ...Object.keys(PRODUCTION_HUDS)];

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export function isSafeId(id) {
  return typeof id === "string" && SAFE_ID.test(id);
}

/** Turns any label into a path-safe id fragment (never empty). */
export function toSafeId(value, fallback = "item") {
  const cleaned = String(value ?? "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

/**
 * Returns a copy of `scenes` where every scene has a unique, path-safe `id`.
 * Missing ids default to `scene_NN` (1-based position); unsafe or duplicate ids throw.
 */
export function normalizeScenes(scenes) {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new Error("scenes.json must be a non-empty array of scenes.");
  }
  const seen = new Set();
  return scenes.map((scene, idx) => {
    const pos = idx + 1;
    if (!scene || typeof scene !== "object" || Array.isArray(scene)) {
      throw new Error(`Scene ${pos} must be an object.`);
    }
    const missing = scene.id === undefined || scene.id === null || scene.id === "";
    const id = missing ? `scene_${String(pos).padStart(2, "0")}` : String(scene.id);
    if (!isSafeId(id)) {
      throw new Error(`Scene ${pos}: id '${id}' may only contain letters, digits, '_' and '-'.`);
    }
    if (seen.has(id)) {
      throw new Error(`Scene ${pos}: duplicate scene id '${id}'. Every scene needs a unique id.`);
    }
    seen.add(id);
    if (scene.layout !== undefined && !LAYOUTS.includes(scene.layout)) {
      throw new Error(`Scene ${pos} ('${id}'): unknown layout '${scene.layout}'. Use one of: ${LAYOUTS.join(", ")}.`);
    }
    return { ...scene, id };
  });
}

/**
 * Mistakes in scenes.json that do not stop a render but change it silently: a key the renderer does not
 * read (often a typo), a sound effect that does not exist, a picture that is not there.
 */
export function sceneWarnings(scenes, projectDir = null) {
  const warnings = [];
  scenes.forEach((scene, idx) => {
    const where = `Scene ${idx + 1} ('${scene.id}')`;
    for (const key of Object.keys(scene)) {
      if (SCENE_KEYS.includes(key)) continue;
      const lower = key.toLowerCase();
      const near = SCENE_KEYS.find((k) => k.toLowerCase() === lower || k.toLowerCase().startsWith(lower) || lower.startsWith(k.toLowerCase()));
      warnings.push(`${where}: unknown key '${key}' is ignored${near ? ` (did you mean '${near}'?)` : ""}.`);
    }
    if (scene.sfx !== undefined && scene.sfx !== null && scene.sfx !== "" && !SFX_NAMES.includes(scene.sfx)) {
      warnings.push(`${where}: unknown sfx '${scene.sfx}' (use ${SFX_NAMES.join(", ")}); a whoosh is played instead.`);
    }
    if (scene.icon && lucideIconExists(scene.icon) === false) {
      warnings.push(`${where}: unknown icon '${scene.icon}' (not a Lucide icon name), so no icon is shown.`);
    }
    if (scene.hud && !HUD_NAMES.includes(scene.hud)) {
      warnings.push(`${where}: unknown hud '${scene.hud}' (use ${HUD_NAMES.join(", ")}); no read-out is shown.`);
    }
    if (scene.imagePath && scene.layout !== "feature") {
      warnings.push(`${where}: imagePath is only shown by the 'feature' layout.`);
    } else if (scene.imagePath && projectDir) {
      const abs = path.isAbsolute(scene.imagePath) ? scene.imagePath : path.join(projectDir, scene.imagePath);
      if (!fs.existsSync(abs)) warnings.push(`${where}: imagePath '${scene.imagePath}' does not exist, so no picture is shown.`);
    }
  });
  for (const [hud, sample] of Object.entries(PRODUCTION_HUDS)) {
    const where = scenes.map((scene, idx) => (scene.hud === hud ? idx + 1 : 0)).filter(Boolean);
    if (where.length === 0) continue;
    warnings.push(`Scene${where.length > 1 ? "s" : ""} ${where.join(", ")}: hud '${hud}' prints a production read-out ("${sample}") in the corner of the picture. Keep it only in a video about how videos are made; for any other subject use 'scene-counter' ("2 / 5") or leave hud out.`);
  }
  return warnings;
}

export function loadProject(projectDir) {
  const videoJsonPath = path.join(projectDir, "video.json");
  const scenesJsonPath = path.join(projectDir, "scenes.json");
  if (!fs.existsSync(videoJsonPath) || !fs.existsSync(scenesJsonPath)) {
    throw new Error(`Missing video.json or scenes.json in ${projectDir}. Run 'shotflow init ${projectDir}' first.`);
  }
  const config = JSON.parse(fs.readFileSync(videoJsonPath, "utf8"));
  const scenes = normalizeScenes(JSON.parse(fs.readFileSync(scenesJsonPath, "utf8")));
  return { config, scenes, warnings: [...validateVideoConfig(config), ...sceneWarnings(scenes, projectDir)] };
}

const NTSC_RATES = new Map([
  ["23.976", [24000, 1001]],
  ["23.98", [24000, 1001]],
  ["29.97", [30000, 1001]],
  ["59.94", [60000, 1001]],
]);

function gcd(a, b) {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * Parses a frame rate from the CLI or video.json.
 * Accepts integers, decimals, "num/den" rationals, and the NTSC shorthands (23.976 -> 24000/1001).
 * Returns `{ value, arg }` where `arg` is the exact rational string to hand to FFmpeg.
 */
export function parseFps(input) {
  const raw = String(input ?? "").trim();
  let num;
  let den;
  if (NTSC_RATES.has(raw)) {
    [num, den] = NTSC_RATES.get(raw);
  } else if (/^\d+\/\d+$/.test(raw)) {
    [num, den] = raw.split("/").map(Number);
  } else if (/^\d+(\.\d+)?$/.test(raw)) {
    num = Math.round(Number(raw) * 1000);
    den = 1000;
  } else {
    throw new Error(`Invalid fps '${raw}'. Use a number such as 24, 30, 60, 23.976 or a rational such as 30000/1001.`);
  }
  const value = num / den;
  if (!Number.isFinite(value) || value < 1 || value > 240) {
    throw new Error(`Invalid fps '${raw}'. Supported range is 1 to 240.`);
  }
  const g = gcd(num, den);
  num /= g;
  den /= g;
  return { value, arg: den === 1 ? String(num) : `${num}/${den}` };
}

/** CLI value wins, then video.json, then 30. */
export function resolveFps(cliFps, configFps) {
  const chosen = cliFps !== undefined && cliFps !== null && cliFps !== "" ? cliFps : configFps ?? 30;
  return parseFps(chosen);
}

/** Throws on values the renderer cannot honor; returns warnings for keys it does not know. */
export function validateVideoConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("video.json must be an object.");
  if (config.look !== undefined && !LOOKS[config.look]) {
    throw new Error(`video.json: unknown look '${config.look}'. Use one of: ${Object.keys(LOOKS).join(", ")}.`);
  }
  if (config.size !== undefined && !SIZES[config.size]) {
    throw new Error(`video.json: unknown size '${config.size}'. Use one of: ${Object.keys(SIZES).join(", ")}.`);
  }
  if (config.captions !== undefined && !["large", "bold", "subtle", "none", false].includes(config.captions)) {
    throw new Error(`video.json: unknown captions mode '${config.captions}'. Use large, bold, subtle, or none.`);
  }
  return Object.keys(config)
    .filter((k) => !VIDEO_KEYS.has(k))
    .map((k) => `video.json: unknown key '${k}' is ignored`);
}
