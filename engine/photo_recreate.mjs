/**
 * ShotFlow Photo-to-Style Recreation & Style-from-Reference Engine
 * Inspired by alexgreensh/anidoodle & cth9191/animate:
 * - Samples any input photo into an RGB + Sobel edge grid via ffmpeg
 * - Redraws the photo stroke-by-stroke across all 35 ShotFlow procedural styles
 * - Extracts a brand-new custom style kit (palette, contrast, edge density) from any reference image
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { STYLE_KITS, getStyleKit } from "./styles/index.mjs";
import { escapeHtml, safeJson } from "./html.mjs";

const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME}/.shotflow-venv/bin:${process.env.PATH || ""}`,
};

function rgbToHex(r, g, b) {
  return (
    "#" +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function samplePhotoGrid(photoPath, gridW = 48, gridH = 48) {
  if (!fs.existsSync(photoPath)) {
    throw new Error(`Photo not found: ${photoPath}`);
  }
  const rgbBuf = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", photoPath, "-vf", `scale=${gridW}:${gridH}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 16 * 1024 * 1024, env: ENV_WITH_PATH }
  );

  const pixels = [];
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const idx = (y * gridW + x) * 3;
      const r = rgbBuf[idx] ?? 240;
      const g = rgbBuf[idx + 1] ?? 235;
      const b = rgbBuf[idx + 2] ?? 225;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      pixels.push({ x, y, r, g, b, luma });
    }
  }

  const edges = [];
  for (let y = 1; y < gridH - 1; y++) {
    for (let x = 1; x < gridW - 1; x++) {
      const left = pixels[y * gridW + (x - 1)].luma;
      const right = pixels[y * gridW + (x + 1)].luma;
      const up = pixels[(y - 1) * gridW + x].luma;
      const down = pixels[(y + 1) * gridW + x].luma;
      const mag = Math.hypot(right - left, down - up);
      if (mag > 42) edges.push({ x, y, mag: Math.round(mag) });
    }
  }

  return { gridW, gridH, pixels, edges };
}

function resolveStyleMode(styleId) {
  if (styleId === "embroidery") return "embroidery";
  if (styleId === "pixel" || styleId === "8bit" || styleId === "isometric") return "pixel";
  if (styleId === "riso" || styleId === "pop-art" || styleId === "comic") return "halftone";
  if (styleId === "crosshatch" || styleId === "ink-wash" || styleId === "sketchbook" || styleId === "ballpoint" || styleId === "blueprint") return "hatch";
  if (styleId === "stained-glass" || styleId === "mosaic" || styleId === "low-poly") return "mosaic";
  if (styleId === "woodblock" || styleId === "ukiyo-e" || styleId === "linocut" || styleId === "cut-paper") return "block";
  return "wash"; // watercolor, pencil-watercolour, pastel, gouache, chalk, etc.
}

export function generatePhotoRecreateHtml(photoPath, outDir, opts = {}) {
  const styleId = opts.style || "pencil-watercolour";
  const kit = getStyleKit(styleId) || STYLE_KITS["pencil-watercolour"] || { bg: "#f6efe2", ink: "#201812", accent: "#c2410c" };
  const mode = resolveStyleMode(styleId);
  const grid = samplePhotoGrid(photoPath, opts.gridW || 44, opts.gridH || 44);
  fs.mkdirSync(outDir, { recursive: true });

  const bgColor = kit.bg || (styleId === "chalkboard" ? "#1e2e26" : "#f6efe2");
  const inkColor = kit.ink || (styleId === "chalkboard" ? "#f8fafc" : "#201812");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>ShotFlow Photo Recreate — ${escapeHtml(styleId)}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #14100d; }
    canvas { box-shadow: 0 20px 60px rgba(0,0,0,0.6); background: ${bgColor}; }
  </style>
</head>
<body>
  <canvas id="stage" width="540" height="540"></canvas>
  <script>
    const GRID = ${safeJson(grid)};
    const STYLE_ID = ${safeJson(styleId)};
    const MODE = ${safeJson(mode)};
    const BG = ${safeJson(bgColor)};
    const INK = ${safeJson(inkColor)};
    const canvas = document.getElementById("stage");
    const ctx = canvas.getContext("2d");

    window.renderAtTime = function(t, duration = 6.0) {
      const p = Math.max(0, Math.min(1, t / duration));
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cellW = canvas.width / GRID.gridW;
      const cellH = canvas.height / GRID.gridH;
      const fillCount = Math.floor(GRID.pixels.length * Math.min(1, p * 1.4));

      for (let i = 0; i < fillCount; i++) {
        const px = GRID.pixels[i];
        const cx = (px.x + 0.5) * cellW;
        const cy = (px.y + 0.5) * cellH;
        const rgb = "rgb(" + px.r + "," + px.g + "," + px.b + ")";

        if (MODE === "embroidery") {
          ctx.strokeStyle = rgb;
          ctx.lineWidth = Math.max(1.5, cellW * 0.42);
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(px.x * cellW + 1, px.y * cellH + 1);
          ctx.lineTo((px.x + 1) * cellW - 1, (px.y + 1) * cellH - 1);
          ctx.moveTo((px.x + 1) * cellW - 1, px.y * cellH + 1);
          ctx.lineTo(px.x * cellW + 1, (px.y + 1) * cellH - 1);
          ctx.stroke();
        } else if (MODE === "pixel") {
          ctx.fillStyle = rgb;
          ctx.fillRect(px.x * cellW, px.y * cellH, cellW + 0.5, cellH + 0.5);
        } else if (MODE === "halftone") {
          const radius = ((255 - px.luma) / 255) * cellW * 0.65 + 1.2;
          ctx.fillStyle = "rgba(" + px.r + "," + px.g + "," + px.b + ",0.85)";
          ctx.beginPath();
          ctx.arc(cx + 1.5, cy - 1.0, radius, 0, Math.PI * 2);
          ctx.fill();
        } else if (MODE === "hatch") {
          ctx.strokeStyle = "rgba(" + px.r + "," + px.g + "," + px.b + ",0.78)";
          ctx.lineWidth = 1.4;
          const density = px.luma < 140 ? 2 : 1;
          ctx.beginPath();
          ctx.moveTo(px.x * cellW, (px.y + 1) * cellH);
          ctx.lineTo((px.x + 1) * cellW, px.y * cellH);
          if (density === 2) {
            ctx.moveTo(px.x * cellW, px.y * cellH);
            ctx.lineTo((px.x + 1) * cellW, (px.y + 1) * cellH);
          }
          ctx.stroke();
        } else if (MODE === "mosaic") {
          ctx.fillStyle = rgb;
          ctx.strokeStyle = INK;
          ctx.lineWidth = 1.1;
          ctx.fillRect(px.x * cellW + 1, px.y * cellH + 1, cellW - 2, cellH - 2);
          ctx.strokeRect(px.x * cellW + 1, px.y * cellH + 1, cellW - 2, cellH - 2);
        } else if (MODE === "block") {
          ctx.fillStyle = "rgba(" + px.r + "," + px.g + "," + px.b + ",0.88)";
          ctx.fillRect(px.x * cellW, px.y * cellH, cellW * 1.08, cellH * 1.08);
        } else {
          // Wet-edge watercolor wash
          ctx.fillStyle = "rgba(" + px.r + "," + px.g + "," + px.b + ",0.42)";
          ctx.beginPath();
          ctx.arc(cx, cy, cellW * 0.85, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(" + px.r + "," + px.g + "," + px.b + ",0.22)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      if (p > 0.42) {
        const edgeP = Math.min(1, (p - 0.42) / 0.58);
        const edgeCount = Math.floor(GRID.edges.length * edgeP);
        ctx.strokeStyle = INK;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 1.4;
        for (let i = 0; i < edgeCount; i++) {
          const e = GRID.edges[i];
          ctx.beginPath();
          ctx.moveTo(e.x * cellW - 3, e.y * cellH);
          ctx.lineTo(e.x * cellW + 3, e.y * cellH + 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    };
    window.renderAtTime(6.0, 6.0);
  </script>
</body>
</html>`;

  const outHtml = path.join(outDir, "index.html");
  fs.writeFileSync(outHtml, html);
  return { outHtml, style: styleId, mode, gridW: grid.gridW, gridH: grid.gridH, edgeCount: grid.edges.length };
}

export function extractStyleFromReference(imagePath, styleName = "custom-ref", outDir = null) {
  const grid = samplePhotoGrid(imagePath, 24, 24);
  const sortedByLuma = [...grid.pixels].sort((a, b) => a.luma - b.luma);
  const darkest = sortedByLuma[Math.floor(sortedByLuma.length * 0.08)];
  const lightest = sortedByLuma[Math.floor(sortedByLuma.length * 0.92)];

  // Most saturated pixel for accent
  let bestAccent = sortedByLuma[Math.floor(sortedByLuma.length * 0.5)];
  let bestSat = -1;
  for (const px of grid.pixels) {
    const mx = Math.max(px.r, px.g, px.b);
    const mn = Math.min(px.r, px.g, px.b);
    const sat = mx - mn;
    if (sat > bestSat) {
      bestSat = sat;
      bestAccent = px;
    }
  }

  const avgLuma = grid.pixels.reduce((acc, p) => acc + p.luma, 0) / Math.max(1, grid.pixels.length);
  const isDarkBg = avgLuma < 120;
  const bg = isDarkBg ? rgbToHex(darkest.r, darkest.g, darkest.b) : rgbToHex(lightest.r, lightest.g, lightest.b);
  const ink = isDarkBg ? rgbToHex(lightest.r, lightest.g, lightest.b) : rgbToHex(darkest.r, darkest.g, darkest.b);
  const accent = rgbToHex(bestAccent.r, bestAccent.g, bestAccent.b);
  const edgeDensity = Number((grid.edges.length / Math.max(1, grid.pixels.length)).toFixed(3));

  const styleKit = {
    id: styleName,
    sourceImage: path.resolve(imagePath),
    bg,
    ink,
    accent,
    edgeDensity,
    recommendedMode: edgeDensity > 0.25 ? "hatch" : bestSat > 90 ? "block" : "wash",
  };

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "style.json"), JSON.stringify(styleKit, null, 2));
    generatePhotoRecreateHtml(imagePath, outDir, { style: styleKit.recommendedMode === "hatch" ? "crosshatch" : "pencil-watercolour" });
  }

  return styleKit;
}
