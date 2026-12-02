/**
 * ShotFlow Mode 1C Reusable Procedural Style Kits
 * Inspired by alexgreensh/anidoodle (Apache-2.0) & cth9191/animate (MIT).
 * Every kit uses deterministic seeded math (no Math.random()) and supports
 * progressive reveal (0..1) so marks draw in authentic medium order.
 */

export function createRNG(seed) {
  let s = seed >>> 0;
  return function nextRand() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function easeOutExpo(x) {
  const t = clamp(x, 0, 1);
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

export function easeInOutCos(x) {
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1));
}

export function springOut(x) {
  const t = clamp(x, 0, 1);
  if (t >= 1) return 1;
  return 1 - Math.exp(-6.5 * t) * Math.cos(t * Math.PI * 3.2);
}

export function hash2(a, b, seed = 0) {
  const n = Math.sin(a * 12.9898 + b * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

export const STYLE_KITS = {
  embroidery: {
    id: "embroidery",
    label: "手工刺繡 (Embroidery)",
    mediumOrder: ["linen-weave", "satin-stitch", "chain-stitch", "french-knot"],
    drawLinenBackground(ctx, width, height, baseTop = "#F3EBDD", baseBot = "#E5D7C0") {
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, baseTop);
      bg.addColorStop(1, baseBot);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = "rgba(130, 108, 82, 0.08)";
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 4) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = 0; y < height; y += 4) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
    },
    chainStitch(ctx, points, color, progress = 1, lineWidth = 2.6, boil = 0) {
      if (points.length < 2 || progress <= 0) return;
      const totalSegs = points.length - 1;
      const maxSeg = totalSegs * clamp(progress, 0, 1);
      ctx.save();
      ctx.lineCap = "round";
      for (let i = 0; i < totalSegs; i++) {
        if (i >= maxSeg) break;
        const localP = clamp(maxSeg - i, 0, 1);
        const [x1, y1] = points[i];
        const [x2, y2] = points[i + 1];
        const dx = x2 - x1;
        const dy = y2 - y1;
        const dist = Math.hypot(dx, dy);
        const steps = Math.max(1, Math.floor(dist / 6));
        const visibleSteps = Math.ceil(steps * localP);
        for (let s = 0; s < visibleSteps; s++) {
          const t0 = s / steps;
          const t1 = Math.min(localP, (s + 0.85) / steps);
          if (t1 <= t0) continue;
          const sx = x1 + dx * t0 + (hash2(x1 + s, y1, boil) - 0.5) * 0.6;
          const sy = y1 + dy * t0 + (hash2(x1, y1 + s, boil) - 0.5) * 0.6;
          const ex = x1 + dx * t1;
          const ey = y1 + dy * t1;
          ctx.strokeStyle = "rgba(35, 22, 12, 0.25)";
          ctx.lineWidth = lineWidth + 1.1;
          ctx.beginPath();
          ctx.moveTo(sx + 0.7, sy + 0.9);
          ctx.lineTo(ex + 0.7, ey + 0.9);
          ctx.stroke();
          ctx.strokeStyle = color;
          ctx.lineWidth = lineWidth;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
      }
      ctx.restore();
    },
    satinStitchRect(ctx, x, y, w, h, color, progress = 1, angle = 0.2, spacing = 3.2) {
      if (progress <= 0) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const total = Math.ceil((w + h) / spacing);
      const limit = Math.floor(total * clamp(progress, 0, 1));
      ctx.lineCap = "round";
      for (let i = 0; i < limit; i++) {
        const px = x + i * spacing - h * Math.tan(angle) * 0.5;
        ctx.strokeStyle = i % 2 === 0 ? color : "rgba(255,255,255,0.14)";
        ctx.lineWidth = spacing * 0.82;
        ctx.beginPath();
        ctx.moveTo(px, y - 2);
        ctx.lineTo(px + h * Math.tan(angle), y + h + 2);
        ctx.stroke();
        if (i % 2 === 1) {
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.moveTo(px, y - 2);
          ctx.lineTo(px + h * Math.tan(angle), y + h + 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    },
    frenchKnot(ctx, x, y, r, color, progress = 1) {
      if (progress <= 0) return;
      const scale = springOut(progress);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.fillStyle = "rgba(35, 22, 12, 0.25)";
      ctx.beginPath();
      ctx.arc(0.8, 1.0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.beginPath();
      ctx.arc(-r * 0.28, -r * 0.28, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },

  crosshatch: {
    id: "crosshatch",
    label: "斜線排線素描 (Crosshatch)",
    mediumOrder: ["paper-base", "hatch-shadow", "ink-contour"],
    sketchLine(ctx, x1, y1, x2, y2, boil, amp = 1.1, progress = 1) {
      if (progress <= 0) return;
      const p = clamp(progress, 0, 1);
      const ex = x1 + (x2 - x1) * p;
      const ey = y1 + (y2 - y1) * p;
      const mx = (x1 + ex) * 0.5 + (hash2(x1, y1, boil) - 0.5) * 2.0 * amp;
      const my = (y1 + ey) * 0.5 + (hash2(x2, y2, boil) - 0.5) * 2.0 * amp;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, ex, ey);
      ctx.stroke();
    }
  },

  riso: {
    id: "riso",
    label: "孔版印刷 (Risograph)",
    mediumOrder: ["ink-drum-1", "ink-drum-2-misregister", "halftone-screen"],
    halftoneRect(ctx, x, y, w, h, color, step = 6, angle = 0.26, offsetX = 1.5, offsetY = 1.0) {
      ctx.save();
      ctx.fillStyle = color;
      for (let py = y; py < y + h; py += step) {
        for (let px = x; px < x + w; px += step) {
          const jitter = Math.sin(px * angle + py * angle) * 0.4;
          ctx.beginPath();
          ctx.arc(px + offsetX, py + offsetY, Math.max(0.9, step * 0.24 + jitter), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  },

  "pencil-watercolour": {
    id: "pencil-watercolour",
    label: "鉛筆與水彩 (Pencil & Watercolour)",
    mediumOrder: ["graphite-underdrawing", "light-wash", "dark-glaze"],
    washBlob(ctx, cx, cy, rx, ry, color, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.globalAlpha = 0.32 * p;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * p, ry * p, 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },

  "woodcut-ukiyo-e": {
    id: "woodcut-ukiyo-e",
    label: "浮世繪木刻 (Woodcut / Ukiyo-e)",
    mediumOrder: ["washi-ground", "color-blocks", "keyblock-ink"],
    printBlock(ctx, x, y, w, h, color, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    }
  },

  "cut-paper-collage": {
    id: "cut-paper-collage",
    label: "剪紙拼貼 (Cut Paper Collage)",
    mediumOrder: ["drop-shadow", "torn-paper-shape", "surface-grain"],
    tornRect(ctx, x, y, w, h, color, seed = 1) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.22)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let px = x; px <= x + w; px += 8) {
        ctx.lineTo(px, y + (hash2(px, y, seed) - 0.5) * 2.2);
      }
      for (let py = y; py <= y + h; py += 8) {
        ctx.lineTo(x + w + (hash2(x + w, py, seed) - 0.5) * 2.2, py);
      }
      for (let px = x + w; px >= x; px -= 8) {
        ctx.lineTo(px, y + h + (hash2(px, y + h, seed) - 0.5) * 2.2);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
};

export function getStyleKit(name) {
  return STYLE_KITS[name] || STYLE_KITS.embroidery;
}
