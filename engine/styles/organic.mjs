/**
 * ShotFlow Organic Hand-Drawn Primitives & Rigged Interactive Character System
 * Inspired by alexgreensh/anidoodle (Apache-2.0):
 * - Polar organic blobs (no stiff fillRect)
 * - Faint pencil construction arcs
 * - Multi-layer translucent watercolor washes
 * - Variable-width ink paths
 * - Parameterized rigged character state machine (head, eyes, blush, antenna, arms, mood)
 */

import { clamp, hash2, springOut } from "./index.mjs";

export function organicBlob(ctx, cx, cy, rx, ry, seed = 1, irregularity = 0.12, steps = 36) {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wobble =
      1 +
      irregularity * Math.sin(a * 3 + seed * 1.7) +
      irregularity * 0.55 * Math.cos(a * 5 - seed * 2.3);
    const px = cx + Math.cos(a) * rx * wobble;
    const py = cy + Math.sin(a) * ry * wobble;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function constructionArc(ctx, cx, cy, r, startAng = 0, endAng = Math.PI * 2, color = "rgba(95, 85, 78, 0.22)") {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.9;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, startAng, endAng);
  ctx.stroke();
  ctx.restore();
}

export function watercolorMultiWash(ctx, cx, cy, rx, ry, color, seed = 1, progress = 1) {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return;
  ctx.save();
  // Outer translucent wet wash
  ctx.globalAlpha = 0.28 * p;
  ctx.fillStyle = color;
  organicBlob(ctx, cx, cy, rx * p, ry * p, seed, 0.14);
  ctx.fill();
  // Inner darker pigment pool slightly offset
  ctx.globalAlpha = 0.22 * p;
  organicBlob(ctx, cx + rx * 0.08, cy + ry * 0.06, rx * 0.72 * p, ry * 0.72 * p, seed + 4, 0.18);
  ctx.fill();
  ctx.restore();
}

