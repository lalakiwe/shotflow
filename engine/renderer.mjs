import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { ENV_WITH_PATH, loadPlaywright, launchChrome } from "./env.mjs";
import { LOOKS, SIZES } from "./presets.mjs";
import { loadProject, resolveFps } from "./project.mjs";
import { COLOR_VF, FASTSTART, h264Args, movieTimescaleArgs, muxDuration } from "./encode.mjs";
import { buildAudioMaster, findBgm, loudnessFilter, measureLoudness, mixWithBgm } from "./audio.mjs";
import { pickTextColor } from "./color.mjs";
import { createFrameGrabber, openFramePipe } from "./framepipe.mjs";
import { createAdaptiveStage } from "./layout.mjs";
import { CAPTION_FONT_SHARE } from "./captions.mjs";
import { safeJson } from "./html.mjs";
import { buildCaptionChunks, buildSrt, enforceCharacterBudget, findTriggerTime, mixedVoiceNotice, synthesizeSceneAudio } from "./tts.mjs";
import {
  generateProceduralSfx,
  loadCachedFontCss,
  loadLucideIcon,
  loadRoughJsInlineScript,
  renderKatex,
} from "./assets.mjs";

function esc(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const REVEAL_SEC = 0.42; // length of the reveal animation
const HOLD_SEC = 1.0; // minimum time a revealed item stays at full opacity
const FIRST_REVEAL_SEC = 0.6; // the first card, bullet or code line of a scene starts to appear by this time

/** Code text with every word in its own no-wrap span, so a wrapped line breaks at spaces and never inside "--flag". */
function codeTokens(text = "") {
  return String(text)
    .split(/(\s+)/)
    .map((part) => (/^\s*$/.test(part) ? part : `<span class="tok">${esc(part)}</span>`))
    .join("");
}

function resolveReveal(elTime, currentSec) {
  const dt = currentSec - elTime;
  if (dt < 0) return { opacity: 0, translateY: 28, scale: 0.96 };
  const t = Math.min(1, dt / REVEAL_SEC);
  const ease = 1 - Math.pow(1 - t, 3);
  return {
    opacity: Number(ease.toFixed(3)),
    translateY: Number(((1 - ease) * 28).toFixed(2)),
    scale: Number((0.96 + ease * 0.04).toFixed(4)),
  };
}

/** Free space, in pixels, that must stay between scene content and the caption band. */
const CAPTION_CLEARANCE_PX = 12;

/**
 * Layout fit: every content size in a Mode 1B scene is multiplied by one scale per scene, the
 * largest between min and max (in steps) at which the scene's content, fully revealed, takes at
 * most `fill` of the free area (the safe area above the tallest caption of the scene) and no code
 * line wraps that would not wrap at the smallest scale (when that leaves the scale under
 * `wrapCodeBelow`, each code line may wrap once instead). A card grid switches to another column
 * count only when the scale grows by `columnGain`. A scene with little content gets large type;
 * a crowded one is shrunk down to `min` and reported if it still does not fit.
 */
export const LAYOUT_FIT = { min: 0.7, max: 1.8, step: 0.05, fill: 0.92, wrapCodeBelow: 1.2, columnGain: 1.25 };
const CODE_LINE_HEIGHT = 1.5;
/** Running text under this share of the frame's short side (32 px on 1080) is reported as small. */
const SMALL_TEXT_SHARE = 0.03;

/** Runs in the page. Sets --cap, --cols and --fit on the root element and returns { scale, captionReserve, columns }. */
function sfFitInPage(cfg) {
  const root = document.documentElement;
  const stage = document.querySelector(".stage");
  if (!stage || !stage.firstElementChild) return { scale: 1, captionReserve: 0, columns: cfg.columns[0] };
  // Space the captions take: the tallest caption line of this scene, measured with a hidden probe.
  let reserve = 0;
  if (cfg.captions.length > 0) {
    const probe = document.createElement("div");
    probe.className = "sf-caption " + cfg.captionMode;
    probe.style.visibility = "hidden";
    const span = document.createElement("span");
    probe.appendChild(span);
    document.body.appendChild(probe);
    let top = Infinity;
    for (const text of cfg.captions) {
      span.textContent = text;
      top = Math.min(top, span.getBoundingClientRect().top);
    }
    probe.remove();
    root.style.setProperty("--cap", "0px");
    reserve = Math.max(0, Math.ceil(stage.getBoundingClientRect().bottom - top + cfg.clearance * 2));
  }
  root.style.setProperty("--cap", reserve + "px");
  const freeW = stage.clientWidth;
  const freeH = stage.clientHeight - reserve;
  const measure = (scale) => {
    root.style.setProperty("--fit", String(scale));
    let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity, wraps = 0, worstLine = 0;
    for (const el of stage.querySelectorAll("h1, h2, p, li, img, .badge, .bento-card, .terminal, .cta-pill, .formula-box, .icon-badge")) {
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      top = Math.min(top, box.top); bottom = Math.max(bottom, box.bottom);
      left = Math.min(left, box.left); right = Math.max(right, box.right);
    }
    for (const el of stage.querySelectorAll(".code-line")) {
      const style = getComputedStyle(el);
      const text = el.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const extraRows = Math.max(0, Math.round(text / (parseFloat(style.fontSize) * cfg.codeLineHeight)) - 1);
      wraps += extraRows;
      worstLine = Math.max(worstLine, extraRows);
    }
    return { width: right - left, height: bottom - top, wraps, worstLine };
  };
  const steps = Math.round((cfg.max - cfg.min) / cfg.step);
  const codeLines = stage.querySelectorAll(".code-line").length;
  const largestWith = (allowed) => {
    for (let i = steps; i > 0; i--) {
      const scale = Number((cfg.min + i * cfg.step).toFixed(2));
      const size = measure(scale);
      if (size.height <= cfg.fill * freeH && size.width <= freeW + 0.5 && allowed(size)) return scale;
    }
    return cfg.min;
  };
  const largest = () => {
    // Code stays one line per line, unless that makes it small: then every line may wrap once
    // (a line that already wraps more than that at the smallest scale may keep doing so).
    const floor = measure(cfg.min);
    const unwrapped = largestWith((size) => size.wraps <= floor.wraps);
    if (codeLines === 0 || unwrapped >= cfg.wrapCodeBelow) return unwrapped;
    return Math.max(unwrapped, largestWith((size) => size.worstLine <= Math.max(1, floor.worstLine)));
  };
  // A card grid uses another column count only when that makes the type clearly larger.
  let chosen = { scale: 0, columns: cfg.columns[0] };
  for (const columns of cfg.columns) {
    root.style.setProperty("--cols", String(columns));
    const scale = largest();
    if (scale > chosen.scale * (chosen.scale > 0 ? cfg.columnGain : 1)) chosen = { scale, columns };
  }
  root.style.setProperty("--cols", String(chosen.columns));
  root.style.setProperty("--fit", String(chosen.scale));
  // The smallest running text of the scene, for the "text is small" report.
  let minTextPx = Infinity;
  for (const el of stage.querySelectorAll(".bento-body, .feature-list li, .code-line, .subtitle")) {
    if (el.getBoundingClientRect().height > 0) minTextPx = Math.min(minTextPx, parseFloat(getComputedStyle(el).fontSize));
  }
  return { scale: chosen.scale, captionReserve: reserve, columns: chosen.columns, minTextPx: Number.isFinite(minTextPx) ? Math.round(minTextPx) : null };
}
const sfFitSource = sfFitInPage.toString();

/** Most browser processes one render may start. */
export const MAX_CAPTURE_WORKERS = 8;

/**
 * x264 threads for a scene clip. Fixed, so the same project encodes to the same frames on any machine
 * and with any --workers value, and the encoder stays near 350 MB at 1080p (it took 630 MB with one
 * thread per core on 12 cores). Four threads encode 1080p at about 100 fps, faster than frames arrive.
 */
const CLIP_ENCODER_THREADS = 4;

/**
 * How many browser processes capture frames in parallel, one page each. Pages of one browser share a
 * compositor, so a second process helps where a second tab does not. Measured on a 12-core machine,
 * 715 frames at 1920x1080, whole render: 1 process 38 s / 1.3 GB across all processes, 2 processes
 * 23 s / 2.0 GB, 3 processes 18 s / 2.7 GB (the earlier single-page JPEG capture: 26 s / 1.6 GB).
 * The default is 2 where there are at least 4 cores and 8 GB of memory, otherwise 1.
 * `requested` is the --workers option; SHOTFLOW_RENDER_WORKERS is used when it is absent.
 */
export function captureLayout(requested, cpuCount = os.cpus().length, totalMemBytes = os.totalmem()) {
  const raw = requested ?? process.env.SHOTFLOW_RENDER_WORKERS;
  if (raw !== undefined && raw !== null && raw !== "") {
    const asked = Number(raw);
    if (!Number.isInteger(asked) || asked < 1 || asked > MAX_CAPTURE_WORKERS) {
      throw new Error(`--workers must be a whole number from 1 to ${MAX_CAPTURE_WORKERS} (got '${raw}')`);
    }
    return { browsers: asked };
  }
  return { browsers: cpuCount >= 4 && totalMemBytes >= 8 * 1024 ** 3 ? 2 : 1 };
}

/** Pid recorded in a render lock file, or null when there is no lock or its process no longer exists. */
function readLockOwner(lockPath) {
  let pid;
  try {
    pid = Number.parseInt(fs.readFileSync(lockPath, "utf8"), 10);
  } catch {
    return null;
  }
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0); // signal 0 only checks that the process exists
    return pid;
  } catch (err) {
    return err.code === "EPERM" ? pid : null;
  }
}

