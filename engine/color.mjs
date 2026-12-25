/** Small WCAG color helpers used to keep generated text legible on brand-colored surfaces. */

function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex) {
  const m = String(hex).trim().replace("#", "");
  const full = m.length === 3 ? m.split("").map((ch) => ch + ch).join("") : m;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(hexA, hexB) {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** Picks the candidate with the best worst-case contrast against every background color. */
export function pickTextColor(backgrounds, candidates = ["#0b1120", "#ffffff"]) {
  let best = candidates[0];
  let bestScore = -1;
  for (const cand of candidates) {
    const score = Math.min(...backgrounds.map((bg) => contrastRatio(cand, bg)));
    if (score > bestScore) {
      best = cand;
      bestScore = score;
    }
  }
  return best;
}