export function variableInkPath(ctx, points, color = "#241E1A", baseWidth = 2.4, progress = 1, boil = 0) {
  const p = clamp(progress, 0, 1);
  if (points.length < 2 || p <= 0) return;
  const totalSegs = points.length - 1;
  const maxSeg = totalSegs * p;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < totalSegs; i++) {
    if (i >= maxSeg) break;
    const localP = clamp(maxSeg - i, 0, 1);
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const tFrac = i / totalSegs;
    const pressure = 0.72 + 0.55 * Math.sin(tFrac * Math.PI);
    const jx = (hash2(x2, y2, boil + i) - 0.5) * 0.85;
    const jy = (hash2(y2, x2, boil + i) - 0.5) * 0.85;
    ctx.lineWidth = baseWidth * pressure;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + (x2 - x1) * localP + jx, y1 + (y2 - y1) * localP + jy);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawRiggedCharacter(ctx, cx, cy, state = {}) {
  const {
    lookX = 0,
    lookY = 0,
    mood = "idle", // idle | curious | lookAway | celebrate
    energy = 0.4,
    t = 0,
    progress = 1,
  } = state;

  const p = clamp(progress, 0, 1);
  const boil = Math.floor(t * 8);
  const breathe = Math.sin(t * 2.2) * 2.0;

  // Background watercolor blooms + grass
  watercolorMultiWash(ctx, cx - 35, cy - 35, 95, 85, "#CBD5E1", 11, p);
  watercolorMultiWash(ctx, cx + 30, cy - 25, 100, 92, "#E9C89B", 23, p);
  watercolorMultiWash(ctx, cx, cy + 122, 130, 32, "#8BB174", 37, p);

  // Faint pencil construction guides
  constructionArc(ctx, cx, cy - 40 + breathe, 78, 0, Math.PI * 2);
  constructionArc(ctx, cx, cy + 45 + breathe, 66, 0, Math.PI * 2);

  // Legs & boots
  for (const side of [-1, 1]) {
    const lx = cx + side * 22;
    variableInkPath(ctx, [[lx, cy + 78], [lx, cy + 112]], "#241E1A", 3.2, p, boil);
    watercolorMultiWash(ctx, lx + side * 4, cy + 115, 16, 8, "#4B749F", 50 + side, p);
    variableInkPath(
      ctx,
      [[lx - 10, cy + 118], [lx + 14, cy + 118], [lx + 12, cy + 109], [lx - 8, cy + 109], [lx - 10, cy + 118]],
      "#241E1A",
      2.2,
      p,
      boil
    );
  }

  // Arms (raise in celebrate mood, relaxed otherwise)
  const armLift = mood === "celebrate" ? -38 : Math.sin(t * 1.8) * 4;
  for (const side of [-1, 1]) {
    const sx = cx + side * 38;
    const sy = cy + 28 + breathe;
    const ex = cx + side * 72;
    const ey = cy + 62 + armLift;
    variableInkPath(ctx, [[sx, sy], [cx + side * 58, sy + 16 + armLift * 0.5], [ex, ey]], "#241E1A", 2.8, p, boil);
    watercolorMultiWash(ctx, ex, ey, 11, 10, "#F3EFEA", 70 + side, p);
  }

  // Torso + chest heart gauge
  watercolorMultiWash(ctx, cx, cy + 46 + breathe, 42, 36, "#F7F3EC", 88, p);
  variableInkPath(
    ctx,
    [
      [cx - 38, cy + 14 + breathe],
      [cx + 38, cy + 14 + breathe],
      [cx + 34, cy + 80 + breathe],
      [cx - 34, cy + 80 + breathe],
      [cx - 38, cy + 14 + breathe],
    ],
    "#241E1A",
    2.8,
    p,
    boil
  );
  // Chest plate & glowing heart
  watercolorMultiWash(ctx, cx, cy + 42 + breathe, 24, 18, "#F8D775", 91, p);
  const hs = 1 + (mood === "celebrate" ? 0.22 : 0.06 * Math.sin(t * 3.5)) + energy * 0.1;
  ctx.save();
  ctx.translate(cx, cy + 42 + breathe);
  ctx.scale(hs, hs);
  ctx.fillStyle = "#E06D75";
  ctx.beginPath();
  ctx.arc(-4.5, -3, 5, 0, Math.PI * 2);
  ctx.arc(4.5, -3, 5, 0, Math.PI * 2);
  ctx.moveTo(-9.5, -1);
  ctx.lineTo(0, 10);
  ctx.lineTo(9.5, -1);
  ctx.fill();
  ctx.restore();

  // Head + antenna
  const hx = cx + lookX * 5;
  const hy = cy - 42 + breathe + lookY * 3;
  const antSway = lookX * 10 + Math.sin(t * 2.6) * 4;
  variableInkPath(
    ctx,
    [[hx, hy - 44], [hx + antSway * 0.4, hy - 66], [hx + antSway, hy - 84]],
    "#241E1A",
    2.2,
    p,
    boil
  );
  watercolorMultiWash(ctx, hx + antSway, hy - 90, 12, 12, "#FFE074", 99, p);

  // Rounded organic head
  watercolorMultiWash(ctx, hx, hy, 56, 44, "#FAF7F2", 104, p);
  ctx.save();
  ctx.strokeStyle = "#241E1A";
  ctx.lineWidth = 2.8;
  organicBlob(ctx, hx, hy, 54, 42, 3, 0.03);
  ctx.stroke();
  ctx.restore();

  // Ears
  for (const side of [-1, 1]) {
    watercolorMultiWash(ctx, hx + side * 56, hy + 2, 9, 13, "#E89AA2", 120 + side, p);
  }

  // Blush cheeks
  watercolorMultiWash(ctx, hx - 30, hy + 10, 10, 6, "#F09CA4", 130, p);
  watercolorMultiWash(ctx, hx + 30, hy + 10, 10, 6, "#F09CA4", 131, p);

  // Eyes (react to mood: lookAway looks far right; celebrate makes happy arcs)
  const eyeOffX = mood === "lookAway" ? 10 : lookX * 7;
  const eyeOffY = mood === "lookAway" ? -3 : lookY * 4;
  for (const side of [-1, 1]) {
    const ex = hx + side * 20 + eyeOffX;
    const ey = hy - 2 + eyeOffY;
    ctx.strokeStyle = "#241E1A";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    if (mood === "celebrate" || mood === "idle") {
      ctx.arc(ex, ey + 2, 6, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    } else {
      ctx.fillStyle = "#241E1A";
      ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Mouth
  ctx.strokeStyle = "#241E1A";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  if (mood === "lookAway") {
    ctx.moveTo(hx - 5, hy + 12);
    ctx.lineTo(hx + 6, hy + 11);
  } else {
    ctx.arc(hx + eyeOffX * 0.3, hy + 9, 7, 0.15 * Math.PI, 0.85 * Math.PI);
  }
  ctx.stroke();
}
