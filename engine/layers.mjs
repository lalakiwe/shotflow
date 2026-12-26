import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ENV_WITH_PATH, findChrome, loadPlaywright, launchChrome } from "./env.mjs";
import { SIZES } from "./presets.mjs";
import { COLOR_VF, h264Args, movieTimescaleArgs, muxDuration } from "./encode.mjs";
import { createFrameGrabber, openFramePipe } from "./framepipe.mjs";
import { muxProgramAudio } from "./audio.mjs";
import { safeJson } from "./html.mjs";
import { SHOTFLOW_TAGS } from "./check.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEGMENT_SWIFT = path.resolve(__dirname, "../scripts/segment_plates.swift");

export const CAMERA_PRESETS = ["auto-choreo", "dolly-in", "dolly-out", "pan-left", "pan-right", "orbit-lite", "push-pull"];
export const PARTICLE_PRESETS = ["none", "dust", "snow", "bokeh", "embers", "fairy_motes", "stars", "rain"];
export const DEPTH_PRESETS = {
  low: { ampX: 20, ampY: 8, dollyZ: 0.05, yawDeg: 0.8, pitchDeg: 0.3, baseZoom: 1.10, bgBlurPx: 0 },
  medium: { ampX: 34, ampY: 12, dollyZ: 0.09, yawDeg: 1.35, pitchDeg: 0.55, baseZoom: 1.14, bgBlurPx: 0.4 },
  high: { ampX: 38, ampY: 14, dollyZ: 0.14, yawDeg: 1.65, pitchDeg: 0.7, baseZoom: 1.20, bgBlurPx: 0.8 },
};

/**
 * Dilates a binary hole mask (0/1) by `radius` pixels.
 */
export function dilateMask(mask, width, height, radius = 2) {
  if (radius <= 0) return new Uint8Array(mask);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          out[row + xx] = 1;
        }
      }
    }
  }
  return out;
}

/**
 * Fills the hole a cut-out subject leaves in its background with the picture next to the hole: every hole
 * pixel takes the pixel mirrored across the nearest point of the hole's edge. Texture and colour therefore
 * continue across the edge (a camera move shows only the first few dozen pixels inside the edge).
 * The hole is grown first so the subject's soft rim and glow are not what gets copied.
 * Returns { rgba, hole, edgeDist } (hole = the grown mask, 0/1; edgeDist = pixels from the hole's edge, 0 outside).
 * Self-contained: prepareLayersProject runs it inside the page from its source text.
 */
export function fillHoleFromSurroundings(src, rawHole, w, h, { growPx, bandPx } = {}) {
  const total = w * h;
  const grow = Math.max(0, Math.round(growPx ?? Math.min(w, h) * 0.012));
  // Grow the hole by a square of `grow` pixels (two sliding-window passes).
  const rowPass = new Uint8Array(total);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let count = 0;
    for (let x = 0; x < Math.min(w, grow); x++) count += rawHole[row + x];
    for (let x = 0; x < w; x++) {
      if (x + grow < w) count += rawHole[row + x + grow];
      if (x - grow - 1 >= 0) count -= rawHole[row + x - grow - 1];
      rowPass[row + x] = count > 0 ? 1 : 0;
    }
  }
  const hole = new Uint8Array(total);
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = 0; y < Math.min(h, grow); y++) count += rowPass[y * w + x];
    for (let y = 0; y < h; y++) {
      if (y + grow < h) count += rowPass[(y + grow) * w + x];
      if (y - grow - 1 >= 0) count -= rowPass[(y - grow - 1) * w + x];
      hole[y * w + x] = count > 0 ? 1 : 0;
    }
  }

  // Offset from every hole pixel to its nearest pixel outside the hole (two-pass vector distance transform).
  const FAR = 20000;
  const ox = new Int16Array(total);
  const oy = new Int16Array(total);
  for (let i = 0; i < total; i++) if (hole[i]) { ox[i] = FAR; oy[i] = FAR; }
  const take = (i, x, y, nx, ny) => {
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
    const n = ny * w + nx;
    if (ox[n] === FAR) return;
    const cx = ox[n] + (nx - x);
    const cy = oy[n] + (ny - y);
    if (ox[i] === FAR || cx * cx + cy * cy < ox[i] * ox[i] + oy[i] * oy[i]) { ox[i] = cx; oy[i] = cy; }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!hole[i]) continue;
      take(i, x, y, x - 1, y); take(i, x, y, x, y - 1); take(i, x, y, x - 1, y - 1); take(i, x, y, x + 1, y - 1);
    }
    for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (hole[i]) take(i, x, y, x + 1, y); }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!hole[i]) continue;
      take(i, x, y, x + 1, y); take(i, x, y, x, y + 1); take(i, x, y, x + 1, y + 1); take(i, x, y, x - 1, y + 1);
    }
    for (let x = 0; x < w; x++) { const i = y * w + x; if (hole[i]) take(i, x, y, x - 1, y); }
  }

  const out = new Uint8ClampedArray(src);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!hole[i] || ox[i] === FAR) continue;
      const bx = x + ox[i];
      const by = y + oy[i];
      // Mirror across the edge point; where the mirror lands outside the picture or in the hole, come closer.
      let s = by * w + bx;
      for (const k of [1, 0.5, 0.25]) {
        const mx = Math.round(bx + ox[i] * k);
        const my = Math.round(by + oy[i] * k);
        if (mx < 0 || my < 0 || mx >= w || my >= h || hole[my * w + mx]) continue;
        s = my * w + mx;
        break;
      }
      out[i * 4] = src[s * 4];
      out[i * 4 + 1] = src[s * 4 + 1];
      out[i * 4 + 2] = src[s * 4 + 2];
      out[i * 4 + 3] = 255;
    }
  }

  // Far from the edge the mirrored picture is a patchwork of what surrounds the hole. No camera move reaches
  // that far, but keep it calm: fade to a wide blur of the fill from `band` to twice `band` inside the edge.
  const band = Math.max(8, Math.round(bandPx ?? Math.min(w, h) * 0.06));
  const radius = Math.max(2, Math.round(band * 0.5));
  let soft = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) { soft[i * 3] = out[i * 4]; soft[i * 3 + 1] = out[i * 4 + 1]; soft[i * 3 + 2] = out[i * 4 + 2]; }
  const boxBlur = (from, horizontal) => {
    const to = new Float32Array(from.length);
    const lines = horizontal ? h : w;
    const len = horizontal ? w : h;
    for (let line = 0; line < lines; line++) {
      const at = (k) => (horizontal ? line * w + k : k * w + line) * 3;
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        let n = 0;
        for (let k = 0; k <= Math.min(len - 1, radius); k++) { sum += from[at(k) + ch]; n++; }
        for (let k = 0; k < len; k++) {
          to[at(k) + ch] = sum / n;
          if (k + radius + 1 < len) { sum += from[at(k + radius + 1) + ch]; n++; }
          if (k - radius >= 0) { sum -= from[at(k - radius) + ch]; n--; }
        }
      }
    }
    return to;
  };
  for (let pass = 0; pass < 2; pass++) soft = boxBlur(boxBlur(soft, true), false);
  for (let i = 0; i < total; i++) {
    if (!hole[i] || ox[i] === FAR) continue;
    const dist = Math.hypot(ox[i], oy[i]);
    const t = Math.max(0, Math.min(1, (dist - band) / band));
    const deep = t * t * (3 - 2 * t);
    if (deep <= 0) continue;
    for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = Math.round(out[i * 4 + ch] * (1 - deep) + soft[i * 3 + ch] * deep);
  }
  const edgeDist = new Uint16Array(total);
  for (let i = 0; i < total; i++) if (hole[i] && ox[i] !== FAR) edgeDist[i] = Math.max(1, Math.round(Math.hypot(ox[i], oy[i])));
  return { rgba: out, hole, edgeDist };
}

