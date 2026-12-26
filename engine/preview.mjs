/**
 * ShotFlow 3-Gate Preview (Look Check & Storyboard) & Same-Source Artwork Trio Exporter
 * Inspired by cth9191/animate & alexgreensh/anidoodle:
 * - generateLookPreviews: 2-4 candidate look frames before full rendering
 * - generateStoryboardSheet: keyframe storyboard HTML + JSON per scene
 * - exportArtworkTrio: same-source Still PNG + Drawing Timelapse MP4 + Transparent Spot Art PNG
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { LOOKS, SIZES } from "./presets.mjs";
import { buildSceneHtml } from "./renderer.mjs";
import { STYLE_KITS } from "./styles/index.mjs";
import { buildCaptionChunks, estimateWordTimings, mixedVoiceNotice, synthesizeSceneAudio } from "./tts.mjs";
import { createFrameGrabber } from "./framepipe.mjs";
import { writeMusicWav } from "./music.mjs";
import { COLOR_VF, FASTSTART, h264Args, movieTimescaleArgs, muxDuration } from "./encode.mjs";
import { loudnessFilter, measureLoudness, mixWithBgm } from "./audio.mjs";
import { safeJson } from "./html.mjs";
import { ENV_WITH_PATH, launchChrome } from "./env.mjs";
import { toSafeId } from "./project.mjs";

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
      const browser = await launchChrome(chromium, { headless: true, executablePath: opts.chromePath || undefined });
      try {
        const page = await browser.newPage({ viewport: { width: sizeCfg.width, height: sizeCfg.height } });
        for (const item of items) {
          await page.goto(pathToFileURL(item.htmlPath).href, { waitUntil: "load" });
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

  // Scene length: the render measures the narration clip; without one, this is an estimate from the text
  // (about 2.8 English words or 4.2 Chinese characters per second, plus the pause after the clip).
  const sceneLength = (s) => {
    const text = String(s.narration || "").trim();
    if (!text) return { sec: s.durationSec || 4.5, from: s.durationSec ? "durationSec" : "default" };
    const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
    const words = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
    return { sec: Number((words / 2.8 + cjk / 4.2 + 0.9).toFixed(2)), from: "narration (estimate)" };
  };
  let cursor = 0;
  const warnings = [];
  const panels = scenes.map((s, idx) => {
    const { sec: dur, from } = sceneLength(s);
    const panel = {
      panel: idx + 1,
      id: s.id || `scene_${idx + 1}`,
      startSec: Number(cursor.toFixed(2)),
      endSec: Number((cursor + dur).toFixed(2)),
      lengthFrom: from,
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
      const browser = await launchChrome(chromium, { headless: true, executablePath: opts.chromePath || undefined });
      try {
        const page = await browser.newPage({ viewport: { width: sizeCfg.width, height: sizeCfg.height } });
        for (let i = 0; i < scenes.length; i++) {
          const s = scenes[i];
          const dur = panels[i].endSec - panels[i].startSec;
          // The same page the render draws near the end of the scene: captions on if the project has them.
          const html = await buildSceneHtml(s, look, sizeCfg, dur * 0.9, dur, estimateWordTimings(s.narration || "", dur), projectDir, { captions: video.captions, sizeKey: video.size || "16:9" });
          await page.setContent(html, { waitUntil: "load" });
          const fit = await page.evaluate(() => (window.sfFit ? window.sfFit() : null));
          if (fit && fit.minTextPx !== null && fit.minTextPx < 0.03 * Math.min(sizeCfg.width, sizeCfg.height)) {
            warnings.push(`${panels[i].id}: the text is small (${fit.minTextPx} px on a ${sizeCfg.width}x${sizeCfg.height} frame) because the scene holds a lot; remove items, shorten the text, or split the scene`);
          }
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
  const note = "Scene lengths are estimates from the narration text; the render measures the real clips, so the video will differ by a few seconds.";
  fs.writeFileSync(jsonPath, JSON.stringify({ title: video.title, totalSec: Number(cursor.toFixed(2)), note, warnings, panels }, null, 2));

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
const PANELS = ${safeJson(panels)};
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

  return { jsonPath, htmlPath, panelCount: panels.length, totalSec: Number(cursor.toFixed(2)), note, warnings };
}

export async function exportArtworkTrio(htmlPath, outDir, opts = {}) {
  const absHtml = path.resolve(htmlPath);
  if (!fs.existsSync(absHtml)) throw new Error(`HTML artwork not found: ${absHtml}`);

  const width = opts.width || 1080;
  const height = opts.height || 1080;
  const durationSec = opts.durationSec || 4.0;
  const fps = opts.fps || 24;
  fs.mkdirSync(outDir, { recursive: true });

  const framesDir = path.join(outDir, ".trio_frames");
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const stillPath = path.join(outDir, "still.png");
  const spotPath = path.join(outDir, "spot_art.png");
  const timelapsePath = path.join(outDir, "timelapse.mp4");

  try {
    const { chromium } = await import("playwright-core");
    const browser = await launchChrome(chromium, { headless: true, executablePath: opts.chromePath || undefined });
    try {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(pathToFileURL(absHtml).href, { waitUntil: "load" });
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
      ["-y", "-v", "error", "-framerate", String(fps), "-i", path.join(framesDir, "f_%05d.png"), "-vf", COLOR_VF, ...h264Args({ fps }), ...FASTSTART, timelapsePath],
      { env: ENV_WITH_PATH }
    );
  } finally {
    fs.rmSync(framesDir, { recursive: true, force: true });
  }

  return { stillPath, spotPath, timelapsePath, durationSec, fps };
}

export const MODE1C_ASPECTS = ["9:16", "4:5", "1:1", "16:9"];
/** Fewest drawn elements a custom scene should have at the end of a beat. */
export const MODE1C_MIN_ELEMENTS = 12;
/**
 * The Mode 1C caption card, in shares of the frame's short side: the spoken line is 4.6% tall (50 px on
 * 1080, in line with the other modes' captions), lines are 6.2% apart, and the card is cardBase plus one
 * lineStep per line. engine/mode1c/scene_api.js sizes the free area for a two-line card.
 */
export const MODE1C_CAPTION = { fontShare: 0.046, lineStep: 0.062, cardBase: 0.105, firstLine: 0.122 };

/** The aspect for a Mode 1C page or render: 9:16 when none is given; an unknown one is an error. */
function mode1cAspect(aspect) {
  if (aspect === undefined || aspect === null || aspect === "") return "9:16";
  if (!MODE1C_ASPECTS.includes(aspect)) throw new Error(`Unsupported --aspect '${aspect}'. Use one of: ${MODE1C_ASPECTS.join(", ")}.`);
  return aspect;
}

/**
 * Build a self-contained Mode 1C interactive HTML with:
 * - Categorized 2-column 35-style STYLE_KITS swatch sidebar + search
 * - Aspect ratio switcher (9:16, 4:5, 1:1, 16:9) + 9:16 social safe-zone overlay
 * - Data-driven N-beat procedural renderer (supports custom beats.json or 3-beat showcase)
 * - Deterministic ?render=1 / navigator.webdriver headless mode + window.renderAtTime(t, total)
 */
