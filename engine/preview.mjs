/**
 * ShotFlow 3-Gate Preview (Look Check & Storyboard) & Same-Source Artwork Trio Exporter
 * Inspired by cth9191/animate & alexgreensh/anidoodle:
 * - generateLookPreviews: 2-4 candidate look frames before full rendering
 * - generateStoryboardSheet: keyframe storyboard HTML + JSON per scene
 * - exportArtworkTrio: same-source Still PNG + Drawing Timelapse MP4 + Transparent Spot Art PNG
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { LOOKS, SIZES } from "./presets.mjs";
import { buildSceneHtml } from "./renderer.mjs";
import { STYLE_KITS } from "./styles/index.mjs";

const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME}/.shotflow-venv/bin:${process.env.PATH || ""}`,
};

function esc(s = "") {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export async function generateLookPreviews(projectDir, outDir, opts = {}) {
  const video = JSON.parse(fs.readFileSync(path.join(projectDir, "video.json"), "utf8"));
  const scenes = JSON.parse(fs.readFileSync(path.join(projectDir, "scenes.json"), "utf8"));
  const heroScene = scenes[0] || { id: "scene_01", layout: "hero", headline: video.title || "ShotFlow" };
  const lookNames = opts.looks || ["midnight", "studio", "editorial", "blueprint"];
  const sizeCfg = SIZES[opts.size || video.size || "16:9"] || SIZES["16:9"];

  fs.mkdirSync(outDir, { recursive: true });
  const items = [];

  for (const lookName of lookNames) {
    const look = LOOKS[lookName];
    if (!look) continue;
    const html = await buildSceneHtml(heroScene, look, sizeCfg, 1.2, 4.0, [], projectDir, {});
    const htmlPath = path.join(outDir, `look_${lookName}.html`);
    fs.writeFileSync(htmlPath, html);
    items.push({ look: lookName, htmlPath, pngPath: null });
  }

  if (opts.renderPng !== false) {
    try {
      const { chromium } = await import("playwright-core");
      const browser = await chromium.launch({ headless: true, executablePath: opts.chromePath || undefined });
      try {
        const page = await browser.newPage({ viewport: { width: sizeCfg.width, height: sizeCfg.height } });
        for (const item of items) {
          await page.goto(`file://${item.htmlPath}`, { waitUntil: "load" });
          const pngPath = path.join(outDir, `look_${item.look}.png`);
          await page.screenshot({ path: pngPath, type: "png" });
          item.pngPath = pngPath;
        }
      } finally {
        await browser.close();
      }
    } catch {
      // Headless browser optional; HTML previews are still written
    }
  }

  return { projectDir, outDir, count: items.length, items };
}

export async function generateStoryboardSheet(projectDir, outDir, opts = {}) {
  const video = JSON.parse(fs.readFileSync(path.join(projectDir, "video.json"), "utf8"));
  const scenes = JSON.parse(fs.readFileSync(path.join(projectDir, "scenes.json"), "utf8"));
  const look = LOOKS[video.look] || LOOKS.midnight;
  const sizeCfg = SIZES[video.size || "16:9"] || SIZES["16:9"];
  fs.mkdirSync(outDir, { recursive: true });

  let cursor = 0;
  const panels = scenes.map((s, idx) => {
    const dur = s.durationSec || 4.5;
    const panel = {
      panel: idx + 1,
      id: s.id || `scene_${idx + 1}`,
      startSec: Number(cursor.toFixed(2)),
      endSec: Number((cursor + dur).toFixed(2)),
      layout: s.layout || "hero",
      headline: s.headline || "",
      narration: s.narration || "",
      sfx: s.sfx || "none",
      transition: s.transition || "cut",
      thumbFile: null,
    };
    cursor += dur;
    return panel;
  });

  if (opts.renderThumbnails !== false) {
    try {
      const { chromium } = await import("playwright-core");
      const browser = await chromium.launch({ headless: true, executablePath: opts.chromePath || undefined });
      try {
        const page = await browser.newPage({ viewport: { width: sizeCfg.width, height: sizeCfg.height } });
        for (let i = 0; i < scenes.length; i++) {
          const s = scenes[i];
          const dur = s.durationSec || 4.5;
          const html = await buildSceneHtml(s, look, sizeCfg, dur * 0.9, dur, [], projectDir, {});
          await page.setContent(html, { waitUntil: "load" });
          const thumbName = `thumb_${String(i + 1).padStart(2, "0")}.png`;
          await page.screenshot({ path: path.join(outDir, thumbName), type: "png" });
          panels[i].thumbFile = thumbName;
        }
      } finally {
        await browser.close();
      }
    } catch {
      // Headless browser optional; text storyboard still renders cleanly
    }
  }

  const jsonPath = path.join(outDir, "storyboard.json");
  fs.writeFileSync(jsonPath, JSON.stringify({ title: video.title, totalSec: Number(cursor.toFixed(2)), panels }, null, 2));

  const cardsHtml = panels
    .map(
      (p) => `
    <div class="panel">
      ${p.thumbFile ? `<img src="${p.thumbFile}" alt="Panel ${p.panel}" style="width:100%;border-radius:8px;margin-bottom:10px;border:1px solid #2d3344;" />` : ""}
      <div class="meta">Panel ${String(p.panel).padStart(2, "0")} · ${p.startSec}s–${p.endSec}s · ${esc(p.layout)}</div>
      <h3>${esc(p.headline)}</h3>
      <p>${esc(p.narration || "(No narration)")}</p>
      <div class="foot">SFX: ${esc(p.sfx)} · Transition: ${esc(p.transition)}</div>
    </div>`
    )
    .join("");

  const htmlPath = path.join(outDir, "storyboard.html");
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html><head><meta charset="utf-8"><title>Storyboard — ${esc(video.title)}</title>
<style>
  *{box-sizing:border-box;}
  body{font-family:system-ui,-apple-system,sans-serif;background:#111318;color:#f3f4f6;padding:24px;max-width:1280px;margin:0 auto;}
  header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px;}
  h1{font-size:22px;margin:0;}
  .controls,.looks{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
  .btn{background:#1b1f2a;color:#e2e8f0;border:1px solid #2d3344;border-radius:8px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;text-decoration:none;}
  .btn.on{background:#3b82f6;color:#fff;border-color:#3b82f6;}
  .stage-box{display:grid;grid-template-columns:minmax(240px,360px) 1fr;gap:20px;background:#181c26;border:1px solid #2d3344;border-radius:14px;padding:18px;margin-bottom:22px;align-items:center;}
  .stage-box img{width:100%;border-radius:10px;border:1px solid #2d3344;display:block;}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;}
  .panel{background:#1b1f2a;border:2px solid #2d3344;border-radius:12px;padding:12px;cursor:pointer;transition:border-color 0.15s;}
  .panel.active{border-color:#3b82f6;}
  .meta{font-size:12px;color:#60a5fa;margin-bottom:6px;} h3{font-size:15px;margin:0 0 6px;}
  p{font-size:13px;color:#cbd5e1;line-height:1.45;margin:0;} .foot{margin-top:8px;font-size:11px;color:#94a3b8;}
</style></head>
<body>
<header>
  <h1>${esc(video.title)} (${cursor.toFixed(1)}s · Mode 1B HTML)</h1>
  <div class="looks">
    <span style="font-size:12px;color:#94a3b8;">Looks:</span>
    <a class="btn" href="look_midnight.html">Midnight</a>
    <a class="btn" href="look_studio.html">Studio</a>
    <a class="btn" href="look_editorial.html">Editorial</a>
    <a class="btn" href="look_blueprint.html">Blueprint</a>
  </div>
</header>
<div class="stage-box">
  <img id="stageImg" src="${panels[0]?.thumbFile || ""}" alt="Active Panel" />
  <div>
    <div class="controls" style="margin-bottom:14px;">
      <button class="btn" id="prevBtn">← Prev</button>
      <button class="btn on" id="playBtn">Play</button>
      <button class="btn" id="nextBtn">Next →</button>
      <span id="idxLbl" style="font-size:12px;color:#94a3b8;margin-left:8px;"></span>
    </div>
    <div class="meta" id="stageMeta"></div>
    <h2 id="stageHead" style="margin:0 0 10px;font-size:22px;"></h2>
    <p id="stageNarr" style="font-size:15px;"></p>
    <div class="foot" id="stageFoot"></div>
  </div>
</div>
<div class="grid">${cardsHtml}</div>
<script>
const PANELS = ${JSON.stringify(panels)};
let idx = 0, playing = false, timer = null;
const cards = [...document.querySelectorAll(".panel")];
function show(i){
  idx = (i + PANELS.length) % PANELS.length;
  const p = PANELS[idx];
  if (p.thumbFile) document.getElementById("stageImg").src = p.thumbFile;
  document.getElementById("stageMeta").textContent = "Panel " + String(p.panel).padStart(2,"0") + " · " + p.startSec + "s–" + p.endSec + "s · " + p.layout;
  document.getElementById("stageHead").textContent = p.headline;
  document.getElementById("stageNarr").textContent = p.narration || "(No narration)";
  document.getElementById("stageFoot").textContent = "SFX: " + p.sfx + " · Transition: " + p.transition;
  document.getElementById("idxLbl").textContent = (idx+1) + " / " + PANELS.length;
  cards.forEach((c, ci) => c.classList.toggle("active", ci === idx));
}
cards.forEach((c, ci) => c.onclick = () => { playing = false; clearInterval(timer); document.getElementById("playBtn").textContent = "Play"; show(ci); });
document.getElementById("prevBtn").onclick = () => show(idx - 1);
document.getElementById("nextBtn").onclick = () => show(idx + 1);
document.getElementById("playBtn").onclick = (e) => {
  playing = !playing;
  e.target.textContent = playing ? "Pause" : "Play";
  clearInterval(timer);
  if (playing) timer = setInterval(() => show(idx + 1), 2400);
};
document.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") show(idx+1); if (e.key === "ArrowLeft") show(idx-1); });
show(0);
</script>
</body></html>`
  );

  return { jsonPath, htmlPath, panelCount: panels.length, totalSec: Number(cursor.toFixed(2)) };
}

export async function exportArtworkTrio(htmlPath, outDir, opts = {}) {
  const absHtml = path.resolve(htmlPath);
  if (!fs.existsSync(absHtml)) throw new Error(`HTML artwork not found: ${absHtml}`);

  const width = opts.width || 1080;
  const height = opts.height || 1080;
  const durationSec = opts.durationSec || 4.0;
  const fps = opts.fps || 24;
  fs.mkdirSync(outDir, { recursive: true });

  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ headless: true, executablePath: opts.chromePath || undefined });
  const framesDir = path.join(outDir, ".trio_frames");
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const stillPath = path.join(outDir, "still.png");
  const spotPath = path.join(outDir, "spot_art.png");
  const timelapsePath = path.join(outDir, "timelapse.mp4");

  try {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`file://${absHtml}`, { waitUntil: "load" });
    const totalFrames = Math.max(2, Math.round(durationSec * fps));

    for (let f = 0; f < totalFrames; f++) {
      const t = (f / (totalFrames - 1)) * durationSec;
      await page.evaluate(
        ([curT, dur]) => {
          if (typeof window.renderAtTime === "function") window.renderAtTime(curT, dur);
        },
        [t, durationSec]
      );
      const frameFile = path.join(framesDir, `f_${String(f).padStart(5, "0")}.png`);
      await page.screenshot({ path: frameFile, type: "png" });
      if (f === totalFrames - 1) {
        fs.copyFileSync(frameFile, stillPath);
        await page.evaluate(() => {
          document.body.style.background = "transparent";
        });
        await page.screenshot({ path: spotPath, type: "png", omitBackground: true });
      }
    }
  } finally {
    await browser.close();
  }

  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-framerate", String(fps), "-i", path.join(framesDir, "f_%05d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", timelapsePath],
    { env: ENV_WITH_PATH }
  );
  fs.rmSync(framesDir, { recursive: true, force: true });

  return { stillPath, spotPath, timelapsePath, durationSec, fps };
}

/**
 * Build a self-contained Mode 1C interactive HTML with a 35-style STYLE_KITS switcher.
 * Works directly over file:// with zero external network or server dependencies.
 */
