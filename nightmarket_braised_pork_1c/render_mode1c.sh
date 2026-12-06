#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

mkdir -p audio frames out review

# 1. Self-contained index.html encapsulation
cat << 'EOF' > index.html
<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>夜市的滷肉飯 — Hybrid WebGL 2.5D 日系水彩動畫電影</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background: radial-gradient(circle at 50% 20%, #1f1915 0%, #0f0c0a 100%);
      color: #f5efe6;
      font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "PingFang TC", sans-serif;
      display: flex;
      justify-content: center;
      align-items: stretch;
      padding: 20px;
      gap: 20px;
    }
    body.render-mode { padding: 0; margin: 0; background: #000; display: block; overflow: hidden; }
    .player-shell { display: flex; gap: 22px; max-width: 1240px; width: 100%; align-items: flex-start; justify-content: center; }
    .stage-panel {
      flex: 0 0 auto; display: flex; flex-direction: column; align-items: center; gap: 12px;
      background: #1a1512; border: 1px solid #332923; border-radius: 20px; padding: 16px;
      box-shadow: 0 24px 60px rgba(0,0,0,0.65);
    }
    .canvas-wrap {
      position: relative; width: 432px; height: 768px; border-radius: 14px;
      overflow: hidden; background: #14100d; box-shadow: 0 10px 34px rgba(0,0,0,0.6);
    }
    .canvas-wrap canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    #hudCanvas { pointer-events: none; z-index: 3; }
    body.render-mode .canvas-wrap { width: 100vw; height: 100vh; border-radius: 0; box-shadow: none; }
    .safe-zone-overlay {
      position: absolute; inset: 0; pointer-events: none; z-index: 5;
      border-top: 76px solid rgba(239,68,68,0.16); border-bottom: 153px solid rgba(239,68,68,0.16);
      border-left: 28px solid rgba(239,68,68,0.09); border-right: 28px solid rgba(239,68,68,0.09);
    }
    .controls { width: 432px; display: flex; flex-direction: column; gap: 10px; }
    .ctrl-row { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
    button {
      background: #302721; color: #f5efe6; border: 1px solid #4a3c33; border-radius: 8px;
      padding: 6px 12px; font-size: 12.5px; cursor: pointer; transition: all 0.15s;
    }
    button:hover { background: #45382f; }
    button.active { background: #c56e38; border-color: #e38e56; color: #fff; font-weight: 600; }
    input[type="range"] { flex: 1; accent-color: #db8346; cursor: pointer; }
    .timecode { font-family: ui-monospace, monospace; font-size: 12px; color: #cbbba8; min-width: 98px; text-align: right; }
    .beat-pills { display: flex; gap: 6px; flex-wrap: wrap; }
    .beat-pill { padding: 4px 10px; font-size: 11.5px; border-radius: 999px; }
    .sidebar {
      flex: 1; min-width: 290px; max-width: 390px; background: #1a1512;
      border: 1px solid #332923; border-radius: 20px; padding: 16px; max-height: 890px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .sidebar-head { display: flex; justify-content: space-between; align-items: center; font-size: 14px; font-weight: 700; }
    .search-box {
      width: 100%; padding: 8px 12px; border-radius: 8px; border: 1px solid #3d332c;
      background: #120f0d; color: #f5efe6; font-size: 12.5px; outline: none;
    }
    .style-list { overflow-y: auto; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding-right: 4px; }
    .style-card {
      text-align: left; padding: 9px 10px; border-radius: 10px; background: #26201c;
      border: 1px solid #382f29; display: flex; flex-direction: column; gap: 4px;
    }
    .style-card.active { border-color: #e38e56; background: #3b2c22; }
    .swatch-row { display: flex; gap: 4px; }
    .swatch { width: 14px; height: 14px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); }
    .style-name { font-size: 12px; font-weight: 600; color: #f5efe6; }
    .style-cat { font-size: 10px; color: #a79685; }
    .shortcuts { font-size: 11px; color: #9c8c7c; text-align: center; }
    @media (max-width: 900px) {
      .player-shell { flex-direction: column; align-items: center; }
      .canvas-wrap, .controls { width: 360px; }
      .canvas-wrap { height: 640px; }
      .sidebar { max-width: 432px; width: 100%; max-height: 360px; }
    }
  </style>
  <script type="importmap">
  {
    "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
      "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"
    }
  }
  </script>
</head>
<body>
  <div id="root"></div>
  <script src="assets/hybrid_assets.js"></script>
  <script src="assets/hybrid_layers.js"></script>
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script type="module">
    import * as THREE from "three";
    import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
    import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
    import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
    import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
    import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

    const PARAMS = new URLSearchParams(location.search);
    const IS_RENDER = PARAMS.get("render") === "1";
    const INITIAL_STYLE = PARAMS.get("style") || "storybook-3d";
    const INITIAL_T = Number(PARAMS.get("t") || 0);
    if (IS_RENDER) document.body.classList.add("render-mode");

    // Full theatrical 1080x1920 resolution in BOTH interactive Retina player and headless export!
    const STAGE_W = 1080;
    const STAGE_H = 1920;
    const HUD_SCALE = 2;
    const HUD_W = 540 * HUD_SCALE;
    const HUD_H = 960 * HUD_SCALE;

    let TOTAL_DURATION = 24.5;
    const BEATS = [
      { id: "01", start: 0.0,  end: 4.8,  title: "紅磚巷口與燈籠", subtitle: "夜市序曲", caption: "華燈初上的巷口，風裡飄著熟悉的香氣" },
      { id: "02", start: 4.8,  end: 9.6,  title: "老陶鍋裡的慢火", subtitle: "時光細燉", caption: "老陶鍋慢火細燉，把時間都熬進滷汁裡" },
      { id: "03", start: 9.6,  end: 14.4, title: "淋上熱騰騰的白飯", subtitle: "琥珀油香", caption: "一匙熱騰騰的滷肉，蓋住一整天的疲憊" },
      { id: "04", start: 14.4, end: 19.2, title: "木桌邊的滿足瞬間", subtitle: "回家的溫度", caption: "不用太多言語，這一口就是回家的溫度" },
      { id: "05", start: 19.2, end: 24.5, title: "夜色微光的招牌", subtitle: "暖燈守候", caption: "夜色再晚，總有一碗熱飯為你亮著燈" }
    ];

    const STYLES = [
      { id: "storybook-3d", name: "日系水彩繪本 3D (預設)", cat: "電影級渲染", shading: "pixar-hybrid", mode: 0, bloom: 0.14, thresh: 0.88, bg: "#f5e8d3", ink: "#2c1e16", accent: "#d96b38", accent2: "#4d7c6f", dark: false, segs: [144, 256], disp: 0.28, fov: 44, stepFps: 0 },
      { id: "clay-stopmotion", name: "黏土定格動畫", cat: "材質與微縮", shading: "stop-motion", mode: 1, bloom: 0.12, thresh: 0.88, bg: "#efe0ca", ink: "#2b1d14", accent: "#c85a32", accent2: "#4a7862", dark: false, segs: [144, 256], disp: 0.32, fov: 44, stepFps: 12 },
      { id: "low-poly-3d", name: "低多邊形 3D", cat: "幾何與建築", shading: "faceted-3d", mode: 2, bloom: 0.18, thresh: 0.84, bg: "#181615", ink: "#fafaf9", accent: "#f59e0b", accent2: "#14b8a6", dark: true, segs: [32, 56], disp: 0.36, fov: 45, stepFps: 0 },
      { id: "cyanotype-blueprint", name: "藍曬建築線稿", cat: "幾何與建築", shading: "blueprint", mode: 3, bloom: 0.24, thresh: 0.74, bg: "#0e294b", ink: "#e0f2fe", accent: "#7dd3fc", accent2: "#bae6fd", dark: true, segs: [80, 142], disp: 0.28, fov: 44, stepFps: 0 },
      { id: "sumi-e-ink", name: "水墨寫意 3D", cat: "版畫與水墨", shading: "sumi-shader", mode: 4, bloom: 0.08, thresh: 0.90, bg: "#ede6d6", ink: "#161412", accent: "#b91c1c", accent2: "#57534e", dark: false, segs: [128, 228], disp: 0.26, fov: 44, stepFps: 0 },
      { id: "woodcut-3d", name: "浮世繪木刻 3D", cat: "版畫與水墨", shading: "ukiyo-e", mode: 5, bloom: 0.08, thresh: 0.90, bg: "#e8d9be", ink: "#1a1410", accent: "#b8432e", accent2: "#2b5b6c", dark: false, segs: [128, 228], disp: 0.26, fov: 44, stepFps: 0 },
      { id: "riso-3d", name: "孔版印刷 Riso 3D", cat: "版畫與水墨", shading: "halftone", mode: 6, bloom: 0.14, thresh: 0.85, bg: "#f7efe0", ink: "#1d3557", accent: "#e63946", accent2: "#457b9d", dark: false, segs: [128, 228], disp: 0.26, fov: 44, stepFps: 0 },
      { id: "voxel-pixel", name: "像素懷舊 3D", cat: "復古與手作", shading: "pixel-16bit", mode: 7, bloom: 0.16, thresh: 0.84, bg: "#231a15", ink: "#fef3c7", accent: "#f59e0b", accent2: "#10b981", dark: true, segs: [72, 128], disp: 0.30, fov: 44, stepFps: 15 },
      { id: "paper-craft", name: "立體紙藝 Diorama", cat: "材質與微縮", shading: "shadowbox", mode: 8, bloom: 0.10, thresh: 0.88, bg: "#f2eadb", ink: "#2b2520", accent: "#c9643b", accent2: "#588157", dark: false, segs: [112, 200], disp: 0.32, fov: 44, stepFps: 0 },
      { id: "isometric-3d", name: "等距軸測微縮", cat: "幾何與建築", shading: "tilt-shift", mode: 9, bloom: 0.18, thresh: 0.82, bg: "#ebe5d8", ink: "#1e293b", accent: "#d97706", accent2: "#0f766e", dark: false, segs: [136, 240], disp: 0.30, fov: 26, camDistScale: 1.78, stepFps: 0 }
    ];

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function smoothstepJS(a, b, x) { const t = clamp((x - a) / (b - a || 1), 0, 1); return t * t * (3 - 2 * t); }
    function easeOutExpo(x) { return x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(x, 0, 1)); }
    function createRNG(seed) {
      let s = seed >>> 0;
      return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    }
    function getStyleObj(id) { return STYLES.find((s) => s.id === id) || STYLES[0]; }

    // === 10 Theatrical Pixar Shots (2 Shots per Story Beat: Establishing/Macro Action A -> Expressive Character B) ===
    // Exact pupil coordinates measured directly from the 900x1600 HD plates for sub-pixel upper-eyelid blinks!
    const SHOT_RIGS = [
      { // 01A: Wide Dusk Alley Establishing Shot
        beatIdx: 0, sub: "A",
        head: [0.66, 0.27, 0.065], paw: [0.64, 0.16, 0.65, 0.18, 0.035], pawAmp: 0.0,
        body: [0.66, 0.20, 0.085], maxHeadU: 1.0, maxBodyV: 0.35,
        sway: [0.12, 0.30, 0.14], foliageOnly: 1.0, swayAmp: 0.018,
        eyeL: [0,0,0.01,0.01], eyeR: [0,0,0.01,0.01], canBlink: 0.0,
        flowBox: [0,0,0,0], rippleBox: [0,0,0,0], candle: [0,0,0], goboStrength: 0.10,
        mounds: [[0.66, 0.22, 0.22, 0.24], [0.22, 0.35, 0.26, 0.30]],
        lightPos: [-0.9, 1.8, 1.9], lightCol: "#ffc46b",
        camStart: [-0.10, 0.12, 5.74], camEnd: [0.05, -0.02, 5.22],
        fgType: "garden-left", darkHud: false
      },
      { // 01B: Medium Close-Up Greeting Wave
        beatIdx: 0, sub: "B",
        head: [0.54, 0.48, 0.15], paw: [0.30, 0.46, 0.32, 0.36, 0.048], pawAmp: 0.0,
        body: [0.53, 0.25, 0.14], maxHeadU: 0.78, maxBodyV: 0.44,
        sway: [0.10, 0.25, 0.12], foliageOnly: 1.0, swayAmp: 0.020,
        eyeL: [0.49, 0.47, 0.022, 0.016], eyeR: [0.59, 0.47, 0.022, 0.016], canBlink: 1.0,
        flowBox: [0,0,0,0], rippleBox: [0,0,0,0], candle: [0,0,0], goboStrength: 0.09,
        mounds: [[0.48, 0.32, 0.28, 0.32], [0.85, 0.45, 0.28, 0.34]],
        lightPos: [-0.8, 1.6, 1.8], lightCol: "#ffb454",
        camStart: [-0.04, 0.02, 5.70], camEnd: [0.06, 0.05, 5.24],
        fgType: "garden-left", darkHud: false
      },
      { // 02A: Macro Simmering Clay Pot
        beatIdx: 1, sub: "A",
        head: [0.05, 0.20, 0.05], paw: [0.28, 0.21, 0.18, 0.15, 0.05], pawAmp: 0.0,
        body: [0.18, 0.15, 0.09], maxHeadU: 0.50, maxBodyV: 0.30,
        sway: [0,0,0.01], foliageOnly: 1.0, swayAmp: 0.0,
        eyeL: [0,0,0.01,0.01], eyeR: [0,0,0.01,0.01], canBlink: 0.0,
        flowBox: [0,0,0,0], rippleBox: [0.32, 0.45, 0.28, 0.36], candle: [0,0,0], goboStrength: 0.08,
        mounds: [[0.55, 0.42, 0.36, 0.34], [0.24, 0.18, 0.22, 0.22]],
        lightPos: [1.2, 1.7, 1.9], lightCol: "#ffd480",
        camStart: [-0.09, 0.07, 5.72], camEnd: [0.06, -0.03, 5.20],
        fgType: "warm-bokeh", darkHud: false
      },
      { // 02B: Haru Watching Simmering Pot
        beatIdx: 1, sub: "B",
        head: [0.36, 0.52, 0.125], paw: [0.38, 0.36, 0.32, 0.35, 0.05], pawAmp: 0.0,
        body: [0.30, 0.34, 0.14], maxHeadU: 0.62, maxBodyV: 0.48,
        sway: [0,0,0.01], foliageOnly: 0.0, swayAmp: 0.0,
        eyeL: [0.36, 0.52, 0.022, 0.016], eyeR: [0.45, 0.52, 0.020, 0.016], canBlink: 1.0,
        flowBox: [0,0,0,0], rippleBox: [0,0,0,0], candle: [0,0,0], goboStrength: 0.08,
        mounds: [[0.32, 0.42, 0.28, 0.34], [0.76, 0.34, 0.30, 0.32]],
        lightPos: [1.3, 1.6, 1.9], lightCol: "#ffd27d",
        camStart: [-0.07, 0.04, 5.68], camEnd: [0.07, -0.01, 5.24],
        fgType: "warm-bokeh", darkHud: false
      },
      { // 03A: Macro Pour-Over Rice
        beatIdx: 2, sub: "A",
        head: [0.78, 0.66, 0.11], paw: [0.80, 0.52, 0.80, 0.50, 0.05], pawAmp: 0.0,
        body: [0.78, 0.55, 0.12], maxHeadU: 1.0, maxBodyV: 0.68,
        sway: [0,0,0.01], foliageOnly: 1.0, swayAmp: 0.0,
        eyeL: [0,0,0.01,0.01], eyeR: [0,0,0.01,0.01], canBlink: 0.0,
        flowBox: [0.38, 0.48, 0.45, 0.62], rippleBox: [0.28, 0.35, 0.30, 0.42], candle: [0,0,0], goboStrength: 0.0,
        mounds: [[0.44, 0.36, 0.36, 0.36], [0.78, 0.62, 0.24, 0.20]],
        lightPos: [-0.85, 2.0, 1.9], lightCol: "#ffe29e",
        camStart: [0.05, 0.10, 5.72], camEnd: [-0.05, -0.04, 5.20],
        fgType: "none", darkHud: true
      },
      { // 03B: Close-Up Wonder Watching Rice Bowl
        beatIdx: 2, sub: "B",
        head: [0.78, 0.55, 0.135], paw: [0.58, 0.38, 0.66, 0.35, 0.06], pawAmp: 0.0,
        body: [0.78, 0.32, 0.15], maxHeadU: 1.0, maxBodyV: 0.45,
        sway: [0,0,0.01], foliageOnly: 1.0, swayAmp: 0.0,
        eyeL: [0.62, 0.55, 0.024, 0.018], eyeR: [0.72, 0.56, 0.024, 0.018], canBlink: 1.0,
        flowBox: [0,0,0,0], rippleBox: [0.16, 0.34, 0.28, 0.42], candle: [0,0,0], goboStrength: 0.0,
        mounds: [[0.76, 0.42, 0.28, 0.34], [0.28, 0.34, 0.28, 0.32]],
        lightPos: [-1.0, 1.9, 1.8], lightCol: "#ffe099",
        camStart: [-0.02, -0.02, 5.68], camEnd: [0.05, 0.04, 5.22],
        fgType: "none", darkHud: true
      },
      { // 04A: Wide Cozy Night-Market Table
        beatIdx: 3, sub: "A",
        head: [0.64, 0.42, 0.075], paw: [0.58, 0.34, 0.60, 0.34, 0.04], pawAmp: 0.0,
        body: [0.68, 0.30, 0.11], maxHeadU: 1.0, maxBodyV: 0.42,
        sway: [0,0,0.01], foliageOnly: 1.0, swayAmp: 0.0,
        eyeL: [0,0,0.01,0.01], eyeR: [0,0,0.01,0.01], canBlink: 0.0,
        flowBox: [0,0,0,0], rippleBox: [0,0,0,0], candle: [0.22, 0.68, 0.08], goboStrength: 0.10,
        mounds: [[0.66, 0.32, 0.26, 0.28], [0.34, 0.30, 0.24, 0.28]],
        lightPos: [-1.2, 1.9, 2.0], lightCol: "#ffdc91",
        camStart: [-0.10, 0.04, 5.54], camEnd: [0.08, -0.02, 5.74],
        fgType: "warm-bokeh", darkHud: false
      },
      { // 04B: Close-Up Blissful Smile
        beatIdx: 3, sub: "B",
        head: [0.52, 0.54, 0.145], paw: [0.52, 0.36, 0.52, 0.36, 0.05], pawAmp: 0.0,
        body: [0.56, 0.38, 0.15], maxHeadU: 1.0, maxBodyV: 0.52,
        sway: [0,0,0.01], foliageOnly: 1.0, swayAmp: 0.0,
        eyeL: [0,0,0.01,0.01], eyeR: [0,0,0.01,0.01], canBlink: 0.0,
        flowBox: [0,0,0,0], rippleBox: [0,0,0,0], candle: [0,0,0], goboStrength: 0.10,
        mounds: [[0.52, 0.48, 0.34, 0.34], [0.36, 0.20, 0.34, 0.24]],
        lightPos: [-1.1, 1.8, 2.0], lightCol: "#ffd88a",
        camStart: [-0.05, -0.02, 5.70], camEnd: [0.05, 0.03, 5.24],
        fgType: "warm-bokeh", darkHud: false
      },
      { // 05A: Warm Presentation Across Table
        beatIdx: 4, sub: "A",
        head: [0.48, 0.57, 0.145], paw: [0.35, 0.34, 0.38, 0.34, 0.06], pawAmp: 0.0,
        body: [0.48, 0.38, 0.15], maxHeadU: 1.0, maxBodyV: 0.52,
        sway: [0,0,0.01], foliageOnly: 1.0, swayAmp: 0.0,
        eyeL: [0.40, 0.58, 0.026, 0.018], eyeR: [0.56, 0.58, 0.026, 0.018], canBlink: 1.0,
        flowBox: [0,0,0,0], rippleBox: [0.48, 0.22, 0.26, 0.34], candle: [0.18, 0.72, 0.07], goboStrength: 0.0,
        mounds: [[0.48, 0.48, 0.34, 0.34], [0.48, 0.18, 0.34, 0.28]],
        lightPos: [1.0, -0.6, 1.7], lightCol: "#ffa64d",
        camStart: [-0.04, 0.04, 5.70], camEnd: [0.04, -0.02, 5.22],
        fgType: "none", darkHud: true
      },
      { // 05B: Finale Goodbye Wave in Night Market Alley
        beatIdx: 4, sub: "B",
        head: [0.345, 0.49, 0.14], paw: [0.57, 0.47, 0.55, 0.38, 0.048], pawAmp: 0.0,
        body: [0.37, 0.28, 0.14], maxHeadU: 1.0, maxBodyV: 0.44,
        sway: [0,0,0.01], foliageOnly: 0.0, swayAmp: 0.0,
        eyeL: [0.30, 0.48, 0.022, 0.016], eyeR: [0.39, 0.48, 0.022, 0.016], canBlink: 1.0,
        flowBox: [0,0,0,0], rippleBox: [0,0,0,0], candle: [0.85, 0.85, 0.06], goboStrength: 0.0,
        mounds: [[0.38, 0.34, 0.28, 0.34], [0.76, 0.40, 0.32, 0.38]],
        lightPos: [1.1, -0.8, 1.7], lightCol: "#ff9e42",
        camStart: [-0.06, -0.03, 5.36], camEnd: [0.05, 0.08, 5.74],
        fgType: "none", darkHud: true
      }
    ];

    // Natural asymmetric Pixar eye-blink envelope (fast 95ms close, brief hold, smooth 165ms open, occasional cute double-blink!)
    function computeNaturalBlink(localShotT, shotIdx) {
      const triggers = (shotIdx % 2 === 1) ? [0.95, 2.15, 2.38] : [1.15];
      let b = 0;
      for (const trig of triggers) {
        const dt = localShotT - trig;
        if (dt >= 0 && dt < 0.28) {
          const v = dt < 0.085
            ? smoothstepJS(0, 0.085, dt)
            : (dt < 0.125 ? 1.0 : 1.0 - smoothstepJS(0.125, 0.28, dt));
          if (v > b) b = v;
        }
      }
      return b;
    }

    // === Preload All 10 HD Pixar Plates + Build Smooth 2.5D Depth & Sobel Normal Maps ===
    const plateAssets = [];
    let assetsReadyPromise = null;

    function buildDepthAndNormalMaps(img, rig) {
      const w = 256, h = 455;
      const srcC = document.createElement("canvas");
      srcC.width = w; srcC.height = h;
      const sctx = srcC.getContext("2d");
      sctx.drawImage(img, 0, 0, w, h);
      const imgData = sctx.getImageData(0, 0, w, h).data;

      const depthC = document.createElement("canvas");
      depthC.width = w; depthC.height = h;
      const dctx = depthC.getContext("2d");
      const dOut = dctx.createImageData(w, h);
      const depthFloat = new Float32Array(w * h);

      for (let y = 0; y < h; y++) {
        const v = 1.0 - y / (h - 1);
        const floorRamp = v < 0.36 ? Math.pow((0.36 - v) / 0.36, 1.35) * 0.46 : -0.16 * ((v - 0.36) / 0.64);
        for (let x = 0; x < w; x++) {
          const u = x / (w - 1);
          const idx4 = (y * w + x) * 4;
          const lum = (0.299 * imgData[idx4] + 0.587 * imgData[idx4 + 1] + 0.114 * imgData[idx4 + 2]) / 255;
          let d = 0.32 + floorRamp + (lum - 0.5) * 0.07;
          for (const [mx, my, mr, amp] of rig.mounds) {
            const dx = (u - mx) / mr;
            const dy = ((v - my) * 1.45) / mr;
            d += amp * Math.exp(-0.5 * (dx * dx + dy * dy));
          }
          d = clamp(d, 0.0, 1.0);
          depthFloat[y * w + x] = d;
          const dv = Math.round(d * 255);
          dOut.data[idx4] = dv; dOut.data[idx4 + 1] = dv; dOut.data[idx4 + 2] = dv; dOut.data[idx4 + 3] = 255;
        }
      }
      dctx.putImageData(dOut, 0, 0);

      const normC = document.createElement("canvas");
      normC.width = w; normC.height = h;
      const nctx = normC.getContext("2d");
      const nOut = nctx.createImageData(w, h);
      const lumAt = (x, y) => {
        const cx = clamp(x, 0, w - 1), cy = clamp(y, 0, h - 1);
        const i4 = (cy * w + cx) * 4;
        return (0.299 * imgData[i4] + 0.587 * imgData[i4 + 1] + 0.114 * imgData[i4 + 2]) / 255;
      };
      const depAt = (x, y) => depthFloat[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dX = (depAt(x + 1, y) - depAt(x - 1, y)) * 2.2 + (lumAt(x + 1, y) - lumAt(x - 1, y)) * 0.80;
          const dY = (depAt(x, y - 1) - depAt(x, y + 1)) * 2.2 + (lumAt(x, y - 1) - lumAt(x, y + 1)) * 0.80;
          const nx = -dX, ny = -dY, nz = 1.0;
          const len = Math.hypot(nx, ny, nz) || 1;
          const i4 = (y * w + x) * 4;
          nOut.data[i4]     = Math.round(((nx / len) * 0.5 + 0.5) * 255);
          nOut.data[i4 + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
          nOut.data[i4 + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
          nOut.data[i4 + 3] = 255;
        }
      }
      nctx.putImageData(nOut, 0, 0);

      const colorTex = new THREE.Texture(img);
      colorTex.colorSpace = THREE.SRGBColorSpace;
      colorTex.minFilter = THREE.LinearMipmapLinearFilter;
      colorTex.magFilter = THREE.LinearFilter;
      colorTex.anisotropy = 8;
      colorTex.generateMipmaps = true;
      colorTex.needsUpdate = true;

      const depthTex = new THREE.CanvasTexture(depthC);
      depthTex.needsUpdate = true;

      const normalTex = new THREE.CanvasTexture(normC);
      normalTex.needsUpdate = true;

      return { colorTex, depthTex, normalTex };
    }

    function ensurePlateAssetsLoaded() {
      if (assetsReadyPromise) return assetsReadyPromise;
      const rawList = window.HYBRID_PLATES || [];
      const layerList = window.HYBRID_LAYERS || [];
      const loadImg = (src) => new Promise((resolve) => {
        if (!src) return resolve(null);
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = src;
      });
      assetsReadyPromise = Promise.all(rawList.map(async (src, idx) => {
        const layer = layerList[idx] || {};
        const [img, bgImg, fgImg] = await Promise.all([loadImg(src), loadImg(layer.bg), loadImg(layer.fg)]);
        if (!img) return;
        const maps = buildDepthAndNormalMaps(img, SHOT_RIGS[idx] || SHOT_RIGS[0]);
        if (bgImg) {
          const bgTex = new THREE.Texture(bgImg);
          bgTex.colorSpace = THREE.SRGBColorSpace;
          bgTex.minFilter = THREE.LinearMipmapLinearFilter;
          bgTex.magFilter = THREE.LinearFilter;
          bgTex.anisotropy = 8;
          bgTex.generateMipmaps = true;
          bgTex.needsUpdate = true;
          maps.bgTex = bgTex;
        }
        if (fgImg) {
          const fgTex = new THREE.Texture(fgImg);
          fgTex.colorSpace = THREE.SRGBColorSpace;
          fgTex.minFilter = THREE.LinearMipmapLinearFilter;
          fgTex.magFilter = THREE.LinearFilter;
          fgTex.anisotropy = 8;
          fgTex.generateMipmaps = true;
          fgTex.needsUpdate = true;
          maps.fgTex = fgTex;
        }
        plateAssets[idx] = maps;
      }));
      return assetsReadyPromise;
    }

    // === Custom 10-Style Post-Processing ShaderPass ===
    const HybridStyleShader = {
      uniforms: {
        tDiffuse: { value: null },
        tPrev: { value: null },
        uDissolve: { value: 1.0 },
        uMode: { value: 0 },
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(STAGE_W, STAGE_H) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tPrev;
        uniform float uDissolve;
        uniform int uMode;
        uniform float uTime;
        uniform vec2 uResolution;
        varying vec2 vUv;

        vec3 sampleScene(vec2 suv) {
          vec3 curr = texture2D(tDiffuse, suv).rgb;
          if (uDissolve >= 0.999) return curr;
          vec3 prev = texture2D(tPrev, suv).rgb;
          return mix(prev, curr, uDissolve);
        }

        float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

        float blurLuma(vec2 uv, vec2 px) {
          vec3 s = sampleScene(uv) * 0.36
                 + sampleScene(uv + vec2( px.x,  px.y)) * 0.16
                 + sampleScene(uv + vec2(-px.x,  px.y)) * 0.16
                 + sampleScene(uv + vec2( px.x, -px.y)) * 0.16
                 + sampleScene(uv + vec2(-px.x, -px.y)) * 0.16;
          return luma(s);
        }

        float sobelEdge(vec2 uv, vec2 px) {
          vec2 bpx = px * 1.6;
          float tl = blurLuma(uv + vec2(-px.x,  px.y), bpx);
          float l  = blurLuma(uv + vec2(-px.x,  0.0),  bpx);
          float bl = blurLuma(uv + vec2(-px.x, -px.y), bpx);
          float t  = blurLuma(uv + vec2( 0.0,   px.y), bpx);
          float b  = blurLuma(uv + vec2( 0.0,  -px.y), bpx);
          float tr = blurLuma(uv + vec2( px.x,  px.y), bpx);
          float r  = blurLuma(uv + vec2( px.x,  0.0),  bpx);
          float br = blurLuma(uv + vec2( px.x, -px.y), bpx);
          float gx = -tl - 2.0*l - bl + tr + 2.0*r + br;
          float gy = -tl - 2.0*t - tr + bl + 2.0*b + br;
          float floorAtten = mix(0.32, 1.0, smoothstep(0.04, 0.22, uv.y));
          return clamp(length(vec2(gx, gy)) * 2.0 * floorAtten, 0.0, 1.0);
        }

        vec3 kuwahara(vec2 uv, vec2 stepPx) {
          vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
          vec3 s0 = vec3(0.0), s1 = vec3(0.0), s2 = vec3(0.0), s3 = vec3(0.0);
          for (int j = -2; j <= 0; j++) {
            for (int i = -2; i <= 0; i++) {
              vec3 c = sampleScene(uv + vec2(float(i), float(j)) * stepPx);
              m0 += c; s0 += c * c;
            }
          }
          for (int j = -2; j <= 0; j++) {
            for (int i = 0; i <= 2; i++) {
              vec3 c = sampleScene(uv + vec2(float(i), float(j)) * stepPx);
              m1 += c; s1 += c * c;
            }
          }
          for (int j = 0; j <= 2; j++) {
            for (int i = 0; i <= 2; i++) {
              vec3 c = sampleScene(uv + vec2(float(i), float(j)) * stepPx);
              m2 += c; s2 += c * c;
            }
          }
          for (int j = 0; j <= 2; j++) {
            for (int i = -2; i <= 0; i++) {
              vec3 c = sampleScene(uv + vec2(float(i), float(j)) * stepPx);
              m3 += c; s3 += c * c;
            }
          }
          m0 /= 9.0; s0 = abs(s0 / 9.0 - m0 * m0);
          m1 /= 9.0; s1 = abs(s1 / 9.0 - m1 * m1);
          m2 /= 9.0; s2 = abs(s2 / 9.0 - m2 * m2);
          m3 /= 9.0; s3 = abs(s3 / 9.0 - m3 * m3);
          float v0 = s0.r + s0.g + s0.b;
          float v1 = s1.r + s1.g + s1.b;
          float v2 = s2.r + s2.g + s2.b;
          float v3 = s3.r + s3.g + s3.b;
          float minV = min(min(v0, v1), min(v2, v3));
          if (v0 <= minV + 1e-5) return m0;
          if (v1 <= minV + 1e-5) return m1;
          if (v2 <= minV + 1e-5) return m2;
          return m3;
        }

        vec3 lowPolyFacet(vec2 uv) {
          vec2 grid = vec2(52.0, 92.0);
          vec2 gUv = uv * grid;
          vec2 cell = floor(gUv);
          vec2 f = fract(gUv);
          bool upperTri = (f.x + f.y) > 1.0;
          vec2 vA = cell + (upperTri ? vec2(1.0, 1.0) : vec2(0.0, 0.0));
          vec2 vB = cell + vec2(1.0, 0.0);
          vec2 vC = cell + vec2(0.0, 1.0);
          vec2 centroidUv = ((vA + vB + vC) / 3.0) / grid;
          vec3 base = sampleScene(clamp(centroidUv, 0.002, 0.998));
          float facetShade = (hash(cell + (upperTri ? 17.0 : 3.0)) - 0.5) * 0.065;
          float triEdge = min(min(f.x, f.y), abs(f.x + f.y - 1.0));
          float wire = 1.0 - smoothstep(0.0, 0.045, triEdge);
          return base * (1.0 + facetShade) + wire * 0.028;
        }

        void main() {
          vec2 px = 1.0 / uResolution;
          vec2 uv = vUv;

          if (uMode == 7) {
            vec2 grid = vec2(144.0, 256.0);
            vec2 puv = (floor(uv * grid) + 0.5) / grid;
            vec3 c = sampleScene(puv);
            c = floor(c * 12.0 + 0.5) / 12.0;
            gl_FragColor = vec4(c, 1.0);
            return;
          }

          vec3 col = sampleScene(uv);
          float edge = sobelEdge(uv, px * 1.4);
          float distCenter = length((uv - 0.5) * vec2(1.0, 1.25));
          float vig = smoothstep(0.96, 0.26, distCenter);

          if (uMode == 0) {
            col = mix(col, col * col * (3.0 - 2.0 * col), 0.08);
            col *= mix(vec3(0.89, 0.85, 0.81), vec3(1.01, 1.0, 0.99), vig);
            float grain = (hash(uv * uResolution + fract(uTime)) - 0.5) * 0.010;
            col += grain;
          } else if (uMode == 1) {
            vec3 clay = kuwahara(uv, px * 2.2);
            float thumbprint = sin(uv.x * 165.0 + sin(uv.y * 95.0) * 1.8) * cos(uv.y * 210.0) * 0.014;
            clay = pow(clamp(clay + thumbprint, 0.0, 1.0), vec3(0.94));
            clay = mix(clay, floor(clay * 14.0 + 0.5) / 14.0, 0.35);
            col = mix(clay, clay * vec3(1.04, 0.99, 0.93), 0.55) * mix(0.84, 1.01, vig);
          } else if (uMode == 2) {
            col = lowPolyFacet(uv);
            col += smoothstep(0.32, 0.78, edge) * vec3(0.08, 0.11, 0.15);
          } else if (uMode == 3) {
            float lum = blurLuma(uv, px * 1.1);
            vec3 deepBlue = vec3(0.045, 0.145, 0.285);
            vec3 midBlue  = vec3(0.16, 0.41, 0.68);
            vec3 cyanLine = vec3(0.82, 0.94, 1.0);
            vec2 g = abs(fract(uv * vec2(18.0, 32.0)) - 0.5);
            float gridLine = 1.0 - smoothstep(0.0, 0.028, min(g.x, g.y));
            col = mix(deepBlue, midBlue, smoothstep(0.05, 0.92, lum));
            col = mix(col, cyanLine, clamp(smoothstep(0.20, 0.65, edge) * 0.95 + gridLine * 0.11, 0.0, 1.0));
          } else if (uMode == 4) {
            vec3 smoothC = kuwahara(uv, px * 1.6);
            float lum = luma(smoothC);
            float wash = smoothstep(0.05, 0.93, lum);
            wash = mix(wash, floor(wash * 9.0 + 0.5) / 9.0, 0.32);
            float paperFiber = (hash(uv * uResolution * 0.35) - 0.5) * 0.022;
            vec3 paper = vec3(0.95, 0.92, 0.86) + paperFiber;
            vec3 sumiInk = vec3(0.10, 0.09, 0.08);
            col = mix(sumiInk, paper, wash);
            float softEdge = sobelEdge(uv, px * 2.0);
            col = mix(col, sumiInk, smoothstep(0.38, 0.86, softEdge) * 0.58);
          } else if (uMode == 5) {
            vec3 smoothC = kuwahara(uv, px * 1.5);
            float woodGrain = sin(uv.x * 420.0 + sin(uv.y * 24.0) * 2.2) * 0.014;
            vec3 post = floor((smoothC + woodGrain) * 7.0 + 0.5) / 7.0;
            post = mix(post, post * vec3(1.04, 0.96, 0.86), 0.55);
            col = mix(post, vec3(0.10, 0.07, 0.05), smoothstep(0.34, 0.78, edge) * 0.78);
          } else if (uMode == 6) {
            vec3 cR = sampleScene(uv + vec2(2.2 * px.x, -1.5 * px.y));
            vec3 cB = sampleScene(uv - vec2(2.0 * px.x,  1.5 * px.y));
            vec3 riso = vec3(cR.r, col.g, cB.b);
            vec2 rotUv = mat2(0.866, -0.5, 0.5, 0.866) * (uv * uResolution * 0.22);
            float dotMask = 0.5 + 0.5 * sin(rotUv.x * 3.14159) * sin(rotUv.y * 3.14159);
            float lum = luma(riso);
            riso = mix(riso * 0.86, riso * 1.12, step(dotMask * 0.45, lum));
            col = mix(riso, vec3(0.11, 0.20, 0.34), smoothstep(0.28, 0.72, edge) * 0.65);
          } else if (uMode == 8) {
            vec3 smoothC = kuwahara(uv, px * 1.6);
            vec3 post = floor(smoothC * 8.0 + 0.5) / 8.0;
            float shadowEdge = sobelEdge(uv - vec2(2.8 * px.x, -2.8 * px.y), px * 1.5);
            float fiber = (hash(uv * uResolution * 0.5) - 0.5) * 0.025;
            col = (post + fiber) * (1.0 - shadowEdge * 0.40);
          } else if (uMode == 9) {
            float blurAmt = smoothstep(0.20, 0.46, abs(uv.y - 0.46));
            vec3 bCol = (
              sampleScene(uv + vec2( 3.2*px.x,  3.2*px.y)) +
              sampleScene(uv + vec2(-3.2*px.x,  3.2*px.y)) +
              sampleScene(uv + vec2( 3.2*px.x, -3.2*px.y)) +
              sampleScene(uv + vec2(-3.2*px.x, -3.2*px.y))
            ) * 0.25;
            col = mix(col, bCol, blurAmt * 0.82);
            col = mix(col, col * vec3(1.04, 1.02, 0.98), 0.35);
          }

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `
    };

    // === Hybrid WebGL 3D Engine State ===
    let glRenderer = null, glScene = null, glCamera = null;
    let composer = null, prevComposer = null, bloomPass = null, stylePass = null;
    let stageMeshes = [];
    let stageMats = [];
    let fxGroups = [];
    let sceneLights = {};
    let rigUniformsList = [];
    let builtStyleId = "";
    let currentStyleId = INITIAL_STYLE;

    let bokehTexCache = null, sunbeamTexCache = null, smokeTexCache = null;
    let noteTexCache = null, beamedNoteTexCache = null, zTexCache = null;
    let wingTexCache = null, bflyBodyTexCache = null, starTexCache = null, topSkyMaskTexCache = null;
    let fgLeafLeftTexCache = null, fgLeafRightTexCache = null, fgWarmOrbTexCache = null;

    function getSoftBokehTex() {
      if (bokehTexCache) return bokehTexCache;
      const c = document.createElement("canvas"); c.width = 64; c.height = 64;
      const ctx = c.getContext("2d");
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0.0, "rgba(255, 248, 220, 0.95)");
      g.addColorStop(0.35, "rgba(255, 225, 150, 0.45)");
      g.addColorStop(0.75, "rgba(255, 200, 110, 0.08)");
      g.addColorStop(1.0, "rgba(255, 200, 110, 0.0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
      bokehTexCache = new THREE.CanvasTexture(c);
      return bokehTexCache;
    }

    // Genuine pointed botanical pothos/ivy vine silhouettes (centered in canvas) for close-foreground DOF parallax!
    function getFgLeafTex(isRight) {
      if (!isRight && fgLeafLeftTexCache) return fgLeafLeftTexCache;
      if (isRight && fgLeafRightTexCache) return fgLeafRightTexCache;
      const c = document.createElement("canvas"); c.width = 256; c.height = 256;
      const ctx = c.getContext("2d");
      ctx.save();
      if (isRight) { ctx.translate(256, 0); ctx.scale(-1, 1); }
      ctx.filter = "blur(8px)";
      const drawPointedLeaf = (cx, cy, len, wid, rot, col) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(len * 0.28, -wid, len * 0.72, -wid * 0.65, len, 0);
        ctx.bezierCurveTo(len * 0.72, wid * 0.65, len * 0.28, wid, 0, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      ctx.strokeStyle = "rgba(42, 68, 32, 0.45)";
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(18, 220); ctx.quadraticCurveTo(68, 128, 124, 48); ctx.stroke();
      drawPointedLeaf(46, 178, 86, 36, -0.35, "rgba(38, 72, 34, 0.56)");
      drawPointedLeaf(76, 122, 92, 38,  0.18, "rgba(56, 96, 40, 0.48)");
      drawPointedLeaf(104, 72, 78, 32, -0.15, "rgba(88, 128, 48, 0.42)");
      ctx.restore();
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      if (isRight) fgLeafRightTexCache = tex; else fgLeafLeftTexCache = tex;
      return tex;
    }

    function getFgWarmOrbTex() {
      if (fgWarmOrbTexCache) return fgWarmOrbTexCache;
      const c = document.createElement("canvas"); c.width = 128; c.height = 128;
      const ctx = c.getContext("2d");
      const g = ctx.createRadialGradient(64, 64, 18, 64, 64, 60);
      g.addColorStop(0.0, "rgba(255, 224, 150, 0.14)");
      g.addColorStop(0.72, "rgba(255, 198, 110, 0.28)");
      g.addColorStop(0.92, "rgba(255, 180, 85, 0.12)");
      g.addColorStop(1.0, "rgba(255, 165, 70, 0.0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      fgWarmOrbTexCache = new THREE.CanvasTexture(c);
      return fgWarmOrbTexCache;
    }

    function getSoftSunbeamTex() {
      if (sunbeamTexCache) return sunbeamTexCache;
      const c = document.createElement("canvas"); c.width = 128; c.height = 256;
      const ctx = c.getContext("2d");
      const img = ctx.createImageData(128, 256);
      for (let y = 0; y < 256; y++) {
        const vy = y / 255;
        const fadeY = Math.sin(vy * Math.PI) * (1.0 - vy * 0.35);
        for (let x = 0; x < 128; x++) {
          const vx = (x / 127) * 2 - 1;
          const fadeX = Math.exp(-vx * vx * 4.2);
          const a = Math.round(clamp(fadeX * fadeY, 0, 1) * 255);
          const i4 = (y * 128 + x) * 4;
          img.data[i4] = 255; img.data[i4 + 1] = 228; img.data[i4 + 2] = 165; img.data[i4 + 3] = a;
        }
      }
      ctx.putImageData(img, 0, 0);
      sunbeamTexCache = new THREE.CanvasTexture(c);
      return sunbeamTexCache;
    }

    function getSoftSteamTex() {
      if (smokeTexCache) return smokeTexCache;
      const c = document.createElement("canvas"); c.width = 128; c.height = 128;
      const ctx = c.getContext("2d");
      const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
      g.addColorStop(0.0, "rgba(255, 252, 245, 0.42)");
      g.addColorStop(0.5, "rgba(255, 250, 240, 0.14)");
      g.addColorStop(1.0, "rgba(255, 250, 240, 0.0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      smokeTexCache = new THREE.CanvasTexture(c);
      return smokeTexCache;
    }

    // High-contrast Roasted-Espresso & Warm Amber Musical Notes with soft cream halo (reads crisply over sunlit café walls!)
    function getPainterlyNoteTex() {
      if (noteTexCache) return noteTexCache;
      const c = document.createElement("canvas"); c.width = 192; c.height = 192;
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.filter = "blur(1.0px)";
      ctx.shadowColor = "rgba(255, 250, 235, 0.90)";
      ctx.shadowBlur = 9;
      const grad = ctx.createLinearGradient(60, 40, 130, 150);
      grad.addColorStop(0, "#7c2d12");
      grad.addColorStop(0.55, "#b45309");
      grad.addColorStop(1, "#451a03");
      ctx.fillStyle = grad; ctx.strokeStyle = grad;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.save(); ctx.translate(78, 132); ctx.rotate(-0.35);
      ctx.beginPath(); ctx.ellipse(0, 0, 19, 13.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.lineWidth = 7.2;
      ctx.beginPath(); ctx.moveTo(93, 128); ctx.lineTo(93, 52); ctx.stroke();
      ctx.lineWidth = 6.2;
      ctx.beginPath(); ctx.moveTo(93, 52); ctx.bezierCurveTo(118, 60, 132, 76, 121, 98); ctx.stroke();
      ctx.restore();
      noteTexCache = new THREE.CanvasTexture(c);
      noteTexCache.colorSpace = THREE.SRGBColorSpace;
      return noteTexCache;
    }

    function getPainterlyBeamedNoteTex() {
      if (beamedNoteTexCache) return beamedNoteTexCache;
      const c = document.createElement("canvas"); c.width = 192; c.height = 192;
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.filter = "blur(1.0px)";
      ctx.shadowColor = "rgba(255, 250, 235, 0.90)";
      ctx.shadowBlur = 9;
      const grad = ctx.createLinearGradient(40, 40, 150, 150);
      grad.addColorStop(0, "#7c2d12");
      grad.addColorStop(0.55, "#b45309");
      grad.addColorStop(1, "#451a03");
      ctx.fillStyle = grad; ctx.strokeStyle = grad;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (const [nx, ny] of [[60, 136], [122, 122]]) {
        ctx.save(); ctx.translate(nx, ny); ctx.rotate(-0.34);
        ctx.beginPath(); ctx.ellipse(0, 0, 16.5, 11.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.lineWidth = 6.4;
      ctx.beginPath(); ctx.moveTo(74, 132); ctx.lineTo(74, 62); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(136, 118); ctx.lineTo(136, 48); ctx.stroke();
      ctx.lineWidth = 10.5;
      ctx.beginPath(); ctx.moveTo(74, 64); ctx.quadraticCurveTo(105, 54, 136, 50); ctx.stroke();
      ctx.restore();
      beamedNoteTexCache = new THREE.CanvasTexture(c);
      beamedNoteTexCache.colorSpace = THREE.SRGBColorSpace;
      return beamedNoteTexCache;
    }

    function getPainterlyZTex() {
      if (zTexCache) return zTexCache;
      const c = document.createElement("canvas"); c.width = 192; c.height = 192;
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.filter = "blur(1.1px)";
      ctx.shadowColor = "rgba(245, 158, 11, 0.42)";
      ctx.shadowBlur = 9;
      const grad = ctx.createLinearGradient(58, 56, 134, 136);
      grad.addColorStop(0, "#fffef7");
      grad.addColorStop(1, "#fde68a");
      ctx.fillStyle = grad; ctx.strokeStyle = grad;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.lineWidth = 8.5;
      ctx.beginPath(); ctx.moveTo(64, 70); ctx.lineTo(66, 62); ctx.quadraticCurveTo(96, 59, 128, 63); ctx.stroke();
      ctx.lineWidth = 11.5;
      ctx.beginPath(); ctx.moveTo(126, 64); ctx.quadraticCurveTo(96, 96, 66, 127); ctx.stroke();
      ctx.lineWidth = 8.5;
      ctx.beginPath(); ctx.moveTo(65, 127); ctx.quadraticCurveTo(96, 131, 128, 126); ctx.lineTo(130, 118); ctx.stroke();
      ctx.restore();
      zTexCache = new THREE.CanvasTexture(c);
      zTexCache.colorSpace = THREE.SRGBColorSpace;
      return zTexCache;
    }

    function getButterflyWingTex() {
      if (wingTexCache) return wingTexCache;
      const c = document.createElement("canvas"); c.width = 256; c.height = 256;
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.filter = "blur(2.6px)";
      ctx.shadowColor = "rgba(251, 191, 36, 0.35)";
      ctx.shadowBlur = 8;
      const g = ctx.createRadialGradient(36, 122, 8, 128, 128, 160);
      g.addColorStop(0.0, "rgba(255, 248, 205, 0.92)");
      g.addColorStop(0.50, "rgba(252, 202, 78, 0.86)");
      g.addColorStop(0.84, "rgba(234, 118, 65, 0.78)");
      g.addColorStop(1.0, "rgba(120, 52, 28, 0.65)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(10, 126);
      ctx.bezierCurveTo(42, 42, 190, 24, 222, 78);
      ctx.bezierCurveTo(234, 112, 170, 144, 10, 134);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(10, 132);
      ctx.bezierCurveTo(140, 138, 184, 184, 142, 218);
      ctx.bezierCurveTo(100, 238, 34, 196, 10, 138);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(92, 40, 14, 0.32)";
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(14, 128); ctx.quadraticCurveTo(108, 88, 188, 78); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(14, 134); ctx.quadraticCurveTo(92, 164, 132, 198); ctx.stroke();
      ctx.fillStyle = "rgba(255, 252, 235, 0.72)";
      ctx.beginPath(); ctx.arc(186, 76, 7.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(198, 96, 5.0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      wingTexCache = new THREE.CanvasTexture(c);
      wingTexCache.colorSpace = THREE.SRGBColorSpace;
      return wingTexCache;
    }

    function getButterflyBodyTex() {
      if (bflyBodyTexCache) return bflyBodyTexCache;
      const c = document.createElement("canvas"); c.width = 128; c.height = 256;
      const ctx = c.getContext("2d");
      ctx.save();
      ctx.filter = "blur(1.4px)";
      ctx.strokeStyle = "rgba(68, 34, 18, 0.85)";
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(62, 88); ctx.quadraticCurveTo(50, 52, 36, 40); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(66, 88); ctx.quadraticCurveTo(78, 52, 92, 40); ctx.stroke();
      ctx.fillStyle = "rgba(68, 34, 18, 0.90)";
      ctx.beginPath(); ctx.arc(36, 40, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(92, 40, 3.2, 0, Math.PI * 2); ctx.fill();
      const bg = ctx.createLinearGradient(56, 82, 72, 190);
      bg.addColorStop(0, "#5c2d16"); bg.addColorStop(0.5, "#3f1d0d"); bg.addColorStop(1, "#291208");
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.arc(64, 90, 8, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(64, 114, 9.5, 18, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(64, 156, 6.5, 28, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      bflyBodyTexCache = new THREE.CanvasTexture(c);
      bflyBodyTexCache.colorSpace = THREE.SRGBColorSpace;
      return bflyBodyTexCache;
    }

    function getTopSkyVignetteTex() {
      if (topSkyMaskTexCache) return topSkyMaskTexCache;
      const c = document.createElement("canvas"); c.width = 256; c.height = 128;
      const ctx = c.getContext("2d");
      const img = ctx.createImageData(256, 128);
      for (let y = 0; y < 128; y++) {
        const vy = y / 127;
        const fadeY = Math.pow(1.0 - vy, 1.65) * 0.92;
        for (let x = 0; x < 256; x++) {
          const ux = x / 255;
          const fadeX = clamp((ux - 0.22) / 0.14, 0, 1);
          const i4 = (y * 256 + x) * 4;
          img.data[i4] = 10; img.data[i4 + 1] = 22; img.data[i4 + 2] = 52;
          img.data[i4 + 3] = Math.round(fadeX * fadeY * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
      topSkyMaskTexCache = new THREE.CanvasTexture(c);
      topSkyMaskTexCache.colorSpace = THREE.SRGBColorSpace;
      return topSkyMaskTexCache;
    }

    function getCrossStarTex() {
      if (starTexCache) return starTexCache;
      const c = document.createElement("canvas"); c.width = 128; c.height = 128;
      const ctx = c.getContext("2d");
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 48);
      g.addColorStop(0.0, "rgba(255, 254, 240, 0.98)");
      g.addColorStop(0.11, "rgba(254, 240, 175, 0.48)");
      g.addColorStop(0.32, "rgba(254, 232, 150, 0.10)");
      g.addColorStop(1.0, "rgba(254, 232, 150, 0.0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = "rgba(255, 254, 240, 0.90)";
      ctx.beginPath();
      ctx.moveTo(64, 8); ctx.quadraticCurveTo(66, 62, 120, 64);
      ctx.quadraticCurveTo(66, 66, 64, 120);
      ctx.quadraticCurveTo(62, 66, 8, 64);
      ctx.quadraticCurveTo(62, 62, 64, 8);
      ctx.closePath(); ctx.fill();
      starTexCache = new THREE.CanvasTexture(c);
      return starTexCache;
    }

    // === GPU Live2D Soft-Bone Rig + Pixar Upper-Eyelid Blinks + Flowing Water Caustics + Candle Flicker + Sun Gobo ===
    function createRiggedStageMaterial(asset, rig, st, isCutout = false) {
      const tex = isCutout ? asset.fgTex : (asset.bgTex || asset.colorTex);
      const u = {
        uPlateTex: { value: tex },
        uTime: { value: 0 },
        uIsCutout: { value: isCutout ? 1.0 : 0.0 },
        uHead: { value: new THREE.Vector3(rig.head[0], rig.head[1], rig.head[2]) },
        uMaxHeadU: { value: rig.maxHeadU ?? 1.0 },
        uMaxBodyV: { value: rig.maxBodyV ?? 0.45 },
        uPaw:  { value: new THREE.Vector4(rig.paw[0], rig.paw[1], rig.paw[2], rig.paw[3]) },
        uPawR: { value: rig.paw[4] },
        uBody: { value: new THREE.Vector3(rig.body[0], rig.body[1], rig.body[2]) },
        uSway: { value: new THREE.Vector3(rig.sway[0], rig.sway[1], rig.sway[2]) },
        uSwayAmp: { value: rig.swayAmp ?? 0.025 },
        uFoliageOnly: { value: rig.foliageOnly ?? 0.0 },
        uHeadTilt: { value: 0 },
        uPawAngle: { value: 0 },
        uPawOrbit: { value: new THREE.Vector2(0, 0) },
        uBodyBounce: { value: new THREE.Vector3(0, 0, 0) },
        uBreath: { value: 0 },
        uEyeL: { value: new THREE.Vector4(...rig.eyeL) },
        uEyeR: { value: new THREE.Vector4(...rig.eyeR) },
        uCanBlink: { value: rig.canBlink ?? 0.0 },
        uBlink: { value: 0 },
        uFlowBox: { value: new THREE.Vector4(...rig.flowBox) },
        uRippleBox: { value: new THREE.Vector4(...rig.rippleBox) },
        uCandle: { value: new THREE.Vector3(...rig.candle) },
        uGoboStrength: { value: rig.goboStrength ?? 0.0 },
      };

      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color("#ffffff"),
        emissiveMap: tex,
        emissiveIntensity: 0.16,
        displacementMap: asset.depthTex,
        displacementScale: st.disp,
        displacementBias: -st.disp * 0.45,
        normalMap: asset.normalTex,
        normalScale: new THREE.Vector2(st.id === "clay-stopmotion" ? 0.55 : 0.20, st.id === "clay-stopmotion" ? 0.55 : 0.20),
        roughness: st.id === "storybook-3d" ? 0.72 : 0.82,
        metalness: 0.03,
        transparent: isCutout,
        depthWrite: !isCutout,
        depthTest: !isCutout,
        flatShading: st.id === "low-poly-3d" || st.id === "paper-craft",
      });

      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, u);
        shader.vertexShader = `
          uniform sampler2D uPlateTex;
          uniform float uTime;
          uniform float uIsCutout;
          uniform vec3 uHead;
          uniform float uMaxHeadU;
          uniform float uMaxBodyV;
          uniform vec4 uPaw;
          uniform float uPawR;
          uniform vec3 uBody;
          uniform vec3 uSway;
          uniform float uSwayAmp;
          uniform float uFoliageOnly;
          uniform float uHeadTilt;
          uniform float uPawAngle;
          uniform vec2 uPawOrbit;
          uniform vec3 uBodyBounce;
          uniform float uBreath;
          varying vec2 vPlateUv;
        ` + shader.vertexShader;

        shader.vertexShader = shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
          #include <begin_vertex>
          vec2 rUv = uv;
          vPlateUv = uv;
          float doorMask = smoothstep(uMaxHeadU, uMaxHeadU - 0.045, rUv.x);
          vec3 plateSample = texture2D(uPlateTex, rUv).rgb;

          if (uIsCutout > 0.5) {
            // === Articulated Character Puppet Rig (runs ONLY on foreground cutout layer, zero BG smearing!) ===
            // 1. Torso & Whole-Character Expressive Bounce / Lean / Deep Nap Breathing (pinned at resting base so paws stay grounded!)
            vec2 dBody = (rUv - uBody.xy) / vec2(uBody.z * 1.45, uBody.z * 1.15);
            float baseAnchor = smoothstep(0.16, 0.24, rUv.y);
            float wBody = exp(-0.5 * dot(dBody, dBody)) * doorMask * baseAnchor;
            transformed.x += wBody * uBodyBounce.x;
            transformed.y += wBody * (uBodyBounce.y + uBreath * 0.022);
            transformed.z += wBody * (uBodyBounce.z + uBreath * 0.030);

            // 2. Expressive Head Tilt, Nod & Subtle Forward Lean around neck pivot
            vec2 dHead = (rUv - uHead.xy) / vec2(uHead.z * 1.15, uHead.z * 0.78);
            float wHead = exp(-0.5 * dot(dHead, dHead)) * doorMask;
            vec2 dHeadExcl = (rUv - uHead.xy) / vec2(uHead.z * 1.15, uHead.z * 0.92);
            float headExcl = smoothstep(0.75, 1.25, dot(dHeadExcl, dHeadExcl));
            float hAng = uHeadTilt * wHead;
            vec2 hPivot = vec2((uHead.x - 0.5) * 3.38, (uHead.y - 0.065 - 0.5) * 6.00);
            vec2 hRel = transformed.xy - hPivot;
            transformed.x = hPivot.x + hRel.x * cos(hAng) - hRel.y * sin(hAng) + wHead * uBodyBounce.x * 0.65;
            transformed.y = hPivot.y + hRel.x * sin(hAng) + hRel.y * cos(hAng) + wHead * uBodyBounce.y * 0.85;
            float headActive = smoothstep(0.0005, 0.005, abs(uHeadTilt) + abs(uBodyBounce.z));
            transformed.z += wHead * headActive * (sin(uTime * 2.2) * 0.018 + uBodyBounce.z * 0.65);

            // 3. Cheerful Paw Wave / Excited Paw Lift — strictly excluded from face/head!
            vec2 dPaw = (rUv - uPaw.xy) / vec2(uPawR * 0.85, uPawR * 0.80);
            float wPaw = exp(-0.5 * dot(dPaw, dPaw)) * doorMask * headExcl;
            float pAng = uPawAngle * wPaw;
            vec2 pPivot = vec2((uPaw.z - 0.5) * 3.38, (uPaw.w - 0.5) * 6.00);
            vec2 pRel = transformed.xy - pPivot;
            transformed.x = pPivot.x + pRel.x * cos(pAng) - pRel.y * sin(pAng) + wPaw * uPawOrbit.x;
            transformed.y = pPivot.y + pRel.x * sin(pAng) + pRel.y * cos(pAng) + wPaw * uPawOrbit.y;
          } else {
            // === Rigid Background Layer: Foliage & Bougainvillea Breeze Sway ONLY ===
            vec2 dSway = (rUv - uSway.xy) / vec2(uSway.z, uSway.z * 0.7);
            float wSway = exp(-0.5 * dot(dSway, dSway));
            float isGreenLeaf = clamp((plateSample.g - plateSample.r * 0.95) * 6.0, 0.0, 1.0);
            float isMagentaBloom = clamp((plateSample.r - plateSample.g * 1.22) * 4.5, 0.0, 1.0) * smoothstep(0.14, 0.34, plateSample.b);
            if (uFoliageOnly > 1.5) {
              wSway *= clamp(isGreenLeaf + isMagentaBloom, 0.0, 1.0);
            } else if (uFoliageOnly > 0.5) {
              wSway *= isGreenLeaf;
            }
            transformed.x += wSway * sin(uTime * 2.2 + rUv.y * 5.5) * uSwayAmp;
          }
          `
        );

        shader.fragmentShader = `
          uniform sampler2D uPlateTex;
          uniform float uTime;
          uniform vec4 uEyeL;
          uniform vec4 uEyeR;
          uniform float uCanBlink;
          uniform float uBlink;
          uniform vec4 uFlowBox;
          uniform vec4 uRippleBox;
          uniform vec3 uCandle;
          uniform float uGoboStrength;
          varying vec2 vPlateUv;

          vec3 sampleWarmLidFur(vec2 eyeC, vec2 eyeR) {
            vec2 o1 = clamp(eyeC + vec2(-0.62 * eyeR.x,  1.42 * eyeR.y), 0.005, 0.995);
            vec2 o2 = clamp(eyeC + vec2( 0.00 * eyeR.x,  1.52 * eyeR.y), 0.005, 0.995);
            vec2 o3 = clamp(eyeC + vec2( 0.62 * eyeR.x,  1.42 * eyeR.y), 0.005, 0.995);
            vec2 o4 = clamp(eyeC + vec2(-1.14 * eyeR.x, -0.18 * eyeR.y), 0.005, 0.995);
            vec2 o5 = clamp(eyeC + vec2( 1.14 * eyeR.x, -0.18 * eyeR.y), 0.005, 0.995);
            vec3 c1 = texture2D(uPlateTex, o1).rgb;
            vec3 c2 = texture2D(uPlateTex, o2).rgb;
            vec3 c3 = texture2D(uPlateTex, o3).rgb;
            vec3 c4 = texture2D(uPlateTex, o4).rgb;
            vec3 c5 = texture2D(uPlateTex, o5).rgb;
            float w1 = 1.0, w2 = 1.0, w3 = 1.0, w4 = 0.7, w5 = 0.7;
            return (c1*w1 + c2*w2 + c3*w3 + c4*w4 + c5*w5) / (w1 + w2 + w3 + w4 + w5);
          }

          vec3 applyPixarEye(vec3 baseCol, vec2 uv, vec4 eyeBox, float blink, out float outCover) {
            outCover = 0.0;
            vec2 eyeC = eyeBox.xy;
            vec2 eyeR = eyeBox.zw;
            vec2 e = (uv - eyeC) / eyeR;
            float r2 = dot(e, e);
            if (r2 > 1.15) return baseCol;

            // Living corneal catchlight sparkle (keeps original Pixar eyes 100% crisp & artifact-free!)
            if (r2 < 0.75) {
              float lum = dot(baseCol, vec3(0.299, 0.587, 0.114));
              float glint = smoothstep(0.68, 0.94, lum) * (0.08 + 0.08 * sin(uTime * 3.6 + eyeC.x * 20.0));
              baseCol += vec3(1.0, 0.96, 0.88) * glint;
            }
            return baseCol;
          }
        ` + shader.fragmentShader;

        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <map_fragment>",
          `
          #include <map_fragment>
          vec2 pUv = vPlateUv;
          float vEyeLidCover = 0.0;

          // 1. Pixar Upper-Eyelid Blinks & Corneal Catchlights
          if (uCanBlink > 0.5) {
            float covL = 0.0, covR = 0.0;
            diffuseColor.rgb = applyPixarEye(diffuseColor.rgb, pUv, uEyeL, uBlink, covL);
            diffuseColor.rgb = applyPixarEye(diffuseColor.rgb, pUv, uEyeR, uBlink, covR);
            vEyeLidCover = max(covL, covR);
          }

          // 2. Flowing Laminar Pour-Over Water Stream Shimmer (Beat 03A & 03B)
          if (uFlowBox.y > uFlowBox.x) {
            float fxMask = smoothstep(uFlowBox.x, uFlowBox.x + 0.025, pUv.x) * smoothstep(uFlowBox.y, uFlowBox.y - 0.025, pUv.x);
            float fyMask = smoothstep(uFlowBox.z, uFlowBox.z + 0.03, pUv.y) * smoothstep(uFlowBox.w, uFlowBox.w - 0.03, pUv.y);
            float streamLum = smoothstep(0.38, 0.72, dot(diffuseColor.rgb, vec3(0.333)));
            float flowWave = 0.5 + 0.5 * sin(pUv.y * 135.0 + uTime * 22.0 + sin(pUv.x * 90.0) * 1.5);
            float dropSparkle = pow(0.5 + 0.5 * sin(pUv.y * 68.0 + uTime * 15.0), 4.0);
            diffuseColor.rgb += vec3(0.95, 0.98, 1.0) * fxMask * fyMask * streamLum * (flowWave * 0.14 + dropSparkle * 0.18);
          }

          // 3. Rippling Brewed Coffee Carafe / Latte / Glossy Bean Caustics
          if (uRippleBox.y > uRippleBox.x) {
            float rxMask = smoothstep(uRippleBox.x, uRippleBox.x + 0.05, pUv.x) * smoothstep(uRippleBox.y, uRippleBox.y - 0.05, pUv.x);
            float ryMask = smoothstep(uRippleBox.z, uRippleBox.z + 0.04, pUv.y) * smoothstep(uRippleBox.w, uRippleBox.w - 0.04, pUv.y);
            vec2 rCenter = vec2(0.5 * (uRippleBox.x + uRippleBox.y), 0.5 * (uRippleBox.z + uRippleBox.w));
            float distR = length((pUv - rCenter) * vec2(1.0, 2.2));
            float ripple = sin(distR * 85.0 - uTime * 6.5) * 0.5 + 0.5;
            diffuseColor.rgb += vec3(1.0, 0.78, 0.42) * rxMask * ryMask * ripple * 0.075;
          }

          // 4. Warm Flickering Candlelight / Vintage Lamp Pulse (Beat 04A, 05A, 05B)
          if (uCandle.z > 0.001) {
            float cDist = length((pUv - uCandle.xy) * vec2(1.0, 1.65)) / uCandle.z;
            float cGlow = exp(-0.5 * cDist * cDist);
            float flicker = 0.12 * sin(uTime * 13.0) + 0.08 * sin(uTime * 23.0 + 1.4);
            diffuseColor.rgb += vec3(1.0, 0.72, 0.28) * cGlow * (0.10 + flicker);
          }

          // 5. Swaying Sunlit Window / Alley Leaf-Canopy Gobo Shadows (Pixar Dappled Sunlight!)
          if (uGoboStrength > 0.001) {
            float g1 = sin(pUv.x * 14.0 + pUv.y * 9.0 + sin(uTime * 1.15) * 0.85);
            float g2 = cos(pUv.x * 9.0 - pUv.y * 13.0 + cos(uTime * 0.95) * 0.75);
            float dapple = smoothstep(-0.2, 0.75, g1 * g2) - 0.45;
            float sunZone = smoothstep(0.18, 0.65, dot(diffuseColor.rgb, vec3(0.333)));
            diffuseColor.rgb *= (1.0 + dapple * uGoboStrength * sunZone);
          }
          `
        );

        // Eliminate X-Ray catchlight ghosting through closed eyelids!
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <emissivemap_fragment>",
          "totalEmissiveRadiance *= diffuseColor.rgb;"
        );

        // Flatten open-eye Sobel normal bump smoothly when eyelid closes!
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <normal_fragment_maps>",
          `
          #include <normal_fragment_maps>
          normal = normalize(mix(normal, nonPerturbedNormal, vEyeLidCover));
          `
        );
      };

      return { mat, uniforms: u };
    }

    function buildHybridStages(st) {
      stageMeshes.forEach((m) => glScene.remove(m));
      fxGroups.forEach((g) => glScene.remove(g));
      stageMeshes = [];
      stageMats = [];
      fxGroups = [];
      rigUniformsList = [];

      const [segX, segY] = st.segs;
      // Slight 6% bleed so cinematic push-ins and crane pans never expose frame edges
      const planeGeo = new THREE.PlaneGeometry(3.38, 6.00, segX, segY);

      for (let i = 0; i < SHOT_RIGS.length; i++) {
        const asset = plateAssets[i];
        const rig = SHOT_RIGS[i];
        const grp = new THREE.Group();

        if (asset) {
          const { mat: bgMat, uniforms: bgU } = createRiggedStageMaterial(asset, rig, st, false);
          const bgMesh = new THREE.Mesh(planeGeo, bgMat);
          grp.add(bgMesh);
          stageMats[i] = bgMat;
          rigUniformsList[i] = [bgU];

          if (asset.fgTex) {
            const { mat: fgMat, uniforms: fgU } = createRiggedStageMaterial(asset, rig, st, true);
            const fgMesh = new THREE.Mesh(planeGeo, fgMat);
            fgMesh.position.z = 0.045;
            fgMesh.renderOrder = 2;
            grp.add(fgMesh);
            rigUniformsList[i].push(fgU);
          }
        } else {
          stageMats[i] = null;
        }
        glScene.add(grp);
        stageMeshes.push(grp);

        // === Painterly Soft-DOF 3D Volumetric, Hero FX & True Foreground Multiplane Layer per Shot ===
        const fx = new THREE.Group();
        const rng = createRNG(1000 + i * 77);
        const isNight = rig.beatIdx === 4;
        const bokehMat = new THREE.SpriteMaterial({
          map: getSoftBokehTex(), color: "#ffe8b0", transparent: true, opacity: isNight ? 0.18 : 0.24, blending: THREE.AdditiveBlending, depthWrite: false
        });
        const rayMat = new THREE.MeshBasicMaterial({
          map: getSoftSunbeamTex(), transparent: true, opacity: 0.085, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
        });

        // 1. Multiplane Sunlit Dust Motes
        const motes = [];
        const moteCount = isNight ? 6 : 9;
        for (let m = 0; m < moteCount; m++) {
          const sp = new THREE.Sprite(bokehMat);
          const sc = isNight ? (0.020 + rng() * 0.026) : (0.028 + rng() * 0.048);
          sp.scale.set(sc, sc, 1);
          const my = isNight ? (-1.05 + rng() * 1.10) : (0.15 + rng() * 1.95);
          sp.position.set((rng() - 0.5) * 2.4, my, 0.45 + rng() * 0.95);
          sp.userData = { bx: sp.position.x, by: my, phase: rng() * Math.PI * 2, speed: 0.45 + rng() * 0.70, isNight };
          fx.add(sp);
          motes.push(sp);
        }
        fx.userData.motes = motes;

        // 2. Out-of-Focus Close-Foreground Multiplane Botanical Vignette (placed cleanly inside z = +1.35 frustum!)
        if (rig.fgType === "garden-left") {
          const fgSp = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getFgLeafTex(false), transparent: true, opacity: 0.34, depthWrite: false
          }));
          fgSp.scale.set(0.68, 0.68, 1);
          fgSp.position.set(-0.78, -1.36, 1.35);
          fx.add(fgSp);
        } else if (rig.fgType === "pothos-right") {
          const fgSp = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getFgLeafTex(true), transparent: true, opacity: 0.32, depthWrite: false
          }));
          fgSp.scale.set(0.66, 0.66, 1);
          fgSp.position.set(0.76, 1.36, 1.35);
          fx.add(fgSp);
        } else if (rig.fgType === "warm-bokeh") {
          const orb = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getFgWarmOrbTex(), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false
          }));
          orb.scale.set(0.38, 0.38, 1);
          orb.position.set(-0.76, -1.28, 1.35);
          fx.add(orb);
        }

        // 3. Hero Per-Shot Volumetric & Storytelling FX
        if (i === 0 || i === 1) {
          const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 4.2), rayMat);
          beam.position.set(-0.55, 0.75, 0.35); beam.rotation.z = -0.36;
          fx.add(beam);

          const bfly = new THREE.Group();
          const wingMat = new THREE.MeshBasicMaterial({
            map: getButterflyWingTex(), color: i === 0 ? "#f5d796" : "#ffffff",
            transparent: true, opacity: i === 0 ? 0.80 : 0.88, side: THREE.DoubleSide, depthWrite: false
          });
          const bodyMat = new THREE.MeshBasicMaterial({
            map: getButterflyBodyTex(), transparent: true, opacity: 0.90, side: THREE.DoubleSide, depthWrite: false
          });
          const wSc = i === 0 ? 0.135 : 0.180;
          const wGeoR = new THREE.PlaneGeometry(wSc, wSc); wGeoR.translate(wSc * 0.465, 0, 0);
          const wR = new THREE.Mesh(wGeoR, wingMat);
          const wGeoL = new THREE.PlaneGeometry(wSc, wSc); wGeoL.scale(-1, 1, 1); wGeoL.translate(-wSc * 0.465, 0, 0);
          const wL = new THREE.Mesh(wGeoL, wingMat);
          const bodyMesh = new THREE.Mesh(new THREE.PlaneGeometry(wSc * 0.5, wSc), bodyMat);
          bodyMesh.position.set(0, 0.004, 0.006);
          bfly.add(wL, wR, bodyMesh);
          bfly.rotation.set(0.42, 0, -0.16);
          fx.add(bfly);
          if (i === 0) {
            const petals = [];
            const pC = document.createElement("canvas"); pC.width = 64; pC.height = 64;
            const pCtx = pC.getContext("2d");
            pCtx.filter = "blur(1.2px)";
            pCtx.fillStyle = "rgba(236, 72, 138, 0.85)";
            pCtx.beginPath();
            pCtx.ellipse(32, 32, 16, 10, 0.4, 0, Math.PI * 2);
            pCtx.fill();
            const petalTex = new THREE.CanvasTexture(pC);
            petalTex.colorSpace = THREE.SRGBColorSpace;
            for (let pt = 0; pt < 6; pt++) {
              const pMat = new THREE.SpriteMaterial({
                map: petalTex, transparent: true, opacity: 0.72, depthWrite: false
              });
              const pm = new THREE.Sprite(pMat);
              const sc = 0.048 + (pt % 3) * 0.016;
              pm.scale.set(sc, sc, 1);
              pm.userData = { bx: -0.45 + (pt % 3) * 0.34, by: 1.45 - pt * 0.18, phase: pt * 1.15, speed: 0.32 + (pt % 3) * 0.08 };
              fx.add(pm);
              petals.push(pm);
            }
            fx.userData.petals = petals;
          }

          fx.userData.bfly = { bfly, wL, wR, isWide: i === 0 };
        } else if (i === 2) {
          // Shot 02A: Macro Coffee Grinder — Window sunbeam + ultra-subtle warm fragrance shimmer above bean hopper ONLY (no dry smoke!)
          const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.8), rayMat);
          beam.position.set(0.82, 0.85, 0.35); beam.rotation.z = 0.40;
          fx.add(beam);
          const wisps = [];
          for (let w = 0; w < 3; w++) {
            const sMat = new THREE.SpriteMaterial({
              map: getSoftSteamTex(), color: "#ffe8c2", transparent: true, opacity: 0.038, depthWrite: false
            });
            const sw = new THREE.Sprite(sMat);
            sw.scale.set(0.32 + w * 0.05, 0.38 + w * 0.06, 1);
            fx.add(sw);
            wisps.push(sw);
          }
          fx.userData.wisps = wisps;
          fx.userData.wispCfg = { x: 0.12, y: 0.05, dx: 0.04, rise: 0.52, op: 0.038 };
        } else if (i === 3) {
          // Shot 02B: A-Ju Cranking Grinder — High-contrast Espresso-Gold ♪ & ♫ notes + subtle hopper fragrance
          const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.8), rayMat);
          beam.position.set(0.85, 0.75, 0.35); beam.rotation.z = 0.42;
          fx.add(beam);
          const notes = [];
          const noteScales = [0.24, 0.29, 0.22];
          for (let n = 0; n < 3; n++) {
            const nMat = new THREE.SpriteMaterial({
              map: n === 1 ? getPainterlyBeamedNoteTex() : getPainterlyNoteTex(),
              transparent: true, opacity: 0.88, depthWrite: false
            });
            const nm = new THREE.Sprite(nMat);
            nm.scale.set(noteScales[n], noteScales[n], 1);
            nm.userData = { baseScale: noteScales[n] };
            fx.add(nm);
            notes.push(nm);
          }
          const wisps = [];
          for (let w = 0; w < 3; w++) {
            const sMat = new THREE.SpriteMaterial({
              map: getSoftSteamTex(), color: "#fff2dc", transparent: true, opacity: 0.055, depthWrite: false
            });
            const sw = new THREE.Sprite(sMat);
            sw.scale.set(0.34 + w * 0.05, 0.42 + w * 0.06, 1);
            fx.add(sw);
            wisps.push(sw);
          }
          fx.userData.notes = notes;
          fx.userData.wisps = wisps;
          fx.userData.wispCfg = { x: 0.56, y: -0.10, dx: 0.04, rise: 0.52, op: 0.055 };
        } else if (i === 4 || i === 5) {
          // Shot 03A & 03B: Lush swirling pour-over coffee steam clouds!
          const wisps = [];
          for (let w = 0; w < 6; w++) {
            const sMat = new THREE.SpriteMaterial({
              map: getSoftSteamTex(), transparent: true, opacity: 0.16, depthWrite: false
            });
            const sw = new THREE.Sprite(sMat);
            sw.scale.set(0.54 + (w % 3) * 0.08, 0.64 + (w % 3) * 0.10, 1);
            fx.add(sw);
            wisps.push(sw);
          }
          fx.userData.wisps = wisps;
          fx.userData.wispCfg = i === 4
            ? { x: -0.02, y: 0.05, dx: 0.03, rise: 1.05, op: 0.17 }
            : { x: -0.34, y: -0.02, dx: 0.04, rise: 0.85, op: 0.18 };
        } else if (i === 6 || i === 7) {
          // Shot 04A & 04B: Diagonal Afternoon Sunbeams + Calligraphic Zzzs rising directly from A-Ju's sleeping head!
          const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 4.6), rayMat);
          beam.position.set(-0.42, 0.68, 0.36); beam.rotation.z = -0.46;
          fx.add(beam);

          const zzz = [];
          for (let z = 0; z < 3; z++) {
            const zMat = new THREE.SpriteMaterial({
              map: getPainterlyZTex(), color: i === 6 ? "#fef3c7" : "#ffffff",
              transparent: true, opacity: i === 6 ? 0.84 : 0.82, depthWrite: false
            });
            const zm = new THREE.Sprite(zMat);
            const sc = (i === 6 ? 0.12 : 0.19) + z * 0.038;
            zm.scale.set(sc, sc, 1);
            fx.add(zm);
            zzz.push(zm);
          }
          fx.userData.zzz = zzz;
          // 04A: starts right at A-Ju's forehead (-0.16, -1.04) and drifts UP-RIGHT (+0.15) into clean sunlit wall gap!
          // 04B: starts at (-0.22, -0.14) and drifts UP-RIGHT (+0.16) into recessed dark shelf bay left of white mug!
          fx.userData.zzzBase = i === 6 ? [-0.16, -1.04, 0.50, 0.15] : [-0.22, -0.14, 0.58, 0.16];
        } else if (i === 8 || i === 9) {
          // Shot 05A & 05B: Top-sky cleanup vignette (in 05B) + Delicate jewel-like twilight stars + Curved latte steam!
          if (i === 9) {
            const skyVig = new THREE.Mesh(
              new THREE.PlaneGeometry(3.60, 0.92),
              new THREE.MeshBasicMaterial({ map: getTopSkyVignetteTex(), transparent: true, depthWrite: false })
            );
            skyVig.position.set(0, 2.50, 0.18);
            fx.add(skyVig);
          }

          const wisps = [];
          for (let w = 0; w < 4; w++) {
            const sMat = new THREE.SpriteMaterial({
              map: getSoftSteamTex(), transparent: true, opacity: 0.12, depthWrite: false
            });
            const sw = new THREE.Sprite(sMat);
            sw.scale.set(0.42 + (w % 3) * 0.06, 0.50 + (w % 3) * 0.07, 1);
            fx.add(sw);
            wisps.push(sw);
          }
          fx.userData.wisps = wisps;
          // In 05A, curve steam gently up-right (dx = +0.52) along the painted latte steam arc, away from A-Ju's chin!
          fx.userData.wispCfg = i === 8
            ? { x: 0.06, y: -1.12, dx: 0.52, rise: 0.88, op: 0.085 }
            : { x: 0.44, y: -0.92, dx: 0.06, rise: 0.78, op: 0.15 };

          const stars = [];
          const starCoords = i === 8
            ? [[-0.02, 1.54, 0.030], [0.28, 1.46, 0.034], [0.86, 1.32, 0.032], [1.18, 1.48, 0.028]]
            : [[-0.56, 1.12, 0.034], [-0.24, 0.94, 0.028], [0.08, 1.24, 0.036], [0.36, 0.88, 0.030], [0.28, 1.42, 0.026], [1.22, 1.14, 0.032]];
          for (const [sx, sy, ssc] of starCoords) {
            const stMat = new THREE.SpriteMaterial({
              map: getCrossStarTex(), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false
            });
            const stM = new THREE.Sprite(stMat);
            stM.scale.set(ssc, ssc, 1);
            stM.position.set(sx, sy, 0.15);
            fx.add(stM);
            stars.push(stM);
          }
          fx.userData.stars = stars;
        }

        glScene.add(fx);
        fxGroups.push(fx);
      }
    }

    function ensureHybridEngine(st) {
      const glCanvas = document.getElementById("glCanvas");
      if (!glCanvas) return false;

      if (!glRenderer) {
        glRenderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
        glRenderer.setSize(STAGE_W, STAGE_H, false);
        glRenderer.outputColorSpace = THREE.SRGBColorSpace;
        glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
        glRenderer.toneMappingExposure = 0.94;

        glScene = new THREE.Scene();
        glCamera = new THREE.PerspectiveCamera(44, 9 / 16, 0.1, 50);

        const amb = new THREE.AmbientLight("#fffaf4", 1.14);
        const key = new THREE.DirectionalLight("#ffe4b5", 0.52);
        key.position.set(2.8, 4.2, 4.5);
        const pt = new THREE.PointLight("#ffb454", 0.72, 8.5);
        pt.position.set(0, 1.0, 1.8);
        glScene.add(amb, key, pt);
        sceneLights = { amb, key, pt };

        const renderPass = new RenderPass(glScene, glCamera);
        bloomPass = new UnrealBloomPass(new THREE.Vector2(STAGE_W, STAGE_H), 0.14, 0.55, 0.88);
        const outputPass = new OutputPass();

        // Offscreen composer for true ACES-tonemapped 2D inter-beat cross-dissolves (zero Z-fighting or scale pops!)
        prevComposer = new EffectComposer(glRenderer);
        prevComposer.renderToScreen = false;
        prevComposer.setSize(STAGE_W, STAGE_H);
        prevComposer.addPass(renderPass);
        prevComposer.addPass(bloomPass);
        prevComposer.addPass(outputPass);

        composer = new EffectComposer(glRenderer);
        composer.setSize(STAGE_W, STAGE_H);
        stylePass = new ShaderPass(HybridStyleShader);
        stylePass.uniforms.uResolution.value.set(STAGE_W, STAGE_H);
        composer.addPass(renderPass);
        composer.addPass(bloomPass);
        composer.addPass(outputPass);
        composer.addPass(stylePass);
      }

      if (builtStyleId !== st.id && plateAssets.length === SHOT_RIGS.length) {
        builtStyleId = st.id;
        glScene.background = new THREE.Color(st.bg);
        glCamera.fov = st.fov || 44;
        glCamera.updateProjectionMatrix();
        bloomPass.strength = st.bloom;
        bloomPass.threshold = st.thresh;
        stylePass.uniforms.uMode.value = st.mode;
        buildHybridStages(st);
      }
      return plateAssets.length === SHOT_RIGS.length;
    }

    function applyCameraAndLightForShot(shotIdx, shotU, animT, st) {
      const rig = SHOT_RIGS[shotIdx];
      const ds = st.camDistScale || 1.0;
      const easeU = 0.5 - 0.5 * Math.cos(clamp(shotU, 0, 1) * Math.PI);
      const cx = (rig.camStart[0] + (rig.camEnd[0] - rig.camStart[0]) * easeU + Math.sin(animT * 0.95) * 0.020) * ds;
      const cy = rig.camStart[1] + (rig.camEnd[1] - rig.camStart[1]) * easeU + Math.cos(animT * 1.25) * 0.016;
      const cz = (rig.camStart[2] + (rig.camEnd[2] - rig.camStart[2]) * easeU) * ds;
      glCamera.position.set(cx, cy, cz);
      glCamera.lookAt(cx * 0.15, cy * 0.15, 0);

      sceneLights.pt.color.set(rig.lightCol);
      sceneLights.pt.position.set(
        rig.lightPos[0] + Math.sin(animT * 1.6) * 0.20,
        rig.lightPos[1] + Math.cos(animT * 1.3) * 0.15,
        rig.lightPos[2]
      );
      sceneLights.pt.intensity = rig.beatIdx === 4 ? (0.95 + Math.sin(animT * 8.0) * 0.14) : 0.72;
    }

    function updateShotRigAndFx(shotIdx, localShotT, animT) {
      const rig = SHOT_RIGS[shotIdx];
      const ruList = rigUniformsList[shotIdx];
      if (ruList && ruList.length) {
        const isNap = rig.beatIdx === 3;
        const isGrind = rig.beatIdx === 1;
        const isWave = (shotIdx === 1 || shotIdx === 9);

        // Slow, natural breathing (gentle upper-torso/back expansion; steady during paw waves so face never wobbles!)
        const breath = isNap
          ? (0.5 + 0.5 * Math.sin(animT * 1.65)) * 0.85
          : (isWave ? 0.0 : Math.sin(animT * 2.1) * 0.55);

        // Natural, restrained head tilt / nod (zero head movement during paw waves or nap!)
        let headTilt = 0;
        if (isNap || isWave) {
          headTilt = 0;
        } else if (shotIdx === 5 || shotIdx === 8) {
          // Gentle warm curious / caring head tilt easing in cleanly
          headTilt = 0.036 * smoothstepJS(0.25, 1.35, localShotT) + Math.sin(animT * 1.4) * 0.008;
        } else if (shotIdx === 3) {
          // Subtle musical rhythm nod synced to 79 BPM guitar arpeggio
          headTilt = Math.sin(animT * 3.2) * 0.024;
        } else {
          headTilt = Math.sin(animT * 1.6 + shotIdx) * 0.026;
        }

        // Timed Disney/Pixar paw gesture: smooth anticipation -> 2 friendly waves -> warm hold!
        let pawAngle = 0;
        let pawOx = 0, pawOy = 0;
        if (isWave) {
          const waveEnv = smoothstepJS(0.25, 0.55, localShotT) * (1.0 - smoothstepJS(1.75, 2.20, localShotT));
          pawAngle = Math.sin((localShotT - 0.25) * 6.8) * 0.185 * waveEnv; // Clean ±10.5° wave, then settles!
        } else if (shotIdx === 5) {
          const aweEnv = smoothstepJS(0.20, 0.90, localShotT);
          pawOy = 0.018 * aweEnv + Math.sin(animT * 2.2) * 0.008; // Gentle excited pause/lift!
        }

        // Restrained grounded body motion (never lifts sleeping cat off rug or detaches grinder!)
        let bx = 0, by = 0, bz = 0;
        if (shotIdx === 0) {
          by = Math.sin(animT * 2.2) * 0.012;
        } else if (shotIdx === 3) {
          by = Math.sin(animT * 3.2) * 0.010; // Subtle musical shoulder groove
        } else if (shotIdx === 8) {
          bz = 0.035 * smoothstepJS(0.20, 1.50, localShotT); // Gentle warm lean forward with heart latte
        }

        for (const ru of ruList) {
          ru.uTime.value = animT;
          ru.uBreath.value = breath;
          ru.uHeadTilt.value = headTilt;
          ru.uPawAngle.value = pawAngle;
          ru.uPawOrbit.value.set(pawOx, pawOy);
          ru.uBodyBounce.value.set(bx, by, bz);
          ru.uBlink.value = rig.canBlink > 0.5 ? computeNaturalBlink(localShotT, shotIdx) : 0.0;
        }
      }

      const fx = fxGroups[shotIdx];
      if (!fx) return;

      fx.userData.motes.forEach((sp) => {
        const d = sp.userData;
        sp.position.x = d.bx + Math.sin(animT * d.speed + d.phase) * 0.11;
        if (d.isNight) {
          sp.position.y = -1.05 + ((d.by + 1.05 + animT * 0.06 * d.speed) % 1.15);
        } else {
          sp.position.y = 0.15 + ((d.by + animT * 0.09 * d.speed) % 1.95);
        }
      });

      if (fx.userData.notes) {
        const baseXs = [0.46, 0.65, 0.54];
        fx.userData.notes.forEach((nm, ni) => {
          const cycle = (animT * 0.30 + ni * 0.33) % 1.0;
          const pop = cycle < 0.18 ? (1 - Math.pow(1 - cycle / 0.18, 3)) * 1.08 : 1.0;
          const bs = nm.userData.baseScale || 0.25;
          nm.scale.set(bs * pop, bs * pop, 1);
          nm.position.y = -0.02 + cycle * 1.04;
          nm.position.x = baseXs[ni % 3] + Math.sin(animT * 2.3 + ni * 1.9) * 0.075;
          nm.position.z = 0.52;
          nm.material.rotation = Math.sin(animT * 2.5 + ni * 1.4) * 0.16;
          nm.material.opacity = Math.sin(cycle * Math.PI) * 0.88;
        });
      }

      if (fx.userData.petals) {
        fx.userData.petals.forEach((pm) => {
          const d = pm.userData;
          const cycle = (animT * d.speed * 0.45 + d.phase * 0.2) % 1.0;
          pm.position.y = 1.65 - cycle * 2.65;
          pm.position.x = d.bx + Math.sin(animT * 1.4 + d.phase) * 0.22 - cycle * 0.18;
          pm.position.z = 0.68;
          pm.material.rotation = animT * 1.6 + d.phase;
          pm.material.opacity = Math.sin(cycle * Math.PI) * 0.72;
        });
      }

      if (fx.userData.wisps && fx.userData.wispCfg) {
        const cfg = fx.userData.wispCfg;
        fx.userData.wisps.forEach((sw, wi) => {
          const cycle = (animT * 0.25 + wi * (1 / fx.userData.wisps.length)) % 1.0;
          sw.position.y = cfg.y + cycle * cfg.rise;
          sw.position.x = cfg.x + cycle * (cfg.dx || 0) + Math.sin(animT * 1.35 + wi * 1.7) * 0.055;
          sw.position.z = 0.46;
          sw.material.opacity = Math.sin(cycle * Math.PI) * cfg.op;
        });
      }

      if (fx.userData.bfly) {
        const { bfly, wL, wR, isWide } = fx.userData.bfly;
        if (isWide) {
          bfly.position.set(
            -0.30 + Math.sin(animT * 1.25) * 0.20,
             0.18 + Math.cos(animT * 1.75) * 0.13,
             0.56 + Math.sin(animT * 0.95) * 0.08
          );
        } else {
          bfly.position.set(
            -0.54 + Math.sin(animT * 1.30) * 0.18,
             0.26 + Math.cos(animT * 1.85) * 0.14,
             0.60 + Math.sin(animT * 0.95) * 0.09
          );
        }
        bfly.rotation.y = 0.18 + Math.cos(animT * 1.30) * 0.42;
        // Asymmetric butterfly wing beat with brief glide pauses
        const flap = (Math.sin(animT * 10.5) + 0.25 * Math.sin(animT * 21.0)) * 0.64;
        wL.rotation.y = flap;
        wR.rotation.y = -flap;
      }

      if (fx.userData.zzz && fx.userData.zzzBase) {
        const [bx, by, rise, driftX] = fx.userData.zzzBase;
        const baseTilts = [-0.24, 0.15, -0.18];
        fx.userData.zzz.forEach((zm, zi) => {
          const cycle = (animT * 0.23 + zi * 0.33) % 1.0;
          zm.position.y = by + cycle * rise;
          zm.position.x = bx + cycle * driftX + Math.sin(animT * 1.8 + zi) * 0.026;
          zm.position.z = 0.48;
          zm.material.rotation = baseTilts[zi % 3] + Math.sin(animT * 1.5 + zi) * 0.08;
          zm.material.opacity = Math.sin(cycle * Math.PI) * 0.78;
        });
      }

      if (fx.userData.stars) {
        fx.userData.stars.forEach((stM, si) => {
          stM.material.opacity = 0.45 + 0.50 * Math.abs(Math.sin(animT * 2.4 + si * 1.7));
        });
      }
    }

    // Crisp editorial cuts on intra-beat A->B pairs; true 0.36s 2D RenderTarget cross-dissolves across inter-beat transitions!
    function resolveShotTimeline(clampedT) {
      const bIdx = BEATS.findIndex((b) => clampedT >= b.start && clampedT < b.end);
      const beatIdx = bIdx === -1 ? BEATS.length - 1 : bIdx;
      const beat = BEATS[beatIdx];
      const beatDur = Math.max(0.6, beat.end - beat.start);
      const beatLocalT = Math.max(0, clampedT - beat.start);
      const splitRatio = 0.47;
      const splitTime = beatDur * splitRatio;
      const isSubB = beatLocalT >= splitTime;
      const shotIdx = beatIdx * 2 + (isSubB ? 1 : 0);
      const shotStart = isSubB ? (beat.start + splitTime) : beat.start;
      const shotDur = isSubB ? (beatDur - splitTime) : splitTime;
      const shotLocalT = Math.max(0, clampedT - shotStart);
      const shotU = clamp(shotLocalT / Math.max(0.3, shotDur), 0, 1);

      // Inter-beat cinema cross-dissolve ONLY when entering a new beat (shotIdx % 2 === 0 && shotIdx > 0)
      const dissolveDur = 0.36;
      let prevShotIdx = -1, prevShotLocalT = 0, prevShotU = 1.0, dissolveAlpha = 1.0;
      if (!isSubB && beatIdx > 0 && shotLocalT < dissolveDur) {
        prevShotIdx = shotIdx - 1;
        const prevBeat = BEATS[beatIdx - 1];
        const prevBeatDur = Math.max(0.6, prevBeat.end - prevBeat.start);
        const prevSubBDur = prevBeatDur * (1 - splitRatio);
        prevShotLocalT = prevSubBDur + shotLocalT;
        prevShotU = 1.0;
        dissolveAlpha = smoothstepJS(0, dissolveDur, shotLocalT);
      }

      return { beatIdx, beat, beatLocalT, shotIdx, shotLocalT, shotU, prevShotIdx, prevShotLocalT, prevShotU, dissolveAlpha };
    }

    window.renderAtTime = function(t) {
      window._lastT = t;
      const st = getStyleObj(currentStyleId);
      const clampedT = clamp(t, 0, TOTAL_DURATION);
      const animT = st.stepFps > 0 ? Math.floor(clampedT * st.stepFps) / st.stepFps : clampedT;
      const tl = resolveShotTimeline(clampedT);
      const rig = SHOT_RIGS[tl.shotIdx];

      if (ensureHybridEngine(st)) {
        // 1. If in inter-beat cross-dissolve, render outgoing shot cleanly (with its own camera, lights, FX, and ACES bloom!)
        if (tl.prevShotIdx >= 0 && tl.dissolveAlpha < 0.999) {
          for (let i = 0; i < stageMeshes.length; i++) {
            const active = (i === tl.prevShotIdx);
            stageMeshes[i].visible = active;
            fxGroups[i].visible = active;
          }
          updateShotRigAndFx(tl.prevShotIdx, tl.prevShotLocalT, animT);
          applyCameraAndLightForShot(tl.prevShotIdx, tl.prevShotU, animT, st);
          prevComposer.render();
          stylePass.uniforms.tPrev.value = prevComposer.readBuffer.texture;
          stylePass.uniforms.uDissolve.value = tl.dissolveAlpha;
        } else {
          stylePass.uniforms.uDissolve.value = 1.0;
        }

        // 2. Render current shot cleanly
        for (let i = 0; i < stageMeshes.length; i++) {
          const active = (i === tl.shotIdx);
          stageMeshes[i].visible = active;
          fxGroups[i].visible = active;
        }
        updateShotRigAndFx(tl.shotIdx, tl.shotLocalT, animT);
        applyCameraAndLightForShot(tl.shotIdx, tl.shotU, animT, st);
        stylePass.uniforms.uTime.value = animT;
        composer.render();
      }

      // === Cinema-Grade Editorial Title Lockup & Hugged Movie Subtitle HUD ===
      const hud = document.getElementById("hudCanvas");
      if (!hud) return;
      const ctx = hud.getContext("2d");
      ctx.clearRect(0, 0, hud.width, hud.height);

      const w = 540;
      const txtEnter = easeOutExpo(tl.beatLocalT / 0.50);
      const txtY = (1 - txtEnter) * 12;
      const useDarkPill = st.dark || rig.darkHud;
      const borderCol = useDarkPill ? "rgba(251, 191, 36, 0.30)" : "rgba(44, 30, 22, 0.16)";
      const inkCol = useDarkPill ? "#fdf8f0" : st.ink;
      const accCol = useDarkPill ? "#fbbf24" : st.accent;

      ctx.save();
      ctx.scale(HUD_SCALE, HUD_SCALE);
      ctx.globalAlpha = txtEnter;

      // 1. Compact Top-Left Editorial Chapter Pill
      ctx.font = '700 21px "PingFang TC", "Noto Sans TC", sans-serif';
      const titleW = ctx.measureText(tl.beat.title).width;
      ctx.font = '600 12.5px "PingFang TC", "Noto Sans TC", sans-serif';
      const subW = ctx.measureText(tl.beat.subtitle).width;
      const topPillW = Math.ceil(Math.max(titleW + 78, subW + 34, 214));

      ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
      ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
      ctx.fillStyle = useDarkPill ? "rgba(16, 13, 11, 0.76)" : "rgba(255, 250, 242, 0.86)";
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.roundRect(24, 38 + txtY, topPillW, 58, 14); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

      ctx.fillStyle = inkCol;
      ctx.font = '700 21px "PingFang TC", "Noto Sans TC", sans-serif';
      ctx.fillText(tl.beat.title, 38, 65 + txtY);
      ctx.fillStyle = accCol;
      ctx.font = '600 12px "PingFang TC", "Noto Sans TC", sans-serif';
      ctx.fillText(tl.beat.subtitle, 38, 84 + txtY);

      ctx.font = '600 10.5px "PingFang TC", "Noto Sans TC", sans-serif';
      ctx.fillStyle = inkCol; ctx.globalAlpha = txtEnter * 0.58; ctx.textAlign = "right";
      ctx.fillText(`${tl.beat.id}/05`, 24 + topPillW - 14, 63 + txtY);

      // 2. Lowered Cinema Subtitle Capsule (y = 852 clears coffee drawer in 02A, carafe in 03A, latte cup in 05A!)
      ctx.globalAlpha = txtEnter;
      ctx.font = '600 16px "PingFang TC", "Noto Sans TC", sans-serif';
      const capW = Math.min(w - 52, Math.ceil(ctx.measureText(tl.beat.caption).width + 42));
      const capX = (w - capW) * 0.5;

      ctx.shadowColor = "rgba(0, 0, 0, 0.34)";
      ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
      ctx.fillStyle = useDarkPill ? "rgba(16, 13, 11, 0.82)" : "rgba(255, 250, 242, 0.90)";
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.roundRect(capX, 852 + txtY, capW, 42, 21); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

      ctx.fillStyle = inkCol; ctx.textAlign = "center";
      ctx.fillText(tl.beat.caption, w * 0.5, 879 + txtY);
      ctx.restore();
    };

    // === Warm Studio-Reverb Acoustic Guitar + Rhodes Piano Café Score & Complete 5-Beat Foley ===
    function createWarmRoomReverb(ctx) {
      const len = Math.floor(ctx.sampleRate * 1.45);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        const rng = createRNG(900 + ch * 37);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const decay = Math.pow(1 - i / len, 2.6);
          const raw = (rng() * 2 - 1) * decay;
          lp = lp * 0.72 + raw * 0.28; // Warm wooden café acoustic damping
          d[i] = lp;
        }
      }
      const conv = ctx.createConvolver();
      conv.buffer = ir;
      return conv;
    }

    function scheduleWarmNote(ctx, dest, freq, startT, dur, peakGain, panVal = 0) {
      if (startT < 0) return;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc1.type = "triangle";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(freq, startT);
      osc2.frequency.setValueAtTime(freq * 2.0, startT);
      filt.type = "lowpass";
      filt.frequency.setValueAtTime(freq * 3.6, startT);
      filt.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 1.3), startT + dur);

      gain.gain.setValueAtTime(0.0001, startT);
      gain.gain.linearRampToValueAtTime(peakGain, startT + 0.022);
      gain.gain.exponentialRampToValueAtTime(0.0001, startT + dur);

      const g2 = ctx.createGain();
      g2.gain.value = 0.20;
      osc1.connect(filt);
      osc2.connect(g2); g2.connect(filt);
      if (ctx.createStereoPanner) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = panVal;
        filt.connect(gain); gain.connect(pan); pan.connect(dest);
      } else {
        filt.connect(gain); gain.connect(dest);
      }
      osc1.start(startT); osc1.stop(startT + dur + 0.05);
      osc2.start(startT); osc2.stop(startT + dur + 0.05);
    }

    function scheduleFullCafeScore(ctx, rawDest, offsetNow = 0, fromTime = 0) {
      const dryBus = ctx.createGain(); dryBus.gain.value = 0.82; dryBus.connect(rawDest);
      const wetSend = ctx.createGain(); wetSend.gain.value = 0.26;
      const rev = createWarmRoomReverb(ctx);
      wetSend.connect(rev); rev.connect(rawDest);

      const mixBus = ctx.createGain();
      mixBus.connect(dryBus);
      mixBus.connect(wetSend);

      const chords = [
        { bass: 87.31,  notes: [174.61, 220.00, 261.63, 329.63, 392.00] }, // Beat 01: Fmaj9
        { bass: 82.41,  notes: [164.81, 196.00, 246.94, 293.66, 392.00] }, // Beat 02: Em7
        { bass: 73.42,  notes: [146.83, 220.00, 261.63, 329.63, 440.00] }, // Beat 03: Dm9
        { bass: 116.54, notes: [174.61, 220.00, 261.63, 349.23, 440.00] }, // Beat 04: Bbmaj9
        { bass: 98.00,  notes: [196.00, 246.94, 293.66, 392.00, 523.25] }, // Beat 05: C13 -> Fmaj9
      ];

      const hRng = createRNG(2026);
      BEATS.forEach((b, bIdx) => {
        const ch = chords[bIdx % chords.length];
        const beatDur = b.end - b.start;

        // Warm sustained acoustic bass root on downbeats
        for (const bt of [b.start, b.start + beatDur * 0.47]) {
          if (bt + 1.8 >= fromTime && bt < TOTAL_DURATION) {
            const wBass = offsetNow + Math.max(0, bt - fromTime);
            scheduleWarmNote(ctx, mixBus, ch.bass, wBass, 2.3, 0.048, -0.08);
          }
        }

        // Humanized fingerstyle guitar + Rhodes arpeggio
        const step = 0.39;
        const pattern = [0, 2, 3, 4, 2, 3, 1, 4];
        let k = 0;
        for (let t = b.start; t < b.end - 0.15; t += step, k++) {
          if (t + 0.5 < fromTime) continue;
          const humanJitter = (hRng() - 0.5) * 0.022;
          const when = offsetNow + Math.max(0, t + humanJitter - fromTime);
          const nIdx = pattern[k % pattern.length] % ch.notes.length;
          const freq = ch.notes[nIdx];
          scheduleWarmNote(ctx, mixBus, freq, when, 1.48, k % 4 === 0 ? 0.052 : 0.034, (nIdx % 2 === 0 ? -0.24 : 0.24));
        }

        // Complete 5-Beat Storytelling Foley!
        if (bIdx === 0 && b.start + 0.4 >= fromTime) {
          // Beat 01: Brass café doorbell ting-ling!
          const w0 = offsetNow + Math.max(0, b.start + 0.18 - fromTime);
          scheduleWarmNote(ctx, mixBus, 1567.98, w0, 0.55, 0.026, 0.18);
          scheduleWarmNote(ctx, mixBus, 2093.00, w0 + 0.14, 0.78, 0.030, 0.22);
        } else if (bIdx === 2 && b.end > fromTime) {
          // Beat 03: Delicate resonant water droplet pings during pour-over!
          for (let d = 0.6; d < beatDur - 0.5; d += 0.95) {
            const td = b.start + d;
            if (td >= fromTime) {
              scheduleWarmNote(ctx, mixBus, 987.77 + (d * 130) % 260, offsetNow + (td - fromTime), 0.16, 0.012, -0.15);
            }
          }
        } else if (bIdx === 3 && b.end > fromTime) {
          // Beat 04: Soft rhythmic 27Hz sleeping cat purr + warm vinyl room tone!
          const fStart = Math.max(b.start, fromTime);
          const fDur = Math.max(0.1, b.end - fStart);
          const pOsc = ctx.createOscillator();
          const pGain = ctx.createGain();
          const pFilt = ctx.createBiquadFilter();
          pOsc.type = "sawtooth"; pOsc.frequency.value = 27.5;
          pFilt.type = "lowpass"; pFilt.frequency.value = 95;
          const when = offsetNow + Math.max(0, fStart - fromTime);
          pGain.gain.setValueAtTime(0.0001, when);
          for (let ps = 0; ps < fDur - 0.3; ps += 1.6) {
            pGain.gain.linearRampToValueAtTime(0.014, when + ps + 0.5);
            pGain.gain.linearRampToValueAtTime(0.003, when + ps + 1.4);
          }
          pGain.gain.linearRampToValueAtTime(0.0001, when + fDur);
          pOsc.connect(pFilt); pFilt.connect(pGain); pGain.connect(dryBus);
          pOsc.start(when); pOsc.stop(when + fDur + 0.05);
        } else if (bIdx === 4) {
          // Beat 05A: Delicate ceramic latte cup-on-saucer clink + Finale rolled warm chord!
          if (b.start + 0.55 >= fromTime) {
            const wc = offsetNow + Math.max(0, b.start + 0.42 - fromTime);
            scheduleWarmNote(ctx, mixBus, 2489.0, wc, 0.09, 0.016, 0.05);
            scheduleWarmNote(ctx, mixBus, 1864.7, wc + 0.03, 0.12, 0.012, 0.08);
          }
          if (b.end - 1.2 >= fromTime) {
            const wf = offsetNow + Math.max(0, b.end - 1.55 - fromTime);
            [174.61, 261.63, 329.63, 392.00, 523.25, 659.25].forEach((f, fi) => {
              scheduleWarmNote(ctx, mixBus, f, wf + fi * 0.055, 1.50, 0.028, (fi - 2.5) * 0.10);
            });
          }
        }

        // Gentle noise-shaped foley for Grinder (Beat 02) & Pour-Over Water (Beat 03)
        if ((bIdx === 1 || bIdx === 2) && b.end > fromTime) {
          const fStart = Math.max(b.start, fromTime);
          const fDur = Math.max(0.1, b.end - fStart);
          const nSamples = Math.ceil(fDur * ctx.sampleRate);
          const nBuf = ctx.createBuffer(1, nSamples, ctx.sampleRate);
          const data = nBuf.getChannelData(0);
          const rng = createRNG(500 + bIdx);
          for (let s = 0; s < nSamples; s++) {
            const sec = s / ctx.sampleRate;
            const env = bIdx === 1
              ? (0.30 + 0.70 * Math.pow(0.5 + 0.5 * Math.sin(sec * 8.4), 2))
              : (0.65 + 0.35 * Math.sin(sec * 5.2));
            data[s] = (rng() * 2 - 1) * env;
          }
          const src = ctx.createBufferSource();
          src.buffer = nBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.value = bIdx === 1 ? 460 : 980;
          bp.Q.value = bIdx === 1 ? 1.9 : 2.8;
          const ng = ctx.createGain();
          const when = offsetNow + Math.max(0, fStart - fromTime);
          ng.gain.setValueAtTime(0.0001, when);
          ng.gain.linearRampToValueAtTime(bIdx === 1 ? 0.013 : 0.009, when + 0.2);
          ng.gain.setValueAtTime(bIdx === 1 ? 0.013 : 0.009, Math.max(when + 0.2, when + fDur - 0.25));
          ng.gain.linearRampToValueAtTime(0.0001, when + fDur);
          src.connect(bp); bp.connect(ng); ng.connect(mixBus);
          src.start(when); src.stop(when + fDur + 0.02);
        }
      });
    }

    window.exportSfxWav = async function() {
      const sr = 44100;
      const len = Math.ceil(TOTAL_DURATION * sr);
      const offline = new OfflineAudioContext(2, len, sr);
      scheduleFullCafeScore(offline, offline.destination, 0, 0);
      const buf = await offline.startRendering();
      const ch0 = buf.getChannelData(0), ch1 = buf.getChannelData(1);
      const wav = new ArrayBuffer(44 + len * 4), view = new DataView(wav);
      const wr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
      wr(0, "RIFF"); view.setUint32(4, 36 + len * 4, true); wr(8, "WAVE"); wr(12, "fmt ");
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
      view.setUint32(24, sr, true); view.setUint32(28, sr * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
      wr(36, "data"); view.setUint32(40, len * 4, true);
      let off = 44;
      for (let i = 0; i < len; i++) {
        view.setInt16(off, clamp(ch0[i], -1, 1) * 32767, true);
        view.setInt16(off + 2, clamp(ch1[i], -1, 1) * 32767, true);
        off += 4;
      }
      const bytes = new Uint8Array(wav);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(bin);
    };

    // === React 18 Interactive Preview Player ===
    const h = React.createElement;
    function PlayerApp() {
      const [playing, setPlaying] = React.useState(false);
      const [curTime, setCurTime] = React.useState(INITIAL_T);
      const [styleId, setStyleId] = React.useState(INITIAL_STYLE);
      const [query, setQuery] = React.useState("");
      const [muted, setMuted] = React.useState(false);
      const [safeZone, setSafeZone] = React.useState(false);
      const audioRef = React.useRef({ ctx: null, master: null });

      const stopLiveScore = React.useCallback(() => {
        if (audioRef.current.ctx) {
          try { audioRef.current.ctx.close(); } catch {}
          audioRef.current = { ctx: null, master: null };
        }
      }, []);

      const startLiveScore = React.useCallback((fromT) => {
        stopLiveScore();
        if (muted) return;
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const master = ctx.createGain();
          master.gain.value = 0.85;
          master.connect(ctx.destination);
          if (ctx.state === "suspended") ctx.resume();
          scheduleFullCafeScore(ctx, master, ctx.currentTime + 0.04, fromT);
          audioRef.current = { ctx, master };
        } catch {}
      }, [muted, stopLiveScore]);

      React.useEffect(() => {
        currentStyleId = styleId;
        window.renderAtTime(curTime);
      }, [curTime, styleId]);

      React.useEffect(() => {
        if (!playing) {
          stopLiveScore();
          return;
        }
        startLiveScore(curTime);
        let raf = 0, last = performance.now();
        const tick = (now) => {
          const dt = (now - last) / 1000;
          last = now;
          setCurTime((prev) => {
            if (prev + dt >= TOTAL_DURATION) {
              startLiveScore(0);
              return 0;
            }
            return prev + dt;
          });
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => {
          cancelAnimationFrame(raf);
          stopLiveScore();
        };
      }, [playing, muted]);

      React.useEffect(() => {
        const onKey = (e) => {
          if (e.target && e.target.tagName === "INPUT") return;
          if (e.code === "Space") { e.preventDefault(); setPlaying((p) => !p); }
          else if (e.key === "m" || e.key === "M") setMuted((m) => !m);
          else if (e.key === "s" || e.key === "S") setSafeZone((s) => !s);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
      }, []);

      if (IS_RENDER) {
        return h("div", { className: "canvas-wrap" },
          h("canvas", { id: "glCanvas", width: STAGE_W, height: STAGE_H }),
          h("canvas", { id: "hudCanvas", width: HUD_W, height: HUD_H })
        );
      }

      const activeBeatIdx = BEATS.findIndex((b) => curTime >= b.start && curTime < b.end);
      const filtered = STYLES.filter((s) => !query.trim() || s.name.includes(query) || s.id.includes(query.toLowerCase()) || s.cat.includes(query));

      return h(
        "div",
        { className: "player-shell" },
        h(
          "div",
          { className: "stage-panel" },
          h(
            "div",
            { className: "canvas-wrap" },
            h("canvas", { id: "glCanvas", width: STAGE_W, height: STAGE_H }),
            h("canvas", { id: "hudCanvas", width: HUD_W, height: HUD_H }),
            safeZone ? h("div", { className: "safe-zone-overlay" }) : null
          ),
          h(
            "div",
            { className: "controls" },
            h(
              "div",
              { className: "ctrl-row" },
              h("button", { className: playing ? "active" : "", onClick: () => setPlaying((p) => !p) }, playing ? "暫停 Pause" : "播放 Play"),
              h("input", {
                type: "range", min: 0, max: TOTAL_DURATION, step: 0.01, value: curTime,
                onChange: (e) => { setPlaying(false); setCurTime(Number(e.target.value)); },
              }),
              h("span", { className: "timecode" }, `${curTime.toFixed(1)}s / ${TOTAL_DURATION.toFixed(1)}s`)
            ),
            h(
              "div",
              { className: "ctrl-row" },
              h(
                "div",
                { className: "beat-pills" },
                BEATS.map((b, i) =>
                  h("button", {
                    key: b.id, className: `beat-pill ${i === activeBeatIdx ? "active" : ""}`,
                    onClick: () => { setPlaying(false); setCurTime(b.start + 0.55); },
                  }, b.id)
                )
              ),
              h("button", { className: !muted ? "active" : "", onClick: () => setMuted((m) => !m) }, muted ? "靜音 M" : "配樂 M"),
              h("button", { className: safeZone ? "active" : "", onClick: () => setSafeZone((s) => !s) }, "安全區 S")
            ),
            h("div", { className: "shortcuts" }, "10 鏡電影剪輯 · Space 播放/暫停 · M 吉他配樂/環境音 · S 安全區框")
          )
        ),
        h(
          "aside",
          { className: "sidebar" },
          h("div", { className: "sidebar-head" }, h("span", null, "Hybrid 3D 畫風選單"), h("span", null, `${STYLES.length} 種`)),
          h("input", {
            type: "text", className: "search-box", placeholder: "搜尋畫風（如：迪士尼、黏土、木刻、藍曬）...",
            value: query, onChange: (e) => setQuery(e.target.value),
          }),
          h(
            "div",
            { className: "style-list" },
            filtered.map((s) =>
              h(
                "button",
                { key: s.id, className: `style-card ${s.id === styleId ? "active" : ""}`, onClick: () => setStyleId(s.id) },
                h(
                  "div",
                  { className: "swatch-row" },
                  h("span", { className: "swatch", style: { background: s.bg } }),
                  h("span", { className: "swatch", style: { background: s.ink } }),
                  h("span", { className: "swatch", style: { background: s.accent } }),
                  h("span", { className: "swatch", style: { background: s.accent2 } })
                ),
                h("div", { className: "style-name" }, s.name),
                h("div", { className: "style-cat" }, `${s.cat} · ${s.shading}`)
              )
            )
          )
        )
      );
    }

    window.setStyle = (id) => { currentStyleId = id; window.renderAtTime(window._lastT ?? INITIAL_T); };
    window.setBeat = (idx) => { const b = BEATS[clamp(idx, 0, BEATS.length - 1)]; window._lastT = b.start + 0.65; window.renderAtTime(window._lastT); };
    window.setShot = (shotIdx) => {
      const s = clamp(shotIdx, 0, SHOT_RIGS.length - 1);
      const b = BEATS[Math.floor(s / 2)];
      const isB = (s % 2) === 1;
      const split = b.start + (b.end - b.start) * 0.47;
      window._lastT = (isB ? split : b.start) + 0.65;
      window.renderAtTime(window._lastT);
    };

    ReactDOM.createRoot(document.getElementById("root")).render(h(PlayerApp));
    ensurePlateAssetsLoaded().then(() => {
      window.__hybridReady = true;
      window.renderAtTime(window._lastT ?? INITIAL_T);
    });
  </script>
</body>
</html>

EOF

# 2. Dynamic CLI & NODE_PATH resolution
SHOTFLOW_CLI=$(find "$HOME" -maxdepth 4 -path "*/shotflow/bin/shotflow.mjs" 2>/dev/null | head -n1 || true)
SHOTFLOW_REPO=$([ -n "$SHOTFLOW_CLI" ] && dirname "$(dirname "$SHOTFLOW_CLI")" || true)
export NODE_PATH="$(pwd)/node_modules:${SHOTFLOW_REPO:+$SHOTFLOW_REPO/node_modules:}$(npm root -g):${NODE_PATH:-}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Development/.playwright-browsers}"

if ! node -e 'require("playwright-core")' 2>/dev/null && ! node -e 'require("playwright")' 2>/dev/null; then
  npm install --no-save playwright && npx playwright install chromium
fi

# 3. Resilient TTS wrapper (edge-tts zh-TW-HsiaoChenNeural -> retry -> macOS say fallback)
EDGE_TTS="${HOME}/.shotflow-venv/bin/edge-tts"
if [ ! -x "$EDGE_TTS" ]; then
  EDGE_TTS="$(command -v edge-tts || true)"
fi

tts_gen() {
  local text="$1"
  local out_mp3="$2"
  if [ -x "$EDGE_TTS" ]; then
    "$EDGE_TTS" --voice "zh-TW-HsiaoChenNeural" --rate="-10%" --pitch="-2Hz" --text "$text" --write-media "$out_mp3" 2>/dev/null && return 0
    sleep 1
    "$EDGE_TTS" --voice "zh-TW-HsiaoJyunNeural" --rate="-8%" --pitch="-1Hz" --text "$text" --write-media "$out_mp3" 2>/dev/null && return 0
  fi
  local tmp_aiff="${out_mp3%.mp3}.aiff"
  say -v Meijia -r 165 -o "$tmp_aiff" "$text" 2>/dev/null || say -r 165 -o "$tmp_aiff" "$text"
  ffmpeg -y -i "$tmp_aiff" -ar 44100 -ac 1 -b:a 192k "$out_mp3" -loglevel error
  rm -f "$tmp_aiff"
}

echo "[1/5] Generating Traditional Chinese (Taiwan) voiceover..."
tts_gen "華燈初上的巷口，風裡飄著熟悉的香氣。" "audio/a01.mp3"
tts_gen "老陶鍋慢火細燉，把時間都熬進滷汁裡。" "audio/a02.mp3"
tts_gen "一匙熱騰騰的滷肉，蓋住一整天的疲憊。" "audio/a03.mp3"
tts_gen "不用太多言語，這一口就是回家的溫度。" "audio/a04.mp3"
tts_gen "夜色再晚，總有一碗熱飯為你亮著燈。" "audio/a05.mp3"

# 4. Zero-overlap ffprobe audio-first duration sync & index.html timeline patching
echo "[2/5] Measuring TTS durations & patching index.html timeline..."
SYNC_JSON=$(node -e '
const { execSync } = require("child_process");
const fs = require("fs");
let html = fs.readFileSync("index.html", "utf8");
let cursor = 0;
const delays = [];
const ranges = [];
for (let i = 1; i <= 5; i++) {
  const durStr = execSync(`ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 audio/a0${i}.mp3`).toString().trim();
  const dur = parseFloat(durStr) || 3.8;
  const start = Number(cursor.toFixed(3));
  const delayMs = Math.round((cursor + 0.25) * 1000);
  const end = Number((cursor + 0.25 + dur + 0.75).toFixed(3));
  delays.push(delayMs);
  ranges.push({ start, end });
  cursor = end;
}
const total = Number(cursor.toFixed(3));
html = html.replace(/let TOTAL_DURATION = [0-9.]+;/, `let TOTAL_DURATION = ${total};`);
ranges.forEach((r, idx) => {
  const re = new RegExp(`(id: "0${idx + 1}"[\\s\\S]*?start:\\s*)[0-9.]+(\\s*,\\s*end:\\s*)[0-9.]+`);
  html = html.replace(re, `$1${r.start}$2${r.end}`);
});
fs.writeFileSync("index.html", html);
console.log(JSON.stringify({ total, delays, ranges }));
')

TOTAL_DURATION=$(node -e "console.log(JSON.parse(process.argv[1]).total)" "$SYNC_JSON")
D1=$(node -e "console.log(JSON.parse(process.argv[1]).delays[0])" "$SYNC_JSON")
D2=$(node -e "console.log(JSON.parse(process.argv[1]).delays[1])" "$SYNC_JSON")
D3=$(node -e "console.log(JSON.parse(process.argv[1]).delays[2])" "$SYNC_JSON")
D4=$(node -e "console.log(JSON.parse(process.argv[1]).delays[3])" "$SYNC_JSON")
D5=$(node -e "console.log(JSON.parse(process.argv[1]).delays[4])" "$SYNC_JSON")
echo "Synced TOTAL_DURATION=${TOTAL_DURATION}s | adelay=${D1},${D2},${D3},${D4},${D5}"

# 5. Deterministic 30fps Playwright frame capture + OfflineAudioContext SFX export
echo "[3/5] Rendering 1080x1920 frames & procedural SFX..."
node -e '
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-webgl"] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  await page.goto("file://" + path.resolve("index.html") + "?render=1", { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__hybridReady === true, { timeout: 15000 });

  const wavB64 = await page.evaluate(() => window.exportSfxWav());
  fs.writeFileSync("audio/sfx_master.wav", Buffer.from(wavB64, "base64"));

  const total = parseFloat(process.argv[1]);
  const fps = 30;
  const totalFrames = Math.ceil(total * fps);
  for (let f = 0; f < totalFrames; f++) {
    const t = f / fps;
    await page.evaluate((tt) => window.renderAtTime(tt), t);
    await page.screenshot({ path: `frames/f_${String(f).padStart(5, "0")}.jpg`, type: "jpeg", quality: 92 });
  }
  await browser.close();
})();
' "$TOTAL_DURATION"

# 6. Mux video + voiceover + SFX with -14 LUFS loudness normalization
echo "[4/5] Muxing MP4 & normalizing audio (-14 LUFS)..."
ffmpeg -y -framerate 30 -i frames/f_%05d.jpg   -i audio/a01.mp3 -i audio/a02.mp3 -i audio/a03.mp3 -i audio/a04.mp3 -i audio/a05.mp3   -i audio/sfx_master.wav   -filter_complex "
    [1:a]adelay=${D1}|${D1}[v1];
    [2:a]adelay=${D2}|${D2}[v2];
    [3:a]adelay=${D3}|${D3}[v3];
    [4:a]adelay=${D4}|${D4}[v4];
    [5:a]adelay=${D5}|${D5}[v5];
    [6:a]volume=0.85[sfx];
    [v1][v2][v3][v4][v5][sfx]amix=inputs=6:normalize=0,apad=whole_dur=${TOTAL_DURATION},loudnorm=I=-14:TP=-1.5:LRA=11[aout]
  "   -map 0:v -map "[aout]" -c:v libx264 -pix_fmt yuv420p -crf 17 -preset medium -c:a aac -b:a 192k -shortest out/final.mp4 -loglevel error

echo "[5/5] Running ShotFlow QC..."
if [ -n "$SHOTFLOW_CLI" ]; then
  node "$SHOTFLOW_CLI" check out/final.mp4 --json --contact-sheet out/sheet.jpg || true
fi
echo "Done -> $SCRIPT_DIR/out/final.mp4"