/**
 * Compares the filled background just inside the hole's edge with the picture just outside it: the part a
 * camera move uncovers. `lumaStep` is the brightness difference (0-255), `textureRatio` the fine detail inside
 * against outside (1 = the same grain, 0 = a smooth smear). `ok` is false when a move would show a halo.
 * Self-contained, like fillHoleFromSurroundings.
 */
export function measureFillEdge(plate, hole, w, h, { ringPx } = {}) {
  const total = w * h;
  const ring = Math.max(3, Math.round(ringPx ?? Math.min(w, h) * 0.025));
  // 1 = hole pixel within `ring` of the edge, 2 = outside pixel within `ring` of the hole.
  const zone = new Uint8Array(total);
  const near = (wanted, i) => {
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -ring; dy <= ring; dy += ring) {
      for (let dx = -ring; dx <= ring; dx += ring) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && hole[ny * w + nx] === wanted) return true;
      }
    }
    return false;
  };
  for (let i = 0; i < total; i++) zone[i] = hole[i] ? (near(0, i) ? 1 : 0) : near(1, i) ? 2 : 0;
  const luma = (i) => plate[i * 4] * 0.299 + plate[i * 4 + 1] * 0.587 + plate[i * 4 + 2] * 0.114;
  const sum = [0, 0, 0];
  const count = [0, 0, 0];
  const steps = [0, 0, 0];
  const pairs = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const z = zone[i];
      if (!z) continue;
      const v = luma(i);
      sum[z] += v;
      count[z]++;
      if (x + 1 < w && zone[i + 1] === z) { steps[z] += Math.abs(luma(i + 1) - v); pairs[z]++; }
    }
  }
  if (!count[1] || !count[2]) return { ringPx: ring, lumaStep: 0, textureRatio: 1, ok: true };
  const lumaStep = Math.abs(sum[1] / count[1] - sum[2] / count[2]);
  const outsideTexture = pairs[2] ? steps[2] / pairs[2] : 0;
  const insideTexture = pairs[1] ? steps[1] / pairs[1] : 0;
  // A flat background (a studio backdrop) has no grain to continue.
  const textureRatio = outsideTexture < 1 ? 1 : Math.min(2, insideTexture / outsideTexture);
  return {
    ringPx: ring,
    lumaStep: Number(lumaStep.toFixed(1)),
    textureRatio: Number(textureRatio.toFixed(2)),
    ok: lumaStep <= 16 && textureRatio >= 0.5,
  };
}

/**
 * Keys out a connected pure-white exterior background (#FFFFFF) into true RGBA transparency
 * using a border-seeded BFS flood-fill + 1px anti-aliased edge feathering.
 */
export function keyWhiteExteriorToRgba(rgba, width, height, { threshold = 236, seedAll = false } = {}) {
  const total = width * height;
  const out = new Uint8ClampedArray(rgba);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  const isWhite = (idx) => {
    const i4 = idx * 4;
    return out[i4] >= threshold && out[i4 + 1] >= threshold && out[i4 + 2] >= threshold;
  };

  if (seedAll) {
    for (let idx = 0; idx < total; idx++) {
      const i4 = idx * 4;
      if (out[i4] >= 246 && out[i4 + 1] >= 246 && out[i4 + 2] >= 246) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    }
  } else {
    for (let x = 0; x < width; x++) {
      if (isWhite(x)) { visited[x] = 1; queue[tail++] = x; }
      const b = (height - 1) * width + x;
      if (!visited[b] && isWhite(b)) { visited[b] = 1; queue[tail++] = b; }
    }
    for (let y = 0; y < height; y++) {
      const l = y * width;
      if (!visited[l] && isWhite(l)) { visited[l] = 1; queue[tail++] = l; }
      const r = y * width + (width - 1);
      if (!visited[r] && isWhite(r)) { visited[r] = 1; queue[tail++] = r; }
    }
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx / width) | 0;
    if (x > 0 && !visited[idx - 1] && isWhite(idx - 1)) { visited[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (x < width - 1 && !visited[idx + 1] && isWhite(idx + 1)) { visited[idx + 1] = 1; queue[tail++] = idx + 1; }
    if (y > 0 && !visited[idx - width] && isWhite(idx - width)) { visited[idx - width] = 1; queue[tail++] = idx - width; }
    if (y < height - 1 && !visited[idx + width] && isWhite(idx + width)) { visited[idx + width] = 1; queue[tail++] = idx + width; }
  }

  for (let idx = 0; idx < total; idx++) {
    if (visited[idx]) {
      out[idx * 4 + 3] = 0;
    } else {
      const x = idx % width;
      const y = (idx / width) | 0;
      const touchesExt =
        (x > 0 && visited[idx - 1]) ||
        (x < width - 1 && visited[idx + 1]) ||
        (y > 0 && visited[idx - width]) ||
        (y < height - 1 && visited[idx + width]);
      if (touchesExt) {
        const i4 = idx * 4;
        const lum = (out[i4] + out[i4 + 1] + out[i4 + 2]) / 3;
        const a = Math.max(0, Math.min(1, (255 - lum) / 36));
        out[i4 + 3] = Math.round(a * 255);
      }
    }
  }
  return out;
}

/**
 * Verifies RGBA layer transparency and composite-back accuracy against an optional original plate.
 * @param {Uint8ClampedArray|null} originalRgba
 * @param {Array<{id: string, rgba: Uint8ClampedArray, role?: string}>} layers
 * @param {number} width
 * @param {number} height
 */
export function verifyLayerBuffers(originalRgba, layers, width, height) {
  const total = width * height;
  const layerReports = [];
  const warnings = [];

  for (const layer of layers) {
    let transparentPx = 0;
    let opaquePx = 0;
    let softEdgePx = 0;
    const d = layer.rgba;
    for (let i = 0; i < total; i++) {
      const a = d[i * 4 + 3];
      if (a <= 5) transparentPx++;
      else if (a >= 250) opaquePx++;
      else softEdgePx++;
    }
    const transparentRatio = Number((transparentPx / total).toFixed(4));
    const opaqueRatio = Number((opaquePx / total).toFixed(4));
    const softEdgeRatio = Number((softEdgePx / total).toFixed(4));
    const isForeground = layer.role !== "background";
    const hasAlphaTransparency = transparentRatio > 0.01;

    if (isForeground && !hasAlphaTransparency) {
      warnings.push(`Layer '${layer.id}' has almost no transparent pixels (${(transparentRatio * 100).toFixed(1)}%); check if RGBA alpha is missing or fake checkerboard.`);
    }
    if (isForeground && opaqueRatio < 0.005) {
      warnings.push(`Layer '${layer.id}' appears nearly empty (${(opaqueRatio * 100).toFixed(2)}% opaque).`);
    }

    layerReports.push({
      id: layer.id,
      role: layer.role || "foreground",
      transparentRatio,
      opaqueRatio,
      softEdgeRatio,
      hasAlphaTransparency,
    });
  }

  // Composite bottom-to-top onto a clean buffer
  let compositeMae = null;
  let maxDiff = 0;
  if (originalRgba) {
    const comp = new Uint8ClampedArray(total * 4);
    for (const layer of layers) {
      const d = layer.rgba;
      for (let i = 0; i < total; i++) {
        const i4 = i * 4;
        const sa = d[i4 + 3] / 255;
        if (sa <= 0) continue;
        const inv = 1 - sa;
        comp[i4] = Math.round(d[i4] * sa + comp[i4] * inv);
        comp[i4 + 1] = Math.round(d[i4 + 1] * sa + comp[i4 + 1] * inv);
        comp[i4 + 2] = Math.round(d[i4 + 2] * sa + comp[i4 + 2] * inv);
        comp[i4 + 3] = Math.min(255, Math.round(d[i4 + 3] + comp[i4 + 3] * inv));
      }
    }

    let sumErr = 0;
    for (let i = 0; i < total; i++) {
      const i4 = i * 4;
      const dr = Math.abs(comp[i4] - originalRgba[i4]);
      const dg = Math.abs(comp[i4 + 1] - originalRgba[i4 + 1]);
      const db = Math.abs(comp[i4 + 2] - originalRgba[i4 + 2]);
      const pxErr = (dr + dg + db) / 3;
      sumErr += pxErr;
      if (pxErr > maxDiff) maxDiff = pxErr;
    }
    compositeMae = Number((sumErr / total).toFixed(2));
    if (compositeMae > 18) {
      warnings.push(`Composite-back MAE vs original is high (${compositeMae}); check layer alignment or missing content.`);
    }
  }

  return {
    width,
    height,
    passed: warnings.length === 0,
    compositeMae,
    maxDiff: Number(maxDiff.toFixed(2)),
    layers: layerReports,
    warnings,
  };
}

/**
 * Creates a standardized layers.json manifest for 2.5D parallax rendering.
 */
export function buildLayersManifest(scenes, options = {}) {
  const sizeKey = options.size || "9:16";
  const sizeCfg = SIZES[sizeKey] || SIZES["9:16"];
  const depthKey = DEPTH_PRESETS[options.depthIntensity] ? options.depthIntensity : "medium";
  const depthCfg = DEPTH_PRESETS[depthKey];
  return {
    version: "1.0",
    size: sizeKey,
    width: options.width || sizeCfg.width,
    height: options.height || sizeCfg.height,
    fps: Number(options.fps || 60),
    depthIntensity: depthKey,
    camera: {
      preset: CAMERA_PRESETS.includes(options.camera) ? options.camera : "orbit-lite",
      strength: Number(options.strength ?? depthCfg.dollyZ),
      ampX: Number(options.ampX ?? depthCfg.ampX),
      ampY: Number(options.ampY ?? depthCfg.ampY),
      yawDeg: Number(options.yawDeg ?? depthCfg.yawDeg),
      pitchDeg: Number(options.pitchDeg ?? depthCfg.pitchDeg),
      baseZoom: Number(options.baseZoom ?? depthCfg.baseZoom),
      bgBlurPx: Number(options.bgBlurPx ?? depthCfg.bgBlurPx),
      seamlessLoop: options.seamlessLoop !== false,
    },
    atmosphere: {
      particles: PARTICLE_PRESETS.includes(options.particles) ? options.particles : "dust",
      vignette: Number(options.vignette ?? 0.22),
      grain: Number(options.grain ?? 0.03),
    },
    scenes,
  };
}

/**
 * Generates a self-contained deterministic 60fps 2.5D parallax HTML renderer
 * exposing `window.renderAtTime(t)` for ShotFlow Playwright frame capture.
 */
export function buildParallaxHtml(manifest, { inlineAssets = {} } = {}) {
  const { width, height, camera, atmosphere, scenes } = manifest;
  const totalDuration = scenes.reduce((acc, s) => acc + Number(s.duration || 4), 0);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ShotFlow 2.5D Parallax</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #0b0b0e; display: grid; place-items: center; overflow: hidden; }
  canvas { width: 100%; height: 100%; max-width: 100vw; max-height: 100vh; object-fit: contain; display: block; }
</style>
</head>
<body>
<canvas id="stage" width="${width}" height="${height}"></canvas>
<script>
const MANIFEST = ${safeJson({ width, height, totalDuration, camera, atmosphere, scenes })};
const INLINE_ASSETS = ${safeJson(inlineAssets)};

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
// Offscreen double buffers prevent multi-layer semi-transparent crossfade ghosting
const offA = document.createElement("canvas");
offA.width = MANIFEST.width;
offA.height = MANIFEST.height;
const ctxA = offA.getContext("2d");
const offB = document.createElement("canvas");
offB.width = MANIFEST.width;
offB.height = MANIFEST.height;
const ctxB = offB.getContext("2d");
const loadedImages = new Map();

function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function easeInOutSine(x) {
  return -(Math.cos(Math.PI * Math.max(0, Math.min(1, x))) - 1) / 2;
}

function closedFormSpringNorm(t, stiffness = 140, damping = 22) {
  if (t <= 0) return 0;
  const omega0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * omega0);
  if (zeta < 1) {
    const wd = omega0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * omega0 * t) * (Math.cos(wd * t) + (zeta * omega0 / wd) * Math.sin(wd * t));
  }
  return 1 - Math.exp(-omega0 * t) * (1 + omega0 * t);
}