function ffmpegVersion() {
  try {
    return execFileSync("ffmpeg", ["-version"], { encoding: "utf8", env: ENV_WITH_PATH }).split(/\r?\n/)[0].trim();
  } catch {
    return null;
  }
}

function readProjectVariation(projectDir) {
  try {
    const vp = path.join(projectDir, "variation.json");
    if (fs.existsSync(vp)) return JSON.parse(fs.readFileSync(vp, "utf8"));
  } catch {}
  return null;
}

function resolveFeatureMediaTag(scene, projectDir) {
  if (scene.layout !== "feature" || !scene.imagePath) return "";
  const absImg = path.isAbsolute(scene.imagePath) ? scene.imagePath : path.join(projectDir, scene.imagePath);
  if (!fs.existsSync(absImg)) return "";
  const b64 = fs.readFileSync(absImg).toString("base64");
  const ext = path.extname(absImg).slice(1) || "png";
  return `<img class="feature-img" src="data:image/${ext};base64,${b64}" />`;
}

export async function buildSceneHtml(scene, look, sizeCfg, currentSec, durationSec, cues, projectDir, renderOpts = {}) {
  const { width, height, safePadding } = sizeCfg;
  const stage = createAdaptiveStage(renderOpts.sizeKey || (height > width ? "9:16" : "16:9"));
  const isVertical = stage.isPortrait;
  const transparent = Boolean(renderOpts.transparent);
  const titleSize = isVertical ? stage.fontPx(0.063) : stage.fontPx(0.07);
  const subSize = isVertical ? stage.fontPx(0.03) : stage.fontPx(0.031);

  const headStyle = resolveReveal(0.05, currentSec);
  const subStyle = resolveReveal(0.35, currentSec);

  const cache = renderOpts.assetCache;
  const katexResult = cache?.katexResult ?? (scene.formula ? await renderKatex(scene.formula, true) : { html: "", css: "" });
  const roughScript = cache?.roughScript ?? (scene.sketch ? loadRoughJsInlineScript() : "");
  const fontAssets = cache?.fontAssets ?? loadCachedFontCss(renderOpts.googleFonts || []);
  const heroIcon = cache?.heroIcon ?? (scene.icon ? loadLucideIcon(scene.icon, 52, look.accent) : "");

  const variation = renderOpts.variation !== undefined ? renderOpts.variation : readProjectVariation(projectDir);
  const hudType = scene.hud || renderOpts.hud || variation?.hud || null;
  const gagType = scene.visualGag || renderOpts.visualGag || variation?.visualGag || null;
  const morphType = scene.transition || renderOpts.transition || variation?.transition || null;

  // Reveal timing: items without a triggerWord are spread across the scene by position, and no
  // reveal starts so late that the item gets less than HOLD_SEC at full opacity before the cut
  // (or before the end-of-scene wipe when a transition is active).
  const morphWindow = 0.45;
  const lastReveal = Math.max(0, durationSec - (REVEAL_SEC + HOLD_SEC + (morphType ? morphWindow : 0)));
  const spread = (i, n) => 0.1 + (n > 1 ? (0.6 * i) / (n - 1) : 0);
  // The first item arrives within FIRST_REVEAL_SEC whatever its trigger word, so a scene never opens on a
  // headline over an empty frame; the others wait for their words.
  const revealTime = (item, i, n) => {
    const timed = Math.min(findTriggerTime(item?.triggerWord, cues, scene.narration, durationSec, spread(i, n)), lastReveal);
    return i === 0 ? Math.min(timed, FIRST_REVEAL_SEC) : timed;
  };

  let bodyHtml = "";

  if (scene.layout === "hero") {
    bodyHtml = `
      <div class="center-stack">
        ${heroIcon ? `<div class="icon-badge" style="opacity:${headStyle.opacity}">${heroIcon}</div>` : ""}
        ${scene.badge ? `<div class="badge" style="opacity:${headStyle.opacity};transform:translateY(${headStyle.translateY}px)">${esc(scene.badge)}</div>` : ""}
        <h1 class="hero-title" style="opacity:${headStyle.opacity};transform:translateY(${headStyle.translateY}px) scale(${headStyle.scale})">${esc(scene.headline)}</h1>
        ${scene.subheadline ? `<p class="subtitle" style="opacity:${subStyle.opacity};transform:translateY(${subStyle.translateY}px)">${esc(scene.subheadline)}</p>` : ""}
        ${katexResult.html ? `<div class="formula-box" style="opacity:${subStyle.opacity}">${katexResult.html}</div>` : ""}
      </div>
    `;
  } else if (scene.layout === "code") {
    const lines = (scene.codeLines || []).map((line, i, all) => {
      const trig = revealTime(line, i, all.length);
      const r = resolveReveal(trig, currentSec);
      const isHighlight = currentSec >= trig && currentSec < trig + 1.8;
      return `<div class="code-line ${isHighlight ? "active" : ""}" style="opacity:${r.opacity};transform:translateY(${r.translateY}px)">${codeTokens(line.text)}</div>`;
    });
    bodyHtml = `
      <div class="section-wrap">
        <h2 class="sec-title" style="opacity:${headStyle.opacity};transform:translateY(${headStyle.translateY}px)">${esc(scene.headline)}</h2>
        <div class="terminal">
          <div class="term-bar">
            <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
            <span class="term-title">${esc(scene.windowTitle || "terminal")}</span>
          </div>
          <div class="term-body">${lines.join("")}</div>
        </div>
      </div>
    `;
  } else if (scene.layout === "bento") {
    const cards = (scene.cards || []).map((c, i, all) => {
      const trig = revealTime(c, i, all.length);
      const r = resolveReveal(trig, currentSec);
      const cardIcon = cache?.cardIcons?.[i] ?? (c.icon ? loadLucideIcon(c.icon, 30, look.accent) : "");
      return `
        <div class="bento-card" style="opacity:${r.opacity};transform:translateY(${r.translateY}px) scale(${r.scale})">
          <div class="bento-head">${cardIcon ? `<span class="card-icon">${cardIcon}</span>` : ""}<div class="bento-title">${esc(c.title)}</div></div>
          <div class="bento-body">${esc(c.body)}</div>
        </div>`;
    });
    bodyHtml = `
      <div class="section-wrap">
        <h2 class="sec-title" style="opacity:${headStyle.opacity};transform:translateY(${headStyle.translateY}px)">${esc(scene.headline)}</h2>
        <div class="bento-grid">${cards.join("")}</div>
      </div>
    `;
  } else if (scene.layout === "feature") {
    const mediaTag =
      cache && Object.prototype.hasOwnProperty.call(cache, "featureMediaTag")
        ? cache.featureMediaTag
        : resolveFeatureMediaTag(scene, projectDir);
    const bullets = (scene.bullets || []).map((b, i, all) => {
      const obj = typeof b === "string" ? { text: b } : b;
      const trig = revealTime(obj, i, all.length);
      const r = resolveReveal(trig, currentSec);
      const bIcon = cache?.bulletIcons?.[i] ?? (obj.icon ? loadLucideIcon(obj.icon, 26, look.accent) : "");
      return `<li style="opacity:${r.opacity};transform:translateY(${r.translateY}px)">${bIcon ? `<span class="card-icon">${bIcon}</span>` : ""}<span>${esc(obj.text)}</span></li>`;
    });
    bodyHtml = `
      <div class="section-wrap">
        <h2 class="sec-title" style="opacity:${headStyle.opacity};transform:translateY(${headStyle.translateY}px)">${esc(scene.headline)}</h2>
        ${katexResult.html ? `<div class="formula-box" style="opacity:${subStyle.opacity}">${katexResult.html}</div>` : ""}
        <div class="feature-row ${isVertical ? "stack" : ""}">
          <ul class="feature-list">${bullets.join("")}</ul>
          ${mediaTag}
        </div>
      </div>
    `;
  } else {
    const pillStyle = resolveReveal(0.6, currentSec);
    bodyHtml = `
      <div class="center-stack">
        ${heroIcon ? `<div class="icon-badge" style="opacity:${headStyle.opacity}">${heroIcon}</div>` : ""}
        <h1 class="hero-title" style="opacity:${headStyle.opacity};transform:translateY(${headStyle.translateY}px)">${esc(scene.headline)}</h1>
        ${scene.subheadline ? `<p class="subtitle mono" style="opacity:${subStyle.opacity};transform:translateY(${subStyle.translateY}px)">${esc(scene.subheadline)}</p>` : ""}
        ${scene.ctaPill ? `<div class="cta-pill" style="opacity:${pillStyle.opacity};transform:translateY(${pillStyle.translateY}px) scale(${pillStyle.scale})">${esc(scene.ctaPill)}</div>` : ""}
      </div>
    `;
  }

  const progressPct = Math.min(100, Math.max(0, (currentSec / Math.max(0.1, durationSec)) * 100)).toFixed(2);

  let hudHtml = "";
  if (hudType && !transparent) {
    const hudFps = Number(renderOpts.fps) > 0 ? Number(renderOpts.fps) : 30;
    const frameNum = Math.round(currentSec * hudFps);
    const totalF = Math.max(1, Math.round(durationSec * hudFps));
    if (hudType === "scene-counter") {
      // Where the viewer is in the video: "2 / 5".
      if (renderOpts.sceneNumber && renderOpts.sceneTotal) hudHtml = `<div class="sf-hud">${renderOpts.sceneNumber} / ${renderOpts.sceneTotal}</div>`;
    } else if (hudType === "frame-counter") {
      hudHtml = `<div class="sf-hud">FRAME ${String(frameNum).padStart(4, "0")} / ${String(totalF).padStart(4, "0")}</div>`;
    } else if (hudType === "stitch-line") {
      hudHtml = `<div class="sf-hud sf-stitch"><span style="width:${progressPct}%"></span><em>${Math.round(Number(progressPct))} stitches</em></div>`;
    } else if (hudType === "tape-measure") {
      hudHtml = `<div class="sf-hud sf-tape"><span style="width:${progressPct}%"></span><em>${currentSec.toFixed(1)}s / ${durationSec.toFixed(1)}s</em></div>`;
    } else if (hudType === "beat-pulse") {
      const pulseScale = (1 + 0.25 * Math.abs(Math.sin(currentSec * Math.PI * 2))).toFixed(2);
      hudHtml = `<div class="sf-hud"><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${look.accent};transform:scale(${pulseScale});margin-right:8px;"></i>LIVE BEAT</div>`;
    }
  }

  // On-screen captions (video.json "captions": "bold" | "subtle"): the narration line being spoken,
  // placed at the bottom edge of the safe area.
  const captionMode = Object.hasOwn(CAPTION_FONT_SHARE, renderOpts.captions || "") && !transparent ? renderOpts.captions : null;
  let captionHtml = "";
  let allCaptionTexts = [];
  if (captionMode && scene.narration) {
    const chunks = buildCaptionChunks(scene.narration, cues, durationSec);
    allCaptionTexts = chunks.map((c) => c.text);
    const active = chunks.find((c, i) => currentSec >= c.startSec - 0.05 && currentSec < (i + 1 < chunks.length ? chunks[i + 1].startSec - 0.05 : c.endSec + 0.35));
    if (active) captionHtml = `<div class="sf-caption ${captionMode}"><span>${esc(active.text)}</span></div>`;
  }
  const captionSize = stage.fontPx(CAPTION_FONT_SHARE[captionMode] || CAPTION_FONT_SHARE.subtle);

  const stageTransform = gagType === "diagonal-tilt" ? "transform: rotate(-3.5deg);" : "";
  const morphP = morphType && currentSec > durationSec - morphWindow
    ? Math.min(1, Math.max(0, (currentSec - (durationSec - morphWindow)) / morphWindow))
    : 0;
  // The wipe panel has the background's colour (the next scene starts on it), so on its own it is hard to
  // see: an accent-coloured edge runs a little ahead of it. The edge is drawn under the panel.
  const morphClip = (p) =>
    morphType === "circle-iris" || morphType === "iris"
      ? `circle(${(p * 110).toFixed(1)}% at 50% 50%)`
      : morphType === "diagonal" || morphType === "diagonal-slice"
        ? `polygon(0 0, ${(p * 200).toFixed(1)}% 0, 0 ${(p * 200).toFixed(1)}%)`
        : `inset(0 ${(100 - p * 100).toFixed(1)}% 0 0)`;
  const morphHtml = morphP > 0
    ? `<div class="sf-morph-edge" style="position:fixed;inset:0;pointer-events:none;z-index:20;background:${look.accent};opacity:${Math.min(1, morphP * 4).toFixed(3)};clip-path:${morphClip(morphP + 0.025)};"></div>` +
      `<div class="sf-morph" data-morph="${esc(morphType)}" style="position:fixed;inset:0;pointer-events:none;z-index:20;background:${look.bg};opacity:${morphP.toFixed(3)};clip-path:${morphClip(morphP)};"></div>`
    : "";
  const gx1 = (20 + Math.sin(currentSec * 0.9) * 9).toFixed(2);
  const gy1 = (20 + Math.cos(currentSec * 0.7) * 7).toFixed(2);
  const gx2 = (80 - Math.sin(currentSec * 0.8) * 9).toFixed(2);
  const gy2 = (80 - Math.cos(currentSec * 1.0) * 7).toFixed(2);
  const bgCss = transparent
    ? "transparent"
    : `radial-gradient(circle at ${gx1}% ${gy1}%, ${look.accent}2a, transparent 48%), radial-gradient(circle at ${gx2}% ${gy2}%, ${look.accent2}28, transparent 48%), ${look.bg}`;

  const sketchHook =
    scene.sketch && roughScript
      ? `<canvas id="sketch-layer" width="${width}" height="${height}" style="position:fixed;inset:0;pointer-events:none;z-index:10"></canvas>
         <script>${roughScript}</script>
         <script>
           try {
             const rc = rough.canvas(document.getElementById('sketch-layer'));
             document.querySelectorAll('.bento-card, .terminal, .formula-box').forEach((el) => {
               const r = el.getBoundingClientRect();
               if (r.width > 10 && r.height > 10) {
                 rc.rectangle(r.left, r.top, r.width, r.height, { stroke: '${look.accent}', strokeWidth: 2, roughness: 1.6 });
               }
             });
           } catch {}
         </script>`
      : "";

  // Content sizes are multiples of --fit. Without a fixed fit the page measures itself (see LAYOUT_FIT).
  const u = (px) => `calc(${px}px * var(--fit))`;
  const fixedFit = renderOpts.fit && Number(renderOpts.fit.scale) > 0
    ? { scale: Number(renderOpts.fit.scale), captionReserve: Math.max(0, Number(renderOpts.fit.captionReserve) || 0), columns: Number(renderOpts.fit.columns) || 0 }
    : null;
  // Card grid columns the fit may choose from, the usual one first: one column always, two or
  // three only when they leave no orphan card (three only on frames wider than tall).
  const cardCount = scene.layout === "bento" ? (scene.cards || []).length : 0;
  const usualColumns = isVertical ? 1 : 2;
  const columnChoices = [usualColumns, ...[1, 2, 3].filter((c) => c !== usualColumns && c <= cardCount && (c === 1 || cardCount % c === 0) && (c < 3 || width > height))];
  const fitScript = fixedFit
    ? ""
    : `<script>
${sfFitSource}
window.sfFit = () => sfFitInPage(${safeJson({ ...LAYOUT_FIT, clearance: CAPTION_CLEARANCE_PX, codeLineHeight: CODE_LINE_HEIGHT, captionMode, captions: captionMode ? allCaptionTexts : [], columns: columnChoices })});
window.sfFit();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => window.sfFit());
</script>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${fontAssets.headLinks}
<style>
  ${fontAssets.inlineCss}
  ${katexResult.css}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  :root { --fit: ${fixedFit ? fixedFit.scale : 1}; --cap: ${fixedFit ? fixedFit.captionReserve : 0}px; --cols: ${fixedFit && fixedFit.columns ? fixedFit.columns : columnChoices[0]}; }
  body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: ${bgCss};
    color: ${look.text};
    font-family: ${look.fontSans};
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${safePadding.top}px ${safePadding.right}px ${safePadding.bottom}px ${safePadding.left}px;
  }
  .stage { width: 100%; height: 100%; padding-bottom: var(--cap); display: flex; align-items: center; justify-content: center; ${stageTransform} }
  .sf-caption { position: fixed; left: ${safePadding.left}px; right: ${safePadding.right}px; bottom: ${safePadding.bottom}px; display: flex; justify-content: center; z-index: 14; pointer-events: none; }
  .sf-caption span { font-size: ${captionSize}px; line-height: 1.3; text-align: center; text-wrap: balance; padding: 0.35em 0.8em; border-radius: 0.5em; background: rgba(8, 10, 16, 0.72); color: #ffffff; }
  .sf-caption.bold span, .sf-caption.large span { font-weight: 800; }
  .sf-caption.subtle span { font-weight: 600; background: rgba(8, 10, 16, 0.5); }
  .sf-hud { position: fixed; top: ${Math.max(24, safePadding.top - 48)}px; right: ${Math.max(28, safePadding.right)}px; white-space: nowrap; font-family: ${look.fontMono}; font-size: 16px; color: ${look.muted}; background: ${look.surface}; border: 1px solid ${look.surfaceBorder}; padding: 6px 14px; border-radius: 999px; z-index: 15; display: flex; align-items: center; gap: 10px; }
  .sf-stitch span, .sf-tape span { display: inline-block; height: 4px; background: ${look.accent}; border-radius: 4px; min-width: 12px; max-width: 120px; }
  .center-stack { text-align: center; max-width: 92%; display: flex; flex-direction: column; align-items: center; gap: ${u(28)}; }
  .icon-badge { display: inline-flex; padding: ${u(18)}; border-radius: ${u(22)}; background: ${look.accent}1a; border: 1px solid ${look.accent}44; }
  .icon-badge svg { width: ${u(52)}; height: ${u(52)}; }
  .badge {
    font-size: ${u(20)}; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase;
    color: ${look.accent}; background: ${look.accent}1f; border: 1px solid ${look.accent}55;
    padding: ${u(10)} ${u(24)}; border-radius: 999px;
  }
  .hero-title {
    font-size: ${u(titleSize)}; font-weight: 800; line-height: 1.15; letter-spacing: -0.02em;
    text-wrap: balance; white-space: pre-line;
    background: linear-gradient(135deg, ${look.text}, ${look.accent});
    -webkit-background-clip: text; -webkit-text-fill-color: transparent;
  }
  .subtitle { font-size: ${u(subSize)}; color: ${look.muted}; line-height: 1.45; max-width: ${u(960)}; text-wrap: balance; }
  .mono { font-family: ${look.fontMono}; }
  .formula-box { padding: ${u(24)} ${u(36)}; border-radius: ${u(18)}; background: ${look.surface}; border: 1px solid ${look.surfaceBorder}; font-size: ${u(38)}; }
  .formula-fallback { font-family: ${look.fontMono}; font-size: ${u(30)}; color: ${look.accent}; }
  .section-wrap { width: 100%; display: flex; flex-direction: column; gap: ${u(36)}; }
  .sec-title { font-size: ${u(isVertical ? 48 : 56)}; font-weight: 750; line-height: 1.2; letter-spacing: -0.02em; text-wrap: balance; }
  .terminal {
    background: ${look.codeBg}; border: 1px solid ${look.surfaceBorder};
    border-radius: ${u(20)}; overflow: hidden; box-shadow: 0 24px 70px rgba(0,0,0,0.45);
  }
  .term-bar { display: flex; align-items: center; gap: ${u(10)}; padding: ${u(16)} ${u(22)}; background: rgba(255,255,255,0.04); border-bottom: 1px solid ${look.surfaceBorder}; }
  .dot { width: ${u(14)}; height: ${u(14)}; border-radius: 50%; display: inline-block; }
  .dot.r { background: #ff5f56; } .dot.y { background: #ffbd2e; } .dot.g { background: #27c93f; }
  .term-title { margin-left: ${u(12)}; color: ${look.muted}; font-family: ${look.fontMono}; font-size: ${u(18)}; }
  .term-body { padding: ${u(34)}; display: flex; flex-direction: column; gap: ${u(22)}; font-family: ${look.fontMono}; font-size: ${u(isVertical ? 26 : 30)}; color: #e2e8f0; }
  .code-line { padding: ${u(12)} ${u(18)} ${u(12)} calc(${u(18)} + 2ch); text-indent: -2ch; border-radius: ${u(12)}; border-left: ${u(4)} solid transparent; line-height: ${CODE_LINE_HEIGHT}; white-space: pre-wrap; tab-size: 2; }
  .code-line .tok { white-space: nowrap; }
  .code-line.active { background: ${look.accent}1f; border-left-color: ${look.accent}; }
  .bento-grid { display: grid; gap: ${u(26)}; width: 100%; grid-template-columns: repeat(var(--cols), 1fr); }
  .bento-card {
    background: ${look.surface}; border: 1px solid ${look.surfaceBorder}; border-radius: ${u(24)};
    padding: ${u(28)} ${u(32)}; display: flex; flex-direction: column; gap: ${u(10)};
  }
  .bento-head { display: flex; align-items: center; gap: ${u(14)}; }
  .card-icon { display: inline-flex; align-items: center; flex-shrink: 0; }
  .bento-card .card-icon svg { width: ${u(30)}; height: ${u(30)}; }
  .feature-list .card-icon svg { width: ${u(26)}; height: ${u(26)}; }
  .bento-title { font-size: ${u(32)}; font-weight: 700; line-height: 1.2; color: ${look.accent}; }
  .bento-body { font-size: ${u(28)}; color: ${look.text}; opacity: 0.86; line-height: 1.4; }
  .feature-row { display: flex; gap: ${u(40)}; align-items: center; width: 100%; }
  .feature-row.stack { flex-direction: column; align-items: stretch; }
  .feature-list { list-style: none; display: flex; flex-direction: column; gap: ${u(20)}; flex: 1; font-size: ${u(30)}; line-height: 1.4; }
  .feature-list li { display: flex; align-items: center; gap: ${u(14)}; padding: ${u(18)} ${u(24)}; background: ${look.surface}; border: 1px solid ${look.surfaceBorder}; border-radius: ${u(16)}; }
  .feature-img { max-width: ${isVertical ? "100%" : "48%"}; max-height: calc((${height - safePadding.top - safePadding.bottom}px - var(--cap)) * ${isVertical ? 0.38 : 0.7}); object-fit: contain; border-radius: ${u(18)}; border: 1px solid ${look.surfaceBorder}; box-shadow: 0 20px 50px rgba(0,0,0,0.4); }
  .feature-row.stack .feature-img { align-self: center; }
  .cta-pill {
    margin-top: ${u(12)}; padding: ${u(18)} ${u(42)}; border-radius: 999px; font-size: ${u(28)}; font-weight: 800;
    background: linear-gradient(135deg, ${look.accent}, ${look.accent2}); color: ${pickTextColor([look.accent, look.accent2])};
  }
  .progress { position: fixed; bottom: 0; left: 0; height: 6px; width: ${progressPct}%; background: linear-gradient(90deg, ${look.accent}, ${look.accent2}); display: ${transparent ? "none" : "block"}; }
</style>
</head>
<body>
  <div class="stage">${bodyHtml}</div>
  ${hudHtml}
  ${captionHtml}
  ${morphHtml}
  <div class="progress"></div>
  ${fitScript}
  ${sketchHook}
</body>
</html>`;
}

