/**
 * ShotFlow Mode 1C Reusable Procedural Style Kits (All 35 Styles)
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

function progressivePolyline(ctx, points, color, progress = 1, lineWidth = 2, jitterAmp = 0, boil = 0) {
  const p = clamp(progress, 0, 1);
  if (points.length < 2 || p <= 0) return;
  const totalSegs = points.length - 1;
  const maxSeg = totalSegs * p;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 0; i < totalSegs; i++) {
    if (i >= maxSeg) break;
    const localP = clamp(maxSeg - i, 0, 1);
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const ex = x1 + (x2 - x1) * localP + (jitterAmp ? (hash2(x2, y2, boil + i) - 0.5) * jitterAmp : 0);
    const ey = y1 + (y2 - y1) * localP + (jitterAmp ? (hash2(y2, x2, boil + i) - 0.5) * jitterAmp : 0);
    ctx.lineTo(ex, ey);
  }
  ctx.stroke();
  ctx.restore();
}

function fillGradientRect(ctx, width, height, topColor, botColor) {
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, topColor);
  bg.addColorStop(1, botColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
}

export const STYLE_KITS = {
  // =========================================================================
  // 1. INK, PENCIL & WASH (15 Styles)
  // =========================================================================
  crosshatch: {
    id: "crosshatch",
    label: "斜線排線素描 (Crosshatch)",
    mediumOrder: ["paper-base", "hatch-shadow", "ink-contour"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F6ECD9", "#E8D7BC");
    },
    sketchLine(ctx, x1, y1, x2, y2, boil = 0, amp = 1.1, progress = 1) {
      const p = clamp(progress, 0, 1);
      if (p <= 0) return;
      const ex = x1 + (x2 - x1) * p;
      const ey = y1 + (y2 - y1) * p;
      const mx = (x1 + ex) * 0.5 + (hash2(x1, y1, boil) - 0.5) * 2.0 * amp;
      const my = (y1 + ey) * 0.5 + (hash2(x2, y2, boil) - 0.5) * 2.0 * amp;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, ex, ey);
      ctx.stroke();
    },
    hatchBox(ctx, x, y, w, h, spacing = 8, boil = 0, color = "rgba(56, 38, 28, 0.24)") {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.strokeStyle = color; ctx.lineWidth = 0.85;
      for (let d = -h; d < w + h; d += spacing) {
        this.sketchLine(ctx, x + d, y, x + d - h * 0.7, y + h, boil + d * 0.1, 0.6, 1);
      }
      ctx.restore();
    }
  },

  sketchbook: {
    id: "sketchbook",
    label: "筆記本手繪 (Sketchbook)",
    mediumOrder: ["spiral-paper", "graphite-line", "highlighter-sweep"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FAF6EE", "#EFE8D8");
      ctx.strokeStyle = "rgba(120, 150, 190, 0.16)";
      ctx.lineWidth = 1;
      for (let y = 36; y < height; y += 22) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
      }
      ctx.fillStyle = "#C8BFB0";
      for (let y = 18; y < height; y += 24) {
        ctx.beginPath(); ctx.arc(10, y, 3.5, 0, Math.PI * 2); ctx.fill();
      }
    },
    highlighterSweep(ctx, x, y, w, h, color = "rgba(255, 224, 92, 0.55)", progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w * p, h);
      ctx.restore();
    },
    graphiteLine(ctx, pts, progress = 1, boil = 0) {
      progressivePolyline(ctx, pts, "#333338", progress, 1.8, 0.9, boil);
    }
  },

  "pencil-watercolour": {
    id: "pencil-watercolour",
    label: "鉛筆與水彩 (Pencil & Watercolour)",
    mediumOrder: ["graphite-underdrawing", "light-wash", "dark-glaze"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FBF7EF", "#F0E6D2");
    },
    pencilSketch(ctx, pts, progress = 1, boil = 0) {
      progressivePolyline(ctx, pts, "rgba(74, 68, 62, 0.75)", progress, 1.4, 1.1, boil);
    },
    washBlob(ctx, cx, cy, rx, ry, color, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.globalAlpha = 0.34 * p;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * p, ry * p, 0.04, 0, Math.PI * 2);
      ctx.fill();
      // Pigment gathers where the wet patch ends.
      ctx.globalAlpha = 0.2 * p;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, Math.min(rx, ry) * 0.05);
      ctx.stroke();
      ctx.restore();
    },
    // A filled outline as a watercolour wash: thin pigment over the paper, uneven (darker pools, lighter
    // blooms), darker where it dried at the edge, and a little off the pencil line. The pattern depends on
    // the seed and the shape's own box only, so it travels with the shape and does not flicker.
    washFill(ctx, points, color, alpha = 0.85, seed = 1) {
      if (points.length < 3) return;
      const xs = points.map((q) => q[0]);
      const ys = points.map((q) => q[1]);
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      const w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
      const size = Math.max(8, Math.min(w, h));
      const rng = createRNG(1009 + Math.round(seed * 97) + points.length * 31);
      // The brush does not follow the outline exactly: long edges get a slow wobble.
      const edge = [];
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % points.length];
        const len = Math.hypot(bx - ax, by - ay);
        const parts = Math.max(1, Math.min(14, Math.round(len / (size * 0.3))));
        for (let k = 0; k < parts; k++) {
          const u = k / parts;
          const push = k === 0 ? 0 : (rng() - 0.5) * size * 0.03;
          edge.push([ax + (bx - ax) * u - ((by - ay) / (len || 1)) * push, ay + (by - ay) * u + ((bx - ax) / (len || 1)) * push]);
        }
      }
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(edge[0][0], edge[0][1]);
        for (let i = 1; i < edge.length; i++) {
          const [px, py] = edge[i];
          const [nx, ny] = edge[(i + 1) % edge.length];
          ctx.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2);
        }
        ctx.closePath();
      };
      ctx.save();
      const base = ctx.globalAlpha * alpha;
      ctx.translate(size * 0.018, size * 0.012);
      trace();
      ctx.clip();
      // The colour with another opacity (the canvas normalises any CSS colour to #rrggbb or rgba()).
      const tone = (css, a) => {
        ctx.fillStyle = css;
        const c = String(ctx.fillStyle);
        const rgb = c[0] === "#" ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3);
        return "rgba(" + rgb.join(",") + "," + a + ")";
      };
      ctx.fillStyle = color;
      ctx.globalAlpha = base * 0.55;
      ctx.fillRect(x0 - 2, y0 - 2, w + 4, h + 4);
      // Soft patches: pigment that settled thicker, and blooms where water pushed it away.
      ctx.globalAlpha = base;
      for (let i = 0; i < 10; i++) {
        const cx = x0 + rng() * w;
        const cy = y0 + rng() * h;
        const r = size * (0.35 + rng() * 0.5);
        const bloom = i % 3 === 2;
        const stretch = 0.6 + rng() * 0.8;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rng() * Math.PI);
        ctx.scale(1, stretch);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, bloom ? "rgba(251,247,239,0.42)" : tone(color, 0.3));
        g.addColorStop(0.55, bloom ? "rgba(251,247,239,0.2)" : tone(color, 0.16));
        g.addColorStop(1, bloom ? "rgba(251,247,239,0)" : tone(color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.restore();
      }
      // The wet edge: the wash dries darkest along its outline (the clip keeps the inner half of each line).
      ctx.strokeStyle = color;
      ctx.lineJoin = "round";
      for (const [share, a] of [[0.16, 0.13], [0.1, 0.16], [0.05, 0.22], [0.02, 0.32]]) {
        ctx.globalAlpha = base * a;
        ctx.lineWidth = Math.max(2, size * share);
        trace();
        ctx.stroke();
      }
      ctx.restore();
    }
  },

  "ink-line-wash": {
    id: "ink-line-wash",
    label: "墨線淡彩 (Ink & Line-Wash)",
    mediumOrder: ["transparent-wash", "flexible-nib-ink", "accent-highlight"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F7F1E3", "#E9DFCA");
    },
    washLayer(ctx, x, y, w, h, color, progress = 1) {
      ctx.save();
      ctx.globalAlpha = 0.42 * easeOutExpo(progress);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    },
    nibContour(ctx, pts, color = "#1E1916", progress = 1, boil = 0) {
      progressivePolyline(ctx, pts, color, progress, 2.2, 0.8, boil);
    }
  },

  "folk-tale-storybook": {
    id: "folk-tale-storybook",
    label: "民俗故事繪本 (Folk-Tale Storybook)",
    mediumOrder: ["warm-parchment", "flat-folk-shape", "decorative-flourish"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F4E8D1", "#E5D0AD");
    },
    folkMotif(ctx, cx, cy, r, color, progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.fillStyle = color;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, r * 0.35, r * 0.2, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  },

  storybook: {
    id: "storybook",
    label: "兒童繪本 (Storybook)",
    mediumOrder: ["soft-ground", "gouache-shape", "warm-ink-outline"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FFF8EC", "#F3E4CC");
    },
    drawShape(ctx, x, y, w, h, fill, stroke = "#4B3626", progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(s, s);
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.0;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  },

  "sumi-e": {
    id: "sumi-e",
    label: "水墨畫 (Sumi-e)",
    mediumOrder: ["xuan-paper", "dry-brush-wash", "calligraphic-stroke"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F4EFE6", "#E7DFD0");
    },
    brushStroke(ctx, pts, color = "rgba(24, 24, 26, 0.88)", progress = 1, maxW = 8) {
      const p = clamp(progress, 0, 1);
      if (pts.length < 2 || p <= 0) return;
      progressivePolyline(ctx, pts, color, p, maxW * (0.4 + 0.6 * p), 1.2, 0);
    }
  },

  ballpoint: {
    id: "ballpoint",
    label: "原子筆素描 (Ballpoint)",
    mediumOrder: ["paper-sheet", "dense-cross-hatching", "deep-ink-contour"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F7F8FA", "#EBEEF4");
    },
    ballpointHatch(ctx, x, y, w, h, color = "rgba(26, 52, 118, 0.35)", progress = 1) {
      const p = clamp(progress, 0, 1);
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 0.75;
      const limit = Math.floor((w / 4) * p);
      for (let i = 0; i < limit; i++) {
        ctx.beginPath(); ctx.moveTo(x + i * 4, y); ctx.lineTo(x + i * 4 - 8, y + h); ctx.stroke();
      }
      ctx.restore();
    }
  },

  "coloured-pencil": {
    id: "coloured-pencil",
    label: "色鉛筆 (Coloured Pencil)",
    mediumOrder: ["tooth-paper", "layered-grain-fill", "burnished-edge"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FAF5EA", "#EFE6D5");
    },
    pencilFill(ctx, x, y, w, h, color, progress = 1) {
      const p = clamp(progress, 0, 1);
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 2.0; ctx.globalAlpha = 0.65;
      const cols = Math.floor((w / 2.8) * p);
      for (let i = 0; i < cols; i++) {
        ctx.beginPath(); ctx.moveTo(x + i * 2.8, y); ctx.lineTo(x + i * 2.8 + 4, y + h); ctx.stroke();
      }
      ctx.restore();
    }
  },

  crayon: {
    id: "crayon",
    label: "蠟筆塗鴉 (Crayon)",
    mediumOrder: ["rough-paper", "waxy-broken-stroke", "bold-outline"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FFF9EE", "#F4EBD9");
    },
    crayonLine(ctx, pts, color, progress = 1, boil = 0) {
      progressivePolyline(ctx, pts, color, progress, 4.5, 2.2, boil);
    }
  },

  "charcoal-erasure": {
    id: "charcoal-erasure",
    label: "炭筆擦白 (Charcoal Erasure)",
    mediumOrder: ["toned-charcoal-ground", "kneaded-eraser-light", "compressed-charcoal-dark"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#4A4642", "#2D2A27");
    },
    eraseHighlight(ctx, cx, cy, r, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.fillStyle = "rgba(240, 232, 220, 0.72)";
      ctx.beginPath(); ctx.arc(cx, cy, r * p, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  },

  chalkboard: {
    id: "chalkboard",
    label: "黑板粉筆 (Chalkboard)",
    mediumOrder: ["slate-board", "dusty-chalk-stroke", "colored-chalk-accent"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#23352C", "#18261F");
    },
    chalkLine(ctx, pts, color = "rgba(248, 246, 238, 0.88)", progress = 1, boil = 0) {
      progressivePolyline(ctx, pts, color, progress, 2.6, 1.4, boil);
    }
  },

  stipple: {
    id: "stipple",
    label: "點畫素描 (Stipple)",
    mediumOrder: ["ivory-card", "dot-density-shading", "fine-ink-dots"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FAF6ED", "#EDE4D3");
    },
    stippleBox(ctx, x, y, w, h, count = 120, color = "#231F1D", progress = 1, seed = 7) {
      const rng = createRNG(seed);
      const limit = Math.floor(count * clamp(progress, 0, 1));
      ctx.save();
      ctx.fillStyle = color;
      for (let i = 0; i < limit; i++) {
        ctx.beginPath();
        ctx.arc(x + rng() * w, y + rng() * h, 0.8 + rng() * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  },

  "single-line-engraving": {
    id: "single-line-engraving",
    label: "銅版單線雕刻 (Single-Line Engraving)",
    mediumOrder: ["cream-plate", "parallel-burin-lines", "continuous-contour"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F5EFE2", "#E8DEC9");
    },
    engraveLines(ctx, x, y, w, h, spacing = 4, color = "#2A2420", progress = 1) {
      const p = clamp(progress, 0, 1);
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 0.9;
      const rows = Math.floor((h / spacing) * p);
      for (let r = 0; r < rows; r++) {
        ctx.beginPath(); ctx.moveTo(x, y + r * spacing); ctx.lineTo(x + w, y + r * spacing); ctx.stroke();
      }
      ctx.restore();
    }
  },

  scratchboard: {
    id: "scratchboard",
    label: "刮畫板 (Scratchboard)",
    mediumOrder: ["india-ink-ground", "white-gouged-lines", "cross-scratch-highlights"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#141416", "#0B0B0D");
    },
    scratchLine(ctx, pts, color = "#F6EFE2", progress = 1) {
      progressivePolyline(ctx, pts, color, progress, 1.5, 0.5, 0);
    }
  },

  // =========================================================================
  // 2. PRINT, PAPER & CRAFT (9 Styles)
  // =========================================================================
  riso: {
    id: "riso",
    label: "孔版印刷 (Risograph)",
    mediumOrder: ["ink-drum-1", "ink-drum-2-misregister", "halftone-screen"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F6EFE2", "#EBE0CB");
    },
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

  "woodcut-ukiyo-e": {
    id: "woodcut-ukiyo-e",
    label: "浮世繪木刻 (Woodcut / Ukiyo-e)",
    mediumOrder: ["washi-ground", "color-blocks", "keyblock-ink"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F3EAD5", "#E4D4B5");
    },
    printBlock(ctx, x, y, w, h, color, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    },
    keyblock(ctx, pts, progress = 1) {
      progressivePolyline(ctx, pts, "#1D1916", progress, 3.0, 0.4, 0);
    }
  },

  "newsprint-halftone": {
    id: "newsprint-halftone",
    label: "報紙網點印刷 (Newsprint Halftone)",
    mediumOrder: ["aged-newsprint", "cmyk-dot-grid", "bold-ink-headline"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#E6DFCE", "#D7CEBA");
    },
    dotScreen(ctx, x, y, w, h, color = "rgba(30, 28, 26, 0.45)", step = 5) {
      STYLE_KITS.riso.halftoneRect(ctx, x, y, w, h, color, step, 0.78, 0, 0);
    }
  },

  "cut-paper-collage": {
    id: "cut-paper-collage",
    label: "剪紙拼貼 (Cut Paper Collage)",
    mediumOrder: ["drop-shadow", "torn-paper-shape", "surface-grain"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#EFE7D6", "#DFD3BC");
    },
    tornRect(ctx, x, y, w, h, color, seed = 1) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.22)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let px = x; px <= x + w; px += 8) ctx.lineTo(px, y + (hash2(px, y, seed) - 0.5) * 2.2);
      for (let py = y; py <= y + h; py += 8) ctx.lineTo(x + w + (hash2(x + w, py, seed) - 0.5) * 2.2, py);
      for (let px = x + w; px >= x; px -= 8) ctx.lineTo(px, y + h + (hash2(px, y + h, seed) - 0.5) * 2.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  },

  "paper-craft": {
    id: "paper-craft",
    label: "立體紙雕 (Paper Craft)",
    mediumOrder: ["folded-cardstock", "layered-elevation-shadow", "scored-crease"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F2ECE1", "#E2D9C8");
    },
    foldedCard(ctx, x, y, w, h, color, progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(s, s);
      ctx.shadowColor = "rgba(0,0,0,0.25)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = color;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  },

  embroidery: {
    id: "embroidery",
    label: "手工刺繡 (Embroidery)",
    mediumOrder: ["linen-weave", "satin-stitch", "chain-stitch", "french-knot"],
    drawBackground(ctx, width, height, baseTop = "#F3EBDD", baseBot = "#E5D7C0") {
      fillGradientRect(ctx, width, height, baseTop, baseBot);
      ctx.strokeStyle = "rgba(130, 108, 82, 0.08)";
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 4) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
      for (let y = 0; y < height; y += 4) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
    },
    drawLinenBackground(ctx, width, height, baseTop, baseBot) {
      this.drawBackground(ctx, width, height, baseTop, baseBot);
    },
    chainStitch(ctx, points, color, progress = 1, lineWidth = 2.6, boil = 0) {
      progressivePolyline(ctx, points, color, progress, lineWidth, 0.6, boil);
    },
    satinStitchRect(ctx, x, y, w, h, color, progress = 1, angle = 0.2, spacing = 3.2) {
      const p = clamp(progress, 0, 1);
      if (p <= 0) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      const total = Math.ceil((w + h) / spacing);
      const limit = Math.floor(total * p);
      ctx.lineCap = "round";
      for (let i = 0; i < limit; i++) {
        const px = x + i * spacing - h * Math.tan(angle) * 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = spacing * 0.82;
        ctx.beginPath(); ctx.moveTo(px, y - 2); ctx.lineTo(px + h * Math.tan(angle), y + h + 2); ctx.stroke();
      }
      ctx.restore();
    },
    frenchKnot(ctx, x, y, r, color, progress = 1) {
      if (progress <= 0) return;
      const scale = springOut(progress);
      ctx.save();
      ctx.translate(x, y); ctx.scale(scale, scale);
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  },

  "vintage-scrapbook": {
    id: "vintage-scrapbook",
    label: "復古剪貼簿 (Vintage Scrapbook)",
    mediumOrder: ["kraft-album-page", "photo-corner-tape", "ink-stamp"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#DFCFB2", "#CBB692");
    },
    washiTape(ctx, x, y, w, h, color = "rgba(196, 114, 92, 0.72)", angle = -0.25) {
      ctx.save();
      ctx.translate(x, y); ctx.rotate(angle);
      ctx.fillStyle = color; ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  },

  "cyanotype-blueprint": {
    id: "cyanotype-blueprint",
    label: "氰版藍圖 (Cyanotype Blueprint)",
    mediumOrder: ["prussian-blue-wash", "technical-grid", "white-draft-line"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#163D6B", "#0E294B");
      ctx.strokeStyle = "rgba(220, 238, 255, 0.12)";
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 24) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
      for (let y = 0; y < height; y += 24) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
    },
    draftLine(ctx, pts, progress = 1) {
      progressivePolyline(ctx, pts, "rgba(240, 248, 255, 0.92)", progress, 1.8, 0, 0);
    }
  },

  "toy-brick": {
    id: "toy-brick",
    label: "積木方塊 (Toy Brick)",
    mediumOrder: ["baseplate", "snapped-brick-body", "cylindrical-studs"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#EDF2F7", "#DCE5EF");
    },
    brick(ctx, x, y, w, h, color, progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(s, s);
      ctx.fillStyle = color;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      for (let sx = -w * 0.5 + 8; sx < w * 0.5 - 4; sx += 14) {
        ctx.fillRect(sx, -h * 0.5 - 5, 8, 5);
      }
      ctx.restore();
    }
  },

  // =========================================================================
  // 3. PAINT, VECTOR, RETRO & 3D (11 Styles)
  // =========================================================================
  "painted-oil": {
    id: "painted-oil",
    label: "厚塗油畫 (Painted Oil)",
    mediumOrder: ["toned-canvas", "impasto-underpaint", "thick-brush-highlight"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#D9CEB8", "#BBAE95");
    },
    impastoStroke(ctx, x, y, w, h, color, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.fillStyle = color;
      ctx.shadowColor = "rgba(0,0,0,0.22)";
      ctx.shadowOffsetY = 2;
      ctx.fillRect(x, y, w * p, h);
      ctx.restore();
    }
  },

  "mid-century-gouache": {
    id: "mid-century-gouache",
    label: "中世紀水粉插畫 (Mid-Century Gouache)",
    mediumOrder: ["matte-ground", "crisp-organic-block", "dry-gouache-accent"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F5ECD8", "#E6D9BE");
    },
    gouacheBlock(ctx, x, y, w, h, color, progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(s, s);
      ctx.fillStyle = color;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  },

  "broken-colour": {
    id: "broken-colour",
    label: "碎筆色彩印象派 (Broken Colour)",
    mediumOrder: ["warm-ground", "juxtaposed-dabs", "luminous-flecks"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#EAE4D5", "#D7CEBA");
    },
    dabCluster(ctx, x, y, w, h, palette, count = 45, progress = 1, seed = 19) {
      const rng = createRNG(seed);
      const limit = Math.floor(count * clamp(progress, 0, 1));
      for (let i = 0; i < limit; i++) {
        ctx.fillStyle = palette[i % palette.length];
        ctx.fillRect(x + rng() * w, y + rng() * h, 7 + rng() * 6, 4 + rng() * 4);
      }
    }
  },

  "dream-glaze": {
    id: "dream-glaze",
    label: "夢幻薄塗光暈 (Dream Glaze)",
    mediumOrder: ["pastel-mist", "translucent-glaze", "soft-bloom-glow"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#2D2340", "#513A5E");
    },
    glazeOrb(ctx, cx, cy, r, color, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r * p);
      g.addColorStop(0, color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, r * p, 0, Math.PI * 2); ctx.fill();
    }
  },

  "marker-comic": {
    id: "marker-comic",
    label: "麥克筆漫畫 (Marker Comic)",
    mediumOrder: ["bristol-board", "alcohol-marker-fill", "brush-pen-ink"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FFFFFF", "#F2F0EC");
    },
    markerPanel(ctx, x, y, w, h, fill, progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(s, s);
      ctx.fillStyle = fill;
      ctx.strokeStyle = "#161618";
      ctx.lineWidth = 3.0;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  },

  "rubber-hose": {
    id: "rubber-hose",
    label: "復古橡皮管動畫 (Rubber-Hose)",
    mediumOrder: ["vintage-reel-grain", "pie-eye-character-fill", "bendy-limb-ink"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#ECE3CE", "#D8CCB2");
    },
    hoseLimb(ctx, pts, color = "#1C1A18", progress = 1) {
      progressivePolyline(ctx, pts, color, progress, 6.0, 0, 0);
    }
  },

  "flat-vector": {
    id: "flat-vector",
    label: "扁平向量幾何 (Flat Vector)",
    mediumOrder: ["clean-backdrop", "geometric-primitives", "crisp-accent"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#F8FAFC", "#E2E8F0");
    },
    vectorBox(ctx, x, y, w, h, color, progress = 1) {
      const s = springOut(progress);
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(s, s);
      ctx.fillStyle = color;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  },

  math: {
    id: "math",
    label: "數理解說動畫 (Math / Manim)",
    mediumOrder: ["black-stage", "coordinate-axes", "parametric-curve"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#0F111A", "#090B10");
      ctx.strokeStyle = "rgba(92, 132, 220, 0.16)";
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 30) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
      for (let y = 0; y < height; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
    },
    plotCurve(ctx, pts, color = "#58C4DD", progress = 1) {
      progressivePolyline(ctx, pts, color, progress, 2.4, 0, 0);
    }
  },

  pixel: {
    id: "pixel",
    label: "像素藝術 (Pixel Art)",
    mediumOrder: ["pixel-grid", "flat-cluster-block", "pixel-shading"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#1B1E2E", "#121420");
    },
    pixelRect(ctx, x, y, w, h, color, grid = 4) {
      ctx.fillStyle = color;
      const gx = Math.round(x / grid) * grid;
      const gy = Math.round(y / grid) * grid;
      const gw = Math.round(w / grid) * grid;
      const gh = Math.round(h / grid) * grid;
      ctx.fillRect(gx, gy, gw, gh);
    }
  },

  isometric: {
    id: "isometric",
    label: "等角視圖線稿 (Isometric)",
    mediumOrder: ["clean-ground", "occluding-white-faces", "hairline-edges"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#FAFBFD", "#EDF1F7");
    },
    isoBox(ctx, cx, cy, rx, ry, h, topCol = "#FFFFFF", leftCol = "#E6ECF5", rightCol = "#D0DAE8", stroke = "#1E293B") {
      ctx.save();
      ctx.strokeStyle = stroke; ctx.lineWidth = 1.4;
      // Top
      ctx.fillStyle = topCol;
      ctx.beginPath(); ctx.moveTo(cx, cy - ry); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx, cy + ry); ctx.lineTo(cx - rx, cy); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Left
      ctx.fillStyle = leftCol;
      ctx.beginPath(); ctx.moveTo(cx - rx, cy); ctx.lineTo(cx, cy + ry); ctx.lineTo(cx, cy + ry + h); ctx.lineTo(cx - rx, cy + h); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Right
      ctx.fillStyle = rightCol;
      ctx.beginPath(); ctx.moveTo(cx + rx, cy); ctx.lineTo(cx, cy + ry); ctx.lineTo(cx, cy + ry + h); ctx.lineTo(cx + rx, cy + h); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  },

  "low-poly-3d": {
    id: "low-poly-3d",
    label: "低多邊形 3D (Low-Poly 3D)",
    mediumOrder: ["ambient-gradient", "faceted-triangles", "specular-rim"],
    drawBackground(ctx, width, height) {
      fillGradientRect(ctx, width, height, "#162238", "#0E1524");
    },
    polyTriangle(ctx, p1, p2, p3, fill, progress = 1) {
      const p = easeOutExpo(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
};

export function getStyleKit(name) {
  return STYLE_KITS[name] || STYLE_KITS.embroidery;
}
