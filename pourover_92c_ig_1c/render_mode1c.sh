#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
mkdir -p audio frames out review

cat << 'EOF' > index.html
<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>為什麼 92°C 手沖咖啡更甘甜 — Mode 1C 互動預覽</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%;
      background: #1a1613; color: #f4ece1;
      font-family: "Noto Sans TC", "PingFang TC", system-ui, sans-serif;
      overflow: hidden;
    }
    body.render-mode { background: #000; }
    #root { width: 100%; height: 100%; }
    .app-shell { display: flex; width: 100%; height: 100%; align-items: stretch; justify-content: center; }
    .stage-col {
      flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
      padding: 16px 20px; min-width: 0; gap: 12px;
    }
    .canvas-wrap {
      position: relative;
      height: calc(100vh - 135px); max-height: 860px;
      aspect-ratio: 4 / 5;
      border-radius: 16px; overflow: hidden;
      box-shadow: 0 24px 70px rgba(0,0,0,0.65), 0 0 0 1px rgba(255,244,228,0.12);
      background: #f5efe4;
    }
    body.render-mode .stage-col { padding: 0; }
    body.render-mode .canvas-wrap { width: 1080px; height: 1350px; max-height: none; border-radius: 0; box-shadow: none; }
    canvas#stage { width: 100%; height: 100%; display: block; }
    .player-bar {
      width: 100%; max-width: 580px;
      background: rgba(34, 28, 24, 0.92); border: 1px solid rgba(255, 244, 228, 0.14);
      border-radius: 14px; padding: 10px 14px; display: flex; flex-direction: column; gap: 8px;
    }
    .row { display: flex; align-items: center; gap: 10px; }
    .btn {
      background: #d9884e; color: #1a1410; border: none; border-radius: 8px;
      padding: 6px 12px; font-weight: 700; font-size: 13px; cursor: pointer;
    }
    .btn-ghost {
      background: rgba(255, 244, 228, 0.08); color: #f4ece1;
      border: 1px solid rgba(255, 244, 228, 0.14); padding: 5px 10px; font-weight: 600;
    }
    .btn-ghost.active { background: rgba(217, 136, 78, 0.24); border-color: #d9884e; color: #ffdcb6; }
    .scrub { flex: 1; accent-color: #d9884e; cursor: pointer; }
    .timecode { font-variant-numeric: tabular-nums; font-size: 12px; color: #cbbba8; min-width: 96px; text-align: right; }
    .beat-pills { display: flex; gap: 6px; flex: 1; }
    .pill {
      flex: 1; background: rgba(255, 244, 228, 0.06); border: 1px solid rgba(255, 244, 228, 0.12);
      color: #cbbba8; border-radius: 999px; padding: 4px 8px; font-size: 11px; cursor: pointer;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .pill.active { background: #d9884e; color: #1d1510; border-color: #d9884e; font-weight: 700; }
    .sidebar {
      width: 285px; background: rgba(28, 23, 19, 0.96);
      border-left: 1px solid rgba(255, 244, 228, 0.1);
      padding: 18px 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto;
    }
    .sidebar h2 { font-size: 14px; font-weight: 700; color: #f4ece1; }
    .search-box {
      width: 100%; background: rgba(255, 244, 228, 0.07); border: 1px solid rgba(255, 244, 228, 0.14);
      border-radius: 8px; padding: 7px 10px; color: #f4ece1; font-size: 12px; outline: none;
    }
    .style-card {
      background: rgba(255, 244, 228, 0.05); border: 1px solid rgba(255, 244, 228, 0.1);
      border-radius: 10px; padding: 10px 12px; cursor: pointer; display: flex; flex-direction: column; gap: 6px;
    }
    .style-card.active { border-color: #8fa189; background: rgba(143, 161, 137, 0.16); }
    .style-title { font-size: 13px; font-weight: 700; color: #f4ece1; }
    .style-sub { font-size: 11px; color: #b8a896; }
    .swatches { display: flex; gap: 6px; }
    .swatch { width: 18px; height: 18px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.2); }
    .hints { font-size: 11px; color: #9c8d7b; line-height: 1.5; margin-top: auto; }
  </style>
</head>
<body>
  <div id="root"></div>

  <script>
    const WIDTH = 1080;
    const HEIGHT = 1350; // 4:5 Instagram
    const IS_RENDER_MODE = new URLSearchParams(window.location.search).get("render") === "1";
    if (IS_RENDER_MODE) document.body.classList.add("render-mode");

    let TOTAL_DURATION = 27.208;
    let BEATS = [
      { id: "01", title: "溫度的秘密", sub: "92°C 黃金起點", start: 0, end: 6.568, narration: "手沖咖啡的甜味，其實藏在九十二度的熱水裡。" },
      { id: "02", title: "水溫太低（84°C）", sub: "酸味搶先溶出", start: 6.568, end: 13.592, narration: "水溫太低時，果酸先溶出，糖分還沒來得及釋放。" },
      { id: "03", title: "沸水直沖（100°C）", sub: "單寧苦澀過萃", start: 13.592, end: 20.376, narration: "水一滾就沖，反而會把苦澀的單寧酸全部逼出來。" },
      { id: "04", title: "黃金 92°C 平衡", sub: "酸甜交織的甘甜", start: 20.376, end: 27.208, narration: "唯有九十二度，能讓焦糖甜感與果香在杯裡剛剛好。" }
    ];

    const STYLES = [
      {
        id: "pencil-watercolour", name: "日系水彩鉛筆 (預設)", desc: "柔和深棕鉛筆線＋透明水彩暈邊＋冷壓紙紋",
        mode: "watercolour", paper: "#F6F0E6", wallTop: "#DFD1BE", wallBot: "#F4ECE0",
        ink: "#382920", wood: "#7D583F", copper: "#C97D52", ceramic: "#FBF7F0",
        coffee: "#7A4222", coffeeLight: "#C87E45", sour: "#D5A847", bitter: "#3D281E",
        accent: "#8FA189", glow: "#F2C68D", hudBg: "rgba(250, 245, 236, 0.88)",
        swatches: ["#F6F0E6", "#C97D52", "#7A4222", "#8FA189"]
      },
      {
        id: "riso", name: "孔版印刷 Riso", desc: "雙色錯位套印（青綠＋珊瑚橘）＋網點篩網陰影",
        mode: "riso", paper: "#F7F2E7", wallTop: "#EAE2D3", wallBot: "#F7F2E7",
        ink: "#1E465A", wood: "#D4644A", copper: "#E07250", ceramic: "#FAF7F0",
        coffee: "#2D5F73", coffeeLight: "#E07250", sour: "#E7B44A", bitter: "#1E3B4B",
        accent: "#2D7A78", glow: "#F4B488", hudBg: "rgba(250, 246, 238, 0.90)",
        swatches: ["#F7F2E7", "#1E465A", "#D4644A", "#2D7A78"]
      },
      {
        id: "ink-line-wash", name: "淡彩鋼筆水墨", desc: "細膩鋼筆雙線＋清透茶褐淡彩留白",
        mode: "inkwash", paper: "#F3EDE2", wallTop: "#E3DACB", wallBot: "#F3EDE2",
        ink: "#26211E", wood: "#7C6453", copper: "#B57956", ceramic: "#F8F4EC",
        coffee: "#5C3A28", coffeeLight: "#A8744F", sour: "#C8A45E", bitter: "#2E221C",
        accent: "#6C8272", glow: "#EAD0AA", hudBg: "rgba(246, 240, 230, 0.90)",
        swatches: ["#F3EDE2", "#26211E", "#7C6453", "#6C8272"]
      },
      {
        id: "folk-tale-storybook", name: "溫暖繪本粉彩", desc: "柔霧粉彩暈染＋蜜桃暖橘繪本色調",
        mode: "pastel", paper: "#FAF0E6", wallTop: "#F0DFCE", wallBot: "#FAF0E6",
        ink: "#594338", wood: "#9C7156", copper: "#D98A62", ceramic: "#FFF9F2",
        coffee: "#8A4D2B", coffeeLight: "#DC9662", sour: "#E2B659", bitter: "#4A3126",
        accent: "#98AC90", glow: "#FAD6A8", hudBg: "rgba(255, 248, 240, 0.90)",
        swatches: ["#FAF0E6", "#D98A62", "#98AC90", "#E2B659"]
      }
    ];

    let activeStyleId = "pencil-watercolour";
    let showSafeZone = false;
    let sfxMuted = false;

    function getStyle() { return STYLES.find(s => s.id === activeStyleId) || STYLES[0]; }
    function createRNG(seed) {
      let s = (seed >>> 0) || 1;
      return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    }
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const smoothstep = (a, b, x) => { const t = clamp((x - a) / Math.max(1e-5, b - a), 0, 1); return t * t * (3 - 2 * t); };
    const easeOutExpo = (x) => { const t = clamp(x, 0, 1); return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); };
    function enter3(localT, delay, dur = 0.52) {
      const u = easeOutExpo((localT - delay) / dur);
      return { alpha: clamp(u * 1.15, 0, 1), dy: (1 - u) * 30, scale: lerp(0.94, 1.0, u), prog: u };
    }
    function hexToRgba(hex, a) {
      const h = hex.replace("#", "");
      return `rgba(${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)},${a})`;
    }

    let paperTex = null;
    function getPaperTex() {
      if (paperTex) return paperTex;
      const c = document.createElement("canvas");
      c.width = 256; c.height = 256;
      const g = c.getContext("2d");
      const rng = createRNG(9292);
      for (let i = 0; i < 4000; i++) {
        g.fillStyle = rng() > 0.5 ? "rgba(74,59,50,0.032)" : "rgba(255,252,245,0.045)";
        g.beginPath(); g.arc(rng() * 256, rng() * 256, 0.5 + rng() * 1.5, 0, Math.PI * 2); g.fill();
      }
      paperTex = c; return c;
    }

    // Progressive Pencil-to-Wash Primitives (medium-specific!)
    function wetEdgeWash(ctx, pathFn, color, alpha, stMode, washProg = 1) {
      if (washProg <= 0.02) return;
      const a = alpha * washProg;
      ctx.save();
      if (stMode === "riso") {
        // Offset misregistered Risograph soy-ink plates + halftone texture feel
        ctx.translate(-3.5, -2.5);
        ctx.globalAlpha = a * 0.52;
        ctx.fillStyle = color; pathFn(); ctx.fill();
        ctx.translate(7.0, 5.0);
        ctx.globalAlpha = a * 0.36;
        ctx.fillStyle = color; pathFn(); ctx.fill();
        ctx.translate(-3.5, -2.5);
      } else {
        ctx.globalAlpha = a * 0.64;
        ctx.fillStyle = color; pathFn(); ctx.fill();
        ctx.translate(1.5, 2.0);
        ctx.globalAlpha = a * 0.34;
        ctx.fillStyle = color; pathFn(); ctx.fill();
        ctx.translate(-1.5, -2.0);
        ctx.globalAlpha = a * (stMode === "pastel" ? 0.35 : 0.28);
        ctx.strokeStyle = color;
        ctx.lineWidth = stMode === "pastel" ? 5.2 : 3.0;
        ctx.lineJoin = "round";
        pathFn(); ctx.stroke();
      }
      ctx.restore();
    }

    function variableInkPath(ctx, pts, inkColor, width, boilIdx, seed, closed = false, prog = 1, stMode = "watercolour") {
      if (pts.length < 2 || prog <= 0.01) return;
      const rng = createRNG(seed + boilIdx * 29);
      const maxIdx = Math.max(2, Math.floor(pts.length * clamp(prog, 0, 1)));
      const jPts = pts.slice(0, maxIdx).map(([x, y], i) => [
        x + (rng() - 0.5) * (i === 0 ? 0.4 : 1.5),
        y + (rng() - 0.5) * (i === 0 ? 0.4 : 1.5)
      ]);
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(jPts[0][0], jPts[0][1]);
        for (let i = 1; i < jPts.length - 1; i++) {
          ctx.quadraticCurveTo(jPts[i][0], jPts[i][1], (jPts[i][0] + jPts[i+1][0]) * 0.5, (jPts[i][1] + jPts[i+1][1]) * 0.5);
        }
        ctx.lineTo(jPts[jPts.length - 1][0], jPts[jPts.length - 1][1]);
        if (closed && prog >= 0.99) ctx.closePath();
      };
      ctx.save();
      ctx.strokeStyle = inkColor;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.lineWidth = stMode === "inkwash" ? width * 0.85 : width;
      ctx.globalAlpha = stMode === "pastel" ? 0.65 : 0.86;
      trace(); ctx.stroke();
      if (stMode !== "riso") {
        ctx.globalAlpha = 0.26; ctx.lineWidth = width * 0.5;
        ctx.translate(1.0, -0.8); trace(); ctx.stroke();
      }
      ctx.restore();
    }

    function paintEllipse(ctx, cx, cy, rx, ry, fill, st, boilIdx, seed, localT = 1, delay = 0, rot = 0) {
      const pencilProg = smoothstep(delay, delay + 0.42, localT);
      const washProg = smoothstep(delay + 0.18, delay + 0.68, localT);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
      const pathFn = () => { ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); };
      if (fill) wetEdgeWash(ctx, pathFn, fill, 0.92, st.mode, washProg);
      if (st.mode === "riso" && washProg > 0.2) {
        // Halftone dot accent
        ctx.save(); pathFn(); ctx.clip();
        ctx.fillStyle = hexToRgba(st.ink, 0.14 * washProg);
        for (let hx = -rx; hx <= rx; hx += 12) {
          for (let hy = 0; hy <= ry; hy += 12) {
            ctx.beginPath(); ctx.arc(hx, hy, 2.1, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();
      }
      const pts = [];
      for (let i = 0; i <= 18; i++) { const a = (i / 18) * Math.PI * 2; pts.push([Math.cos(a) * rx, Math.sin(a) * ry]); }
      variableInkPath(ctx, pts, st.ink, 2.5, boilIdx, seed, true, pencilProg, st.mode);
      ctx.restore();
    }

    function drawCoffeeBean(ctx, x, y, r, rot, fill, st, boilIdx, seed, localT, delay = 0) {
      const pProg = smoothstep(delay, delay + 0.35, localT);
      const wProg = smoothstep(delay + 0.12, delay + 0.55, localT);
      ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
      const fn = () => { ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.68, 0, 0, Math.PI * 2); };
      wetEdgeWash(ctx, fn, fill, 0.94, st.mode, wProg);
      const pts = [];
      for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 2; pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.68]); }
      variableInkPath(ctx, pts, st.ink, 2.0, boilIdx, seed, true, pProg, st.mode);
      // Signature S-curve coffee bean center crease + highlight
      variableInkPath(ctx, [[-r * 0.72, -1], [-r * 0.2, 3], [r * 0.2, -3], [r * 0.72, 1]], st.ink, 1.8, boilIdx, seed + 1, false, pProg, st.mode);
      ctx.fillStyle = hexToRgba("#FFF9F0", 0.35 * wProg);
      ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 0.26, r * 0.32, r * 0.12, -0.2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    function layeredShadowHatch(ctx, cx, cy, rx, ry, inkColor, density = 9, angle = -0.55) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
      ctx.strokeStyle = hexToRgba(inkColor, 0.22); ctx.lineWidth = 1.3;
      const cos = Math.cos(angle), sin = Math.sin(angle), span = Math.max(rx, ry) * 1.8;
      for (let d = -span; d <= span; d += density) {
        ctx.beginPath(); ctx.moveTo(cx + d * cos - span * sin, cy + d * sin + span * cos);
        ctx.lineTo(cx + d * cos + span * sin, cy + d * sin - span * cos); ctx.stroke();
      }
      ctx.restore();
    }

    function drawCafeBackdrop(ctx, st, t, boilIdx) {
      // 1. Paper base + warm gradient plaster wall
      ctx.fillStyle = st.paper; ctx.fillRect(0, 0, WIDTH, HEIGHT);
      const g = ctx.createLinearGradient(0, 0, 0, HEIGHT * 0.72);
      g.addColorStop(0, st.wallTop); g.addColorStop(1, st.wallBot);
      ctx.fillStyle = g; ctx.fillRect(0, 0, WIDTH, HEIGHT);

      // Warm sage-cream subway tile backsplash behind coffee bar (y: 530..845)
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.rect(340, 530, WIDTH - 340, 315); }, st.accent, 0.22, st.mode, 1);
      for (let row = 0; row < 6; row++) {
        const ty = 536 + row * 50, off = (row % 2) * 44;
        for (let col = 0; col < 8; col++) {
          const tx = 346 + col * 92 + off;
          if (tx > WIDTH - 20) continue;
          ctx.fillStyle = hexToRgba(st.ceramic, row % 2 === 0 ? 0.38 : 0.28);
          ctx.beginPath(); ctx.roundRect(tx, ty, 84, 42, 5); ctx.fill();
          ctx.strokeStyle = hexToRgba(st.ink, 0.14); ctx.lineWidth = 1.2; ctx.stroke();
        }
      }

      // 2. Multi-pane Japanese wooden cafe window (left wall) + sunlit garden silhouette + curtain
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.rect(42, 155, 290, 510); }, "#FDF7EC", 0.80, st.mode, 1);
      // Soft exterior foliage silhouette through window glass
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.ellipse(140, 290, 95, 75, 0.2, 0, Math.PI * 2); ctx.ellipse(240, 380, 75, 65, -0.1, 0, Math.PI * 2); }, st.accent, 0.24, st.mode, 1);
      // Warm morning sunbeam shaft
      wetEdgeWash(ctx, () => {
        ctx.beginPath(); ctx.moveTo(42, 155); ctx.lineTo(332, 155); ctx.lineTo(980, 940); ctx.lineTo(240, 940); ctx.closePath();
      }, st.glow, 0.24, st.mode, 1);
      // Window frame & mullions
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.rect(34, 145, 306, 16); ctx.rect(34, 658, 306, 16); ctx.rect(34, 145, 16, 528); ctx.rect(324, 145, 16, 528); }, st.wood, 0.90, st.mode, 1);
      variableInkPath(ctx, [[42, 155], [332, 155], [332, 665], [42, 665], [42, 155]], st.ink, 2.4, boilIdx, 5, true, 1, st.mode);
      variableInkPath(ctx, [[187, 155], [187, 665]], st.ink, 2.0, boilIdx, 6, false, 1, st.mode);
      variableInkPath(ctx, [[42, 325], [332, 325]], st.ink, 2.0, boilIdx, 7, false, 1, st.mode);
      variableInkPath(ctx, [[42, 495], [332, 495]], st.ink, 2.0, boilIdx, 8, false, 1, st.mode);
      const cSway = Math.sin(t * 1.2) * 8;
      wetEdgeWash(ctx, () => {
        ctx.beginPath(); ctx.moveTo(42, 155); ctx.lineTo(138, 155);
        ctx.quadraticCurveTo(118 + cSway, 410, 144 + cSway * 1.3, 660); ctx.lineTo(42, 660); ctx.closePath();
      }, st.ceramic, 0.70, st.mode, 1);
      variableInkPath(ctx, [[138, 155], [122 + cSway, 410], [144 + cSway * 1.3, 660]], st.ink, 1.6, boilIdx, 9, false, 1, st.mode);

      // 3. Framed Botanical Coffee Print on right wall (x: 590..770, y: 405..520)
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(595, 395, 175, 120, 6); }, st.wood, 0.88, st.mode, 1);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(608, 408, 149, 94, 3); }, st.ceramic, 0.94, st.mode, 1);
      variableInkPath(ctx, [[595, 395], [770, 395], [770, 515], [595, 515], [595, 395]], st.ink, 2.0, boilIdx, 38, true, 1, st.mode);
      drawCoffeeBean(ctx, 682, 455, 22, -0.3, st.coffee, st, boilIdx, 39, 10);

      // 4. Hanging Brass Pendant Lamp (top-center) with warm light halo
      const lampSway = Math.sin(t * 1.1) * 4;
      variableInkPath(ctx, [[545, 0], [545 + lampSway * 0.4, 155]], st.ink, 2.4, boilIdx, 10, false, 1, st.mode);
      const lampGlow = ctx.createRadialGradient(545 + lampSway, 210, 10, 545 + lampSway, 210, 210);
      lampGlow.addColorStop(0, hexToRgba(st.glow, 0.62)); lampGlow.addColorStop(1, hexToRgba(st.glow, 0));
      ctx.fillStyle = lampGlow; ctx.beginPath(); ctx.arc(545 + lampSway, 210, 210, 0, Math.PI * 2); ctx.fill();
      wetEdgeWash(ctx, () => {
        ctx.beginPath(); ctx.moveTo(525 + lampSway, 155); ctx.lineTo(565 + lampSway, 155);
        ctx.lineTo(605 + lampSway, 208); ctx.lineTo(485 + lampSway, 208); ctx.closePath();
      }, st.copper, 0.94, st.mode, 1);
      variableInkPath(ctx, [[525 + lampSway, 155], [565 + lampSway, 155], [605 + lampSway, 208], [485 + lampSway, 208], [525 + lampSway, 155]], st.ink, 2.2, boilIdx, 11, true, 1, st.mode);
      paintEllipse(ctx, 545 + lampSway, 216, 16, 16, "#FFF7DC", st, boilIdx, 12, 10);

      // 5. Wooden Wall Shelf + Apothecary Bean Jars + Mugs + Trailing Pothos
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(440, 316, 520, 22, 5); }, st.wood, 0.92, st.mode, 1);
      variableInkPath(ctx, [[440, 316], [960, 316], [960, 338], [440, 338], [440, 316]], st.ink, 2.2, boilIdx, 13, true, 1, st.mode);
      variableInkPath(ctx, [[490, 338], [490, 386], [535, 338]], st.ink, 2.2, boilIdx, 14, false, 1, st.mode);
      variableInkPath(ctx, [[885, 338], [885, 386], [840, 338]], st.ink, 2.2, boilIdx, 15, false, 1, st.mode);
      [510, 600].forEach((jx, idx) => {
        wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(jx - 28, 222, 56, 94, 12); }, st.ceramic, 0.76, st.mode, 1);
        wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(jx - 24, 258, 48, 54, 8); }, st.coffee, 0.85, st.mode, 1);
        variableInkPath(ctx, [[jx - 28, 222], [jx + 28, 222], [jx + 28, 316], [jx - 28, 316], [jx - 28, 222]], st.ink, 2.0, boilIdx, 16 + idx, true, 1, st.mode);
        wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(jx - 20, 206, 40, 16, 4); }, st.copper, 0.9, st.mode, 1);
      });
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(685, 258, 52, 58, 8); }, st.accent, 0.90, st.mode, 1);
      variableInkPath(ctx, [[685, 258], [737, 258], [737, 316], [685, 316], [685, 258]], st.ink, 2.0, boilIdx, 18, true, 1, st.mode);
      variableInkPath(ctx, [[737, 270], [755, 275], [755, 302], [737, 305]], st.ink, 2.2, boilIdx, 19, false, 1, st.mode);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.moveTo(820, 248); ctx.lineTo(884, 248); ctx.lineTo(874, 316); ctx.lineTo(830, 316); ctx.closePath(); }, st.copper, 0.90, st.mode, 1);
      variableInkPath(ctx, [[820, 248], [884, 248], [874, 316], [830, 316], [820, 248]], st.ink, 2.0, boilIdx, 20, true, 1, st.mode);
      for (let l = 0; l < 8; l++) {
        const lx = 842 + (l % 2 === 0 ? -18 : 22) + Math.sin(t * 1.4 + l) * 3;
        paintEllipse(ctx, lx, 236 + l * 28, 20, 12, st.accent, st, boilIdx, 21 + l, 10, 0, l % 2 === 0 ? -0.45 : 0.45);
      }

      // 6. Hand-Crank Wooden & Brass Grinder (back-left counter) + Kraft Coffee Bag (back-right counter)
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(72, 745, 96, 100, 6); }, st.wood, 0.95, st.mode, 1);
      layeredShadowHatch(ctx, 145, 795, 22, 46, st.ink, 8, -0.5);
      variableInkPath(ctx, [[72, 745], [168, 745], [168, 845], [72, 845], [72, 745]], st.ink, 2.2, boilIdx, 40, true, 1, st.mode);
      paintEllipse(ctx, 120, 738, 42, 16, st.copper, st, boilIdx, 41, 10);
      variableInkPath(ctx, [[120, 732], [120, 704], [162, 698]], st.ink, 3.2, boilIdx, 42, false, 1, st.mode);
      paintEllipse(ctx, 164, 692, 10, 12, st.wood, st, boilIdx, 43, 10);

      // Kraft paper coffee bean bag on far right
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(928, 718, 98, 127, 8); }, "#C6A47E", 0.92, st.mode, 1);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(942, 755, 70, 52, 4); }, st.ceramic, 0.92, st.mode, 1);
      variableInkPath(ctx, [[928, 718], [1026, 718], [1026, 845], [928, 845], [928, 718]], st.ink, 2.2, boilIdx, 44, true, 1, st.mode);

      // 7. Rich Walnut-Shaded Wooden Counter (Midground base) with plank lines & warm light pool
      const wg = ctx.createLinearGradient(0, 845, 0, HEIGHT);
      wg.addColorStop(0, st.wood); wg.addColorStop(0.18, hexToRgba(st.wood, 0.92)); wg.addColorStop(1, hexToRgba(st.ink, 0.72));
      ctx.fillStyle = wg; ctx.fillRect(0, 845, WIDTH, HEIGHT - 845);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.ellipse(510, 910, 320, 65, 0, 0, Math.PI * 2); }, st.glow, 0.16, st.mode, 1);
      variableInkPath(ctx, [[0, 845], [WIDTH, 845]], st.ink, 3.2, boilIdx, 30, false, 1, st.mode);
      variableInkPath(ctx, [[0, 871], [WIDTH, 871]], hexToRgba(st.ink, 0.35), 1.8, boilIdx, 31, false, 1, st.mode);
      for (let i = 0; i < 6; i++) {
        variableInkPath(ctx, [[25, 920 + i * 72], [520, 924 + i * 72], [WIDTH - 25, 928 + i * 72]], hexToRgba(st.ink, 0.22), 1.5, boilIdx, 32 + i, false, 1, st.mode);
      }
    }

    // Continuous Visual Thread: Compact Brass Barista Dial Gauge (top-right safe area)
    function drawThermometerThread(ctx, x, y, tempC, st, t, boilIdx, localT) {
      const e = enter3(localT, 0.05);
      const col = tempC >= 98 ? st.bitter : (tempC < 88 ? st.sour : st.copper);
      ctx.save(); ctx.translate(x, y + e.dy); ctx.globalAlpha = e.alpha;
      // Brass outer bezel + cream dial face
      paintEllipse(ctx, 0, 0, 56, 56, st.copper, st, boilIdx, 70, localT);
      paintEllipse(ctx, 0, 0, 46, 46, st.ceramic, st, boilIdx, 71, localT);
      // Colored temperature arc
      const frac = clamp((tempC - 75) / 30, 0.08, 1);
      ctx.strokeStyle = col; ctx.lineWidth = 6; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(0, 0, 35, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * frac)); ctx.stroke();
      ctx.fillStyle = st.ink; ctx.font = `700 26px "Noto Sans TC", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(`${Math.round(tempC)}°`, 0, 2);
      ctx.restore();
    }

    function drawSteamRibbons(ctx, ox, oy, h, count, st, t, boilIdx, alphaScale = 1) {
      for (let i = 0; i < count; i++) {
        const pts = [];
        for (let k = 0; k <= 8; k++) {
          const u = k / 8;
          pts.push([ox + (i - (count - 1) * 0.5) * 32 + Math.sin(u * 5.0 - t * 1.6 + i * 1.5) * (12 + u * 16), oy - u * h]);
        }
        ctx.save(); ctx.globalAlpha = 0.34 * alphaScale;
        variableInkPath(ctx, pts, st.ceramic, 6.0, boilIdx, 80 + i, false, 1, st.mode);
        ctx.globalAlpha = 0.22 * alphaScale;
        variableInkPath(ctx, pts, st.ink, 1.5, boilIdx, 90 + i, false, 1, st.mode);
        ctx.restore();
      }
    }

    function drawV60AndServer(ctx, cx, cy, scale, liquidCol, fillRatio, st, t, boilIdx, localT) {
      ctx.save(); ctx.translate(cx, cy); ctx.scale(scale, scale);
      // Barista Digital Scale under server
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.ellipse(0, 185, 148, 28, 0, 0, Math.PI * 2); }, st.ink, 0.28, st.mode, 1);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(-126, 152, 252, 34, 8); }, "#423731", 0.90, st.mode, 1);
      variableInkPath(ctx, [[-126, 152], [126, 152], [126, 186], [-126, 186], [-126, 152]], st.ink, 2.2, boilIdx, 99, true, 1, st.mode);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(-95, 156, 190, 10, 4); }, "#2B2420", 0.95, st.mode, 1);

      // Glass Range Server with spout, handle, tick marks & specular streak
      paintEllipse(ctx, 112, 92, 22, 38, st.ceramic, st, boilIdx, 100, localT);
      paintEllipse(ctx, 0, 96, 108, 64, st.ceramic, st, boilIdx, 101, localT);
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.ellipse(0, 116, 92, 36 * fillRatio, 0, 0, Math.PI * 2); }, liquidCol, 0.88, st.mode, smoothstep(0.2, 0.9, localT));
      // Glass specular highlight + ml tick marks
      variableInkPath(ctx, [[-68, 66], [-78, 102], [-72, 130]], "#FFFFFF", 4.0, boilIdx, 102, false, 1, st.mode);
      [-10, 10, 30].forEach((ty, i) => variableInkPath(ctx, [[30, 82 + ty], [46, 82 + ty]], hexToRgba(st.ink, 0.45), 1.6, boilIdx, 103 + i, false, 1, st.mode));

      // Pleated Paper Filter + Ribbed Ceramic V60 Dripper
      const filterPts = [[-96, -86], [0, -96], [96, -86], [78, -56], [-78, -56]];
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.moveTo(-96, -86); ctx.lineTo(96, -86); ctx.lineTo(78, -56); ctx.lineTo(-78, -56); ctx.closePath(); }, "#EFE3CE", 0.92, st.mode, smoothstep(0.1, 0.55, localT));
      variableInkPath(ctx, filterPts, st.ink, 1.8, boilIdx, 105, true, smoothstep(0.0, 0.45, localT), st.mode);

      paintEllipse(ctx, 98, -24, 24, 34, st.ceramic, st, boilIdx, 104, localT);
      const v60Pts = [[-108, -72], [108, -72], [46, 36], [-46, 36], [-108, -72]];
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.moveTo(-108, -72); ctx.lineTo(108, -72); ctx.lineTo(46, 36); ctx.lineTo(-46, 36); ctx.closePath(); }, st.ceramic, 0.95, st.mode, smoothstep(0.15, 0.65, localT));
      variableInkPath(ctx, v60Pts, st.ink, 2.6, boilIdx, 106, true, smoothstep(0.0, 0.45, localT), st.mode);
      // V60 vertical ceramic ribs + base flange
      [-54, -18, 18, 54].forEach((rx, i) => variableInkPath(ctx, [[rx, -64], [rx * 0.45, 28]], hexToRgba(st.ink, 0.25), 1.6, boilIdx, 110 + i, false, 1, st.mode));
      paintEllipse(ctx, 0, 36, 68, 13, st.ceramic, st, boilIdx, 107, localT);

      // Coffee grounds dome + golden crema bloom bubbles
      paintEllipse(ctx, 0, -68, 86, 20, st.coffee, st, boilIdx, 108, localT, 0.1);
      for (let b = 0; b < 5; b++) {
        const bx = -44 + b * 22, by = -68 + Math.sin(b * 2.1) * 5;
        paintEllipse(ctx, bx, by, 7, 4.5, st.coffeeLight, st, boilIdx, 115 + b, localT, 0.2);
      }
      ctx.restore();
    }

    function drawGooseneckKettle(ctx, x, y, tilt, st, t, boilIdx, localT) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
      // S-curved gooseneck spout
      variableInkPath(ctx, [[68, 28], [116, 12], [142, -26], [166, -24]], st.ink, 9.5, boilIdx, 122, false, smoothstep(0.08, 0.45, localT), st.mode);
      variableInkPath(ctx, [[68, 28], [116, 12], [142, -26], [166, -24]], st.copper, 5.5, boilIdx, 123, false, smoothstep(0.08, 0.45, localT), st.mode);
      // Ergonomic handle
      variableInkPath(ctx, [[-72, -32], [-114, -28], [-116, 24], [-74, 34]], st.ink, 9.0, boilIdx, 121, false, 1, st.mode);
      // Metallic 3D-shaded copper body
      const cg = ctx.createLinearGradient(-82, 0, 82, 0);
      cg.addColorStop(0, "#7C4223"); cg.addColorStop(0.28, st.copper); cg.addColorStop(0.45, "#F6D4B1");
      cg.addColorStop(0.75, st.copper); cg.addColorStop(1, "#5C311A");
      const bodyFn = () => {
        ctx.beginPath(); ctx.moveTo(-64, -46); ctx.lineTo(64, -46); ctx.lineTo(82, 54); ctx.lineTo(-82, 54); ctx.closePath();
      };
      ctx.save(); ctx.globalAlpha = 0.94 * smoothstep(0.15, 0.65, localT); ctx.fillStyle = cg; bodyFn(); ctx.fill(); ctx.restore();
      layeredShadowHatch(ctx, 48, 8, 28, 42, st.ink, 8, -0.5);
      variableInkPath(ctx, [[-64, -46], [64, -46], [82, 54], [-82, 54], [-64, -46]], st.ink, 2.6, boilIdx, 120, true, smoothstep(0.0, 0.45, localT), st.mode);
      paintEllipse(ctx, 0, -48, 60, 14, st.copper, st, boilIdx, 125, localT);
      paintEllipse(ctx, 0, -64, 16, 12, st.wood, st, boilIdx, 126, localT);
      ctx.restore();
    }

    // =========================================================================
    // 4 BEATS (Rich Café Scene Composition — Zero Floating Diagram Bubbles!)
    // =========================================================================
    function renderBeat01(ctx, st, t, localT, boilIdx) {
      drawCafeBackdrop(ctx, st, t, boilIdx);
      const temp = lerp(84, 92, smoothstep(0.3, 2.2, localT));
      drawThermometerThread(ctx, 945, 130, temp, st, t, boilIdx, localT);

      drawV60AndServer(ctx, 540, 710, 1.24, st.coffeeLight, 0.55, st, t, boilIdx, localT);
      const kettleE = enter3(localT, 0.10);
      drawGooseneckKettle(ctx, 235, 545 + kettleE.dy + Math.sin(t * 1.5) * 4, 0.05, st, t, boilIdx, localT);
      drawSteamRibbons(ctx, 540, 565, 210, 4, st, t, boilIdx);

      // Linen barista cloth + brass scoop + scattered S-crease coffee beans
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(740, 910, 220, 145, 10); }, st.ceramic, 0.85, st.mode, 1);
      variableInkPath(ctx, [[740, 910], [960, 910], [960, 1055], [740, 1055], [740, 910]], st.ink, 2.0, boilIdx, 129, true, 1, st.mode);
      paintEllipse(ctx, 215, 1015, 62, 16, st.copper, st, boilIdx, 128, localT, 0.12, -0.15);
      const rng = createRNG(130);
      for (let i = 0; i < 8; i++) {
        drawCoffeeBean(ctx, 275 + i * 74 + rng() * 16, 975 + rng() * 75, 21, rng() * 3.14, st.coffee, st, boilIdx, 131 + i * 2, localT, 0.15 + i * 0.03);
      }
    }

    function renderBeat02(ctx, st, t, localT, boilIdx) {
      drawCafeBackdrop(ctx, st, t, boilIdx);
      drawThermometerThread(ctx, 945, 130, 84, st, t, boilIdx, localT);

      drawV60AndServer(ctx, 540, 710, 1.24, st.sour, 0.40, st, t, boilIdx, localT);
      drawGooseneckKettle(ctx, 235, 535, 0.14, st, t, boilIdx, localT);
      // Thin pale under-extracted water stream
      variableInkPath(ctx, [[382, 515], [460, 560], [538, 620]], st.sour, 4.5, boilIdx, 205, false, 1, st.mode);

      // Ceramic dish with 2 hand-drawn citrus wedges + pale yellow tasting cup
      paintEllipse(ctx, 225, 995, 88, 30, st.ceramic, st, boilIdx, 219, localT, 0.12);
      ctx.save(); ctx.translate(225, 988); ctx.rotate(-0.18);
      paintEllipse(ctx, 0, 0, 54, 34, st.sour, st, boilIdx, 220, localT, 0.15);
      paintEllipse(ctx, 0, 0, 42, 24, "#FBF2D5", st, boilIdx, 222, localT, 0.18);
      for (let s = 0; s < 6; s++) {
        const a = (s / 6) * Math.PI * 2;
        variableInkPath(ctx, [[0, 0], [Math.cos(a) * 38, Math.sin(a) * 20]], st.ink, 1.4, boilIdx, 224 + s, false, 1, st.mode);
      }
      ctx.restore();
      paintEllipse(ctx, 855, 960, 22, 28, st.ceramic, st, boilIdx, 223, localT, 0.20);
      paintEllipse(ctx, 795, 965, 64, 46, st.ceramic, st, boilIdx, 221, localT, 0.20);
      paintEllipse(ctx, 795, 943, 48, 15, st.sour, st, boilIdx, 225, localT, 0.24);
      drawSteamRibbons(ctx, 540, 565, 130, 2, st, t, boilIdx, 0.5);
    }

    function renderBeat03(ctx, st, t, localT, boilIdx) {
      drawCafeBackdrop(ctx, st, t, boilIdx);
      drawThermometerThread(ctx, 945, 130, 100, st, t, boilIdx, localT);

      drawV60AndServer(ctx, 540, 710, 1.24, st.bitter, 0.85, st, t, boilIdx, localT);
      drawSteamRibbons(ctx, 540, 565, 270, 5, st, t, boilIdx, 1.3);
      drawGooseneckKettle(ctx, 235, 510 + Math.sin(t * 7.0) * 2.5, 0.24, st, t, boilIdx, localT);
      // Heavy turbulent boiling pour stream + dark splash
      variableInkPath(ctx, [[385, 505], [465, 555], [538, 622]], st.bitter, 7.5, boilIdx, 305, false, 1, st.mode);

      // Dark-roast coffee beans & dark espresso tasting cup
      for (let i = 0; i < 5; i++) {
        drawCoffeeBean(ctx, 185 + i * 110, 1005 + (i % 2) * 18, 22, i * 0.7, st.bitter, st, boilIdx, 320 + i * 2, localT, 0.12);
      }
      paintEllipse(ctx, 855, 960, 22, 28, st.ceramic, st, boilIdx, 330, localT, 0.20);
      paintEllipse(ctx, 795, 965, 64, 46, st.ceramic, st, boilIdx, 331, localT, 0.20);
      paintEllipse(ctx, 795, 943, 48, 15, st.bitter, st, boilIdx, 332, localT, 0.24);
    }

    function renderBeat04(ctx, st, t, localT, boilIdx) {
      drawCafeBackdrop(ctx, st, t, boilIdx);
      drawThermometerThread(ctx, 945, 130, 92, st, t, boilIdx, localT);

      drawV60AndServer(ctx, 455, 710, 1.24, st.coffeeLight, 0.92, st, t, boilIdx, localT);
      const pourWob = Math.sin(t * 8.0) * 3;
      variableInkPath(ctx, [[335, 452], [395 + pourWob, 535], [455, 625]], st.glow, 8.5, boilIdx, 401, false, smoothstep(0.1, 0.5, localT), st.mode);
      variableInkPath(ctx, [[335, 452], [395 + pourWob, 535], [455, 625]], st.ink, 1.8, boilIdx, 402, false, smoothstep(0.1, 0.5, localT), st.mode);
      drawGooseneckKettle(ctx, 195, 455, 0.30, st, t, boilIdx, localT);

      // Linen cloth + Wooden Coaster + Hero Ceramic Tasting Cup
      wetEdgeWash(ctx, () => { ctx.beginPath(); ctx.roundRect(690, 918, 250, 145, 12); }, st.ceramic, 0.85, st.mode, 1);
      paintEllipse(ctx, 805, 982, 98, 28, st.copper, st, boilIdx, 409, localT, 0.12);
      paintEllipse(ctx, 875, 928, 22, 28, st.ceramic, st, boilIdx, 412, localT, 0.15);
      paintEllipse(ctx, 805, 932, 82, 56, st.ceramic, st, boilIdx, 410, localT, 0.15);
      paintEllipse(ctx, 805, 906, 66, 21, st.coffeeLight, st, boilIdx, 411, localT, 0.20);
      drawSteamRibbons(ctx, 805, 865, 195, 3, st, t, boilIdx, 1.0);
      drawSteamRibbons(ctx, 455, 565, 190, 4, st, t, boilIdx, 0.95);
    }

    const beatRenderers = [renderBeat01, renderBeat02, renderBeat03, renderBeat04];
    let offCanvas = null;

    function resolveBeat(t) {
      const ct = clamp(t, 0, TOTAL_DURATION);
      for (let i = 0; i < BEATS.length; i++) {
        if (ct < BEATS[i].end || i === BEATS.length - 1) return { idx: i, beat: BEATS[i], localT: Math.max(0, ct - BEATS[i].start) };
      }
      return { idx: 0, beat: BEATS[0], localT: 0 };
    }

    window.renderAtTime = function renderAtTime(t) {
      const canvas = document.getElementById("stage");
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      const st = getStyle();
      const { idx, beat, localT } = resolveBeat(t);
      const boilIdx = Math.floor(t * 6);
      const beatDur = Math.max(1, beat.end - beat.start);
      const uBeat = clamp(localT / beatDur, 0, 1);
      const camConfigs = [
        { s0: 1.00, s1: 1.08, fx: 0.50, fy: 0.55 },
        { s0: 1.08, s1: 1.16, fx: 0.48, fy: 0.62 },
        { s0: 1.06, s1: 1.15, fx: 0.46, fy: 0.60 },
        { s0: 1.02, s1: 1.10, fx: 0.52, fy: 0.58 }
      ];
      const cc = camConfigs[idx] || camConfigs[0];
      const camS = lerp(cc.s0, cc.s1, smoothstep(0, 1, uBeat));

      ctx.save();
      ctx.translate(WIDTH * cc.fx, HEIGHT * cc.fy);
      ctx.scale(camS, camS);
      ctx.translate(-WIDTH * cc.fx, -HEIGHT * cc.fy);
      beatRenderers[idx](ctx, st, t, localT, boilIdx);
      ctx.restore();

      if (idx > 0 && localT < 0.35) {
        if (!offCanvas) { offCanvas = document.createElement("canvas"); offCanvas.width = WIDTH; offCanvas.height = HEIGHT; }
        const octx = offCanvas.getContext("2d");
        octx.clearRect(0, 0, WIDTH, HEIGHT);
        beatRenderers[idx - 1](octx, st, t, Math.max(0, t - BEATS[idx - 1].start), boilIdx);
        ctx.save(); ctx.globalAlpha = 1 - smoothstep(0, 0.35, localT); ctx.drawImage(offCanvas, 0, 0); ctx.restore();
      }

      // Floating warm dust motes
      const rng = createRNG(777);
      for (let i = 0; i < 14; i++) {
        const mx = rng() * WIDTH + Math.sin(t * 0.7 + i) * 20;
        const my = 180 + ((rng() * 900 - t * 18) % 900 + 900) % 900;
        ctx.fillStyle = hexToRgba(st.glow, 0.35 + 0.25 * Math.sin(t * 2 + i));
        ctx.beginPath(); ctx.arc(mx, my, 2.5 + rng() * 3.5, 0, Math.PI * 2); ctx.fill();
      }

      // Warm golden radial vignette & soft ambient depth
      const vig = ctx.createRadialGradient(WIDTH * 0.48, HEIGHT * 0.48, WIDTH * 0.28, WIDTH * 0.5, HEIGHT * 0.5, HEIGHT * 0.72);
      vig.addColorStop(0, "rgba(0,0,0,0)"); vig.addColorStop(1, "rgba(42, 26, 16, 0.22)");
      ctx.fillStyle = vig; ctx.fillRect(0, 0, WIDTH, HEIGHT);

      // Paper grain overlay
      const pat = ctx.createPattern(getPaperTex(), "repeat");
      if (pat) { ctx.save(); ctx.globalAlpha = 0.65; ctx.fillStyle = pat; ctx.fillRect(0, 0, WIDTH, HEIGHT); ctx.restore(); }

      // 4:5 Safe-Area Chapter Card + Subtitle Pill
      const cardE = enter3(localT, 0.04, 0.45);
      ctx.save(); ctx.translate(64, 72 + cardE.dy * 0.4); ctx.globalAlpha = cardE.alpha;
      ctx.fillStyle = st.hudBg; ctx.beginPath(); ctx.roundRect(0, 0, 440, 102, 20); ctx.fill();
      ctx.strokeStyle = hexToRgba(st.ink, 0.24); ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = st.ink; ctx.font = `700 32px "Noto Sans TC", sans-serif`; ctx.fillText(beat.title, 24, 46);
      ctx.fillStyle = st.coffee; ctx.font = `700 22px "Noto Sans TC", sans-serif`; ctx.fillText(`${beat.id}/04 · ${beat.sub}`, 24, 80);
      ctx.restore();

      const subE = enter3(localT, 0.10, 0.40);
      ctx.save(); ctx.globalAlpha = subE.alpha; ctx.font = `600 34px "Noto Sans TC", sans-serif`;
      const tw = ctx.measureText(beat.narration).width;
      const pw = Math.min(WIDTH - 120, tw + 72), px = (WIDTH - pw) * 0.5, py = 1175 + subE.dy * 0.35;
      ctx.fillStyle = st.hudBg; ctx.beginPath(); ctx.roundRect(px, py, pw, 74, 37); ctx.fill();
      ctx.strokeStyle = hexToRgba(st.ink, 0.24); ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = st.ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(beat.narration, WIDTH * 0.5, py + 38);
      ctx.restore();

      if (showSafeZone) {
        ctx.save(); ctx.strokeStyle = "rgba(80, 220, 140, 0.9)"; ctx.lineWidth = 3; ctx.setLineDash([12, 8]);
        ctx.strokeRect(56, 64, WIDTH - 112, HEIGHT - 150);
        ctx.fillStyle = "rgba(80, 220, 140, 0.9)"; ctx.font = "600 22px monospace";
        ctx.fillText("4:5 INSTAGRAM SAFE ZONE", 68, 52); ctx.restore();
      }
    };

    window.exportSfxWav = async function exportSfxWav() {
      const sr = 44100, len = Math.ceil(TOTAL_DURATION * sr);
      const offline = new OfflineAudioContext(1, len, sr);
      const freqs = [349.23, 392.00, 440.00, 523.25];
      BEATS.forEach((b, i) => {
        const at = b.start + 0.08, osc = offline.createOscillator(), gain = offline.createGain();
        osc.type = "triangle"; osc.frequency.setValueAtTime(freqs[i % freqs.length], at);
        gain.gain.setValueAtTime(0.0001, at); gain.gain.linearRampToValueAtTime(0.06, at + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
        osc.connect(gain); gain.connect(offline.destination); osc.start(at); osc.stop(at + 1.25);
      });
      const buf = await offline.startRendering();
      const pcm = buf.getChannelData(0), wav = new ArrayBuffer(44 + pcm.length * 2), view = new DataView(wav);
      const ws = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
      ws(0, "RIFF"); view.setUint32(4, 36 + pcm.length * 2, true); ws(8, "WAVE"); ws(12, "fmt ");
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, sr, true); view.setUint32(28, sr * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      ws(36, "data"); view.setUint32(40, pcm.length * 2, true);
      for (let i = 0; i < pcm.length; i++) { const v = clamp(pcm[i], -1, 1); view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7FFF, true); }
      const bytes = new Uint8Array(wav); let bin = ""; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    };

    window.__shotflowReady = true;
  </script>

  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script>
    (function mountApp() {
      const e = React.createElement;
      const { useState, useEffect } = React;
      const fmt = (sec) => `${String(Math.floor(sec/60)).padStart(2,"0")}:${String(Math.floor(sec%60)).padStart(2,"0")}.${Math.floor((sec%1)*10)}`;
      function App() {
        const [time, setTime] = useState(0);
        const [playing, setPlaying] = useState(false);
        const [styleId, setStyleId] = useState(activeStyleId);
        const [safe, setSafe] = useState(showSafeZone);
        const [muted, setMuted] = useState(sfxMuted);
        const [query, setQuery] = useState("");
        useEffect(() => { window.renderAtTime(time); }, [time, styleId, safe]);
        useEffect(() => {
          if (!playing || IS_RENDER_MODE) return;
          let raf = 0, prev = performance.now();
          const tick = (now) => {
            const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
            setTime(c => (c + dt >= TOTAL_DURATION ? 0 : c + dt));
            raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame(tick);
          return () => cancelAnimationFrame(raf);
        }, [playing]);
        useEffect(() => {
          if (IS_RENDER_MODE) return;
          const onKey = (ev) => {
            if (ev.target.tagName === "INPUT") return;
            if (ev.code === "Space") { ev.preventDefault(); setPlaying(p => !p); }
            if (ev.key === "s" || ev.key === "S") { showSafeZone = !showSafeZone; setSafe(showSafeZone); }
            if (ev.key === "m" || ev.key === "M") { sfxMuted = !sfxMuted; setMuted(sfxMuted); }
          };
          window.addEventListener("keydown", onKey);
          return () => window.removeEventListener("keydown", onKey);
        }, []);
        const { idx: activeBeatIdx } = resolveBeat(time);
        const filtered = STYLES.filter(s => s.name.includes(query) || s.id.includes(query.toLowerCase()) || s.desc.includes(query));
        return e("div", { className: "app-shell" },
          e("div", { className: "stage-col" },
            e("div", { className: "canvas-wrap" }, e("canvas", { id: "stage", width: WIDTH, height: HEIGHT })),
            !IS_RENDER_MODE && e("div", { className: "player-bar" },
              e("div", { className: "row" },
                e("button", { className: "btn", onClick: () => setPlaying(p => !p) }, playing ? "暫停" : "播放"),
                e("input", { className: "scrub", type: "range", min: 0, max: TOTAL_DURATION, step: 0.01, value: time, onChange: ev => { setPlaying(false); setTime(parseFloat(ev.target.value)); } }),
                e("div", { className: "timecode" }, `${fmt(time)} / ${fmt(TOTAL_DURATION)}`)
              ),
              e("div", { className: "row" },
                e("div", { className: "beat-pills" },
                  BEATS.map((b, i) => e("button", { key: b.id, className: "pill" + (i === activeBeatIdx ? " active" : ""), onClick: () => setTime(b.start + 0.05) }, `${b.id} ${b.title}`))
                ),
                e("button", { className: "btn btn-ghost" + (safe ? " active" : ""), onClick: () => { showSafeZone = !showSafeZone; setSafe(showSafeZone); } }, "安全框 S"),
                e("button", { className: "btn btn-ghost" + (!muted ? " active" : ""), onClick: () => { sfxMuted = !sfxMuted; setMuted(sfxMuted); } }, muted ? "靜音 M" : "音效 M")
              )
            )
          ),
          !IS_RENDER_MODE && e("aside", { className: "sidebar" },
            e("h2", null, "畫風選單 Styles"),
            e("input", { className: "search-box", placeholder: "搜尋水彩、Riso、鋼筆、粉彩...", value: query, onChange: ev => setQuery(ev.target.value) }),
            filtered.map(s => e("div", { key: s.id, className: "style-card" + (s.id === styleId ? " active" : ""), onClick: () => { activeStyleId = s.id; setStyleId(s.id); } },
              e("div", { className: "style-title" }, s.name),
              e("div", { className: "style-sub" }, s.desc),
              e("div", { className: "swatches" }, s.swatches.map((hex, i) => e("span", { key: i, className: "swatch", style: { background: hex } })))
            )),
            e("div", { className: "hints" }, "快捷鍵：Space 播放/暫停 · S 4:5安全框 · M 音效靜音。點擊右側畫風可即時切換水彩／孔版印刷／鋼筆淡彩／粉彩渲染模式。")
          )
        );
      }
      if (typeof ReactDOM !== "undefined" && typeof React !== "undefined") ReactDOM.createRoot(document.getElementById("root")).render(e(App));
      else window.renderAtTime(0);
    })();
  </script>
</body>
</html>


EOF

SHOTFLOW_CLI=$(find "$HOME" -maxdepth 4 -path "*/shotflow/bin/shotflow.mjs" 2>/dev/null | head -n1 || true)
SHOTFLOW_REPO=$([ -n "$SHOTFLOW_CLI" ] && dirname "$(dirname "$SHOTFLOW_CLI")" || true)
export NODE_PATH="$(pwd)/node_modules:${SHOTFLOW_REPO:+$SHOTFLOW_REPO/node_modules:}$(npm root -g):${NODE_PATH:-}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Development/.playwright-browsers}"

if ! node -e 'require("playwright-core")' 2>/dev/null && ! node -e 'require("playwright")' 2>/dev/null; then
  npm install --no-save playwright && npx playwright install chromium
fi

EDGE_TTS="${HOME}/.shotflow-venv/bin/edge-tts"
[ ! -x "$EDGE_TTS" ] && EDGE_TTS="$(command -v edge-tts || true)"

tts_gen() {
  local text="$1" out_mp3="$2"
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

tts_gen "手沖咖啡的甜味，其實藏在九十二度的熱水裡。" "audio/a01.mp3"
tts_gen "水溫太低時，果酸先溶出，糖分還沒來得及釋放。" "audio/a02.mp3"
tts_gen "水一滾就沖，反而會把苦澀的單寧酸全部逼出來。" "audio/a03.mp3"
tts_gen "唯有九十二度，能讓焦糖甜感與果香在杯裡剛剛好。" "audio/a04.mp3"

SYNC_JSON=$(node -e '
const { execSync } = require("child_process");
const fs = require("fs");
let html = fs.readFileSync("index.html", "utf8");
let cursor = 0; const delays = [], ranges = [];
for (let i = 1; i <= 4; i++) {
  const dur = parseFloat(execSync(`ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 audio/a0${i}.mp3`).toString().trim()) || 3.8;
  const start = Number(cursor.toFixed(3));
  delays.push(Math.round((cursor + 0.25) * 1000));
  const end = Number((cursor + 0.25 + dur + 0.75).toFixed(3));
  ranges.push({ start, end }); cursor = end;
}
const total = Number(cursor.toFixed(3));
html = html.replace(/let TOTAL_DURATION = [0-9.]+;/, `let TOTAL_DURATION = ${total};`);
ranges.forEach((r, idx) => {
  const re = new RegExp(`(id: "0${idx + 1}"[\\s\\S]*?start:\\s*)[0-9.]+(\\s*,\\s*end:\\s*)[0-9.]+`);
  html = html.replace(re, `$1${r.start}$2${r.end}`);
});
fs.writeFileSync("index.html", html);
console.log(JSON.stringify({ total, delays }));
')

TOTAL_DURATION=$(node -e "console.log(JSON.parse(process.argv[1]).total)" "$SYNC_JSON")
D1=$(node -e "console.log(JSON.parse(process.argv[1]).delays[0])" "$SYNC_JSON")
D2=$(node -e "console.log(JSON.parse(process.argv[1]).delays[1])" "$SYNC_JSON")
D3=$(node -e "console.log(JSON.parse(process.argv[1]).delays[2])" "$SYNC_JSON")
D4=$(node -e "console.log(JSON.parse(process.argv[1]).delays[3])" "$SYNC_JSON")

node -e '
const fs = require("fs"), path = require("path");
const { chromium } = require("playwright-core");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-webgl"] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  await page.goto("file://" + path.resolve("index.html") + "?render=1", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__shotflowReady === true, { timeout: 15000 });
  fs.writeFileSync("audio/sfx_master.wav", Buffer.from(await page.evaluate(() => window.exportSfxWav()), "base64"));
  const total = parseFloat(process.argv[1]), fps = 30, totalFrames = Math.ceil(total * fps);
  for (let f = 0; f < totalFrames; f++) {
    await page.evaluate(tt => window.renderAtTime(tt), f / fps);
    await page.screenshot({ path: `frames/f_${String(f).padStart(5, "0")}.jpg`, type: "jpeg", quality: 92 });
  }
  await browser.close();
})();
' "$TOTAL_DURATION"

ffmpeg -y -framerate 30 -i frames/f_%05d.jpg   -i audio/a01.mp3 -i audio/a02.mp3 -i audio/a03.mp3 -i audio/a04.mp3 -i audio/sfx_master.wav   -filter_complex "
    [1:a]adelay=${D1}|${D1}[v1]; [2:a]adelay=${D2}|${D2}[v2];
    [3:a]adelay=${D3}|${D3}[v3]; [4:a]adelay=${D4}|${D4}[v4];
    [5:a]volume=0.85[sfx];
    [v1][v2][v3][v4][sfx]amix=inputs=5:normalize=0,apad=whole_dur=${TOTAL_DURATION},loudnorm=I=-14:TP=-1.5:LRA=11[aout]
  "   -map 0:v -map "[aout]" -c:v libx264 -pix_fmt yuv420p -crf 17 -preset medium -c:a aac -b:a 192k -shortest out/final.mp4 -loglevel error

[ -n "$SHOTFLOW_CLI" ] && node "$SHOTFLOW_CLI" check out/final.mp4 --json --contact-sheet out/sheet.jpg || true