export function buildMode1CStyleGalleryHtml(outPath, opts = {}) {
  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });

  const stylesPath = new URL("./styles/index.mjs", import.meta.url);
  const rawStylesCode = fs.readFileSync(stylesPath, "utf8");
  // Strip ES module exports and escape </script> so it executes cleanly inline on file://
  const inlineStylesCode = rawStylesCode
    .replace(/\bexport\s+/g, "")
    .replace(/<\/script>/gi, "<\\/script>");

  const defaultStyle = opts.defaultStyle || "pencil-watercolour";
  const title = opts.title || "ShotFlow Mode 1C — 35-Style Interactive Gallery";
  const width = opts.width || 1080;
  const height = opts.height || 1080;
  const durationSec = opts.durationSec || 6.0;

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(title)}</title>
<style>
  :root {
    --bg: #0b0f17;
    --panel: #111827;
    --border: rgba(148, 163, 184, 0.18);
    --text: #e2e8f0;
    --muted: #94a3b8;
    --accent: #38bdf8;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    overflow: hidden;
  }
  .layout {
    display: grid;
    grid-template-columns: 1fr 340px;
    width: 100%;
    height: 100%;
  }
  body.headless .layout {
    grid-template-columns: 1fr;
  }
  body.headless .sidebar,
  body.headless .hud {
    display: none !important;
  }
  .stage-wrap {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at center, #172033 0%, #090d14 100%);
    padding: 20px;
    overflow: hidden;
  }
  canvas#stage {
    max-width: 100%;
    max-height: 100%;
    aspect-ratio: ${width} / ${height};
    border-radius: 14px;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.6);
    background: #fff;
  }
  .hud {
    position: absolute;
    left: 28px;
    right: 28px;
    bottom: 24px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.86);
    border: 1px solid var(--border);
    backdrop-filter: blur(10px);
  }
  .hud button {
    background: #1e293b;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 6px 12px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .hud button.primary {
    background: var(--accent);
    color: #082f49;
    border-color: transparent;
  }
  .hud input[type="range"] {
    flex: 1;
    accent-color: var(--accent);
    cursor: pointer;
  }
  .hud .time-lbl {
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: var(--muted);
    min-width: 78px;
    text-align: right;
  }
  .sidebar {
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border-left: 1px solid var(--border);
    height: 100%;
    overflow: hidden;
  }
  .sidebar-head {
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }
  .sidebar-head h1 {
    margin: 0 0 4px;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.01em;
  }
  .sidebar-head p {
    margin: 0 0 12px;
    font-size: 12px;
    color: var(--muted);
  }
  .search-box {
    width: 100%;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: #0b1220;
    color: var(--text);
    font-size: 13px;
    outline: none;
  }
  .search-box:focus {
    border-color: var(--accent);
  }
  .style-list {
    flex: 1;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .style-item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    width: 100%;
    text-align: left;
    padding: 9px 11px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: rgba(30, 41, 59, 0.45);
    color: var(--text);
    cursor: pointer;
    transition: background 0.14s, border-color 0.14s;
  }
  .style-item:hover {
    background: rgba(51, 65, 85, 0.7);
  }
  .style-item.active {
    background: rgba(56, 189, 248, 0.16);
    border-color: var(--accent);
  }
  .style-item .name {
    font-size: 13px;
    font-weight: 600;
  }
  .style-item .meta {
    font-size: 11px;
    color: var(--muted);
  }
  @media (max-width: 860px) {
    .layout {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 260px;
    }
    .sidebar {
      border-left: none;
      border-top: 1px solid var(--border);
    }
  }
