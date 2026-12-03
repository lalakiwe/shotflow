/**
 * ShotFlow Organic Hand-Drawn Primitives & Rigged Interactive Character System
 * Inspired by alexgreensh/anidoodle (Apache-2.0):
 * - Polar organic blobs & wet-edge watercolor blooms
 * - Cold-press paper grain & tapered shadow hatching
 * - Faint pencil construction arcs & botanical sprigs
 * - Variable-width ink paths
 * - Detailed rigged character (fingered hands, eyelids, catchlights, ticking dial, socks/laces)
 */

import { clamp, createRNG, hash2 } from "./index.mjs";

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

export function paperGrainOverlay(ctx, width, height, seed = 77, alpha = 0.05) {
  const rng = createRNG(seed);
  ctx.save();
  for (let i = 0; i < 420; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const r = 0.5 + rng() * 1.1;
    ctx.fillStyle = i % 2 === 0 ? `rgba(82, 68, 52, ${alpha})` : `rgba(255, 252, 244, ${alpha * 1.2})`;
    ctx.fillRect(x, y, r, r);
  }
  ctx.restore();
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

export function wetEdgeWash(ctx, cx, cy, rx, ry, color, seed = 1, progress = 1) {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return;
  ctx.save();
  // Translucent wet interior
  ctx.globalAlpha = 0.26 * p;
  ctx.fillStyle = color;
  organicBlob(ctx, cx, cy, rx * p, ry * p, seed, 0.14);
  ctx.fill();
  // Capillary pigment ring along wet edge
  ctx.globalAlpha = 0.18 * p;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  organicBlob(ctx, cx, cy, rx * p, ry * p, seed, 0.14);
  ctx.stroke();
  // Inner darker pool offset
  ctx.globalAlpha = 0.18 * p;
  organicBlob(ctx, cx + rx * 0.08, cy + ry * 0.06, rx * 0.7 * p, ry * 0.7 * p, seed + 4, 0.18);
  ctx.fill();
  ctx.restore();
}

export function watercolorMultiWash(ctx, cx, cy, rx, ry, color, seed = 1, progress = 1) {
  wetEdgeWash(ctx, cx, cy, rx, ry, color, seed, progress);
}

export function layeredShadowHatch(ctx, x, y, w, h, spacing = 4.5, color = "rgba(52, 40, 32, 0.28)", progress = 1, seed = 5) {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.95;
  ctx.lineCap = "round";
  const count = Math.floor((w / spacing) * p);
  for (let i = 0; i < count; i++) {
    const sx = x + i * spacing;
    const j = (hash2(sx, y, seed) - 0.5) * 3;
    ctx.beginPath();
    ctx.moveTo(sx, y + j);
    ctx.lineTo(sx - h * 0.45, y + h + j);
    ctx.stroke();
  }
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
    const pt1 = points[i];
    const pt2 = points[i + 1];
    const x1 = Array.isArray(pt1) ? pt1[0] : pt1.x;
    const y1 = Array.isArray(pt1) ? pt1[1] : pt1.y;
    const x2 = Array.isArray(pt2) ? pt2[0] : pt2.x;
    const y2 = Array.isArray(pt2) ? pt2[1] : pt2.y;
    const tFrac = i / totalSegs;
    const pressure = 0.7 + 0.58 * Math.sin(tFrac * Math.PI);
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

export function botanicalSprig(ctx, x, y, len = 26, angle = -Math.PI / 2, leafColor = "#759E63", blossomColor = "#E88B84", progress = 1, boil = 0) {
  const p = clamp(progress, 0, 1);
  if (p <= 0) return;
  const tipX = x + Math.cos(angle) * len;
  const tipY = y + Math.sin(angle) * len;
  variableInkPath(ctx, [[x, y], [tipX, tipY]], "#384A32", 1.5, p, boil);
  if (p > 0.4) {
    wetEdgeWash(ctx, (x + tipX) * 0.5 - 4, (y + tipY) * 0.5, 4.5, 2.5, leafColor, 11, p);
    wetEdgeWash(ctx, (x + tipX) * 0.5 + 4, (y + tipY) * 0.5 - 3, 4.5, 2.5, leafColor, 17, p);
  }
  if (p > 0.7 && blossomColor) {
    wetEdgeWash(ctx, tipX, tipY, 5.5, 5.5, blossomColor, 29, p);
    ctx.fillStyle = "#F7D36A";
    ctx.beginPath();
    ctx.arc(tipX, tipY, 2.0, 0, Math.PI * 2);
    ctx.fill();
  }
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

  // Multi-wash background + grass + daisies
  wetEdgeWash(ctx, cx - 35, cy - 35, 95, 85, "#CBD5E1", 11, p);
  wetEdgeWash(ctx, cx + 30, cy - 25, 100, 92, "#E9C89B", 23, p);
  wetEdgeWash(ctx, cx, cy + 122, 134, 34, "#8BB174", 37, p);

  // Foreground botanical sprigs on grass
  botanicalSprig(ctx, cx - 96, cy + 122, 22, -Math.PI * 0.55 + Math.sin(t * 1.8) * 0.05, "#6E9B5D", "#F2A096", p, boil);
  botanicalSprig(ctx, cx + 92, cy + 124, 24, -Math.PI * 0.45 + Math.cos(t * 1.6) * 0.05, "#6E9B5D", "#F4CA64", p, boil);

  // Faint pencil construction guides
  constructionArc(ctx, cx, cy - 40 + breathe, 78, 0, Math.PI * 2);
  constructionArc(ctx, cx, cy + 45 + breathe, 66, 0, Math.PI * 2);

  // Legs, socks & laced boots
  for (const side of [-1, 1]) {
    const lx = cx + side * 22;
    variableInkPath(ctx, [[lx, cy + 78], [lx, cy + 110]], "#241E1A", 3.2, p, boil);
    wetEdgeWash(ctx, lx + side * 4, cy + 115, 16, 8, "#4B749F", 50 + side, p);
    variableInkPath(
      ctx,
      [[lx - 10, cy + 118], [lx + 14, cy + 118], [lx + 12, cy + 109], [lx - 8, cy + 109], [lx - 10, cy + 118]],
      "#241E1A",
      2.2,
      p,
      boil
    );
    // Tiny boot laces
    variableInkPath(ctx, [[lx - 3, cy + 111], [lx + 5, cy + 111]], "#FAF6EE", 1.2, p, boil);
  }

  // Articulated arms with wrist cuffs & 4-fingered hands
  const armLift = mood === "celebrate" ? -38 : Math.sin(t * 1.8) * 4;
  for (const side of [-1, 1]) {
    const sx = cx + side * 38;
    const sy = cy + 28 + breathe;
    const ex = cx + side * 74;
    const ey = cy + 62 + armLift;
    variableInkPath(ctx, [[sx, sy], [cx + side * 58, sy + 16 + armLift * 0.5], [ex, ey]], "#241E1A", 2.8, p, boil);
    // Wrist cuff
    wetEdgeWash(ctx, ex - side * 7, ey - 3, 7, 5, "#E89AA2", 65 + side, p);
    // Palm + 4 fingers
    wetEdgeWash(ctx, ex, ey, 10, 9, "#F7F3EC", 70 + side, p);
    for (let f = -1; f <= 2; f++) {
      const ang = (side > 0 ? 0.2 : Math.PI - 0.2) + f * 0.34;
      variableInkPath(
        ctx,
        [[ex, ey], [ex + Math.cos(ang) * 11, ey + Math.sin(ang) * 11]],
        "#241E1A",
        1.6,
        p,
        boil
      );
    }
  }

  // Torso + tapered shadow hatch + chest heart & energy dial
  wetEdgeWash(ctx, cx, cy + 46 + breathe, 42, 36, "#F7F3EC", 88, p);
  layeredShadowHatch(ctx, cx + 16, cy + 22 + breathe, 18, 46, 4.5, "rgba(45, 34, 28, 0.22)", p, 8);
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

  // Chest plate, heart & energy needle gauge
  wetEdgeWash(ctx, cx, cy + 40 + breathe, 24, 16, "#F8D775", 91, p);
  const hs = 1 + (mood === "celebrate" ? 0.22 : 0.06 * Math.sin(t * 3.5)) + energy * 0.1;
  ctx.save();
  ctx.translate(cx, cy + 39 + breathe);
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

  // Energy dial below heart
  const dialAng = -Math.PI * 0.8 + clamp(energy, 0, 1) * Math.PI * 0.6;
  variableInkPath(
    ctx,
    [[cx, cy + 68 + breathe], [cx + Math.cos(dialAng) * 11, cy + 68 + breathe + Math.sin(dialAng) * 11]],
    "#C2410C",
    1.8,
    p,
    boil
  );

  // Head + spring antenna + glowing bulb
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
  wetEdgeWash(ctx, hx + antSway, hy - 90, 12, 12, "#FFE074", 99, p);

  // Organic head + right-side shadow hatch + rivets
  wetEdgeWash(ctx, hx, hy, 56, 44, "#FAF7F2", 104, p);
  layeredShadowHatch(ctx, hx + 26, hy - 22, 22, 48, 4.5, "rgba(45, 34, 28, 0.18)", p, 14);
  ctx.save();
  ctx.strokeStyle = "#241E1A";
  ctx.lineWidth = 2.8;
  organicBlob(ctx, hx, hy, 54, 42, 3, 0.03);
  ctx.stroke();
  ctx.restore();

  // Ears + blush cheeks
  for (const side of [-1, 1]) {
    wetEdgeWash(ctx, hx + side * 56, hy + 2, 9, 13, "#E89AA2", 120 + side, p);
  }
  wetEdgeWash(ctx, hx - 30, hy + 10, 10, 6, "#F09CA4", 130, p);
  wetEdgeWash(ctx, hx + 30, hy + 10, 10, 6, "#F09CA4", 131, p);

  // Eyes with catchlights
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
      ctx.arc(ex, ey, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(ex - 1.2, ey - 1.2, 1.3, 0, Math.PI * 2);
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

  // Paper tooth grain overlay
  paperGrainOverlay(ctx, cx * 2, cy * 2, 77, 0.035);
}

/**
 * Generic medium-aware shape renderer for Mode 1C Canvas 2D scenes.
 * Supports watercolor, crosshatch, embroidery, riso, woodcut, pixel, and vector mediums.
 */
export function drawOrganicShape(ctx, pathFn, fillStyle, strokeColor, style = {}, seed = 1, lineWidth = 2.2) {
  const medium = style.medium || "watercolor";
  const dark = Boolean(style.dark);
  const accent = style.accent || "#c96f3b";

  ctx.save();
  pathFn(ctx);
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    if (medium === "watercolor") ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1.0;
  }

  if (medium === "crosshatch" || medium === "embroidery" || medium === "riso" || medium === "woodcut") {
    ctx.save();
    pathFn(ctx);
    ctx.clip();
    const w = ctx.canvas?.width || 540;
    const h = ctx.canvas?.height || 960;
    if (medium === "crosshatch") {
      layeredShadowHatch(ctx, 0, 0, w, h, 7.5, dark ? "rgba(255,255,255,0.18)" : "rgba(42,30,22,0.18)", 1, seed);
    } else if (medium === "embroidery") {
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.22)" : "rgba(60,40,25,0.22)";
      ctx.lineWidth = 1.4;
      for (let sx = 12; sx < w; sx += 12) {
        for (let sy = 12; sy < h; sy += 12) {
          ctx.beginPath();
          ctx.moveTo(sx - 3.5, sy - 3.5); ctx.lineTo(sx + 3.5, sy + 3.5);
          ctx.moveTo(sx + 3.5, sy - 3.5); ctx.lineTo(sx - 3.5, sy + 3.5);
          ctx.stroke();
        }
      }
    } else if (medium === "riso") {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.18;
      for (let sx = 10; sx < w; sx += 10) {
        for (let sy = 10; sy < h; sy += 10) {
          ctx.beginPath(); ctx.arc(sx, sy, 2.0, 0, Math.PI * 2); ctx.fill();
        }
      }
    } else if (medium === "woodcut") {
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.16)" : "rgba(30,20,14,0.20)";
      ctx.lineWidth = 1.3;
      for (let gy = 8; gy < h; gy += 9) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }
    }
    ctx.restore();
  }

  if (strokeColor) {
    pathFn(ctx);
    ctx.strokeStyle = strokeColor;
    if (medium === "embroidery") {
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = lineWidth * 1.15;
    } else if (medium === "woodcut") {
      ctx.lineWidth = lineWidth * 1.55;
    } else {
      ctx.lineWidth = lineWidth;
    }
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/**
 * Generic post-processing medium pass for all 35 ShotFlow styles.
 */
export function applyMediumPostProcess(ctx, canvas, style = {}, boil = 0) {
  const w = canvas.width;
  const h = canvas.height;
  const id = style.id || "";
  const medium = style.medium || "";

  if (medium === "pixel") {
    const off = document.createElement("canvas");
    off.width = Math.max(48, Math.round(w / 5));
    off.height = Math.max(48, Math.round(h / 5));
    off.getContext("2d").drawImage(canvas, 0, 0, off.width, off.height);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(off, 0, 0, w, h);
    if (id === "toy-brick") {
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      for (let bx = 8; bx < w; bx += 20) {
        for (let by = 8; by < h; by += 20) {
          ctx.beginPath(); ctx.arc(bx, by, 3, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    ctx.restore();
  } else if (id === "cyanotype-blueprint" || id === "math") {
    ctx.save();
    ctx.globalCompositeOperation = "color";
    ctx.fillStyle = style.bg || "#123458";
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = "rgba(147, 197, 253, 0.16)";
    ctx.lineWidth = 1;
    for (let gx = 0; gx < w; gx += 36) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
    for (let gy = 0; gy < h; gy += 36) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke(); }
    ctx.restore();
  } else if (id === "sumi-e" || id === "charcoal-erasure" || id === "single-line-engraving" || id === "scratchboard" || id === "chalkboard") {
    ctx.save();
    ctx.globalCompositeOperation = "saturation";
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);
    if (style.dark) {
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = style.bg || "#1f3027";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  } else if (id === "vintage-scrapbook" || id === "newsprint-halftone") {
    ctx.save();
    ctx.globalCompositeOperation = "color";
    ctx.fillStyle = "#8c6d46";
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else if (id === "riso") {
    ctx.save();
    ctx.globalAlpha = 0.10;
    ctx.fillStyle = style.accent || "#e63946";
    ctx.fillRect(3, -2, w, h);
    ctx.restore();
  } else if (id === "painted-oil" || id === "broken-colour") {
    const dRng = createRNG(707 + boil);
    ctx.save();
    ctx.globalAlpha = 0.12;
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = i % 2 === 0 ? (style.accent || "#c96f3b") : (style.accent2 || "#3d5a80");
      ctx.beginPath();
      ctx.ellipse(dRng() * w, dRng() * h, 10, 4, dRng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
