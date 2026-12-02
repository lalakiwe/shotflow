/**
 * ShotFlow Closed-Form Spring Physics & 13 Shape-Morph Transitions
 * Inspired by cth9191/animate:
 * - Closed-form damped harmonic oscillator (pure function of t, zero state drift)
 * - 13 procedural Canvas 2D shape-morph transitions between scenes
 */

import { clamp, hash2 } from "./styles/index.mjs";

/**
 * Closed-form damped harmonic spring solver at time t >= 0.
 * Returns normalized progress (0 -> 1) or interpolated value between from..to.
 */
export function closedFormSpring(
  t,
  { stiffness = 180, damping = 18, mass = 1, from = 0, to = 1, velocity = 0 } = {}
) {
  if (t <= 0) return from;
  const omega0 = Math.sqrt(Math.max(0.001, stiffness) / Math.max(0.001, mass));
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));

  let disp; // normalized displacement from target (1 -> 0)
  if (zeta < 1 - 1e-4) {
    // Underdamped
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const A = 1;
    const B = (zeta * omega0 - velocity) / omegaD;
    disp = Math.exp(-zeta * omega0 * t) * (A * Math.cos(omegaD * t) + B * Math.sin(omegaD * t));
  } else if (Math.abs(zeta - 1) <= 1e-4) {
    // Critically damped
    disp = Math.exp(-omega0 * t) * (1 + (omega0 - velocity) * t);
  } else {
    // Overdamped
    const s = Math.sqrt(zeta * zeta - 1);
    const r1 = -omega0 * (zeta - s);
    const r2 = -omega0 * (zeta + s);
    const c2 = (r1 + velocity) / (r1 - r2);
    const c1 = 1 - c2;
    disp = c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);
  }

  const norm = 1 - disp;
  return from + (to - from) * norm;
}

export const SHAPE_MORPH_TRANSITIONS = [
  "circle-iris",
  "diamond-wipe",
  "diagonal-slice",
  "watercolor-bloom",
  "ink-splatter",
  "curtain-split",
  "hexagon-grid",
  "spiral-unroll",
  "paper-fold",
  "venetian-blinds",
  "radial-clock",
  "brush-sweep",
  "pixel-dissolve",
];

/**
 * Renders a deterministic shape-morph transition mask/overlay onto a Canvas 2D context.
 * progress: 0 (open) -> 1 (covered)
 */
export function renderShapeMorph(
  ctx,
  width,
  height,
  progress,
  type = "circle-iris",
  { color = "#14100d", accent = "#d97706", seed = 42 } = {}
) {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return;

  ctx.save();
  ctx.fillStyle = color;
  const cx = width * 0.5;
  const cy = height * 0.5;
  const maxR = Math.hypot(cx, cy) * 1.05;

  switch (type) {
    case "circle-iris": {
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * p, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "diamond-wipe": {
      const r = (width + height) * 0.65 * p;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "diagonal-slice": {
      ctx.beginPath();
      const span = (width + height) * p;
      ctx.moveTo(0, 0);
      ctx.lineTo(span, 0);
      ctx.lineTo(0, span);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "watercolor-bloom": {
      const blobs = 7;
      for (let i = 0; i < blobs; i++) {
        const bx = hash2(i, 1, seed) * width;
        const by = hash2(i, 2, seed) * height;
        const br = maxR * 0.68 * clamp(p * 1.25 - i * 0.04, 0, 1);
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "ink-splatter": {
      const drops = 18;
      for (let i = 0; i < drops; i++) {
        const dx = hash2(i, 3, seed) * width;
        const dy = hash2(i, 4, seed) * height;
        const dr = maxR * 0.35 * p * (0.5 + hash2(i, 5, seed));
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "curtain-split": {
      const w = (width * 0.5) * p;
      ctx.fillRect(0, 0, w, height);
      ctx.fillRect(width - w, 0, w, height);
      break;
    }
    case "hexagon-grid": {
      const size = Math.max(36, Math.min(width, height) / 8);
      const cols = Math.ceil(width / size) + 1;
      const rows = Math.ceil(height / size) + 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const delay = ((r + c) / (rows + cols)) * 0.55;
          const lp = clamp((p - delay) / 0.45, 0, 1);
          if (lp <= 0) continue;
          const hx = c * size + (r % 2 ? size * 0.5 : 0);
          const hy = r * size * 0.86;
          const hr = size * 0.62 * lp;
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k * Math.PI) / 3;
            const px = hx + Math.cos(a) * hr;
            const py = hy + Math.sin(a) * hr;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
        }
      }
      break;
    }
    case "spiral-unroll": {
      const rings = 12;
      for (let i = 0; i < rings; i++) {
        const lp = clamp(p * 1.4 - (i / rings) * 0.4, 0, 1);
        ctx.strokeStyle = i % 2 === 0 ? color : accent;
        ctx.lineWidth = (maxR / rings) * 1.35 * lp;
        ctx.beginPath();
        ctx.arc(cx, cy, ((i + 0.5) / rings) * maxR, 0, Math.PI * 2 * lp);
        ctx.stroke();
      }
      break;
    }
    case "paper-fold": {
      const foldX = width * p;
      ctx.fillRect(0, 0, foldX, height);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(Math.max(0, foldX - 18), 0, 18, height);
      break;
    }
    case "venetian-blinds": {
      const slats = 10;
      const slatH = height / slats;
      for (let i = 0; i < slats; i++) {
        ctx.fillRect(0, i * slatH, width, slatH * p);
      }
      break;
    }
    case "radial-clock": {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, maxR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "brush-sweep": {
      const bands = 6;
      const bandH = height / bands;
      for (let i = 0; i < bands; i++) {
        const lp = clamp(p * 1.3 - i * 0.05, 0, 1);
        const bw = width * lp;
        if (i % 2 === 0) ctx.fillRect(0, i * bandH, bw, bandH + 1);
        else ctx.fillRect(width - bw, i * bandH, bw, bandH + 1);
      }
      break;
    }
    case "pixel-dissolve":
    default: {
      const cell = Math.max(16, Math.floor(Math.min(width, height) / 18));
      for (let y = 0; y < height; y += cell) {
        for (let x = 0; x < width; x += cell) {
          if (hash2(x, y, seed) <= p) {
            ctx.fillRect(x, y, cell + 0.5, cell + 0.5);
          }
        }
      }
      break;
    }
  }
  ctx.restore();
}