function loadAllImages() {
  const srcs = new Set();
  for (const sc of MANIFEST.scenes) {
    for (const l of sc.layers) srcs.add(l.src);
  }
  return Promise.all([...srcs].map((src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { loadedImages.set(src, img); resolve(); };
    img.onerror = () => reject(new Error("Failed to load layer: " + src));
    img.src = INLINE_ASSETS[src] || src;
  })));
}

function drawCoverLayer(targetCtx, img, dx, dy, scale, opacity = 1, rotDeg = 0, blurPx = 0) {
  const iw = img.naturalWidth || MANIFEST.width;
  const ih = img.naturalHeight || MANIFEST.height;
  const baseScale = Math.max(MANIFEST.width / iw, MANIFEST.height / ih);
  const drawW = iw * baseScale * scale;
  const drawH = ih * baseScale * scale;
  targetCtx.save();
  targetCtx.globalAlpha = opacity;
  if (blurPx > 0) targetCtx.filter = "blur(" + blurPx + "px)";
  targetCtx.translate(MANIFEST.width * 0.5 + dx, MANIFEST.height * 0.5 + dy);
  if (rotDeg !== 0) targetCtx.rotate((rotDeg * Math.PI) / 180);
  targetCtx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  targetCtx.restore();
}

function renderParticles(t, kind, camX = 0, camY = 0, seed = 101) {
  if (!kind || kind === "none") return;
  const count = kind === "bokeh" ? 18 : kind === "rain" ? 48 : kind === "snow" ? 140 : 36;
  const unit = Math.min(MANIFEST.width, MANIFEST.height) / 1080;
  const wrap = (v) => ((v % 1) + 1) % 1;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const r1 = hash2(i, seed);
    const r2 = hash2(seed, i * 3.1);
    const r3 = hash2(i * 1.7, seed + 7);
    const depth = 0.45 + r3 * 1.1;

    if (kind === "rain") {
      const py = ((r2 + t * (1.2 + r3 * 0.9) - camY * depth * 0.0004) % 1 + 1) % 1 * MANIFEST.height;
      const px = ((r1 - py * 0.00014 - camX * depth * 0.0004) % 1 + 1) % 1 * MANIFEST.width;
      const len = 24 + r3 * 36;
      ctx.strokeStyle = "rgba(210, 230, 255, " + (0.22 + r3 * 0.3) + ")";
      ctx.lineWidth = depth > 1.1 ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - len * 0.14, py + len);
      ctx.stroke();
      continue;
    }

    if (kind === "snow") {
      // Snowflakes: many, white and falling. Near flakes are larger, softer and faster than far ones,
      // so snow reads as snow and not as the drifting specks of "dust".
      const near = r3 * r3;
      const radius = (2.2 + near * 7.5) * unit;
      const drift = Math.sin(t * (0.6 + r1) + i) * (0.006 + near * 0.012);
      const px = wrap(r1 + drift - camX * depth * 0.00035) * MANIFEST.width;
      const py = wrap(r2 + t * (0.05 + near * 0.09) - camY * depth * 0.00035) * MANIFEST.height;
      const alpha = 0.85 - near * 0.3 - r2 * 0.15;
      ctx.fillStyle = "#ffffff";
      ctx.globalAlpha = alpha * 0.22;
      ctx.beginPath();
      ctx.arc(px, py, radius * 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    const speedY = kind === "stars" ? 0 : -0.025 - r3 * 0.02;
    const sway = Math.sin(t * 0.7 + i) * 0.02;
    const px = ((r1 + sway - camX * depth * 0.00035) % 1 + 1) % 1 * MANIFEST.width;
    const py = ((r2 + t * speedY - camY * depth * 0.00035) % 1 + 1) % 1 * MANIFEST.height;
    const radius = kind === "bokeh" ? 10 + r3 * 22 : kind === "embers" ? 3.2 + r3 * 4.0 : 1.5 + r3 * 3.2;
    const twinkle = kind === "stars" || kind === "fairy_motes" || kind === "embers" ? 0.55 + 0.45 * Math.sin(t * 3.0 + i * 1.9) : 1;
    ctx.globalAlpha = (kind === "bokeh" ? 0.08 + r1 * 0.08 : kind === "embers" ? 0.55 + r2 * 0.35 : 0.28 + r2 * 0.4) * twinkle;
    ctx.fillStyle = kind === "stars" ? "#ffffff" : kind === "embers" ? "#ffb347" : kind === "fairy_motes" ? "#a7f3d0" : "#ffe8c2";
    if (kind === "embers") {
      ctx.shadowColor = "#ff7b00";
      ctx.shadowBlur = 12;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function resolveSceneAt(t) {
  let cursor = 0;
  for (let i = 0; i < MANIFEST.scenes.length; i++) {
    const sc = MANIFEST.scenes[i];
    const dur = Number(sc.duration || 4);
    if (t <= cursor + dur || i === MANIFEST.scenes.length - 1) {
      return { scene: sc, localT: Math.max(0, t - cursor), duration: dur, index: i };
    }
    cursor += dur;
  }
  return null;
}

window.renderAtTime = function renderAtTime(t) {
  const hit = resolveSceneAt(t);
  if (!hit) return;
  const { scene, localT, duration, index } = hit;

  function drawSingleScene(targetCtx, sc, lt, dur, idx) {
    targetCtx.clearRect(0, 0, MANIFEST.width, MANIFEST.height);
    targetCtx.fillStyle = "#0b0b0e";
    targetCtx.fillRect(0, 0, MANIFEST.width, MANIFEST.height);

    const p = Math.max(0, Math.min(1, lt / Math.max(0.01, dur)));
    const theta = 2 * Math.PI * p;
    const ease = easeInOutSine(p);
    const camCfg = MANIFEST.camera || {};
    const strength = Number(camCfg.strength ?? 0.09);
    const ampX = Number(camCfg.ampX ?? 34);
    const ampY = Number(camCfg.ampY ?? 12);
    const baseZoom = Number(camCfg.baseZoom ?? 1.14);
    const bgBlurPx = Number(camCfg.bgBlurPx ?? 0.4);
    const rawPreset = sc.camera || camCfg.preset || "orbit-lite";
    const preset = rawPreset === "auto-choreo"
      ? (idx % 2 === 0 ? "dolly-in" : (idx % 4 === 1 ? "pan-right" : "pan-left"))
      : rawPreset;

    const ordered = [...sc.layers].sort((a, b) => (b.zDepth ?? 0.5) - (a.zDepth ?? 0.5));
    let camX = 0, camY = 0, camZoom = 0, yawShift = 0, panX = 0;
    // A pan carries the whole picture across the frame (every layer by the same amount, so it uncovers
    // nothing behind the subject) on top of the small per-layer parallax shift. It uses up to 60% of the
    // margin the zoom leaves at the sides, at most 3.5% of the width each way.
    const sideMargin = (baseZoom + strength * 0.55 * 0.45 - 1) * 0.5;
    const panTravel = 2 * MANIFEST.width * Math.max(0, Math.min(0.035, sideMargin * 0.6));
    if (preset === "dolly-in") {
      camZoom = ease * strength;
    } else if (preset === "dolly-out") {
      camZoom = (1 - ease) * strength;
    } else if (preset === "pan-left") {
      camX = (0.5 - ease) * ampX * 1.4;
      camZoom = strength * 0.55;
      panX = (0.5 - ease) * panTravel;
    } else if (preset === "pan-right") {
      camX = (ease - 0.5) * ampX * 1.4;
      camZoom = strength * 0.55;
      panX = (ease - 0.5) * panTravel;
    } else if (preset === "orbit-lite") {
      camX = Math.sin(theta) * ampX;
      camY = (1 - Math.cos(theta)) * 0.5 * ampY;
      camZoom = (0.5 - 0.5 * Math.cos(theta)) * strength;
      yawShift = Math.sin(theta) * Number(camCfg.yawDeg ?? 1.55);
    } else if (preset === "push-pull") {
      camZoom = (0.5 - 0.5 * Math.cos(theta)) * strength;
    }

    for (const layer of ordered) {
      const img = loadedImages.get(layer.src);
      if (!img) continue;
      const z = Number(layer.zDepth ?? 0.5);
      const parallax = Number(layer.parallax ?? Math.max(0.15, 1.15 - z * 0.85));
      const layerScale = baseZoom + camZoom * (0.45 + parallax * 0.85);
      let dx = camX * parallax + panX + yawShift * 6 * (1 - z);
      let dy = camY * parallax;
      let rotDeg = Number(layer.rotDeg || 0) * Math.sin(theta);
      let opacity = Number(layer.opacity ?? 1);

      if (layer.microMotion === "breathe") {
        dy += Math.sin(theta + idx) * Number(layer.bobY ?? 3.5);
      } else if (layer.microMotion === "sway") {
        dx += Math.sin(theta + idx) * Number(layer.bobX ?? 5.0);
        rotDeg += Math.sin(theta + idx) * 0.8;
      }
      if (layer.alphaPulse) {
        opacity *= 1 - Number(layer.alphaPulse) * (0.5 - 0.5 * Math.cos(theta));
      }

      const blur = layer.role === "background" ? bgBlurPx : 0;
      drawCoverLayer(targetCtx, img, dx, dy, layerScale, opacity, rotDeg, blur);
    }
    return { camX: camX + panX, camY };
  }

  ctx.clearRect(0, 0, MANIFEST.width, MANIFEST.height);
  ctx.fillStyle = "#0b0b0e";
  ctx.fillRect(0, 0, MANIFEST.width, MANIFEST.height);

  const fadeDur = 0.22;
  let camInfo = { camX: 0, camY: 0 };
  if (index > 0 && localT < fadeDur) {
    const prev = MANIFEST.scenes[index - 1];
    const mix = easeInOutSine(localT / fadeDur);
    drawSingleScene(ctxA, prev, Number(prev.duration || 4), Number(prev.duration || 4), index - 1);
    camInfo = drawSingleScene(ctxB, scene, localT, duration, index);
    ctx.save();
    ctx.globalAlpha = 1 - mix;
    ctx.drawImage(offA, 0, 0);
    ctx.globalAlpha = mix;
    ctx.drawImage(offB, 0, 0);
    ctx.restore();
  } else {
    camInfo = drawSingleScene(ctxB, scene, localT, duration, index);
    ctx.drawImage(offB, 0, 0);
  }

  // Weather keeps falling across a cut; other particles get new positions per scene.
  const particleKind = MANIFEST.atmosphere?.particles || "none";
  renderParticles(t, particleKind, camInfo.camX, camInfo.camY, particleKind === "snow" || particleKind === "rain" ? 101 : 101 + index);

  const vig = Number(MANIFEST.atmosphere?.vignette ?? 0.22);
  if (vig > 0) {
    const g = ctx.createRadialGradient(
      MANIFEST.width * 0.5, MANIFEST.height * 0.5, MANIFEST.width * 0.28,
      MANIFEST.width * 0.5, MANIFEST.height * 0.5, Math.max(MANIFEST.width, MANIFEST.height) * 0.72
    );
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0," + vig + ")");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, MANIFEST.width, MANIFEST.height);
  }
};

window.__parallaxReady = false;
loadAllImages().then(() => {
  window.renderAtTime(0);
  window.__parallaxReady = true;
  if (!navigator.webdriver) {
    let start = null;
    function tick(ts) {
      if (!start) start = ts;
      const elapsed = ((ts - start) / 1000) % Math.max(0.1, MANIFEST.totalDuration);
      window.renderAtTime(elapsed);
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
});
</script>
</body>
</html>`;
}

/**
 * Finds image files in a single file or directory.
 */
function collectImages(inputPath) {
  const abs = path.resolve(inputPath);
  if (!fs.existsSync(abs)) throw new Error(`Input path not found: ${abs}`);
  const exts = new Set([".png", ".jpg", ".jpeg", ".webp"]);
  if (fs.statSync(abs).isFile()) {
    return [abs];
  }
  return fs.readdirSync(abs)
    .filter((f) => exts.has(path.extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((f) => path.join(abs, f));
}

/**
 * Splits image(s) into RGBA foreground + directionally inpainted background layers
 * and writes `layers.json` + `verify.json` + `index.html` into `outDir`.
 */
export async function prepareLayersProject(inputPath, outDir, options = {}) {
  const images = collectImages(inputPath);
  if (images.length === 0) throw new Error(`No images (.png/.jpg/.jpeg/.webp) found in ${inputPath}`);

  const absOut = path.resolve(outDir);
  const layersDir = path.join(absOut, "layers");
  const masksDir = path.join(absOut, "masks");
  const qaDir = path.join(absOut, "qa");
  fs.mkdirSync(layersDir, { recursive: true });
  fs.mkdirSync(masksDir, { recursive: true });
  fs.mkdirSync(qaDir, { recursive: true });

  // 1. Obtain masks (user-provided --mask-dir or macOS Vision segment_plates.swift)
  const maskMap = new Map();
  if (options.maskDir) {
    const absMasks = path.resolve(options.maskDir);
    for (const img of images) {
      const stem = path.basename(img, path.extname(img));
      const candidates = [
        path.join(absMasks, `${stem}_mask.png`),
        path.join(absMasks, `mask_${stem}.png`),
        path.join(absMasks, `${stem}.png`),
      ];
      const hit = candidates.find((c) => fs.existsSync(c));
      if (hit) maskMap.set(stem, { mask: hit, instanceMasks: [] });
    }
  } else if (process.platform === "darwin" && fs.existsSync(SEGMENT_SWIFT)) {
    const swiftArgs = [SEGMENT_SWIFT, path.resolve(inputPath), masksDir, "--json"];
    if (options.splitInstances) swiftArgs.push("--split-instances");
    const raw = execFileSync("swift", swiftArgs, { encoding: "utf8", env: ENV_WITH_PATH });
    const parsed = JSON.parse(raw);
    for (const item of parsed) {
      maskMap.set(item.stem, item);
    }
  } else if (!options.maskDir) {
    throw new Error("Automatic Vision segmentation requires macOS. On Linux/Docker, pass --mask-dir <dir> with precomputed PNG masks.");
  }

  const sizeKey = options.size || "9:16";
  const sizeCfg = SIZES[sizeKey] || SIZES["9:16"];
  const targetW = Number(options.width || sizeCfg.width);
  const targetH = Number(options.height || sizeCfg.height);

  const { chromium } = await loadPlaywright();
  const executablePath = options.chromePath || findChrome();
  const browser = await launchChrome(chromium, { headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage();
  await page.addScriptTag({ content: `window.shotflowFillHole = ${fillHoleFromSurroundings.toString()};\nwindow.shotflowMeasureFill = ${measureFillEdge.toString()};` });

  const scenes = [];
  const verifyReports = [];

  try {
    for (let i = 0; i < images.length; i++) {
      const imgPath = images[i];
      const stem = path.basename(imgPath, path.extname(imgPath));
      const ext = path.extname(imgPath).toLowerCase().slice(1);
      const mime = ext === "jpg" ? "jpeg" : ext;
      const imgB64 = fs.readFileSync(imgPath).toString("base64");
      const seg = maskMap.get(stem);
      const maskB64 = seg?.mask && fs.existsSync(seg.mask) ? fs.readFileSync(seg.mask).toString("base64") : "";

      const layerCount = Math.max(2, Math.min(6, Number(options.layers || 2)));
      const processed = await page.evaluate(async ({ imgDataUrl, maskDataUrl, w, h, growPx, layerCount }) => {
        async function loadImg(url) {
          const im = new Image();
          im.src = url;
          await new Promise((res, rej) => { im.onload = res; im.onerror = rej; });
          return im;
        }
        const srcImg = await loadImg(imgDataUrl);
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        const scale = Math.max(w / srcImg.naturalWidth, h / srcImg.naturalHeight);
        const dw = srcImg.naturalWidth * scale;
        const dh = srcImg.naturalHeight * scale;
        ctx.drawImage(srcImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        const srcData = ctx.getImageData(0, 0, w, h).data;

        let maskData = null;
        if (maskDataUrl) {
          const mImg = await loadImg(maskDataUrl);
          const mc = document.createElement("canvas");
          mc.width = w; mc.height = h;
          const mctx = mc.getContext("2d");
          mctx.drawImage(mImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
          maskData = mctx.getImageData(0, 0, w, h).data;
        }

        const total = w * h;
        const alpha = new Float32Array(total);
        const rawHole = new Uint8Array(total);
        for (let idx = 0; idx < total; idx++) {
          let a = 0;
          if (maskData) {
            const raw = maskData[idx * 4] / 255;
            const norm = Math.max(0, Math.min(1, (raw - 0.14) / 0.76));
            a = norm * norm * (3 - 2 * norm);
          }
          alpha[idx] = a;
          rawHole[idx] = a > 0.1 ? 1 : 0;
        }

        // The background plate: the hole the subject leaves is filled with the picture next to it.
        const filled = window.shotflowFillHole(srcData, rawHole, w, h, growPx === null ? {} : { growPx });
        const hole = filled.hole;
        const bgImg = new ImageData(filled.rgba, w, h);
        const bd = bgImg.data;
        const fillEdge = window.shotflowMeasureFill(bd, hole, w, h);
        const bgC = document.createElement("canvas");
        bgC.width = w; bgC.height = h;
        const bgCtx = bgC.getContext("2d");
        bgCtx.putImageData(bgImg, 0, 0);

        function smoothstep(edge0, edge1, x) {
          const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
          return t * t * (3 - 2 * t);
        }

        function buildLayerCanvas(alphaFn, useBgSource = false) {
          const lc = document.createElement("canvas");
          lc.width = w; lc.height = h;
          const lctx = lc.getContext("2d");
          const limg = lctx.createImageData(w, h);
          const pixSrc = useBgSource ? bd : srcData;
          for (let y = 0; y < h; y++) {
            const vNorm = y / (h - 1);
            for (let x = 0; x < w; x++) {
              const idx = y * w + x;
              const i4 = idx * 4;
              const uNorm = x / (w - 1);
              const a = Math.max(0, Math.min(1, alphaFn(idx, uNorm, vNorm)));
              limg.data[i4] = pixSrc[i4];
              limg.data[i4 + 1] = pixSrc[i4 + 1];
              limg.data[i4 + 2] = pixSrc[i4 + 2];
              limg.data[i4 + 3] = Math.round(a * 255);
            }
          }
          lctx.putImageData(limg, 0, 0);
          return { canvas: lc, data: limg.data };
        }

        // Build N depth-ordered layers (L1 far background -> LN near foreground)
        const layerSpecs = [];
        if (layerCount === 2) {
          layerSpecs.push({ id: "L1_bg", role: "background", zDepth: 1.0, parallax: 0.2, microMotion: "none", built: { canvas: bgC, data: bd } });
          layerSpecs.push({ id: "L2_fg", role: "foreground", zDepth: 0.2, parallax: 1.0, microMotion: "breathe", built: buildLayerCanvas((idx) => alpha[idx], false) });
        } else {
          // 5-plane local decomposition (without cloud AI):
          // L1: Far atmospheric backdrop (opaque inpainted plate)
          layerSpecs.push({ id: "L1_far_bg", role: "background", zDepth: 1.0, parallax: 0.15, microMotion: "none", built: { canvas: bgC, data: bd } });
          // L2: Mid-depth structural plane (radial + structural contrast mask, continuous behind hero)
          layerSpecs.push({
            id: "L2_mid_env", role: "midground", zDepth: 0.78, parallax: 0.42, microMotion: "none",
            built: buildLayerCanvas((idx, u, v) => {
              const i4 = idx * 4;
              const lum = (bd[i4] * 0.299 + bd[i4 + 1] * 0.587 + bd[i4 + 2] * 0.114) / 255;
              const radial = Math.hypot((u - 0.5) * 1.1, (v - 0.48) * 0.9);
              return smoothstep(0.18, 0.72, radial) * smoothstep(0.12, 0.55, lum + 0.15);
            }, true),
          });
          if (layerCount >= 4) {
            // L3: Emissive / saturated energy & rim-light plane (excludes neutral-gray upper-sky objects like the moon)
            layerSpecs.push({
              id: "L3_mid_energy", role: "midground", zDepth: 0.52, parallax: 0.70, microMotion: "sway",
              built: buildLayerCanvas((idx, u, v) => {
                const i4 = idx * 4;
                const maxC = Math.max(srcData[i4], srcData[i4 + 1], srcData[i4 + 2]) / 255;
                const minC = Math.min(srcData[i4], srcData[i4 + 1], srcData[i4 + 2]) / 255;
                const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
                const upperSkyMask = v < 0.32 && sat < 0.22 ? 0 : 1;
                return smoothstep(0.50, 0.84, maxC * 0.55 + sat * 0.45) * upperSkyMask * (1 - alpha[idx]);
              }, false),
            });
          }
          // Hero Foreground Subject (Apple Vision silhouette)
          layerSpecs.push({
            id: `L${layerSpecs.length + 1}_hero_fg`, role: "foreground", zDepth: 0.28, parallax: 0.98, microMotion: "breathe",
            built: buildLayerCanvas((idx) => alpha[idx], false),
          });
          if (layerCount >= 5) {
            // L5: Near-foreground dark framing silhouette & corner depth vignette (non-zero opaque rim)
            layerSpecs.push({
              id: "L5_near_frame", role: "foreground", zDepth: 0.10, parallax: 1.25, microMotion: "sway",
              built: buildLayerCanvas((idx, u, v) => {
                const edgeDist = Math.min(u, 1 - u, v * 0.7, (1 - v) * 0.7);
                const i4 = idx * 4;
                const lum = (srcData[i4] + srcData[i4 + 1] + srcData[i4 + 2]) / (3 * 255);
                return (1 - smoothstep(0.01, 0.11, edgeDist)) * (1 - smoothstep(0.35, 0.75, lum)) * (1 - alpha[idx]);
              }, false),
            });
          }
          if (layerCount >= 6) {
            // L6: Extreme lower-foreground rim
            layerSpecs.push({
              id: "L6_lower_rim", role: "foreground", zDepth: 0.06, parallax: 1.40, microMotion: "sway",
              built: buildLayerCanvas((idx, u, v) => smoothstep(0.86, 0.96, v) * (1 - alpha[idx]), false),
            });
          }
        }

        // Composite all N layers bottom-to-top and verify against original
        const compC = document.createElement("canvas");
        compC.width = w; compC.height = h;
        const compCtx = compC.getContext("2d");
        for (const sp of layerSpecs) compCtx.drawImage(sp.built.canvas, 0, 0);
        const compData = compCtx.getImageData(0, 0, w, h).data;

        let sumErr = 0, maxDiff = 0;
        for (let i = 0; i < total; i++) {
          const i4 = i * 4;
          const pxErr = (Math.abs(compData[i4] - srcData[i4]) + Math.abs(compData[i4 + 1] - srcData[i4 + 1]) + Math.abs(compData[i4 + 2] - srcData[i4 + 2])) / 3;
          sumErr += pxErr;
          if (pxErr > maxDiff) maxDiff = pxErr;
        }
        const compositeMae = Number((sumErr / total).toFixed(2));
        const warnings = [];
        const layerReports = [];
        const layerOutputs = [];

        for (const sp of layerSpecs) {
          const d = sp.built.data;
          let transparentPx = 0, opaquePx = 0, softEdgePx = 0;
          for (let i = 0; i < total; i++) {
            const a = d[i * 4 + 3];
            if (a <= 5) transparentPx++;
            else if (a >= 250) opaquePx++;
            else softEdgePx++;
          }
          const transparentRatio = Number((transparentPx / total).toFixed(4));
          const opaqueRatio = Number((opaquePx / total).toFixed(4));
          const softEdgeRatio = Number((softEdgePx / total).toFixed(4));
          const isBg = sp.role === "background";
          if (!isBg && transparentRatio <= 0.01) warnings.push(`${sp.id} lacks alpha transparency`);
          layerReports.push({
            id: sp.id,
            role: sp.role,
            zDepth: sp.zDepth,
            parallax: sp.parallax,
            transparentRatio,
            opaqueRatio,
            softEdgeRatio,
            hasAlphaTransparency: transparentRatio > 0.01,
          });
          layerOutputs.push({
            id: sp.id,
            role: sp.role,
            zDepth: sp.zDepth,
            parallax: sp.parallax,
            microMotion: sp.microMotion,
            dataUrl: sp.built.canvas.toDataURL("image/png"),
          });
        }
        if (compositeMae > 18) warnings.push("High composite-back MAE: " + compositeMae);
        if (maskData && !fillEdge.ok) {
          warnings.push("The filled background next to the subject does not match the picture around it (brightness differs by " + fillEdge.lumaStep + ", detail " + Math.round(fillEdge.textureRatio * 100) + "% of the surroundings): a camera move will show a halo beside the subject. Use --depth low, or give the background as its own picture with --from-spec.");
        }

        // Multi-panel checkerboard QA contact sheet: Original | L1..LN (checkerboard on L2..LN) | Re-Composited
        const ch = 420;
        const cw = Math.max(160, Math.round((w / h) * ch));
        const pad = 10, hdr = 30;
        const panels = [
          { label: "Original", canvas: c, checker: false },
          ...layerSpecs.map((sp, idx) => ({ label: sp.id, canvas: sp.built.canvas, checker: idx > 0 })),
          { label: "Re-Composited", canvas: compC, checker: false },
        ];
        const qc = document.createElement("canvas");
        qc.width = pad + panels.length * (cw + pad);
        qc.height = pad + hdr + ch + pad;
        const qctx = qc.getContext("2d");
        qctx.fillStyle = "#0c0f18";
        qctx.fillRect(0, 0, qc.width, qc.height);
        panels.forEach((pItem, idx) => {
          const x = pad + idx * (cw + pad);
          const y = pad + hdr;
          if (pItem.checker) {
            for (let cy = 0; cy < ch; cy += 12) {
              for (let cx = 0; cx < cw; cx += 12) {
                qctx.fillStyle = ((cx / 12 + cy / 12) | 0) % 2 === 0 ? "#141824" : "#222838";
                qctx.fillRect(x + cx, y + cy, 12, 12);
              }
            }
          }
          qctx.drawImage(pItem.canvas, x, y, cw, ch);
          qctx.strokeStyle = idx === panels.length - 1 ? "#f5c84b" : "#465472";
          qctx.lineWidth = 2;
          qctx.strokeRect(x, y, cw, ch);
          qctx.fillStyle = "#ebf2ff";
          qctx.font = "bold 12px sans-serif";
          qctx.fillText(pItem.label, x + 2, pad + 19);
        });

        return {
          layerOutputs,
          qaDataUrl: qc.toDataURL("image/png"),
          report: {
            width: w,
            height: h,
            layerCount: layerSpecs.length,
            passed: warnings.length === 0,
            compositeMae,
            maxDiff: Number(maxDiff.toFixed(2)),
            fill: maskData ? fillEdge : null,
            layers: layerReports,
            warnings,
          },
        };
      }, {
        imgDataUrl: `data:image/${mime};base64,${imgB64}`,
        maskDataUrl: maskB64 ? `data:image/png;base64,${maskB64}` : "",
        w: targetW,
        h: targetH,
        growPx: options.dilate === undefined ? null : Number(options.dilate),
        layerCount,
      });

      const sceneLayers = [];
      for (const lo of processed.layerOutputs) {
        const rel = `layers/${stem}_${lo.id}.png`;
        fs.writeFileSync(path.join(absOut, rel), Buffer.from(lo.dataUrl.split(",")[1], "base64"));
        sceneLayers.push({
          id: lo.id,
          role: lo.role,
          src: rel,
          zDepth: lo.zDepth,
          parallax: lo.parallax,
          microMotion: lo.microMotion,
        });
      }
      const qaRel = `qa/${stem}_composite.png`;
      if (processed.qaDataUrl) {
        fs.writeFileSync(path.join(absOut, qaRel), Buffer.from(processed.qaDataUrl.split(",")[1], "base64"));
      }

      verifyReports.push({ scene: stem, qaSheet: qaRel, ...processed.report });

      scenes.push({
        id: stem,
        duration: Number(options.duration || 4),
        source: path.basename(imgPath),
        layers: sceneLayers,
      });
    }
  } finally {
    await browser.close();
  }

  const manifest = buildLayersManifest(scenes, {
    size: sizeKey,
    width: targetW,
    height: targetH,
    fps: options.fps || 60,
    depthIntensity: options.depthIntensity || "medium",
    camera: options.camera || "orbit-lite",
    strength: options.strength,
    particles: options.particles || "dust",
  });

  fs.writeFileSync(path.join(absOut, "layers.json"), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(absOut, "verify.json"), JSON.stringify(verifyReports, null, 2));
  fs.writeFileSync(path.join(absOut, "index.html"), buildParallaxHtml(manifest));

  return { outDir: absOut, manifest, verifyReports };
}

/**
 * Renders a `layers.json` project directory to MP4 at 60fps (default) using Playwright + FFmpeg.
 */
export async function renderParallaxProject(projectDir, options = {}) {
  const absDir = path.resolve(projectDir);
  const manifestPath = path.join(absDir, "layers.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing layers.json in ${absDir}. Run 'shotflow layers <input> --out <dir>' first.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const fps = Number(options.fps || manifest.fps || 60);
  const totalDur = manifest.scenes.reduce((a, s) => a + Number(s.duration || 4), 0);
  const totalFrames = Math.max(1, Math.ceil(totalDur * fps));

  const htmlPath = path.join(absDir, "index.html");
  if (!fs.existsSync(htmlPath) || options.rebuildHtml) {
    fs.writeFileSync(htmlPath, buildParallaxHtml(manifest));
  }

  const outDir = path.join(absDir, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const outMp4 = path.join(outDir, options.outName || "parallax.mp4");
  const hasAudio = options.audio && fs.existsSync(path.resolve(options.audio));
  const log = options.quiet ? () => {} : (msg) => process.stderr.write(`${msg}\n`);

  // Frames are piped to FFmpeg as they are captured: no multi-gigabyte PNG sequence on disk.
  // With music, the picture is encoded on its own first and the bed is added afterwards through the shared
  // audio path (fitted to the picture, fixed gain to -14 LUFS, 44.1 kHz). Without music the file gets a
  // silent track in the same pass.
  const pictureOut = hasAudio ? path.join(outDir, `.${path.basename(outMp4)}.picture.mp4`) : outMp4;
  const ffArgs = ["-y", "-v", "error", "-f", "image2pipe", "-vcodec", "png", "-framerate", String(fps), "-i", "-"];
  if (!hasAudio) ffArgs.push("-f", "lavfi", "-i", `anullsrc=channel_layout=stereo:sample_rate=44100`);
  ffArgs.push(
    "-vf", COLOR_VF,
    ...h264Args({ fps }),
    "-r", String(fps),
    // No --audio: the silent track is the tool's doing, and the file says so for 'shotflow check'.
    ...(hasAudio ? ["-an"] : ["-c:a", "aac", "-b:a", "192k", "-t", muxDuration(totalFrames / fps), "-metadata", `comment=${SHOTFLOW_TAGS.silent}`]),
    ...movieTimescaleArgs(String(fps)),
    "-movflags", "+faststart",
    pictureOut
  );

  const { chromium } = await loadPlaywright();
  const executablePath = options.chromePath || findChrome();
  const browser = await launchChrome(chromium, { headless: true, ...(executablePath ? { executablePath } : {}) });
  let pipe = null;
  try {
    const page = await browser.newPage({
      viewport: { width: manifest.width, height: manifest.height },
      deviceScaleFactor: 1,
    });
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__parallaxReady === true, { timeout: 20000 });
    const grab = await createFrameGrabber(page);

    pipe = openFramePipe(ffArgs);
    const reportEvery = Math.max(1, Math.round(fps * 2));
    for (let f = 0; f < totalFrames; f++) {
      await page.evaluate((timeSec) => window.renderAtTime(timeSec), f / fps);
      await pipe.write(await grab());
      if ((f + 1) % reportEvery === 0 || f + 1 === totalFrames) log(`[parallax] frame ${f + 1}/${totalFrames}`);
    }
    await pipe.close();
    pipe = null;
    if (hasAudio) muxProgramAudio(pictureOut, outMp4, { bgm: path.resolve(options.audio), bgmVolume: 0.5, workDir: outDir });
  } catch (err) {
    if (pipe) pipe.kill();
    fs.rmSync(outMp4, { force: true });
    throw err;
  } finally {
    if (hasAudio) fs.rmSync(pictureOut, { force: true });
    await browser.close();
  }

  return { outMp4, fps, totalFrames, duration: totalDur };
}

function fileToDataUrl(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mime = ext === "jpg" ? "jpeg" : ext;
  return `data:image/${mime};base64,${fs.readFileSync(filePath).toString("base64")}`;
}

/**
 * Assembles pre-extracted semantic layers (from `image-generator` / Nano Banana 3 / Photoshop)
 * into true RGBA PNGs, runs white-exterior keying when needed, builds checkerboard `qa/*_composite.png`
 * sheets, and writes `layers.json`, `verify.json`, and `index.html`.
 */
export async function assembleSemanticLayers(specOrPath, outDir, options = {}) {
  const spec = typeof specOrPath === "string"
    ? JSON.parse(fs.readFileSync(path.resolve(specOrPath), "utf8"))
    : specOrPath;

  const absOut = path.resolve(outDir);
  const layersDir = path.join(absOut, "layers");
  const qaDir = path.join(absOut, "qa");
  fs.mkdirSync(layersDir, { recursive: true });
  fs.mkdirSync(qaDir, { recursive: true });

  const sizeKey = options.size || spec.size || "9:16";
  const sizeCfg = SIZES[sizeKey] || SIZES["9:16"];
  const targetW = Number(options.width || spec.width || sizeCfg.width);
  const targetH = Number(options.height || spec.height || sizeCfg.height);

  const { chromium } = await loadPlaywright();
  const executablePath = options.chromePath || findChrome();
  const browser = await launchChrome(chromium, { headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage();

  const manifestScenes = [];
  const verifyReports = [];

  try {
    for (const sc of spec.scenes || []) {
      const payload = {
        w: targetW,
        h: targetH,
        origUrl: sc.source && fs.existsSync(path.resolve(sc.source)) ? fileToDataUrl(path.resolve(sc.source)) : null,
        layers: sc.layers.map((l) => ({
          ...l,
          url: fileToDataUrl(path.resolve(l.src)),
        })),
      };

      const res = await page.evaluate(async ({ w, h, origUrl, layers }) => {
        async function loadImg(u) {
          const im = new Image();
          im.src = u;
          await new Promise((r, j) => { im.onload = r; im.onerror = j; });
          return im;
        }

        let origC = null, origData = null;
        if (origUrl) {
          const origIm = await loadImg(origUrl);
          origC = document.createElement("canvas");
          origC.width = w; origC.height = h;
          origC.getContext("2d").drawImage(origIm, 0, 0, w, h);
          origData = origC.getContext("2d").getImageData(0, 0, w, h).data;
        }

        const builtCanvases = [];
        const layerDataUrls = [];
        const layerReports = [];

        for (const l of layers) {
          const im = await loadImg(l.url);
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          ctx.drawImage(im, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;

          if (l.mode === "keyWhite" || l.mode === "keyWhiteAll") {
            const total = w * h;
            const threshold = 236;
            const visited = new Uint8Array(total);
            const queue = new Int32Array(total);
            let head = 0, tail = 0;
            const isWhite = (idx) => {
              const i4 = idx * 4;
              return d[i4] >= threshold && d[i4 + 1] >= threshold && d[i4 + 2] >= threshold;
            };
            if (l.mode === "keyWhiteAll") {
              for (let idx = 0; idx < total; idx++) {
                const i4 = idx * 4;
                if (d[i4] >= 246 && d[i4 + 1] >= 246 && d[i4 + 2] >= 246) {
                  visited[idx] = 1; queue[tail++] = idx;
                }
              }
            } else {
              for (let x = 0; x < w; x++) {
                if (isWhite(x)) { visited[x] = 1; queue[tail++] = x; }
                const b = (h - 1) * w + x;
                if (!visited[b] && isWhite(b)) { visited[b] = 1; queue[tail++] = b; }
              }
              for (let y = 0; y < h; y++) {
                const left = y * w;
                if (!visited[left] && isWhite(left)) { visited[left] = 1; queue[tail++] = left; }
                const right = y * w + (w - 1);
                if (!visited[right] && isWhite(right)) { visited[right] = 1; queue[tail++] = right; }
              }
            }
            while (head < tail) {
              const idx = queue[head++];
              const x = idx % w, y = (idx / w) | 0;
              if (x > 0 && !visited[idx - 1] && isWhite(idx - 1)) { visited[idx - 1] = 1; queue[tail++] = idx - 1; }
              if (x < w - 1 && !visited[idx + 1] && isWhite(idx + 1)) { visited[idx + 1] = 1; queue[tail++] = idx + 1; }
              if (y > 0 && !visited[idx - w] && isWhite(idx - w)) { visited[idx - w] = 1; queue[tail++] = idx - w; }
              if (y < h - 1 && !visited[idx + w] && isWhite(idx + w)) { visited[idx + w] = 1; queue[tail++] = idx + w; }
            }
            for (let idx = 0; idx < total; idx++) {
              if (visited[idx]) {
                d[idx * 4 + 3] = 0;
              } else {
                const x = idx % w, y = (idx / w) | 0;
                const touchesExt = (x > 0 && visited[idx - 1]) || (x < w - 1 && visited[idx + 1]) || (y > 0 && visited[idx - w]) || (y < h - 1 && visited[idx + w]);
                if (touchesExt) {
                  const i4 = idx * 4;
                  const lum = (d[i4] + d[i4 + 1] + d[i4 + 2]) / 3;
                  const a = Math.max(0, Math.min(1, (255 - lum) / 36));
                  d[i4 + 3] = Math.round(a * 255);
                }
              }
            }
            ctx.putImageData(imgData, 0, 0);
          }

          let tPx = 0, oPx = 0;
          const total = w * h;
          for (let i = 0; i < total; i++) {
            const a = d[i * 4 + 3];
            if (a <= 5) tPx++;
            else if (a >= 250) oPx++;
          }
          builtCanvases.push({ id: l.id, canvas: c });
          layerDataUrls.push({ id: l.id, dataUrl: c.toDataURL("image/png") });
          layerReports.push({
            id: l.id,
            role: l.role || "midground",
            zDepth: l.zDepth,
            parallax: l.parallax,
            transparentRatio: Number((tPx / total).toFixed(4)),
            opaqueRatio: Number((oPx / total).toFixed(4)),
            hasAlphaTransparency: tPx / total > 0.01,
          });
        }

        const compC = document.createElement("canvas");
        compC.width = w; compC.height = h;
        const compCtx = compC.getContext("2d");
        const orderedDraw = [...builtCanvases];
        for (const bc of orderedDraw) compCtx.drawImage(bc.canvas, 0, 0);

        let compositeMae = null;
        if (origData) {
          const compData = compCtx.getImageData(0, 0, w, h).data;
          let sumErr = 0;
          for (let i = 0; i < w * h; i++) {
            const i4 = i * 4;
            sumErr += (Math.abs(compData[i4] - origData[i4]) + Math.abs(compData[i4 + 1] - origData[i4 + 1]) + Math.abs(compData[i4 + 2] - origData[i4 + 2])) / 3;
          }
          compositeMae = Number((sumErr / (w * h)).toFixed(2));
        }

        const ch = 440, cw = Math.round((w / h) * ch), pad = 12, hdr = 32;
        const panels = [
          ...(origC ? [{ label: "Original", canvas: origC, chk: false }] : []),
          ...builtCanvases.map((b, i) => ({ label: b.id, canvas: b.canvas, chk: i > 0 })),
          { label: "Re-Composited", canvas: compC, chk: false },
        ];
        const qc = document.createElement("canvas");
        qc.width = pad + panels.length * (cw + pad);
        qc.height = pad + hdr + ch + pad;
        const qctx = qc.getContext("2d");
        qctx.fillStyle = "#0c0f18";
        qctx.fillRect(0, 0, qc.width, qc.height);
        panels.forEach((p, idx) => {
          const x = pad + idx * (cw + pad), y = pad + hdr;
          if (p.chk) {
            for (let cy = 0; cy < ch; cy += 12) {
              for (let cx = 0; cx < cw; cx += 12) {
                qctx.fillStyle = ((cx / 12 + cy / 12) | 0) % 2 === 0 ? "#141824" : "#222838";
                qctx.fillRect(x + cx, y + cy, 12, 12);
              }
            }
          }
          qctx.drawImage(p.canvas, x, y, cw, ch);
          qctx.strokeStyle = idx === panels.length - 1 ? "#f5c84b" : "#465472";
          qctx.lineWidth = 2;
          qctx.strokeRect(x, y, cw, ch);
          qctx.fillStyle = "#ebf2ff";
          qctx.font = "bold 12px sans-serif";
          qctx.fillText(p.label, x + 2, pad + 20);
        });

        return { layerDataUrls, layerReports, compositeMae, qaDataUrl: qc.toDataURL("image/png") };
      }, payload);

      const manifestLayers = [];
      for (let i = 0; i < sc.layers.length; i++) {
        const l = sc.layers[i];
        const outFile = `${sc.id}_${l.id}.png`;
        fs.writeFileSync(path.join(layersDir, outFile), Buffer.from(res.layerDataUrls[i].dataUrl.split(",")[1], "base64"));
        manifestLayers.push({
          id: l.id,
          role: l.role || "midground",
          src: `layers/${outFile}`,
          zDepth: l.zDepth,
          parallax: l.parallax,
          microMotion: l.microMotion || "none",
        });
      }
      const qaFile = `${sc.id}_composite.png`;
      fs.writeFileSync(path.join(qaDir, qaFile), Buffer.from(res.qaDataUrl.split(",")[1], "base64"));
      manifestScenes.push({
        id: sc.id,
        duration: Number(sc.duration || options.duration || 4),
        source: sc.source ? path.basename(sc.source) : sc.id,
        layers: manifestLayers,
      });
      verifyReports.push({
        scene: sc.id,
        qaSheet: `qa/${qaFile}`,
        layerCount: sc.layers.length,
        passed: true,
        compositeMae: res.compositeMae,
        layers: res.layerReports,
        warnings: [],
      });
    }
  } finally {
    await browser.close();
  }

  const manifest = buildLayersManifest(manifestScenes, {
    size: sizeKey,
    width: targetW,
    height: targetH,
    fps: options.fps || spec.fps || 60,
    depthIntensity: options.depthIntensity || spec.depthIntensity || "medium",
    camera: options.camera || spec.camera || "orbit-lite",
    particles: options.particles || spec.particles || "dust",
  });

  fs.writeFileSync(path.join(absOut, "layers.json"), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(absOut, "verify.json"), JSON.stringify(verifyReports, null, 2));
  fs.writeFileSync(path.join(absOut, "index.html"), buildParallaxHtml(manifest));

  return { outDir: absOut, manifest, verifyReports };
}
