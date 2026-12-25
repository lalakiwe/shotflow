/**
 * ShotFlow Seeded Variation Planner, Self-Referential HUDs, Visual Gags & Catalog Batch Runner
 * Inspired by david-d2c2/motion-promo-reels:
 * - Prevents repetitive catalog videos by rotating scene order, transitions, HUDs, gags & themes
 * - Audits catalog items for unverified fields and flags them as `pending` (never fabricates specs)
 */

import fs from "node:fs";
import path from "node:path";
import { createRNG } from "./styles/index.mjs";
import { createStarterProject } from "./presets.mjs";
import { toSafeId } from "./project.mjs";
import { writeMusicWav } from "./music.mjs";
import { renderProject } from "./renderer.mjs";
import { checkVideo } from "./check.mjs";

export const SELF_REFERENTIAL_HUDS = ["frame-counter", "stitch-line", "tape-measure", "beat-pulse"];
export const VISUAL_GAGS = ["transparent-case", "diagonal-tilt", "endless-roll", "scale-compare"];

export const VARIATION_AXES = {
  sceneOrder: [
    ["hook", "product", "range", "facts", "price", "cta"],
    ["hook", "product", "facts", "range", "price", "cta"],
    ["hook", "product", "price", "facts", "range", "cta"],
    ["hook", "facts", "product", "range", "price", "cta"],
  ],
  productLayout: ["card", "blurred-backdrop", "arch-frame"],
  rangeLayout: ["pills", "ruler-stripes", "tile-grid"],
  factsLayout: ["checklist", "numbered-01-03", "stacked-cards"],
  priceStyle: ["big", "round-stamp", "hanging-tag"],
  transition: ["flash", "push", "iris", "diagonal", "blinds", "zoom"],
  hud: SELF_REFERENTIAL_HUDS,
  visualGag: VISUAL_GAGS,
  theme: [
    { name: "light", bg: "#FAF6EE", fg: "#1C1917", accent: "#C2410C" },
    { name: "dark", bg: "#141210", fg: "#F5F0E6", accent: "#F59E0B" },
    { name: "accent", bg: "#1E3A2F", fg: "#F7F3E9", accent: "#EAB308" },
  ],
  musicStyle: ["lofi", "upbeat-pop", "house", "jazz", "folk", "synthwave"],
};

export function auditCatalogFacts(items = [], requiredFields = ["price", "specs"]) {
  return items.map((item, idx) => {
    const id = item.id || `item_${String(idx + 1).padStart(2, "0")}`;
    const pendingFields = requiredFields.filter((f) => item[f] === undefined || item[f] === null || item[f] === "");
    return {
      id,
      verified: pendingFields.length === 0,
      pendingFields,
      status: pendingFields.length === 0 ? "confirmed" : "pending",
    };
  });
}

function relativeLuminance(hex) {
  const rgb = hex.replace("#", "").match(/.{2}/g).map((c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export function wcagContrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

export function parsePreferences(prefStr = "") {
  const out = {};
  for (const part of String(prefStr).split(/[,;\s]+/).filter(Boolean)) {
    const [k, v] = part.split("=");
    if (k && v) out[k.trim().toLowerCase()] = v.trim().toLowerCase();
  }
  return out;
}

export function createVariationPlan(items = [], opts = {}) {
  const baseSeed = opts.seed ?? 2026;
  const sensitiveCategory = Boolean(opts.sensitiveCategory);
  const prefs = typeof opts.preferences === "string" ? parsePreferences(opts.preferences) : (opts.preferences || {});
  const plans = [];

  items.forEach((item, idx) => {
    const rng = createRNG(baseSeed + idx * 7919);
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    let theme = pick(VARIATION_AXES.theme);
    if (prefs.colores === "claro" || prefs.colors === "light") theme = VARIATION_AXES.theme[0];
    if (prefs.colores === "oscuro" || prefs.colors === "dark") theme = VARIATION_AXES.theme[1];

    let musicStyle = sensitiveCategory ? "piano" : pick(VARIATION_AXES.musicStyle);
    if (prefs.musica === "tranquila" || prefs.music === "calm") musicStyle = "piano";
    if (prefs.musica === "energetic" || prefs.music === "upbeat") musicStyle = "upbeat-pop";

    const contrast = wcagContrastRatio(theme.bg, theme.fg);
    const factStatus = auditCatalogFacts([item])[0];

    plans.push({
      index: idx + 1,
      id: toSafeId(item.id, `item_${String(idx + 1).padStart(2, "0")}`), // doubles as the batch folder name
      title: item.title || item.name || `Variant ${idx + 1}`,
      seed: baseSeed + idx * 7919,
      sceneOrder: pick(VARIATION_AXES.sceneOrder),
      productLayout: pick(VARIATION_AXES.productLayout),
      rangeLayout: pick(VARIATION_AXES.rangeLayout),
      factsLayout: pick(VARIATION_AXES.factsLayout),
      priceStyle: pick(VARIATION_AXES.priceStyle),
      transition: sensitiveCategory ? "crossfade" : pick(VARIATION_AXES.transition),
      hud: pick(SELF_REFERENTIAL_HUDS),
      visualGag: item.gag || pick(VISUAL_GAGS),
      factStatus,
      theme: { ...theme, wcagContrast: contrast, wcagPass: contrast >= 4.5 },
      musicStyle,
      calmTone: sensitiveCategory,
    });
  });

  return plans;
}

export async function runCatalogBatch(items = [], outDir, opts = {}) {
  const plans = createVariationPlan(items, opts);
  fs.mkdirSync(outDir, { recursive: true });
  const results = [];

  for (const plan of plans) {
    const itemDir = path.join(outDir, plan.id);
    createStarterProject(itemDir, {
      format: opts.format || "vertical-short",
      look: plan.theme.name === "dark" ? "midnight" : "editorial",
      size: opts.size || "9:16",
      lang: opts.lang || "en",
      title: plan.title,
      force: true, // batch output folders are regenerated on every run
    });
    const bgmPath = path.join(itemDir, "bgm.wav");
    writeMusicWav(bgmPath, {
      style: plan.musicStyle,
      durationSec: opts.durationSec || 15,
      seed: plan.seed,
    });
    fs.writeFileSync(path.join(itemDir, "variation.json"), JSON.stringify(plan, null, 2));
    let videoPath = null;
    let qcPassed = null;
    if (opts.renderMp4) {
      const rendered = await renderProject(itemDir, { noTts: opts.noTts ?? true, chromePath: opts.chromePath });
      videoPath = rendered.videoPath;
      const qc = checkVideo(videoPath);
      qcPassed = qc.passed;
    }
    results.push({
      id: plan.id,
      dir: itemDir,
      bgmPath,
      videoPath,
      qcPassed,
      musicStyle: plan.musicStyle,
      transition: plan.transition,
      hud: plan.hud,
      visualGag: plan.visualGag,
      factStatus: plan.factStatus.status,
    });
  }

  return { count: results.length, outDir, items: results };
}
