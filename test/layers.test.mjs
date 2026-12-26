import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildLayersManifest,
  buildParallaxHtml,
  CAMERA_PRESETS,
  DEPTH_PRESETS,
  fillHoleFromSurroundings,
  measureFillEdge,
  keyWhiteExteriorToRgba,
  verifyLayerBuffers,
} from "../engine/layers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("fillHoleFromSurroundings fills masked region from surrounding pixels", () => {
  const w = 16;
  const h = 16;
  const src = new Uint8ClampedArray(w * h * 4);
  const hole = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i4 = (y * w + x) * 4;
      src[i4] = 40;
      src[i4 + 1] = 120;
      src[i4 + 2] = 200;
      src[i4 + 3] = 255;
      if (x >= 6 && x <= 9 && y >= 6 && y <= 9) {
        src[i4] = 255;
        src[i4 + 1] = 0;
        src[i4 + 2] = 0;
        hole[y * w + x] = 1;
      }
    }
  }

  const filled = fillHoleFromSurroundings(src, hole, w, h, { growPx: 1 }).rgba;
  const centerIdx = (7 * w + 7) * 4;
  assert.equal(filled[centerIdx + 3], 255);
  assert.ok(filled[centerIdx] < 80, `Expected red channel near 40, got ${filled[centerIdx]}`);
  assert.ok(filled[centerIdx + 2] > 160, `Expected blue channel near 200, got ${filled[centerIdx + 2]}`);
  // Unmasked corner pixel stays untouched
  assert.equal(filled[0], 40);
  assert.equal(filled[1], 120);
  assert.equal(filled[2], 200);
});

test("FU-8-2 / TR-7-4: measureFillEdge tells a fill that continues the background from a smooth pale one", () => {
  const w = 200;
  const h = 160;
  const src = new Uint8ClampedArray(w * h * 4);
  const hole = new Uint8Array(w * h);
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i4 = (y * w + x) * 4;
      const v = 70 + Math.round(rnd() * 60);
      src[i4] = v; src[i4 + 1] = v; src[i4 + 2] = v; src[i4 + 3] = 255;
      if (x >= 70 && x < 130 && y >= 40 && y < 120) { src[i4] = 240; src[i4 + 1] = 230; src[i4 + 2] = 210; hole[y * w + x] = 1; }
    }
  }
  const good = fillHoleFromSurroundings(src, hole, w, h, { growPx: 2 });
  const goodFill = measureFillEdge(good.rgba, good.hole, w, h);
  assert.ok(goodFill.textureRatio > 0.7 && goodFill.lumaStep < 6 && goodFill.ok, JSON.stringify(goodFill));
  // The old kind of fill: one smooth pale colour.
  const smear = new Uint8ClampedArray(src);
  for (let i = 0; i < w * h; i++) if (good.hole[i]) { smear[i * 4] = 190; smear[i * 4 + 1] = 180; smear[i * 4 + 2] = 165; }
  const bad = measureFillEdge(smear, good.hole, w, h);
  assert.ok(bad.textureRatio < 0.3 && bad.lumaStep > 40 && !bad.ok, JSON.stringify(bad));
  // A flat background has no texture to continue: that is not a fault.
  const flat = new Uint8ClampedArray(w * h * 4).fill(120);
  assert.equal(measureFillEdge(flat, good.hole, w, h).ok, true);
});

