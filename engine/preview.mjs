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
