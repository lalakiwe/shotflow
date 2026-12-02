/**
 * ShotFlow Photo-to-Style Recreation Engine
 * Inspired by alexgreensh/anidoodle:
 * Samples any input photo into an RGB + Sobel edge grid via ffmpeg and builds
 * a self-contained HTML5 Canvas animation that redraws the photo stroke-by-stroke
 * in any of the 35 ShotFlow procedural styles.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
};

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

  // Simple horizontal + vertical edge gradient magnitude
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

export function generatePhotoRecreateHtml(photoPath, outDir, opts = {}) {
  const style = opts.style || "pencil-watercolour";
  const grid = samplePhotoGrid(photoPath, opts.gridW || 44, opts.gridH || 44);
  fs.mkdirSync(outDir, { recursive: true });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>ShotFlow Photo Recreate — ${style}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #14100d; }
    canvas { box-shadow: 0 20px 60px rgba(0,0,0,0.6); background: #f6efe2; }
  </style>
</head>
<body>
  <canvas id="stage" width="540" height="540"></canvas>
  <script>
    const GRID = ${JSON.stringify(grid)};
    const STYLE_ID = ${JSON.stringify(style)};
    const canvas = document.getElementById("stage");
    const ctx = canvas.getContext("2d");

    window.renderAtTime = function(t, duration = 6.0) {
      const p = Math.max(0, Math.min(1, t / duration));
      ctx.fillStyle = STYLE_ID === "chalkboard" ? "#1e2e26" : "#f6efe2";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cellW = canvas.width / GRID.gridW;
      const cellH = canvas.height / GRID.gridH;
      const fillCount = Math.floor(GRID.pixels.length * Math.min(1, p * 1.4));

      for (let i = 0; i < fillCount; i++) {
        const px = GRID.pixels[i];
        ctx.fillStyle = "rgba(" + px.r + "," + px.g + "," + px.b + ",0.72)";
        if (STYLE_ID === "embroidery") {
          ctx.strokeStyle = "rgb(" + px.r + "," + px.g + "," + px.b + ")";
          ctx.lineWidth = cellW * 0.7;
          ctx.beginPath();
          ctx.moveTo(px.x * cellW, px.y * cellH);
          ctx.lineTo((px.x + 1) * cellW, (px.y + 1) * cellH);
          ctx.stroke();
        } else if (STYLE_ID === "pixel") {
          ctx.fillRect(px.x * cellW, px.y * cellH, cellW + 0.5, cellH + 0.5);
        } else {
          ctx.beginPath();
          ctx.arc((px.x + 0.5) * cellW, (px.y + 0.5) * cellH, cellW * 0.72, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (p > 0.45) {
        const edgeP = Math.min(1, (p - 0.45) / 0.55);
        const edgeCount = Math.floor(GRID.edges.length * edgeP);
        ctx.strokeStyle = STYLE_ID === "chalkboard" ? "rgba(255,255,255,0.65)" : "rgba(32,24,18,0.65)";
        ctx.lineWidth = 1.4;
        for (let i = 0; i < edgeCount; i++) {
          const e = GRID.edges[i];
          ctx.beginPath();
          ctx.moveTo(e.x * cellW - 3, e.y * cellH);
          ctx.lineTo(e.x * cellW + 3, e.y * cellH + 2);
          ctx.stroke();
        }
      }
    };
    window.renderAtTime(6.0, 6.0);
  </script>
</body>
</html>`;

  const outHtml = path.join(outDir, "index.html");
  fs.writeFileSync(outHtml, html);
  return { outHtml, style, gridW: grid.gridW, gridH: grid.gridH, edgeCount: grid.edges.length };
}