</style>
</head>
<body>
<div class="layout">
  <div class="stage-wrap">
    <canvas id="stage" width="${width}" height="${height}"></canvas>
    <div class="hud">
      <button id="playBtn" class="primary">Pause</button>
      <button id="restartBtn">Restart</button>
      <input id="scrubber" type="range" min="0" max="${durationSec}" step="0.02" value="0" />
      <span id="timeLbl" class="time-lbl">0.00s / ${durationSec.toFixed(2)}s</span>
    </div>
  </div>
  <aside class="sidebar">
    <div class="sidebar-head">
      <h1>${esc(title)}</h1>
      <p id="styleCountLbl">35 Procedural Style Kits · Mode 1C</p>
      <input id="searchBox" class="search-box" type="search" placeholder="Search 35 styles (e.g. riso, sumi-e, pixel)..." />
    </div>
    <div id="styleList" class="style-list"></div>
  </aside>
</div>

<script>
${inlineStylesCode}
</script>
<script>
(() => {
  if (navigator.webdriver) {
    document.body.classList.add("headless");
  }

  const W = ${width};
  const H = ${height};
  const TOTAL_DUR = ${durationSec};
  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");

  const DARK_STYLES = new Set([
    "chalkboard",
    "scratchboard",
    "cyanotype-blueprint",
    "pixel",
    "low-poly-3d"
  ]);

  const PALETTES = {
    light: {
      ink: "#1e293b",
      primary: "#0f766e",
      secondary: "#d97706",
      accent: "#be123c",
      soft: "rgba(15, 118, 110, 0.22)",
      soft2: "rgba(217, 119, 6, 0.22)"
    },
    dark: {
      ink: "#f8fafc",
      primary: "#38bdf8",
      secondary: "#fbbf24",
      accent: "#f472b6",
      soft: "rgba(56, 189, 248, 0.25)",
      soft2: "rgba(251, 191, 36, 0.25)"
    }
  };

  const urlParams = new URLSearchParams(window.location.search);
  const requestedStyle = urlParams.get("style");
  let activeStyleId = STYLE_KITS[requestedStyle] ? requestedStyle : (STYLE_KITS[${JSON.stringify(defaultStyle)}] ? ${JSON.stringify(defaultStyle)} : Object.keys(STYLE_KITS)[0]);

  function slicePolyline(points, progress) {
    const p = clamp(progress, 0, 1);
    if (points.length < 2 || p <= 0) return [];
    const totalSegs = points.length - 1;
    const maxSeg = totalSegs * p;
    const out = [points[0]];
    for (let i = 0; i < totalSegs; i++) {
      if (i >= maxSeg) break;
      const localP = clamp(maxSeg - i, 0, 1);
      const [x1, y1] = points[i];
      const [x2, y2] = points[i + 1];
      out.push([x1 + (x2 - x1) * localP, y1 + (y2 - y1) * localP]);
    }
    return out;
  }

  function drawAdaptiveStroke(kit, pts, color, lw, boil) {
    if (pts.length < 2) return;
    ctx.save();
    if (typeof kit.sketchLine === "function") {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      for (let i = 0; i < pts.length - 1; i++) {
        kit.sketchLine(ctx, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], boil + i, 1.2, 1);
      }
    } else if (typeof kit.chalkLine === "function") {
      kit.chalkLine(ctx, pts, color, 1, boil);
    } else if (typeof kit.crayonLine === "function") {
      kit.crayonLine(ctx, pts, color, 1, boil);
    } else if (typeof kit.brushStroke === "function") {
      kit.brushStroke(ctx, pts, color, 1, lw * 1.5);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawAdaptiveWash(kit, x, y, rx, ry, color, alpha, seed) {
    ctx.save();
    if (typeof kit.washBlob === "function") {
      ctx.globalAlpha = alpha;
      kit.washBlob(ctx, x, y, rx, ry, color, 1);
    } else if (typeof kit.halftoneRect === "function") {
      ctx.globalAlpha = alpha;
      kit.halftoneRect(ctx, x - rx, y - ry, rx * 2, ry * 2, color, 8, 0.26, 1.5, 1.0);
    } else if (typeof kit.pixelRect === "function") {
      ctx.globalAlpha = Math.min(1, alpha + 0.2);
      kit.pixelRect(ctx, x - rx * 0.7, y - ry * 0.7, rx * 1.4, ry * 1.4, color, 10);
    } else if (typeof kit.polyTriangle === "function") {
      ctx.globalAlpha = Math.min(1, alpha + 0.25);
      kit.polyTriangle(ctx, [x, y - ry], [x + rx, y + ry * 0.7], [x - rx, y + ry * 0.7], color, 1);
    } else {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawScene(t, dur) {
    const kit = getStyleKit(activeStyleId);
    const isDark = DARK_STYLES.has(kit.id);
    const pal = isDark ? PALETTES.dark : PALETTES.light;
    const progress = clamp(t / dur, 0, 1);
    const boil = Math.floor(t * 8) % 3;

    ctx.clearRect(0, 0, W, H);
    if (typeof kit.drawBackground === "function") {
      kit.drawBackground(ctx, W, H);
    } else {
      ctx.fillStyle = isDark ? "#0f172a" : "#f8fafc";
      ctx.fillRect(0, 0, W, H);
    }

    // Beat 1 (0.0 - 0.35): Atmospheric washes & horizon
    const b1 = easeOutExpo(clamp(progress / 0.35, 0, 1));
    if (b1 > 0.01) {
      drawAdaptiveWash(kit, W * 0.5, H * 0.34, 240 * b1, 170 * b1, pal.primary, 0.22 * b1, 11 + boil);
      drawAdaptiveWash(kit, W * 0.34, H * 0.62, 210 * b1, 130 * b1, pal.secondary, 0.24 * b1, 23 + boil);
      drawAdaptiveWash(kit, W * 0.68, H * 0.64, 190 * b1, 120 * b1, pal.accent, 0.18 * b1, 37 + boil);

      const horizon = slicePolyline([
        [W * 0.1, H * 0.68],
        [W * 0.32, H * 0.64],
        [W * 0.52, H * 0.67],
        [W * 0.74, H * 0.63],
        [W * 0.9, H * 0.68]
      ], b1);
      drawAdaptiveStroke(kit, horizon, pal.ink, 4, 101 + boil);
    }

    // Beat 2 (0.28 - 0.72): Architectural / organic focal forms
    const b2 = easeOutExpo(clamp((progress - 0.28) / 0.44, 0, 1));
    if (b2 > 0.01) {
      const archPts = slicePolyline([
        [W * 0.34, H * 0.66],
        [W * 0.34, H * 0.38],
        [W * 0.42, H * 0.25],
        [W * 0.5, H * 0.21],
        [W * 0.58, H * 0.25],
        [W * 0.66, H * 0.38],
        [W * 0.66, H * 0.66]
      ], b2);
      drawAdaptiveStroke(kit, archPts, pal.ink, 5, 202 + boil);

      // Sun / Orbital crest
      const sunR = 72 * springOut(b2);
      const sunPts = [];
      const steps = 20;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        sunPts.push([W * 0.5 + Math.cos(a) * sunR, H * 0.36 + Math.sin(a) * sunR]);
      }
      drawAdaptiveStroke(kit, slicePolyline(sunPts, b2), pal.accent, 4, 303 + boil);

      // Hatching / detail accents if supported
      if (typeof kit.hatchBox === "function") {
        ctx.save();
        ctx.globalAlpha = 0.45 * b2;
        kit.hatchBox(ctx, W * 0.37, H * 0.46, W * 0.26, H * 0.18, 14, boil, pal.primary);
        ctx.restore();
      }
    }

    // Beat 3 (0.65 - 1.0): Foreground flourish & typography badge
    const b3 = easeOutExpo(clamp((progress - 0.65) / 0.35, 0, 1));
    if (b3 > 0.01) {
      const wave = slicePolyline([
        [W * 0.14, H * 0.77],
        [W * 0.28, H * 0.73],
        [W * 0.46, H * 0.79],
        [W * 0.64, H * 0.74],
        [W * 0.86, H * 0.77]
      ], b3);
      drawAdaptiveStroke(kit, wave, pal.primary, 4, 505 + boil);

      // Subtle style stamp inside the canvas
      ctx.save();
      ctx.globalAlpha = b3;
      ctx.fillStyle = pal.ink;
      ctx.font = "700 28px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(kit.label.toUpperCase(), W * 0.5, H * 0.11);
      ctx.font = "500 16px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.globalAlpha = 0.72 * b3;
      ctx.fillText("MODE 1C · " + kit.id + " · " + (kit.mediumOrder || []).join(" → "), W * 0.5, H * 0.145);
      ctx.restore();
    }
  }

  let currentTime = TOTAL_DUR;
  let playing = !navigator.webdriver;
  let lastTs = 0;

  const playBtn = document.getElementById("playBtn");
  const restartBtn = document.getElementById("restartBtn");
  const scrubber = document.getElementById("scrubber");
  const timeLbl = document.getElementById("timeLbl");
  const styleListEl = document.getElementById("styleList");
  const searchBox = document.getElementById("searchBox");
  const styleCountLbl = document.getElementById("styleCountLbl");

  function syncHud() {
    scrubber.value = currentTime.toFixed(2);
    timeLbl.textContent = currentTime.toFixed(2) + "s / " + TOTAL_DUR.toFixed(2) + "s";
    playBtn.textContent = playing ? "Pause" : "Play";
  }

  function renderStyleList(filterText = "") {
    const q = filterText.trim().toLowerCase();
    const kits = Object.values(STYLE_KITS).filter((k) => {
      if (!q) return true;
      return k.id.toLowerCase().includes(q) || k.label.toLowerCase().includes(q);
    });
    styleCountLbl.textContent = kits.length + " / " + Object.keys(STYLE_KITS).length + " Style Kits · Mode 1C";
    styleListEl.innerHTML = "";
    for (const k of kits) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "style-item" + (k.id === activeStyleId ? " active" : "");
      btn.dataset.styleId = k.id;
      btn.innerHTML = '<span class="name"></span><span class="meta"></span>';
      btn.querySelector(".name").textContent = k.label;
      btn.querySelector(".meta").textContent = k.id + " · " + (k.mediumOrder || []).join(" · ");
      btn.onclick = () => {
        activeStyleId = k.id;
        currentTime = 0;
        playing = true;
        renderStyleList(searchBox.value);
        drawScene(TOTAL_DUR * 0.92, TOTAL_DUR);
        syncHud();
      };
      styleListEl.appendChild(btn);
    }
  }

  playBtn.onclick = () => {
    playing = !playing;
    if (playing && currentTime >= TOTAL_DUR) currentTime = 0;
    syncHud();
  };
  restartBtn.onclick = () => {
    currentTime = 0;
    playing = true;
    syncHud();
  };
  scrubber.oninput = () => {
    playing = false;
    currentTime = parseFloat(scrubber.value) || 0;
    drawScene(currentTime, TOTAL_DUR);
    syncHud();
  };
  searchBox.oninput = () => renderStyleList(searchBox.value);

  window.renderAtTime = (t, total = TOTAL_DUR) => {
    playing = false;
    currentTime = clamp(t, 0, total);
    drawScene(currentTime, total);
    syncHud();
  };
  window.setStyleKit = (id) => {
    if (!STYLE_KITS[id]) return false;
    activeStyleId = id;
    renderStyleList(searchBox.value);
    drawScene(currentTime || TOTAL_DUR, TOTAL_DUR);
    return true;
  };
  window.STYLE_KITS = STYLE_KITS;

  function tick(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    if (playing) {
      currentTime += dt;
      if (currentTime > TOTAL_DUR) currentTime = 0;
      drawScene(currentTime, TOTAL_DUR);
      syncHud();
    }
    requestAnimationFrame(tick);
  }

  renderStyleList("");
  drawScene(TOTAL_DUR, TOTAL_DUR);
  syncHud();
  window.__ready1c = true;
  if (!navigator.webdriver) {
    currentTime = 0;
    requestAnimationFrame(tick);
  }
})();
</script>
</body>
</html>`;

  fs.writeFileSync(absOut, html);
  return {
    htmlPath: absOut,
    defaultStyle,
    styleCount: Object.keys(STYLE_KITS).length
  };
}