export function buildMode1CStyleGalleryHtml(outPath, opts = {}) {
  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });

  const stylesPath = new URL("./styles/index.mjs", import.meta.url);
  const rawStylesCode = fs.readFileSync(stylesPath, "utf8");
  const inlineStylesCode = rawStylesCode
    .replace(/\bexport\s+/g, "")
    .replace(/<\/script>/gi, "<\\/script>");

  const defaultAspect = mode1cAspect(opts.aspect);
  // The styles the viewer may switch between (all of them when none are named).
  const allowedStyles = Array.isArray(opts.styles) && opts.styles.length > 0 ? opts.styles.map(String) : null;
  // Without an explicit style, a style list opens on its first entry.
  const defaultStyle = opts.defaultStyle || (allowedStyles && allowedStyles[0]) || "pencil-watercolour";
  for (const id of [...(allowedStyles || []), defaultStyle]) {
    if (!STYLE_KITS[id]) throw new Error(`Unknown style '${id}'. Styles: ${Object.keys(STYLE_KITS).join(", ")}.`);
  }
  if (allowedStyles && !allowedStyles.includes(defaultStyle)) allowedStyles.unshift(defaultStyle);
  // A custom scene (scene.js) draws each beat with the toolkit in engine/mode1c/scene_api.js.
  const sceneSource = opts.scenePath ? fs.readFileSync(path.resolve(opts.scenePath), "utf8") : opts.sceneSource || "";
  const inlineScene = sceneSource
    ? `${fs.readFileSync(new URL("./mode1c/scene_api.js", import.meta.url), "utf8")}\n${sceneSource}`.replace(/<\/script>/gi, "<\\/script>")
    : "";
  const title = opts.title || "ShotFlow Mode 1C — 35-Style Interactive Studio";

  const defaultBeats = [
    {
      id: "01",
      tag: "BEAT 01",
      title: "風格筆觸與材質層",
      subtitle: "35 套程序化繪畫工具即時切換，從鉛筆水彩、孔版印刷到刺繡與藍圖。",
      motif: "network",
      start: 0.0,
      end: 2.2
    },
    {
      id: "02",
      tag: "BEAT 02",
      title: "三層構圖與動態演進",
      subtitle: "背景氛圍、主體幾何與前景粒子微動態分層疊加，支援 9:16 / 1:1 / 16:9。",
      motif: "arch",
      start: 2.2,
      end: 4.4
    },
    {
      id: "03",
      tag: "BEAT 03",
      title: "音訊同步與無頭錄製",
      subtitle: "搭配 --from-spec beats.json 與 --render，自動對齊旁白並輸出 -14 LUFS 成片。",
      motif: "beacon",
      start: 4.4,
      end: 6.6
    }
  ];

  const rawBeats = Array.isArray(opts.beats) && opts.beats.length > 0 ? opts.beats : defaultBeats;
  let cursor = 0;
  const normalizedBeats = rawBeats.map((b, i) => {
    const start = typeof b.start === "number" ? b.start : Number(cursor.toFixed(3));
    const dur = typeof b.end === "number" && b.end > start ? b.end - start : (typeof b.durationSec === "number" ? b.durationSec : 3.2);
    const end = typeof b.end === "number" && b.end > start ? b.end : Number((start + dur).toFixed(3));
    cursor = end;
    return {
      id: String(b.id || String(i + 1).padStart(2, "0")),
      tag: String(b.tag || `BEAT ${String(i + 1).padStart(2, "0")}`),
      title: String(b.title || b.headline || `Scene ${i + 1}`),
      subtitle: String(b.subtitle || b.narration || ""),
      motif: String(b.motif || ["network", "arch", "blade", "wave", "beacon"][i % 5]),
      shotCaptions: Array.isArray(b.shotCaptions) ? b.shotCaptions.map(String) : null,
      // Caption lines with their times in the video, and every spoken word with its time (set by the render).
      captions: Array.isArray(b.captions) ? b.captions : null,
      words: Array.isArray(b.words) ? b.words : [],
      start,
      end
    };
  });

  const durationSec = opts.durationSec || normalizedBeats[normalizedBeats.length - 1]?.end || 6.6;

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(title)}</title>
<style>
  :root {
    --bg: #0f1117;
    --panel: #161922;
    --card: #1e2330;
    --card-hover: #272d3d;
    --border: rgba(245, 208, 123, 0.16);
    --text: #f1ece1;
    --muted: #9aa3b2;
    --accent: #f5d07b;
    --accent-2: #38bdf8;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    width: 100%; height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: "PingFang TC", "Noto Sans TC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    overflow: hidden;
  }
  .layout {
    display: grid;
    grid-template-columns: 1fr 340px;
    width: 100%;
    height: 100%;
  }
  body.headless .layout {
    grid-template-columns: 1fr !important;
    grid-template-rows: 1fr !important;
  }
  body.headless .sidebar,
  body.headless .hud,
  body.headless .topbar,
  body.headless .safe-zone-overlay {
    display: none !important;
  }
  body.headless .stage-wrap {
    padding: 0;
    background: #000;
  }
  body.headless canvas#stage {
    border-radius: 0;
    box-shadow: none;
    width: 100vw;
    height: 100vh;
    max-width: 100vw;
    max-height: 100vh;
    object-fit: contain;
  }
  .main-col {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: radial-gradient(circle at center, #1b2232 0%, #0b0e14 100%);
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 18px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    background: rgba(15, 17, 23, 0.72);
    backdrop-filter: blur(8px);
    gap: 12px;
    z-index: 4;
  }
  .topbar-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--accent);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pill-btn {
    background: var(--card);
    color: var(--text);
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 7px;
    padding: 5px 10px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.14s;
  }
  .pill-btn:hover { background: var(--card-hover); }
  .pill-btn.active {
    background: rgba(245, 208, 123, 0.18);
    border-color: var(--accent);
    color: var(--accent);
  }
  .stage-wrap {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 18px 20px 84px;
    overflow: hidden;
  }
  .canvas-frame {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    max-width: 100%;
    max-height: 100%;
  }
  canvas#stage {
    max-width: 100%;
    max-height: calc(100vh - 140px);
    border-radius: 14px;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(245, 208, 123, 0.16);
    background: #fff;
    display: block;
  }
  .safe-zone-overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    border-radius: 14px;
    display: none;
  }
  .safe-zone-overlay.visible { display: block; }
  .safe-zone-inner {
    position: absolute;
    top: 11%;
    bottom: 18%;
    left: 6%;
    right: 13%;
    border: 1.5px dashed rgba(56, 189, 248, 0.72);
    border-radius: 8px;
  }
  .safe-zone-inner::after {
    content: "9:16 SOCIAL SAFE ZONE";
    position: absolute;
    top: -18px;
    left: 0;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: rgba(56, 189, 248, 0.9);
  }
  .hud {
    position: absolute;
    left: 22px;
    right: 22px;
    bottom: 16px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    border-radius: 12px;
    background: rgba(22, 25, 34, 0.88);
    border: 1px solid var(--border);
    backdrop-filter: blur(10px);
    z-index: 4;
  }
  .hud button {
    background: var(--card);
    color: var(--text);
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 8px;
    padding: 6px 12px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .hud button.primary {
    background: var(--accent);
    color: #1c160c;
    border-color: transparent;
  }
  .hud input[type="range"] {
    flex: 1;
    accent-color: var(--accent);
    cursor: pointer;
  }
  .hud .beat-lbl {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--accent-2);
    min-width: 72px;
  }
  .hud .time-lbl {
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: var(--muted);
    min-width: 88px;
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
    padding: 14px 14px 10px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .sidebar-title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  .sidebar-title-row h1 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: var(--accent);
  }
  .sidebar-title-row span {
    font-size: 11px;
    color: var(--muted);
    font-family: monospace;
  }
  .search-box {
    width: 100%;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid rgba(245, 208, 123, 0.22);
    background: #0d1017;
    color: var(--text);
    font-size: 12.5px;
    outline: none;
  }
  .search-box:focus { border-color: var(--accent); }
  .style-list {
    flex: 1;
    overflow-y: auto;
    padding: 10px 12px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .cat-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .cat-title {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .style-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }
  .style-card {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px;
    border-radius: 10px;
    border: 1px solid rgba(245, 208, 123, 0.14);
    background: var(--card);
    color: var(--text);
    cursor: pointer;
    text-align: left;
    transition: border-color 0.14s, background 0.14s, transform 0.1s;
  }
  .style-card:hover {
    background: var(--card-hover);
    border-color: rgba(245, 208, 123, 0.45);
  }
  .style-card.active {
    background: rgba(245, 208, 123, 0.14);
    border-color: var(--accent);
    box-shadow: 0 0 0 1px rgba(245, 208, 123, 0.3);
  }
  .style-swatch {
    width: 100%;
    height: 30px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    position: relative;
    overflow: hidden;
  }
  .style-swatch-dot {
    position: absolute;
    right: 6px;
    bottom: 5px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.35);
  }
  .style-card-name {
    font-size: 11px;
    font-weight: 600;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .style-card-id {
    font-size: 9.5px;
    color: var(--muted);
    font-family: monospace;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 860px) {
    .layout {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 290px;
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
  <div class="main-col">
    <div class="topbar">
      <div class="topbar-title">${esc(title)}</div>
      <div class="topbar-actions">
        <button class="pill-btn" data-aspect="9:16">9:16</button>
        <button class="pill-btn" data-aspect="4:5">4:5</button>
        <button class="pill-btn" data-aspect="1:1">1:1</button>
        <button class="pill-btn" data-aspect="16:9">16:9</button>
        <button class="pill-btn" id="safeZoneBtn">Safe Zone</button>
      </div>
    </div>
    <div class="stage-wrap">
      <div class="canvas-frame">
        <canvas id="stage"></canvas>
        <div id="safeZoneOverlay" class="safe-zone-overlay">
          <div class="safe-zone-inner"></div>
        </div>
      </div>
    </div>
    <div class="hud">
      <button id="playBtn" class="primary">Pause</button>
      <button id="restartBtn">Restart</button>
      <span id="beatLbl" class="beat-lbl">Beat 1 / ${normalizedBeats.length}</span>
      <input id="scrubber" type="range" min="0" max="${durationSec}" step="0.02" value="0" />
      <span id="timeLbl" class="time-lbl">0.00s / ${durationSec.toFixed(2)}s</span>
    </div>
  </div>
  <aside class="sidebar">
    <div class="sidebar-head">
      <div class="sidebar-title-row">
        <h1>35 種視覺風格</h1>
        <span id="styleCountLbl">35 / 35</span>
      </div>
      <input id="searchBox" class="search-box" type="search" placeholder="搜尋風格 (例: riso, sumi-e, embroidery)..." />
    </div>
    <div id="styleList" class="style-list"></div>
  </aside>
</div>

<script>
${inlineStylesCode}
</script>
<script>
(() => {
  const URL_PARAMS = new URLSearchParams(window.location.search);
  const IS_HEADLESS = URL_PARAMS.get("render") === "1" || navigator.webdriver;
  if (IS_HEADLESS) {
    document.body.classList.add("headless");
  }

  const ASPECTS = {
    "9:16": { w: 720, h: 1280 },
    "4:5": { w: 720, h: 900 },
    "1:1":  { w: 1080, h: 1080 },
    "16:9": { w: 1280, h: 720 }
  };

  // Headless export can ask for a larger backing store (?scale=1.5 renders 9:16 at 1080x1920).
  // Everything is still drawn in the logical W x H coordinates above; only the pixel density changes.
  const RENDER_SCALE = Math.max(1, Math.min(3, parseFloat(URL_PARAMS.get("scale")) || 1));

  let activeAspect = ASPECTS[URL_PARAMS.get("aspect")] ? URL_PARAMS.get("aspect") : ${safeJson(defaultAspect)};
  let W = ASPECTS[activeAspect].w;
  let H = ASPECTS[activeAspect].h;

  const BEATS = ${safeJson(normalizedBeats)};
  const TOTAL_DUR = ${Number(durationSec.toFixed(3))};
  const MORPH_SEC = 0.45;
  const ALLOWED_STYLES = ${safeJson(allowedStyles)};
  let SHOTFLOW_SCENE = null;
  const TEXT_SWAP_SEC = 0.1; // at a beat change: old text out, then new text in, each over this time
  const SCENE_PUSH_PER_SEC = 0.01; // a custom scene is scaled up this much per second of its beat ...
  const SCENE_PUSH_MAX = 0.12; // ... up to this much (content inside s.area stays in the frame)

  // Title of the video, shown as a small heading above every beat ("" when none was given).
  const VIDEO_TITLE = ${safeJson(opts.title ? String(opts.title) : "")};

  const canvas = document.getElementById("stage");
  const stageCtx = canvas.getContext("2d");
  // Drawing goes through \`ctx\`, which points at the stage or, during a beat change, at an offscreen buffer.
  let ctx = stageCtx;
  const ghostCanvas = document.createElement("canvas");
  const ghostCtx = ghostCanvas.getContext("2d");

  function applyCanvasSize() {
    W = ASPECTS[activeAspect].w;
    H = ASPECTS[activeAspect].h;
    canvas.width = Math.round(W * RENDER_SCALE);
    canvas.height = Math.round(H * RENDER_SCALE);
    canvas.style.aspectRatio = W + " / " + H;
    document.querySelectorAll("[data-aspect]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.aspect === activeAspect);
    });
  }

  const STYLE_META = {
    "crosshatch": { cat: "ink", bg1: "#F6ECD9", bg2: "#E8D7BC", accent: "#3B2F2F" },
    "sketchbook": { cat: "ink", bg1: "#FAF6EE", bg2: "#EFE8D8", accent: "#4B5563" },
    "pencil-watercolour": { cat: "ink", bg1: "#FBF7EF", bg2: "#F0E6D2", accent: "#0F766E" },
    "ink-line-wash": { cat: "ink", bg1: "#F7F1E3", bg2: "#E9DFCA", accent: "#1E293B" },
    "folk-tale-storybook": { cat: "ink", bg1: "#F4E8D1", bg2: "#E5D0AD", accent: "#B45309" },
    "storybook": { cat: "ink", bg1: "#FFF8EC", bg2: "#F3E4CC", accent: "#BE123C" },
    "sumi-e": { cat: "ink", bg1: "#F4EFE6", bg2: "#E7DFD0", accent: "#18181B" },
    "ballpoint": { cat: "ink", bg1: "#F7F8FA", bg2: "#EBEEF4", accent: "#1E3A8A" },
    "coloured-pencil": { cat: "ink", bg1: "#FAF5EA", bg2: "#EFE6D5", accent: "#D97706" },
    "crayon": { cat: "ink", bg1: "#FFF9EE", bg2: "#F4EBD9", accent: "#EA580C" },
    "charcoal-erasure": { cat: "ink", bg1: "#44403C", bg2: "#292524", accent: "#E7E5E4", dark: true },
    "chalkboard": { cat: "ink", bg1: "#23352C", bg2: "#18261F", accent: "#F8F6EE", dark: true },
    "stipple": { cat: "ink", bg1: "#FAF6ED", bg2: "#EDE4D3", accent: "#27272A" },
    "single-line-engraving": { cat: "ink", bg1: "#F5EFE2", bg2: "#E8DEC9", accent: "#2A2420" },
    "scratchboard": { cat: "ink", bg1: "#141416", bg2: "#0B0B0D", accent: "#F6EFE2", dark: true },
    "riso": { cat: "craft", bg1: "#F6EFE2", bg2: "#EBE0CB", accent: "#E11D48" },
    "woodcut-ukiyo-e": { cat: "craft", bg1: "#F3EAD5", bg2: "#E4D4B5", accent: "#1D4ED8" },
    "newsprint-halftone": { cat: "craft", bg1: "#E6DFCE", bg2: "#D7CEBA", accent: "#111827" },
    "cut-paper-collage": { cat: "craft", bg1: "#EFE7D6", bg2: "#DFD3BC", accent: "#047857" },
    "paper-craft": { cat: "craft", bg1: "#F2ECE1", bg2: "#E2D9C8", accent: "#D97706" },
    "embroidery": { cat: "craft", bg1: "#F4ECDD", bg2: "#E4D4B9", accent: "#B91C1C" },
    "vintage-scrapbook": { cat: "craft", bg1: "#DFCFB2", bg2: "#CBB692", accent: "#78350F" },
    "cyanotype-blueprint": { cat: "craft", bg1: "#163D6B", bg2: "#0E294B", accent: "#E8F4FF", dark: true },
    "toy-brick": { cat: "craft", bg1: "#EDF2F7", bg2: "#DCE5EF", accent: "#DC2626" },
    "painted-oil": { cat: "paint3d", bg1: "#D9CEB8", bg2: "#BBAE95", accent: "#7C2D12" },
    "mid-century-gouache": { cat: "paint3d", bg1: "#F5ECD8", bg2: "#E6D9BE", accent: "#0D9488" },
    "broken-colour": { cat: "paint3d", bg1: "#EAE4D5", bg2: "#D7CEBA", accent: "#4F46E5" },
    "dream-glaze": { cat: "paint3d", bg1: "#2D2340", bg2: "#513A5E", accent: "#FDE8FF", dark: true },
    "marker-comic": { cat: "paint3d", bg1: "#FFFFFF", bg2: "#F2F0EC", accent: "#EF4444" },
    "rubber-hose": { cat: "paint3d", bg1: "#ECE3CE", bg2: "#D8CCB2", accent: "#18181B" },
    "flat-vector": { cat: "paint3d", bg1: "#F8FAFC", bg2: "#E2E8F0", accent: "#2563EB" },
    "math": { cat: "paint3d", bg1: "#0F111A", bg2: "#090B10", accent: "#58C4DD", dark: true },
    "pixel": { cat: "paint3d", bg1: "#1B1E2E", bg2: "#121420", accent: "#38BDF8", dark: true },
    "isometric": { cat: "paint3d", bg1: "#FAFBFD", bg2: "#EDF1F7", accent: "#0284C7" },
    "low-poly-3d": { cat: "paint3d", bg1: "#162238", bg2: "#0E1524", accent: "#F472B6", dark: true }
  };

  const CATEGORIES = [
    { id: "ink", title: "INK · 筆繪與墨線" },
    { id: "craft", title: "CRAFT · 手作與版畫" },
    { id: "paint3d", title: "PAINT & 3D · 色彩與立體" }
  ];

  const PALETTES = {
    light: {
      ink: "#1e293b",
      primary: "#0f766e",
      secondary: "#d97706",
      accent: "#be123c",
      pillBg: "rgba(255, 252, 245, 0.78)"
    },
    dark: {
      ink: "#f8fafc",
      primary: "#38bdf8",
      secondary: "#fbbf24",
      accent: "#f472b6",
      pillBg: "rgba(15, 23, 42, 0.74)"
    }
  };

  const requestedStyle = URL_PARAMS.get("style");
  let activeStyleId = STYLE_KITS[requestedStyle]
    ? requestedStyle
    : (STYLE_KITS[${safeJson(defaultStyle)}] ? ${safeJson(defaultStyle)} : Object.keys(STYLE_KITS)[0]);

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
    if (typeof kit.pencilSketch === "function") {
      // A graphite pencil line (pencil-watercolour): the kit's own colour and width, with its hand wobble.
      kit.pencilSketch(ctx, pts, 1, boil);
    } else if (typeof kit.sketchLine === "function") {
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
      kit.brushStroke(ctx, pts, color, 1, lw * 1.4);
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

  function drawAdaptiveWash(kit, x, y, rx, ry, color, alpha) {
    ctx.save();
    if (typeof kit.washBlob === "function") {
      ctx.globalAlpha = alpha;
      kit.washBlob(ctx, x, y, rx, ry, color, 1);
    } else if (typeof kit.halftoneRect === "function") {
      ctx.globalAlpha = alpha;
      kit.halftoneRect(ctx, x - rx, y - ry, rx * 2, ry * 2, color, 8, 0.26, 1.5, 1.0);
    } else if (typeof kit.pixelRect === "function") {
      ctx.globalAlpha = Math.min(1, alpha + 0.18);
      kit.pixelRect(ctx, x - rx * 0.7, y - ry * 0.7, rx * 1.4, ry * 1.4, color, 10);
    } else if (typeof kit.polyTriangle === "function") {
      ctx.globalAlpha = Math.min(1, alpha + 0.22);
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

  function wrapLines(text, maxWidth, font) {
    if (!text) return [];
    ctx.save();
    ctx.font = font;
    const noLeadPunc = /^[。，！？、.!?,;:：；」』）)]/;
    // Latin words stay whole (break on spaces); CJK characters may break anywhere.
    const tokens = String(text).match(/[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef\\u3000-\\u303f]|[^\\s\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef\\u3000-\\u303f]+|\\s+/g) || [];
    const lines = [];
    let cur = "";
    const pushLine = () => {
      const trimmed = cur.trim();
      if (trimmed) lines.push(trimmed);
      cur = "";
    };
    for (const tok of tokens) {
      const isSpace = /^\\s+$/.test(tok);
      const next = cur + tok;
      if (!isSpace && cur.trim().length > 0 && ctx.measureText(next.trim()).width > maxWidth && !noLeadPunc.test(tok)) {
        pushLine();
        // A single token wider than the line is split by character as a last resort.
        if (ctx.measureText(tok).width > maxWidth) {
          for (const ch of Array.from(tok)) {
            if (cur.length > 0 && ctx.measureText(cur + ch).width > maxWidth) pushLine();
            cur += ch;
          }
        } else {
          cur = tok;
        }
      } else {
        cur = isSpace && cur.length === 0 ? "" : next;
      }
    }
    pushLine();
    ctx.restore();
    return lines;
  }

  function drawMotif(kit, motif, pal, p, t, boil, cx, cy, unit) {
    const e = easeOutExpo(p);
    if (e <= 0.01) return;

    // Secondary micro-motion drift
    const floatY = Math.sin(t * 2.1) * unit * 0.025;
    const pulse = 1 + Math.sin(t * 3.0) * 0.035;

    if (motif === "network") {
      const nodes = [
        [cx, cy - unit * 0.34 + floatY],
        [cx - unit * 0.34, cy + unit * 0.05 - floatY],
        [cx + unit * 0.34, cy + unit * 0.05 + floatY],
        [cx - unit * 0.2, cy + unit * 0.36],
        [cx + unit * 0.2, cy + unit * 0.36]
      ];
      drawAdaptiveWash(kit, cx, cy, unit * 0.48 * e, unit * 0.42 * e, pal.primary, 0.16 * e);
      const edges = [[0,1],[0,2],[1,2],[1,3],[2,4],[3,4],[0,3],[0,4]];
      for (let i = 0; i < edges.length; i++) {
        const [a, b] = edges[i];
        const segP = clamp((e - i * 0.05) / 0.55, 0, 1);
        if (segP > 0) {
          drawAdaptiveStroke(kit, slicePolyline([nodes[a], nodes[b]], segP), pal.ink, 3.5, boil + i);
        }
      }
      for (let i = 0; i < nodes.length; i++) {
        const [nx, ny] = nodes[i];
        const r = (i === 0 ? unit * 0.1 : unit * 0.065) * springOut(e) * (i === 0 ? pulse : 1);
        drawAdaptiveWash(kit, nx, ny, r, r, i === 0 ? pal.accent : pal.secondary, 0.34 * e);
        const ring = [];
        for (let k = 0; k <= 16; k++) {
          const ang = (k / 16) * Math.PI * 2;
          ring.push([nx + Math.cos(ang) * r, ny + Math.sin(ang) * r]);
        }
        drawAdaptiveStroke(kit, slicePolyline(ring, e), pal.ink, 3, boil + 20 + i);
      }
    } else if (motif === "blade") {
      drawAdaptiveWash(kit, cx, cy, unit * 0.52 * e, unit * 0.46 * e, pal.accent, 0.16 * e);
      const slash = slicePolyline([
        [cx - unit * 0.44, cy + unit * 0.36],
        [cx - unit * 0.08, cy - unit * 0.02 + floatY],
        [cx + unit * 0.44, cy - unit * 0.42]
      ], e);
      drawAdaptiveStroke(kit, slash, pal.accent, 6, boil + 10);
      const arc = [];
      for (let i = 0; i <= 18; i++) {
        const a = -0.7 + (i / 18) * 2.4;
        arc.push([cx + Math.cos(a) * unit * 0.36 * pulse, cy + Math.sin(a) * unit * 0.36 * pulse]);
      }
      drawAdaptiveStroke(kit, slicePolyline(arc, e), pal.primary, 4, boil + 30);
      const crest = slicePolyline([
        [cx - unit * 0.25, cy - unit * 0.25],
        [cx, cy - unit * 0.42],
        [cx + unit * 0.25, cy - unit * 0.25],
        [cx, cy + unit * 0.25],
        [cx - unit * 0.25, cy - unit * 0.25]
      ], e);
      drawAdaptiveStroke(kit, crest, pal.ink, 3.5, boil + 50);
    } else if (motif === "wave") {
      drawAdaptiveWash(kit, cx, cy + unit * 0.1, unit * 0.55 * e, unit * 0.34 * e, pal.primary, 0.18 * e);
      for (let w = 0; w < 3; w++) {
        const pts = [];
        const baseY = cy - unit * 0.14 + w * unit * 0.18;
        for (let i = 0; i <= 12; i++) {
          const px = cx - unit * 0.45 + (i / 12) * unit * 0.9;
          const py = baseY + Math.sin(i * 0.75 + t * 2.4 + w) * unit * 0.06;
          pts.push([px, py]);
        }
        drawAdaptiveStroke(kit, slicePolyline(pts, e), w === 1 ? pal.accent : pal.ink, 4, boil + w * 12);
      }
    } else {
      // "arch" or "beacon"
      drawAdaptiveWash(kit, cx, cy - unit * 0.06, unit * 0.45 * e, unit * 0.48 * e, pal.secondary, 0.18 * e);
      const arch = slicePolyline([
        [cx - unit * 0.28, cy + unit * 0.38],
        [cx - unit * 0.28, cy - unit * 0.06],
        [cx - unit * 0.16, cy - unit * 0.28],
        [cx, cy - unit * 0.36],
        [cx + unit * 0.16, cy - unit * 0.28],
        [cx + unit * 0.28, cy - unit * 0.06],
        [cx + unit * 0.28, cy + unit * 0.38]
      ], e);
      drawAdaptiveStroke(kit, arch, pal.ink, 5, boil + 15);
      const sunR = unit * 0.14 * springOut(e) * pulse;
      const sunPts = [];
      for (let i = 0; i <= 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        sunPts.push([cx + Math.cos(a) * sunR, cy - unit * 0.12 + floatY + Math.sin(a) * sunR]);
      }
      drawAdaptiveStroke(kit, slicePolyline(sunPts, e), pal.accent, 4, boil + 35);
      if (typeof kit.hatchBox === "function") {
        ctx.save();
        ctx.globalAlpha = 0.42 * e;
        kit.hatchBox(ctx, cx - unit * 0.22, cy + unit * 0.04, unit * 0.44, unit * 0.28, 14, boil, pal.primary);
        ctx.restore();
      }
    }
  }

  function drawBeatFrame(kit, beat, localT, dur, t, boil, withText = true, textAlpha = 1) {
    const meta = STYLE_META[kit.id] || {};
    const isDark = Boolean(meta.dark);
    const pal = isDark ? PALETTES.dark : PALETTES.light;
    const p = clamp(localT / Math.max(0.2, dur), 0, 1);

    if (withText !== "only") {
    // Layer 1: Background + atmospheric horizon
    if (typeof kit.drawBackground === "function") {
      kit.drawBackground(ctx, W, H);
    } else {
      ctx.fillStyle = isDark ? "#0f172a" : "#f8fafc";
      ctx.fillRect(0, 0, W, H);
    }

    const unit = Math.min(W, H) * 0.56;
    const cx = W * 0.5;
    const cy = H * (W < H ? 0.43 : 0.46);

    if (SHOTFLOW_SCENE && typeof SHOTFLOW_SCENE.drawBeat === "function") {
      // A custom scene draws everything between the background and the caption card.
      ctx.save();
      // A slow push-in over the beat keeps a held picture alive (small back-and-forth motion alone reads as a
      // frozen frame, to a viewer and to the freeze check). A scene turns it off with  camera: false.
      if (SHOTFLOW_SCENE.camera !== false) {
        const area = sceneArea(W < H);
        const push = 1 + Math.min(SCENE_PUSH_MAX, SCENE_PUSH_PER_SEC * Math.max(0, localT));
        ctx.translate(area.cx, area.cy);
        ctx.scale(push, push);
        ctx.translate(-area.cx, -area.cy);
      }
      SHOTFLOW_SCENE.drawBeat(ctx, createSceneApi({ kit, beat, index: BEATS.indexOf(beat), local: localT, dur, t, boil, pal, dark: isDark }));
      ctx.restore();
    } else {
    const b1 = clamp(p / 0.35, 0, 1);
    drawAdaptiveWash(kit, cx - unit * 0.35, cy - unit * 0.22, unit * 0.45 * b1, unit * 0.32 * b1, pal.primary, 0.14 * b1);
    drawAdaptiveWash(kit, cx + unit * 0.35, cy + unit * 0.24, unit * 0.42 * b1, unit * 0.28 * b1, pal.secondary, 0.14 * b1);

    const horizonY = cy + unit * 0.42;
    const horizon = slicePolyline([
      [W * 0.08, horizonY],
      [W * 0.3, horizonY - unit * 0.05],
      [W * 0.52, horizonY + unit * 0.02],
      [W * 0.74, horizonY - unit * 0.04],
      [W * 0.92, horizonY]
    ], easeOutExpo(b1));
    drawAdaptiveStroke(kit, horizon, pal.ink, 3, boil + 3);

    // Layer 2: Hero Motif
    const b2 = clamp((p - 0.12) / 0.65, 0, 1);
    drawMotif(kit, beat.motif, pal, b2, t, boil, cx, cy, unit);

    // Ambient drifting motes (secondary micro-motion)
    ctx.save();
    for (let i = 0; i < 10; i++) {
      const mx = W * (0.1 + hash2(i, 1, 7) * 0.8) + Math.sin(t * 1.4 + i) * 14;
      const my = H * (0.14 + hash2(i, 2, 13) * 0.62) + Math.cos(t * 1.1 + i * 2) * 12;
      ctx.globalAlpha = 0.25 + 0.2 * Math.sin(t * 2 + i);
      ctx.fillStyle = i % 2 === 0 ? pal.accent : pal.primary;
      ctx.beginPath();
      ctx.arc(mx, my, 2.5 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    }
    }

    // Layer 3: Typography inside safe zone. The card fades in over the first half second of the beat
    // (by time, not by share of the beat), so it is on screen when the narration starts.
    // After the first beat the card is there from the first frame: at a beat change the picture dissolves
    // but the text cuts, like subtitles (two texts fading through each other are unreadable).
    // textAlpha fades only the words that change with the beat (heading and caption line); the card and the
    // video's title stay, so a beat change does not blink the whole lower third.
    const b3 = BEATS.indexOf(beat) > 0 ? 1 : easeOutExpo(clamp((localT - 0.12) / 0.38, 0, 1));
    if (withText && b3 > 0.01) {
      ctx.save();
      ctx.globalAlpha = b3;
      const padX = W * 0.09;
      const topY = H * (W < H ? 0.11 : 0.1);

      // Top heading: the video's title (tool vocabulary such as beat numbers and style names stays out of the picture)
      if (VIDEO_TITLE) {
        const kickerFont = "700 " + Math.round(W * 0.034) + "px -apple-system, BlinkMacSystemFont, 'PingFang TC', sans-serif";
        const kickerLines = wrapLines(VIDEO_TITLE, W - padX * 2, kickerFont).slice(0, 2);
        ctx.fillStyle = pal.accent;
        ctx.font = kickerFont;
        ctx.textAlign = "center";
        kickerLines.forEach((line, idx) => ctx.fillText(line, W * 0.5, topY + idx * Math.round(W * 0.045)));
      }

      // Bottom narration card
      const titleFont = "700 " + Math.round(Math.min(W, H) * 0.05) + "px 'PingFang TC', 'Noto Sans TC', sans-serif";
      const subFont = "600 " + Math.round(Math.min(W, H) * ${MODE1C_CAPTION.fontShare}) + "px 'PingFang TC', 'Noto Sans TC', sans-serif";
      const maxTextW = W - padX * 2.4;
      const capIdx = Array.isArray(beat.shotCaptions) && beat.shotCaptions.length > 0
        ? Math.min(beat.shotCaptions.length - 1, Math.floor(p * beat.shotCaptions.length))
        : -1;
      // Caption lines timed to the voice when the render supplied them; the line stays until the next one.
      let timedLine = null;
      if (Array.isArray(beat.captions) && beat.captions.length > 0) {
        const now = beat.start + localT;
        timedLine = beat.captions[0].text;
        for (const line of beat.captions) if (line.start <= now) timedLine = line.text;
      }
      const displaySub = timedLine !== null ? timedLine : capIdx >= 0 ? beat.shotCaptions[capIdx] : beat.subtitle;
      const subLines = wrapLines(displaySub, maxTextW, subFont).slice(0, 3);
      const cardH = Math.round(Math.min(W, H) * (${MODE1C_CAPTION.cardBase} + subLines.length * ${MODE1C_CAPTION.lineStep}));
      const cardY = H - cardH - H * (W < H ? 0.14 : 0.09);

      ctx.fillStyle = pal.pillBg;
      ctx.beginPath();
      ctx.roundRect(padX, cardY, W - padX * 2, cardH, 14);
      ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(248,250,252,0.18)" : "rgba(30,41,59,0.14)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = pal.ink;
      ctx.font = titleFont;
      ctx.textAlign = "center";
      ctx.globalAlpha = b3 * textAlpha;
      ctx.fillText(beat.title, W * 0.5, cardY + Math.round(Math.min(W, H) * 0.062));

      ctx.font = subFont;
      ctx.globalAlpha = 0.85 * b3 * textAlpha;
      subLines.forEach((line, idx) => {
        ctx.fillText(line, W * 0.5, cardY + Math.round(Math.min(W, H) * (${MODE1C_CAPTION.firstLine} + idx * ${MODE1C_CAPTION.lineStep})));
      });
      ctx.restore();
    }
  }

  ${inlineScene}

  function findBeatAt(t) {
    for (let i = 0; i < BEATS.length; i++) {
      if (t <= BEATS[i].end || i === BEATS.length - 1) {
        return { index: i, beat: BEATS[i], local: Math.max(0, t - BEATS[i].start), dur: Math.max(0.2, BEATS[i].end - BEATS[i].start) };
      }
    }
    return { index: 0, beat: BEATS[0], local: 0, dur: 1 };
  }

  function drawScene(t) {
    const kit = getStyleKit(activeStyleId);
    const boil = Math.floor(t * 8) % 3;
    const state = findBeatAt(t);
    ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const dissolving = state.index > 0 && state.local < MORPH_SEC;
    // During a dissolve the new beat's text is drawn last, on top of both pictures.
    drawBeatFrame(kit, state.beat, state.local, state.dur, t, boil, !dissolving);

    // Beat change: the finished previous beat's picture (without its heading and caption card) is drawn into
    // an offscreen buffer and dissolved out over the new one, under the new beat's text.
    if (dissolving) {
      const alpha = 1 - clamp(state.local / MORPH_SEC, 0, 1);
      if (alpha > 0.004) {
        if (ghostCanvas.width !== canvas.width || ghostCanvas.height !== canvas.height) {
          ghostCanvas.width = canvas.width;
          ghostCanvas.height = canvas.height;
        }
        const prev = BEATS[state.index - 1];
        ctx = ghostCtx;
        try {
          ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
          ctx.clearRect(0, 0, W, H);
          drawBeatFrame(kit, prev, prev.end - prev.start, prev.end - prev.start, t, boil, false);
        } finally {
          ctx = stageCtx;
        }
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.drawImage(ghostCanvas, 0, 0);
        ctx.restore();
      }
      // The text changes quickly and in turn, never both at once: the old line fades out over TEXT_SWAP_SEC,
      // then the new one fades in over the same time (a one-frame swap of a whole caption reads as a pop).
      ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
      if (state.local < TEXT_SWAP_SEC) {
        const prevBeat = BEATS[state.index - 1];
        drawBeatFrame(kit, prevBeat, prevBeat.end - prevBeat.start, prevBeat.end - prevBeat.start, t, boil, "only", 1 - state.local / TEXT_SWAP_SEC);
      } else {
        drawBeatFrame(kit, state.beat, state.local, state.dur, t, boil, "only", clamp((state.local - TEXT_SWAP_SEC) / TEXT_SWAP_SEC, 0, 1));
      }
    }
    return state;
  }

  let currentTime = IS_HEADLESS ? 0 : 0;
  let playing = !IS_HEADLESS;
  let lastTs = 0;

  const playBtn = document.getElementById("playBtn");
  const restartBtn = document.getElementById("restartBtn");
  const scrubber = document.getElementById("scrubber");
  const timeLbl = document.getElementById("timeLbl");
  const beatLbl = document.getElementById("beatLbl");
  const styleListEl = document.getElementById("styleList");
  const searchBox = document.getElementById("searchBox");
  const styleCountLbl = document.getElementById("styleCountLbl");
  const safeZoneBtn = document.getElementById("safeZoneBtn");
  const safeZoneOverlay = document.getElementById("safeZoneOverlay");

  function syncHud(state) {
    scrubber.value = currentTime.toFixed(2);
    timeLbl.textContent = currentTime.toFixed(2) + "s / " + TOTAL_DUR.toFixed(2) + "s";
    playBtn.textContent = playing ? "Pause" : "Play";
    if (state) {
      beatLbl.textContent = "Beat " + (state.index + 1) + " / " + BEATS.length;
    }
  }

  function renderStyleList(filterText = "") {
    const q = filterText.trim().toLowerCase();
    const allKits = Object.values(STYLE_KITS).filter((k) => !ALLOWED_STYLES || ALLOWED_STYLES.includes(k.id));
    const filtered = allKits.filter((k) => {
      if (!q) return true;
      return k.id.toLowerCase().includes(q) || k.label.toLowerCase().includes(q);
    });
    styleCountLbl.textContent = filtered.length + " / " + allKits.length;
    styleListEl.innerHTML = "";

    for (const cat of CATEGORIES) {
      const items = filtered.filter((k) => (STYLE_META[k.id]?.cat || "ink") === cat.id);
      if (items.length === 0) continue;
      const group = document.createElement("div");
      group.className = "cat-group";
      const h = document.createElement("div");
      h.className = "cat-title";
      h.textContent = cat.title + " (" + items.length + ")";
      const grid = document.createElement("div");
      grid.className = "style-grid";

      for (const k of items) {
        const meta = STYLE_META[k.id] || { bg1: "#f1f5f9", bg2: "#cbd5e1", accent: "#0f172a" };
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "style-card" + (k.id === activeStyleId ? " active" : "");
        btn.dataset.styleId = k.id;
        btn.innerHTML =
          '<div class="style-swatch"><span class="style-swatch-dot"></span></div>' +
          '<div class="style-card-name"></div>' +
          '<div class="style-card-id"></div>';
        btn.querySelector(".style-swatch").style.background = "linear-gradient(135deg, " + meta.bg1 + ", " + meta.bg2 + ")";
        btn.querySelector(".style-swatch-dot").style.background = meta.accent;
        btn.querySelector(".style-card-name").textContent = k.label;
        btn.querySelector(".style-card-id").textContent = k.id;
        btn.onclick = () => {
          activeStyleId = k.id;
          renderStyleList(searchBox.value);
          const st = drawScene(currentTime);
          syncHud(st);
        };
        grid.appendChild(btn);
      }

      group.appendChild(h);
      group.appendChild(grid);
      styleListEl.appendChild(group);
    }
  }

  document.querySelectorAll("[data-aspect]").forEach((btn) => {
    btn.onclick = () => {
      activeAspect = btn.dataset.aspect;
      applyCanvasSize();
      const st = drawScene(currentTime);
      syncHud(st);
    };
  });
  safeZoneBtn.onclick = () => {
    safeZoneBtn.classList.toggle("active");
    safeZoneOverlay.classList.toggle("visible");
  };
  playBtn.onclick = () => {
    playing = !playing;
    if (playing && currentTime >= TOTAL_DUR) currentTime = 0;
    syncHud();
  };
  restartBtn.onclick = () => {
    currentTime = 0;
    playing = true;
    const st = drawScene(currentTime);
    syncHud(st);
  };
  scrubber.oninput = () => {
    playing = false;
    currentTime = parseFloat(scrubber.value) || 0;
    const st = drawScene(currentTime);
    syncHud(st);
  };
  searchBox.oninput = () => renderStyleList(searchBox.value);

  window.renderAtTime = (t, total = TOTAL_DUR) => {
    playing = false;
    currentTime = clamp(t, 0, total);
    const st = drawScene(currentTime);
    syncHud(st);
  };
  window.setStyleKit = (id) => {
    if (!STYLE_KITS[id]) return false;
    activeStyleId = id;
    renderStyleList(searchBox.value);
    const st = drawScene(currentTime);
    syncHud(st);
    return true;
  };
  window.setAspect = (ratio) => {
    if (!ASPECTS[ratio]) return false;
    activeAspect = ratio;
    applyCanvasSize();
    const st = drawScene(currentTime);
    syncHud(st);
    return true;
  };
  window.STYLE_KITS = STYLE_KITS;
  window.BEATS = BEATS;
  // For the render's checks: draws the frame at \`t\` and reports what a custom scene put on it.
  window.sceneAudit = (t) => {
    if (!SHOTFLOW_SCENE) return null;
    drawScene(t);
    const area = sceneArea(W < H);
    return { elements: sceneStats.elements, texts: sceneStats.texts.slice(), area, width: W, height: H };
  };

  function tick(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    if (playing) {
      currentTime += dt;
      if (currentTime > TOTAL_DUR) currentTime = 0;
      const st = drawScene(currentTime);
      syncHud(st);
    }
    requestAnimationFrame(tick);
  }

  applyCanvasSize();
  renderStyleList("");
  const initState = drawScene(IS_HEADLESS ? TOTAL_DUR * 0.92 : 0);
  syncHud(initState);
  window.__ready1c = true;
  if (!IS_HEADLESS) {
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
    aspect: defaultAspect,
    beatCount: normalizedBeats.length,
    durationSec: Number(durationSec.toFixed(2)),
    styleCount: allowedStyles ? allowedStyles.length : Object.keys(STYLE_KITS).length
  };
}

/**
 * End-to-end Mode 1C pipeline:
 * 1. Load beats spec (--from-spec)
 * 2. Synthesize TTS per beat & compute audio-first zero-overlap timestamps
 * 3. Build Mode 1C index.html + narration_master.wav + BGM wav
 * 4. Headless Playwright render (?render=1) piped to FFmpeg with -14 LUFS loudness normalization -> out/final.mp4 + out/cover.png + out/sheet.jpg
 */
export async function exportMode1CVideo(outDir, opts = {}) {
  const absDir = path.resolve(outDir);
  const audioDir = path.join(absDir, "audio");
  const outSub = path.join(absDir, "out");
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(outSub, { recursive: true });

  const rawBeats = Array.isArray(opts.beats) && opts.beats.length > 0
    ? opts.beats
    : [
        { id: "01", title: "ShotFlow Mode 1C", subtitle: "三十五種手繪與印刷風格，一鍵套用即時預覽。", motif: "network" },
        { id: "02", title: "音訊同步時間軸", subtitle: "自動依旁白長度切分段落，確保畫面與聲音零重疊。", motif: "arch" },
        { id: "03", title: "本地無頭輸出", subtitle: "透過 Playwright 與 FFmpeg 產出高畫質短影音。", motif: "beacon" }
      ];

  const style = opts.style || (Array.isArray(opts.styles) && opts.styles[0]) || "pencil-watercolour";
  const aspect = mode1cAspect(opts.aspect);
  const fps = opts.fps || 24;
  const musicStyle = opts.musicStyle || "lofi";
  const voice = opts.voice || undefined; // undefined: chosen per beat from the narration's language

  // 1. TTS synthesis + audio-first timing
  const leadIn = 0.2;
  const tailPad = 0.45;
  let cursor = 0;
  const syncedBeats = [];
  const audioTracks = [];
  const ttsVoices = [];
  const ttsTiming = []; // per beat: word | sentence | pauses | none
  const ttsNotices = new Set();
  const spokenBy = [];

  for (let i = 0; i < rawBeats.length; i++) {
    const b = rawBeats[i];
    const id = toSafeId(b.id, `b${String(i + 1).padStart(2, "0")}`); // used in audio file names
    const text = String(b.narration || b.subtitle || b.title || "");
    const ttsRes = synthesizeSceneAudio(
      { id, narration: text, durationSec: b.durationSec || 3.2 },
      audioDir,
      { noTts: Boolean(opts.noTts), voice, pace: opts.pace || 1.0, offline: Boolean(opts.offline) }
    );
    const start = Number(cursor.toFixed(3));
    const delayMs = Math.round((cursor + leadIn) * 1000);
    const segDur = Math.max(1.8, ttsRes.durationSec + tailPad);
    const end = Number((cursor + segDur).toFixed(3));
    cursor = end;

    if (ttsRes.audioPath && fs.existsSync(ttsRes.audioPath)) {
      audioTracks.push({ path: ttsRes.audioPath, delayMs });
    }
    ttsVoices.push(ttsRes.voiceUsed || ttsRes.engine);
    ttsTiming.push(ttsRes.audioPath ? ttsRes.cueSource || "estimated" : "none");
    for (const notice of ttsRes.notices || []) ttsNotices.add(notice);
    if (ttsRes.audioPath) spokenBy.push({ id: `beat ${b.id || String(i + 1).padStart(2, "0")}`, voice: ttsRes.voiceUsed });
    // Caption lines and spoken words, in video time: the voice starts leadIn seconds into the beat.
    const voiceStart = start + leadIn;
    const spoken = Boolean(ttsRes.audioPath);
    const captions = buildCaptionChunks(text, spoken ? ttsRes.cues || [] : [], ttsRes.durationSec).map((chunk) => ({
      text: chunk.text,
      start: Number((voiceStart + chunk.startSec).toFixed(3)),
      end: Number((voiceStart + chunk.endSec).toFixed(3)),
    }));
    syncedBeats.push({
      id,
      tag: b.tag || `BEAT ${String(i + 1).padStart(2, "0")}`,
      title: String(b.title || b.headline || `Beat ${i + 1}`),
      subtitle: text,
      motif: b.motif || ["network", "arch", "blade", "wave", "beacon"][i % 5],
      shotCaptions: Array.isArray(b.shotCaptions) ? b.shotCaptions : null,
      captions: Array.isArray(b.shotCaptions) && b.shotCaptions.length > 0 ? null : captions,
      words: spoken ? (ttsRes.cues || []).map((c) => ({ text: c.text || c.word, startSec: Number((voiceStart + c.startSec).toFixed(3)), endSec: Number((voiceStart + c.endSec).toFixed(3)) })) : [],
      start,
      end
    });
  }

  const totalSec = Number(cursor.toFixed(2));
  // The picture is a whole number of frames; audio is padded to exactly that length so both streams end together.
  const totalFrames = Math.max(2, Math.ceil(totalSec * fps));
  const videoSec = totalFrames / fps;

  // 2. Build Mode 1C HTML with synced beats
  const htmlPath = path.join(absDir, "index.html");
  buildMode1CStyleGalleryHtml(htmlPath, {
    defaultStyle: style,
    aspect,
    title: opts.title, // shown above each beat; no title, no heading
    beats: syncedBeats,
    durationSec: totalSec,
    scenePath: opts.scenePath,
    styles: opts.styles
  });

  // 3. Mix narration + procedural BGM
  const narrationMaster = path.join(audioDir, "narration_master.wav");
  if (audioTracks.length > 0) {
    const ffArgs = ["-y", "-v", "error"];
    for (const tr of audioTracks) ffArgs.push("-i", tr.path);
    const delays = audioTracks.map((tr, idx) => `[${idx}:a]adelay=${tr.delayMs}|${tr.delayMs}[a${idx}]`).join("; ");
    const inputs = audioTracks.map((_, idx) => `[a${idx}]`).join("");
    ffArgs.push(
      "-filter_complex", `${delays}; ${inputs}amix=inputs=${audioTracks.length}:normalize=0,apad=whole_dur=${videoSec.toFixed(6)}[outa]`,
      "-map", "[outa]", "-ar", "48000", "-ac", "2", narrationMaster
    );
    execFileSync("ffmpeg", ffArgs, { env: ENV_WITH_PATH });
  } else {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", videoSec.toFixed(6), narrationMaster], { env: ENV_WITH_PATH });
  }

  const bgmPath = path.join(audioDir, "bgm.wav");
  // The bed is generated for the picture length (totalSec is rounded to 10 ms and can be shorter).
  writeMusicWav(bgmPath, { style: musicStyle, durationSec: videoSec, seed: 42 });
  // Narration + ducked music bed as one track, then measured, fixed-gain loudness like Mode 1B.
  const mixPath = path.join(audioDir, "mix.wav");
  mixWithBgm(narrationMaster, bgmPath, mixPath, { volume: 0.22, totalSec: videoSec });
  const audioFilter = loudnessFilter(measureLoudness(mixPath));

  // 4. Playwright headless render piped to FFmpeg
  // Output size: 720p by default for 9:16 and 16:9 (fast drafts); --res 1080 renders the same layout
  // at 1.5x pixel density. 1:1 is always 1080x1080.
  const res = String(opts.res || "720");
  if (!["720", "1080"].includes(res)) throw new Error(`Unsupported --res '${res}'. Use 720 or 1080.`);
  const base = { "1:1": { width: 1080, height: 1080 }, "16:9": { width: 1280, height: 720 }, "4:5": { width: 720, height: 900 }, "9:16": { width: 720, height: 1280 } }[aspect];
  const renderScale = res === "1080" && aspect !== "1:1" ? 1.5 : 1;
  const dims = { width: Math.round(base.width * renderScale), height: Math.round(base.height * renderScale) };
  const coverPath = path.join(outSub, "cover.png");
  const finalMp4 = path.join(outSub, "final.mp4");
  const sheetPath = path.join(outSub, "sheet.jpg");

  const warnings = [];
  const mixedVoices = mixedVoiceNotice(spokenBy);
  if (mixedVoices) warnings.push(mixedVoices);
  const { chromium } = await import("playwright-core");
  const browser = await launchChrome(chromium, { headless: true, executablePath: opts.chromePath || undefined });
  let ff = null;
  try {
    const page = await browser.newPage({ viewport: dims });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err?.message || err)));
    await page.goto(`${pathToFileURL(htmlPath).href}?render=1&style=${encodeURIComponent(style)}&aspect=${encodeURIComponent(aspect)}&scale=${renderScale}`, { waitUntil: "load" });
    const drawingFailed = (reason) => new Error(`The Mode 1C page failed while drawing${opts.scenePath ? ` (check ${opts.scenePath})` : ""}: ${reason}`);
    if (pageErrors.length > 0) throw drawingFailed(pageErrors[0]); // for example a syntax error in the scene file
    try {
      await page.evaluate((t) => window.renderAtTime(t), Math.min(2.0, totalSec * 0.25));
    } catch (err) {
      throw drawingFailed(String(err?.message || err).split("\n")[0].replace(/^page\.evaluate: /, ""));
    }
    await page.screenshot({ path: coverPath, type: "png" });
    if (pageErrors.length > 0) throw drawingFailed(pageErrors[0]);

    // A custom scene is checked at the end of every beat: enough to look at, and all text inside the free area.
    if (opts.scenePath) {
      for (const beat of syncedBeats) {
        const audit = await page.evaluate((t) => window.sceneAudit(t), Math.max(beat.start, beat.end - 0.1));
        if (!audit) continue;
        if (audit.elements < MODE1C_MIN_ELEMENTS) {
          warnings.push(`beat ${beat.id}: the scene draws ${audit.elements} elements; a beat needs at least ${MODE1C_MIN_ELEMENTS} (background, subject with its parts, foreground).`);
        }
        // The beat must not open on an empty picture (a title or caption alone until the first reveal).
        if (beat.end - beat.start >= 2.5) {
          const opening = await page.evaluate((t) => window.sceneAudit(t), beat.start + 1.0);
          if (opening && opening.elements < 2) {
            warnings.push(`beat ${beat.id}: one second in, the picture is still empty (${opening.elements} element${opening.elements === 1 ? "" : "s"}). Bring the background and the main subject in from the start of the beat (s.reveal(0, n)) and keep s.said() for the details the voice names.`);
          }
        }
        const a = audit.area;
        for (const box of audit.texts.filter((b) => b.shown)) {
          if (box.x < a.x - 2 || box.x + box.w > a.x + a.w + 2 || box.y < a.y - 2 || box.y + box.h > a.y + a.h + 2) {
            warnings.push(`beat ${beat.id}: the text "${box.text.slice(0, 24)}" leaves the free area (x ${box.x}..${box.x + box.w}, y ${box.y}..${box.y + box.h}; free area x ${a.x}..${a.x + a.w}, y ${a.y}..${a.y + a.h}).`);
          }
        }
      }
    }
    const grab = await createFrameGrabber(page);

    ff = spawn("ffmpeg", [
      "-y", "-v", "error",
      "-f", "image2pipe", "-vcodec", "png", "-r", String(fps), "-i", "-",
      "-i", mixPath,
      "-map", "0:v", "-map", "1:a",
      ...(audioFilter ? ["-af", audioFilter] : []),
      "-vf", COLOR_VF, ...h264Args({ fps, gopSec: 1 }),
      "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2",
      "-t", muxDuration(videoSec), ...movieTimescaleArgs(String(fps)),
      "-movflags", "+faststart", finalMp4
    ], { env: ENV_WITH_PATH, stdio: ["pipe", "inherit", "inherit"] });
    ff.stdin.on("error", () => {});

    let ffClosed = false;
    const ffDone = new Promise((resolve, reject) => {
      ff.on("error", (err) => {
        ffClosed = true;
        reject(err);
      });
      ff.on("close", (code, sig) => {
        ffClosed = true;
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited (${code ?? sig})`));
      });
    });
    ffDone.catch(() => {});

    for (let f = 0; f < totalFrames; f++) {
      if (ff.exitCode !== null || ff.killed || ffClosed) {
        await ffDone;
        break;
      }
      const t = (f / fps);
      await page.evaluate((curT) => window.renderAtTime(curT), t);
      const buf = await grab();
      if (ff.exitCode !== null || ff.killed || ffClosed) {
        await ffDone;
        break;
      }
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => {
          const done = () => {
            ff.stdin.off("drain", done);
            ff.off("close", done);
            ff.off("error", done);
            r();
          };
          ff.stdin.once("drain", done);
          ff.once("close", done);
          ff.once("error", done);
        });
      }
    }
    if (!ffClosed && !ff.stdin.destroyed) ff.stdin.end();
    await ffDone;
  } finally {
    if (ff && ff.exitCode === null) {
      ff.stdin.destroy();
      ff.kill("SIGKILL");
    }
    await browser.close();
  }

  execFileSync("ffmpeg", [
    "-y", "-v", "error", "-i", finalMp4,
    "-vf", `fps=${(9 / Math.max(1, totalSec)).toFixed(4)},scale=320:-2,tile=3x3`,
    "-frames:v", "1", sheetPath
  ], { env: ENV_WITH_PATH });

  return {
    outDir: absDir,
    htmlPath,
    finalMp4,
    coverPath,
    sheetPath,
    style,
    aspect,
    totalSec,
    beatCount: syncedBeats.length,
    ttsVoices,
    ttsTiming,
    notices: [...ttsNotices],
    warnings
  };
}
