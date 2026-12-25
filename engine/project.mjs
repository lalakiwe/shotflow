/**
 * Project file loading and validation for Mode 1B (`video.json` + `scenes.json`).
 * Scene ids are used for temp file names, so they must be unique and path-safe.
 */
import fs from "node:fs";
import path from "node:path";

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
    return { ...scene, id };
  });
}

export function loadProject(projectDir) {
  const videoJsonPath = path.join(projectDir, "video.json");
  const scenesJsonPath = path.join(projectDir, "scenes.json");
  if (!fs.existsSync(videoJsonPath) || !fs.existsSync(scenesJsonPath)) {
    throw new Error(`Missing video.json or scenes.json in ${projectDir}. Run 'shotflow init ${projectDir}' first.`);
  }
  const config = JSON.parse(fs.readFileSync(videoJsonPath, "utf8"));
  const scenes = normalizeScenes(JSON.parse(fs.readFileSync(scenesJsonPath, "utf8")));
  return { config, scenes };
}