test("verifyLayerBuffers validates RGBA alpha and composite-back accuracy", () => {
  const w = 10;
  const h = 10;
  const total = w * h;
  const orig = new Uint8ClampedArray(total * 4);
  const bg = new Uint8ClampedArray(total * 4);
  const fg = new Uint8ClampedArray(total * 4);

  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    bg[i4] = 20; bg[i4 + 1] = 40; bg[i4 + 2] = 60; bg[i4 + 3] = 255;
    if (i < 30) {
      fg[i4] = 220; fg[i4 + 1] = 180; fg[i4 + 2] = 90; fg[i4 + 3] = 255;
      orig[i4] = 220; orig[i4 + 1] = 180; orig[i4 + 2] = 90; orig[i4 + 3] = 255;
    } else {
      fg[i4 + 3] = 0;
      orig[i4] = 20; orig[i4 + 1] = 40; orig[i4 + 2] = 60; orig[i4 + 3] = 255;
    }
  }

  const ok = verifyLayerBuffers(orig, [
    { id: "bg", role: "background", rgba: bg },
    { id: "fg", role: "foreground", rgba: fg },
  ], w, h);
  assert.equal(ok.passed, true);
  assert.equal(ok.compositeMae, 0);
  assert.equal(ok.layers[1].hasAlphaTransparency, true);

  // Opaque foreground should trigger alpha warning
  const badFg = new Uint8ClampedArray(total * 4).fill(255);
  const bad = verifyLayerBuffers(orig, [
    { id: "bg", role: "background", rgba: bg },
    { id: "fg_opaque", role: "foreground", rgba: badFg },
  ], w, h);
  assert.equal(bad.passed, false);
  assert.ok(bad.warnings.some((wMsg) => wMsg.includes("transparent pixels")));
});

test("buildLayersManifest and buildParallaxHtml produce deterministic 60fps output", () => {
  const manifest = buildLayersManifest([
    {
      id: "01",
      duration: 4,
      layers: [
        { id: "bg", role: "background", src: "layers/01_bg.png", zDepth: 1.0, parallax: 0.2 },
        { id: "fg", role: "foreground", src: "layers/01_fg.png", zDepth: 0.2, parallax: 1.0, microMotion: "breathe" },
      ],
    },
  ], { size: "9:16", fps: 60, depthIntensity: "high", camera: "orbit-lite", particles: "embers" });

  assert.equal(manifest.fps, 60);
  assert.equal(manifest.width, 1080);
  assert.equal(manifest.height, 1920);
  assert.equal(manifest.depthIntensity, "high");
  assert.equal(manifest.camera.preset, "orbit-lite");
  assert.equal(manifest.camera.ampX, DEPTH_PRESETS.high.ampX);

  const html = buildParallaxHtml(manifest);
  assert.ok(html.includes("window.renderAtTime"));
  assert.ok(html.includes("window.__parallaxReady"));
  assert.ok(html.includes("orbit-lite"));
  assert.ok(html.includes("embers"));
  assert.ok(CAMERA_PRESETS.includes("auto-choreo"));
  assert.ok(html.includes("offA") && html.includes("offB"));
  assert.ok(html.includes("auto-choreo"));
  assert.equal(DEPTH_PRESETS.low.bgBlurPx, 0);
});

test("keyWhiteExteriorToRgba removes connected white border while preserving interior white", () => {
  const w = 10, h = 10;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i4 = (y * w + x) * 4;
      if (x >= 2 && x <= 7 && y >= 2 && y <= 7) {
        // Dark border box with pure white interior at (4..5, 4..5)
        const isInnerWhite = x >= 4 && x <= 5 && y >= 4 && y <= 5;
        rgba[i4] = isInnerWhite ? 255 : 40;
        rgba[i4 + 1] = isInnerWhite ? 255 : 40;
        rgba[i4 + 2] = isInnerWhite ? 255 : 40;
        rgba[i4 + 3] = 255;
      } else {
        // Exterior pure white
        rgba[i4] = 255; rgba[i4 + 1] = 255; rgba[i4 + 2] = 255; rgba[i4 + 3] = 255;
      }
    }
  }
  const keyed = keyWhiteExteriorToRgba(rgba, w, h);
  assert.equal(keyed[3], 0, "Exterior corner should become transparent");
  assert.equal(keyed[(4 * w + 4) * 4 + 3], 255, "Enclosed interior white must stay opaque");
});

test("CLI --help exposes layers and parallax subcommands", () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, "bin", "shotflow.mjs"), "--help"], { encoding: "utf8" });
  assert.ok(out.includes("shotflow layers"));
  assert.ok(out.includes("--from-spec"));
  assert.ok(out.includes("shotflow parallax"));
});
