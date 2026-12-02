/**
 * ShotFlow Seeded Variation Planner (Catalog & A/B/C Reels)
 * Inspired by david-d2c2/motion-promo-reels:
 * Prevents repetitive catalog videos by rotating scene order, transitions,
 * badge styles, WCAG-verified themes, and music keys deterministically.
 */

import { createRNG } from "./styles/index.mjs";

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
  theme: [
    { name: "light", bg: "#FAF6EE", fg: "#1C1917", accent: "#C2410C" },
    { name: "dark", bg: "#141210", fg: "#F5F0E6", accent: "#F59E0B" },
    { name: "accent", bg: "#1E3A2F", fg: "#F7F3E9", accent: "#EAB308" },
  ],
  musicStyle: ["lofi", "upbeat-pop", "house", "jazz", "folk", "synthwave"],
};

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

export function createVariationPlan(items = [], opts = {}) {
  const baseSeed = opts.seed ?? 2026;
  const sensitiveCategory = Boolean(opts.sensitiveCategory);
  const plans = [];

  items.forEach((item, idx) => {
    const rng = createRNG(baseSeed + idx * 7919);
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const theme = pick(VARIATION_AXES.theme);
    const contrast = wcagContrastRatio(theme.bg, theme.fg);

    plans.push({
      index: idx + 1,
      id: item.id || `item_${String(idx + 1).padStart(2, "0")}`,
      title: item.title || item.name || `Variant ${idx + 1}`,
      seed: baseSeed + idx * 7919,
      sceneOrder: pick(VARIATION_AXES.sceneOrder),
      productLayout: pick(VARIATION_AXES.productLayout),
      rangeLayout: pick(VARIATION_AXES.rangeLayout),
      factsLayout: pick(VARIATION_AXES.factsLayout),
      priceStyle: pick(VARIATION_AXES.priceStyle),
      transition: sensitiveCategory ? "crossfade" : pick(VARIATION_AXES.transition),
      theme: { ...theme, wcagContrast: contrast, wcagPass: contrast >= 4.5 },
      musicStyle: sensitiveCategory ? "piano" : pick(VARIATION_AXES.musicStyle),
      calmTone: sensitiveCategory,
    });
  });

  return plans;
}