export async function renderProject(projectDir, opts = {}) {
  const { config, scenes, warnings: configWarnings } = loadProject(projectDir);

  const sizeKey = opts.size || config.size || "16:9";
  const sizeCfg = SIZES[sizeKey];
  if (!sizeCfg) throw new Error(`Unsupported size '${sizeKey}'.`);

  const outFormat = opts.format || "mp4";
  const transparent = Boolean(opts.transparent);
  if (!["mp4", "mov", "gif"].includes(outFormat)) {
    throw new Error(`Unsupported format '${outFormat}'. Use mp4, mov, or gif.`);
  }
  if (transparent && outFormat !== "mov") {
    throw new Error("--transparent needs an alpha-capable file: use --format mov (ProRes 4444). MP4/H.264 and this GIF export cannot carry transparency.");
  }
  const look = LOOKS[config.look] || LOOKS.midnight;
  const fpsInfo = resolveFps(opts.fps, config.fps);
  const fps = fpsInfo.value;
  const { browsers: browserCount } = captureLayout(opts.workers); // validated before any work starts
  const timescale = movieTimescaleArgs(fpsInfo.arg); // exact frame durations in every MP4/MOV this render writes
  // --offline: nothing in this render may reach the network (no Google Fonts stylesheet, no online TTS).
  const offline = Boolean(opts.offline);
  const googleFonts = offline ? [] : config.googleFonts || [];
  const outDir = path.join(projectDir, "out");
  const tmpDir = path.join(projectDir, ".shotflow_build");
  // Progress goes to stderr so stdout stays machine-readable; --quiet silences it.
  const log = opts.quiet ? () => {} : (msg) => process.stderr.write(`${msg}\n`);
  const keepTemp = Boolean(opts.keepTemp) || process.env.SHOTFLOW_DEBUG === "1";
  const startedAt = Date.now();
  const commands = [];
  const ffmpeg = (args) => {
    commands.push(["ffmpeg", ...args].join(" "));
    execFileSync("ffmpeg", args, { env: ENV_WITH_PATH });
  };
  let activePipe = null; // the scene encoder currently being fed, so an interrupt can stop it
  let succeeded = false;

  // One render per project at a time: two runs would share (and delete) each other's temp files.
  const lockPath = path.join(projectDir, ".shotflow_render.lock");
  const lockOwner = readLockOwner(lockPath);
  if (lockOwner && lockOwner !== process.pid) {
    throw new Error(`Another render is running for this project (pid ${lockOwner}). Wait for it to finish, or delete ${lockPath} if that process is gone.`);
  }
  fs.writeFileSync(lockPath, String(process.pid));

  // The final file is written as final.partial.<ext> and renamed when complete, so an interrupted
  // or failed run never leaves a truncated final.* and never damages the previous one.
  let partialPath = null;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (activePipe) activePipe.kill();
    if (partialPath) fs.rmSync(partialPath, { force: true });
    // Keep intermediates on request, and after a failure when SHOTFLOW_DEBUG=1, so the run can be inspected.
    if (keepTemp) log(`[debug] intermediate files kept in ${tmpDir}${succeeded ? "" : " (render did not finish)"}`);
    else fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(lockPath, { force: true });
  };
  // Runs on every way out, including Ctrl-C (Playwright turns SIGINT into process.exit(130) while the browser is open).
  const onSigint = () => process.exit(130);
  const onSigterm = () => process.exit(143);
  process.on("exit", cleanup);
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  // Project mistakes are always shown, also with --quiet: they change the video without failing the render.
  for (const w of configWarnings) process.stderr.write(`[warn] ${w}\n`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    // 1. Synthesize narration + word timings per scene & check character budget
    const budgetWarnings = [];
    const ttsNotices = new Set();
    const sceneTimings = scenes.map((scene) => {
      const fixedLength = opts.noTts || outFormat === "gif";
      if (fixedLength && scene.narration && (scene.targetDurationSec || scene.durationSec)) {
        const b = enforceCharacterBudget(scene.narration, scene.targetDurationSec || scene.durationSec, config.charsPerSec || 15);
        if (b.truncated) budgetWarnings.push(`${scene.id}: narration ${b.originalLength} chars exceeds budget (${b.maxChars} chars)`);
      }
      const tts = synthesizeSceneAudio(scene, tmpDir, {
        voice: opts.voice || config.voice,
        pace: config.pace || 1.0,
        noTts: opts.noTts || outFormat === "gif",
        offline,
        cacheDir: path.join(projectDir, ".shotflow_cache", "tts"),
        // --no-tts-cache: speak every clip again and put the new recording in the cache.
        refreshCache: opts.ttsCache === false,
      });
      const totalFrames = Math.max(1, Math.round(tts.durationSec * fps));
      const snappedDurationSec = totalFrames / fps;
      // "word": the engine timed every word; "sentence": words spread inside each timed sentence;
      // "pauses": words placed between the pauses of the recording; "estimated": spread over the clip by length.
      const timing = tts.engine === "silent" ? "none" : tts.cueSource || "estimated";
      log(`[tts] ${scene.id}: ${tts.engine}${tts.voiceUsed ? ` (${tts.voiceUsed})` : ""}${tts.cached ? ", cached" : ""}, ${snappedDurationSec.toFixed(2)}s, ${totalFrames} frames, cue timing: ${timing}`);
      for (const notice of tts.notices || []) ttsNotices.add(notice);
      return { scene, ...tts, durationSec: snappedDurationSec, totalFrames, timing };
    });
    const mixed = mixedVoiceNotice(sceneTimings.filter((t) => t.engine !== "silent").map((t) => ({ id: t.scene.id, voice: t.voiceUsed })));
    if (mixed) ttsNotices.add(mixed);
    // Why the requested or default voice was not used: always shown, also with --quiet.
    for (const notice of ttsNotices) process.stderr.write(`Note: ${notice}\n`);

    // 2. Write SRT subtitles (frame-locked to snapped scene durations)
    const srtPath = path.join(outDir, "subtitles.srt");
    fs.writeFileSync(srtPath, buildSrt(sceneTimings), "utf8");

    // 3. Render frames per scene in headless Chromium and stream them, losslessly, to one encoder per scene.
    //    Frames are independent of each other (each is a pure function of the scene and its time), so
    //    several pages capture in parallel; separate browser processes scale better than tabs of one browser.
    const { chromium } = await loadPlaywright();
    const launched = await Promise.allSettled(
      Array.from({ length: browserCount }, () => launchChrome(chromium, { headless: true, executablePath: opts.chromePath || undefined }))
    );
    const browsers = launched.filter((r) => r.status === "fulfilled").map((r) => r.value);
    const failedLaunch = launched.find((r) => r.status === "rejected");
    if (failedLaunch) {
      // Do not leave the browsers that did start running.
      await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
      throw failedLaunch.reason;
    }

    const overflowWarnings = [];
    // A trigger word the narration never says cannot place its item: it falls back to an even spread.
    const triggerWarnings = [];
    for (const scene of scenes) {
      const said = String(scene.narration || "").toLowerCase().replace(/\s+/g, "");
      if (!said) continue;
      for (const item of [...(scene.codeLines || []), ...(scene.cards || []), ...(scene.bullets || [])]) {
        const word = item && typeof item === "object" ? item.triggerWord : null;
        if (word && !said.includes(String(word).toLowerCase().replace(/\s+/g, ""))) {
          triggerWarnings.push(`${scene.id}: trigger word "${word}" is not in the narration, so that item appears by position instead`);
        }
      }
    }
    for (const warning of triggerWarnings) process.stderr.write(`Note: ${warning}\n`);
    const concatLines = [];
    const audioTracks = [];
    let frameCursor = 0;
    const coverPath = path.join(outDir, "cover.png");
    const clipExt = outFormat === "mov" ? "mov" : "mp4";
    const fontAssets = loadCachedFontCss(googleFonts);
    const waitForFonts = Boolean(fontAssets.inlineCss || fontAssets.headLinks);
    const projectVariation = readProjectVariation(projectDir);
    let roughScriptCache = null;

    try {
      const workers = await Promise.all(
        browsers.map(async (browser) => {
          const page = await browser.newPage({ viewport: { width: sizeCfg.width, height: sizeCfg.height } });
          return { page, grab: transparent ? null : await createFrameGrabber(page) };
        })
      );
      log(`[render] capturing with ${workers.length} browser process(es)`);

      for (let sIdx = 0; sIdx < sceneTimings.length; sIdx++) {
        const { scene, durationSec, totalFrames, cues, audioPath } = sceneTimings[sIdx];
        log(`[render] scene ${sIdx + 1}/${sceneTimings.length} ${scene.id}: ${totalFrames} frames`);

        if (scene.sketch && roughScriptCache === null) {
          roughScriptCache = loadRoughJsInlineScript();
        }
        const assetCache = {
          katexResult: scene.formula ? await renderKatex(scene.formula, true) : { html: "", css: "" },
          roughScript: scene.sketch ? roughScriptCache : "",
          fontAssets,
          heroIcon: scene.icon ? loadLucideIcon(scene.icon, 52, look.accent) : "",
          cardIcons: (scene.cards || []).map((c) => (c.icon ? loadLucideIcon(c.icon, 30, look.accent) : "")),
          bulletIcons: (scene.bullets || []).map((b) => {
            const obj = typeof b === "string" ? { text: b } : b;
            return obj.icon ? loadLucideIcon(obj.icon, 26, look.accent) : "";
          }),
          featureMediaTag: resolveFeatureMediaTag(scene, projectDir),
        };
        const captionTexts =
          Object.hasOwn(CAPTION_FONT_SHARE, config.captions || "") && !transparent && scene.narration
            ? buildCaptionChunks(scene.narration, cues, durationSec).map((chunk) => chunk.text)
            : [];
        const sceneNeedsFonts = waitForFonts || Boolean(scene.formula);
        const coverTargetFrame = opts.t0Cover ? 0 : Math.min(totalFrames - 1, Math.round(fps * 0.8));

        const sceneOpts = { transparent, fps, captions: config.captions, googleFonts, variation: projectVariation, assetCache, sceneNumber: sIdx + 1, sceneTotal: sceneTimings.length };
        // Layout fit (see LAYOUT_FIT): measured once on the scene's last frame, where everything is
        // revealed, then fixed for every frame so the type size cannot change within a scene.
        const fitPage = workers[0].page;
        await fitPage.setContent(await buildSceneHtml(scene, look, sizeCfg, (totalFrames - 1) / fps, durationSec, cues, projectDir, sceneOpts), { waitUntil: "load" });
        if (sceneNeedsFonts) await fitPage.evaluate(() => document.fonts.ready.then(() => true));
        const fit = await fitPage.evaluate(() => window.sfFit());
        sceneTimings[sIdx].fit = fit;
        const shortSide = Math.min(sizeCfg.width, sizeCfg.height);
        if (fit && fit.minTextPx !== null && fit.minTextPx < SMALL_TEXT_SHARE * shortSide) {
          overflowWarnings.push(
            `${scene.id}: the text is small (${fit.minTextPx} px on a ${sizeCfg.width}x${sizeCfg.height} frame) because the scene holds a lot; remove items, shorten the text, or split the scene`
          );
        }

        // One frame: build the page for time f/fps, load it, capture it as PNG.
        const captureFrame = async (worker, f) => {
          const html = await buildSceneHtml(scene, look, sizeCfg, f / fps, durationSec, cues, projectDir, { ...sceneOpts, fit });
          await worker.page.setContent(html, { waitUntil: "load" });
          // Web fonts load after the load event; without this a frame can be captured in the fallback font.
          if (sceneNeedsFonts) await worker.page.evaluate(() => document.fonts.ready.then(() => true));
          if (f === totalFrames - 1) {
            const overflow = await worker.page.evaluate(() => {
              const stage = document.querySelector(".stage");
              return stage ? stage.scrollHeight > stage.clientHeight + 2 || stage.scrollWidth > stage.clientWidth + 2 : false;
            });
            if (overflow) overflowWarnings.push(`${scene.id}: content overflowed safe stage bounds`);
            // Captions sit in a band at the bottom: with everything revealed, nothing may reach into it.
            if (captionTexts.length > 0) {
              const clash = await worker.page.evaluate(
                ({ texts, mode }) => {
                  const stage = document.querySelector(".stage");
                  if (!stage) return null;
                  const probe = document.createElement("div");
                  probe.className = `sf-caption ${mode}`;
                  probe.style.visibility = "hidden";
                  const span = document.createElement("span");
                  probe.appendChild(span);
                  document.body.appendChild(probe);
                  let captionTop = Infinity;
                  for (const text of texts) {
                    span.textContent = text;
                    captionTop = Math.min(captionTop, span.getBoundingClientRect().top);
                  }
                  probe.remove();
                  let contentBottom = -Infinity;
                  for (const el of stage.querySelectorAll("h1, h2, p, li, img, .badge, .bento-card, .terminal, .cta-pill, .formula-box, .icon-badge")) {
                    const box = el.getBoundingClientRect();
                    if (box.width > 0 && box.height > 0) contentBottom = Math.max(contentBottom, box.bottom);
                  }
                  return { captionTop: Math.round(captionTop), contentBottom: Math.round(contentBottom) };
                },
                { texts: captionTexts, mode: config.captions }
              );
              if (clash && clash.contentBottom > clash.captionTop - CAPTION_CLEARANCE_PX) {
                overflowWarnings.push(
                  `${scene.id}: content reaches the caption area (content ends at y=${clash.contentBottom}, captions start at y=${clash.captionTop}); ` +
                    "remove an item, shorten the text, or split the scene"
                );
              }
            }
          }
          if (sIdx === 0 && f === coverTargetFrame) {
            await worker.page.screenshot({ path: coverPath, type: "png", omitBackground: transparent });
          }
          return transparent ? worker.page.screenshot({ type: "png", omitBackground: true }) : worker.grab();
        };

        const clipPath = path.join(tmpDir, `${scene.id}.${clipExt}`);
        const videoCodec = transparent
          ? ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le"]
          : ["-vf", COLOR_VF, ...h264Args({ fps }), "-threads", String(CLIP_ENCODER_THREADS)];
        // One decoder thread: frame-threaded PNG decoding held about 80 MB more and decoding is not the bottleneck.
        const clipArgs = ["-y", "-v", "error", "-threads", "1", "-f", "image2pipe", "-vcodec", "png", "-framerate", fpsInfo.arg, "-i", "-", ...videoCodec, ...timescale, "-an", clipPath];
        commands.push(["ffmpeg", ...clipArgs].join(" "));
        activePipe = openFramePipe(clipArgs);
        // Batches keep the frames in order and bound memory to one PNG per page.
        for (let f = 0; f < totalFrames; f += workers.length) {
          const batch = await Promise.all(
            workers.slice(0, Math.min(workers.length, totalFrames - f)).map((worker, i) => captureFrame(worker, f + i))
          );
          for (const png of batch) await activePipe.write(png);
        }
        await activePipe.close();
        activePipe = null;

        // Scene clips are video-only. All audio is placed on one master track at the exact
        // frame-derived scene start, so nothing accumulates at cuts (AAC priming/padding per clip did).
        const sceneStartSec = frameCursor / fps;
        if (outFormat !== "gif") {
          if (audioPath) audioTracks.push({ path: audioPath, startSec: sceneStartSec, kind: "narration" });
          if (scene.sfx) {
            const sfxPath = generateProceduralSfx(scene.sfx, path.join(tmpDir, `sfx_${scene.id}.mp3`));
            audioTracks.push({ path: sfxPath, startSec: sceneStartSec, kind: "sfx" });
          }
        }
        frameCursor += totalFrames;
        concatLines.push(`file '${clipPath.replaceAll("'", "'\\''")}'`);
      }
    } finally {
      await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    }

    // 4. Concat all scenes
    const concatFile = path.join(tmpDir, "concat.txt");
    fs.writeFileSync(concatFile, concatLines.join("\n") + "\n");
    const mergedPath = path.join(tmpDir, `merged.${clipExt}`);
    ffmpeg(["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", concatFile, "-c", "copy", ...timescale, mergedPath]);

    // 5. Final export (MP4 / Transparent MOV / High-quality GIF)
    const totalSec = frameCursor / fps;
    let videoPath;
    let bgmPath = null;
    let audioSummary = null;
    if (outFormat === "gif") {
      videoPath = path.join(outDir, "final.gif");
      partialPath = path.join(outDir, "final.partial.gif");
      // Default: 15 fps and a 720 px long edge (portrait GIFs used to come out 720 px wide and 1280 px tall).
      const gifFps = Math.min(fps, Number(opts.gifFps) > 0 ? Number(opts.gifFps) : 15);
      const portrait = sizeCfg.height > sizeCfg.width;
      const gifWidth = Number(opts.gifWidth) > 0 ? Math.round(Number(opts.gifWidth)) : null;
      const gifScale = gifWidth ? `${gifWidth}:-2` : portrait ? "-2:720" : "720:-2";
      ffmpeg([
        "-y",
        "-v",
        "error",
        "-i",
        mergedPath,
        "-vf",
        `fps=${gifFps},scale=${gifScale}:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse`,
        partialPath,
      ]);
    } else {
      videoPath = path.join(outDir, `final.${clipExt}`);
      partialPath = path.join(outDir, `final.partial.${clipExt}`);
      const masterPath = path.join(tmpDir, "audio_master.wav");
      buildAudioMaster(audioTracks, totalSec, masterPath);

      // Music bed: ducked under the narration, back up in pauses.
      bgmPath = findBgm(projectDir, config);
      let mixPath = masterPath;
      if (bgmPath) {
        mixPath = path.join(tmpDir, "audio_mix.wav");
        mixWithBgm(masterPath, bgmPath, mixPath, { volume: config.bgmVolume ?? 0.16, totalSec });
      }

      // Loudness: measure, then one fixed gain (plus a limiter only if peaks would exceed the ceiling)
      // for program material (narration and/or music). SFX-only and silent mixes are left alone:
      // normalizing them only amplifies sparse effects.
      const hasProgram = Boolean(bgmPath) || audioTracks.some((t) => t.kind === "narration");
      const measured = opts.normalizeLufs !== false && hasProgram ? measureLoudness(mixPath) : null;
      const audioFilter = loudnessFilter(measured);

      // The mix is exactly as long as the picture; -t trims the AAC encoder's end padding.
      const ffArgs = ["-y", "-v", "error", "-i", mergedPath, "-i", mixPath, "-map", "0:v", "-map", "1:a"];
      if (audioFilter) ffArgs.push("-af", audioFilter);
      ffArgs.push("-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-t", muxDuration(totalSec), ...timescale, ...FASTSTART, partialPath);
      log(`[audio] ${audioTracks.length} track(s), bgm: ${bgmPath ? path.basename(bgmPath) : "none"}, loudness: ${audioFilter ? "normalized to -14 LUFS" : "not normalized"}`);
      ffmpeg(ffArgs);
      audioSummary = {
        tracks: audioTracks.length,
        bgm: bgmPath,
        normalized: Boolean(audioFilter),
        measured: measured ? { inputLufs: Number(measured.input_i), inputTruePeak: Number(measured.input_tp) } : null,
      };
    }

    fs.renameSync(partialPath, videoPath);
    partialPath = null;

    // Render manifest: what was built and how, so a bad render can be diagnosed afterwards.
    const manifestPath = path.join(outDir, "render.json");
    let sceneStart = 0;
    const manifest = {
      shotflowVersion: JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
      ffmpegVersion: ffmpegVersion(),
      renderedAt: new Date().toISOString(),
      elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
      options: { size: sizeKey, width: sizeCfg.width, height: sizeCfg.height, fps: fpsInfo.arg, format: outFormat, transparent, look: look.name, offline, googleFonts },
      output: { videoPath, srtPath, coverPath, totalSec: Number(totalSec.toFixed(6)), totalFrames: frameCursor },
      scenes: sceneTimings.map((t) => {
        const entry = {
          id: t.scene.id,
          layout: t.scene.layout || "cta",
          startSec: Number((sceneStart / fps).toFixed(6)),
          durationSec: Number(t.durationSec.toFixed(6)),
          frames: t.totalFrames,
          ttsEngine: t.engine,
          voice: t.voiceUsed || null,
          cueTiming: t.timing,
          ttsCached: Boolean(t.cached),
          sfx: t.scene.sfx || null,
          layoutFit: t.fit || null,
        };
        sceneStart += t.totalFrames;
        return entry;
      }),
      audio: audioSummary,
      warnings: { layout: overflowWarnings, narrationBudget: budgetWarnings, triggers: triggerWarnings, project: configWarnings },
      commands,
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    log(`[done] ${path.basename(videoPath)} ${totalSec.toFixed(2)}s in ${manifest.elapsedSec}s`);

    succeeded = true;
    return { videoPath, srtPath, coverPath, bgmPath, manifestPath, overflowWarnings, budgetWarnings };
  } finally {
    cleanup();
    process.off("exit", cleanup);
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }
}
