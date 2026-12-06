// Generates per-shot pixel-accurate foreground character alpha mattes (Apple Vision + ROI)
// + directionally inpainted background plates for Hybrid WebGL 2.5D animation.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SHOT_MASKS = [
  // 0: 01A (Haru in lower-right alley)
  { blobs: [{ cx: 0.66, cy: 0.22, rx: 0.20, ry: 0.16 }], clipMaxU: 1.0 },
  // 1: 01B (Haru waving left paw on viewer's left; keep stall pillar on right locked)
  { blobs: [{ cx: 0.46, cy: 0.31, rx: 0.30, ry: 0.28 }], clipMaxU: 0.78 },
  // 2: 02A (Haru's paw on lower-left counter; keep clay pot locked)
  { blobs: [{ cx: 0.25, cy: 0.16, rx: 0.26, ry: 0.18 }], clipMaxU: 0.50 },
  // 3: 02B (Haru behind counter on left; keep clay pot on right locked)
  { blobs: [{ cx: 0.30, cy: 0.42, rx: 0.32, ry: 0.30 }], clipMaxU: 0.62, vWeight: 0.30 },
  // 4: 03A (Haru in upper-right watching pour-over rice)
  { blobs: [{ cx: 0.78, cy: 0.62, rx: 0.24, ry: 0.20 }], clipMaxU: 1.0, vWeight: 0.30 },
  // 5: 03B (Haru on right watching rice bowl on left)
  { blobs: [{ cx: 0.78, cy: 0.40, rx: 0.28, ry: 0.34 }], clipMaxU: 1.0, vWeight: 0.30 },
  // 6: 04A (Haru sitting on stool on right)
  { blobs: [{ cx: 0.68, cy: 0.32, rx: 0.26, ry: 0.26 }], clipMaxU: 1.0, vWeight: 0.40 },
  // 7: 04B (Haru smiling behind table — exclude bowl below v=0.27)
  { blobs: [{ cx: 0.54, cy: 0.52, rx: 0.38, ry: 0.25 }], clipMaxU: 1.0, vWeight: 0.45 },
  // 8: 05A (Haru behind table presenting braised pork rice — exclude bowl below v=0.27)
  { blobs: [{ cx: 0.48, cy: 0.52, rx: 0.36, ry: 0.25 }], clipMaxU: 1.0 },
  // 9: 05B (Haru waving goodbye on left)
  { blobs: [{ cx: 0.41, cy: 0.34, rx: 0.28, ry: 0.28 }], clipMaxU: 1.0 },
];

(async () => {
  const dir = __dirname;
  const ids = ["01a", "01b", "02a", "02b", "03a", "03b", "04a", "04b", "05a", "05b"];
  const browser = await chromium.launch();
  const page = await browser.newPage();

  const outList = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const b64 = fs.readFileSync(path.join(dir, `assets/plate_${id}_hd.jpg`)).toString("base64");
    const maskPath = path.join(dir, `assets/masks/mask_${id}.png`);
    const maskB64 = fs.existsSync(maskPath) ? fs.readFileSync(maskPath).toString("base64") : "";
    const maskSpec = SHOT_MASKS[i];

    const res = await page.evaluate(async ({ b64, maskB64, maskSpec }) => {
      const img = new Image();
      img.src = "data:image/jpeg;base64," + b64;
      await new Promise((r) => { img.onload = r; });

      const w = 450, h = 800;
      const srcC = document.createElement("canvas");
      srcC.width = w; srcC.height = h;
      const sctx = srcC.getContext("2d");
      sctx.drawImage(img, 0, 0, w, h);
      const sd = sctx.getImageData(0, 0, w, h).data;

      let md = null;
      if (maskB64) {
        const mImg = new Image();
        mImg.src = "data:image/png;base64," + maskB64;
        await new Promise((r) => { mImg.onload = r; });
        const mC = document.createElement("canvas");
        mC.width = w; mC.height = h;
        const mctx = mC.getContext("2d");
        mctx.drawImage(mImg, 0, 0, w, h);
        md = mctx.getImageData(0, 0, w, h).data;
      }

      const alpha = new Float32Array(w * h);
      for (let y = 0; y < h; y++) {
        const v = 1.0 - y / (h - 1);
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          const u = x / (w - 1);
          if (u > maskSpec.clipMaxU) { alpha[idx] = 0; continue; }
          let maxA = 0;
          for (const b of maskSpec.blobs) {
            const dx = (u - b.cx) / b.rx;
            const dy = (v - b.cy) / b.ry;
            const d = Math.hypot(dx, dy);
            const a = d <= 0.82 ? 1.0 : Math.max(0, Math.min(1, 1.0 - (d - 0.82) / 0.24));
            const sa = a * a * (3 - 2 * a);
            if (sa > maxA) maxA = sa;
          }
          if (maskSpec.clipMaxU < 0.99 && u > maskSpec.clipMaxU - 0.03) {
            maxA *= Math.max(0, (maskSpec.clipMaxU - u) / 0.03);
          }
          if (md) {
            const visA = md[idx * 4] / 255.0;
            const cleanVis = Math.max(0, Math.min(1, (visA - 0.16) / 0.74));
            maxA *= cleanVis * cleanVis * (3 - 2 * cleanVis);
          }
          alpha[idx] = maxA;
        }
      }

      const fgC = document.createElement("canvas");
      fgC.width = w; fgC.height = h;
      const fgCtx = fgC.getContext("2d");
      const fgImg = fgCtx.createImageData(w, h);
      for (let idx = 0; idx < w * h; idx++) {
        const i4 = idx * 4;
        fgImg.data[i4] = sd[i4];
        fgImg.data[i4 + 1] = sd[i4 + 1];
        fgImg.data[i4 + 2] = sd[i4 + 2];
        fgImg.data[i4 + 3] = Math.round(alpha[idx] * 255);
      }
      fgCtx.putImageData(fgImg, 0, 0);

      const bgImg = new ImageData(new Uint8ClampedArray(sd), w, h);
      const bd = bgImg.data;
      const rawHole = new Uint8Array(w * h);
      for (let idx = 0; idx < w * h; idx++) rawHole[idx] = alpha[idx] > 0.10 ? 1 : 0;
      const hole = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!rawHole[y * w + x]) continue;
          for (let dy = -2; dy <= 2; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -2; dx <= 2; dx++) {
              const xx = x + dx;
              if (xx >= 0 && xx < w) hole[yy * w + xx] = 1;
            }
          }
        }
      }

      const hFill = new Float32Array(w * h * 3);
      for (let y = 0; y < h; y++) {
        let lastL = -1;
        const leftIdx = new Int32Array(w).fill(-1);
        for (let x = 0; x < w; x++) { if (!hole[y * w + x]) lastL = x; leftIdx[x] = lastL; }
        let lastR = -1;
        const rightIdx = new Int32Array(w).fill(-1);
        for (let x = w - 1; x >= 0; x--) { if (!hole[y * w + x]) lastR = x; rightIdx[x] = lastR; }
        for (let x = 0; x < w; x++) {
          const p3 = (y * w + x) * 3;
          if (!hole[y * w + x]) {
            const i4 = (y * w + x) * 4;
            hFill[p3] = sd[i4]; hFill[p3 + 1] = sd[i4 + 1]; hFill[p3 + 2] = sd[i4 + 2];
          } else {
            const lx = leftIdx[x], rx = rightIdx[x];
            if (lx >= 0 && rx >= 0) {
              const t = (x - lx) / Math.max(1, rx - lx);
              const l4 = (y * w + lx) * 4, r4 = (y * w + rx) * 4;
              hFill[p3] = sd[l4] * (1 - t) + sd[r4] * t;
              hFill[p3 + 1] = sd[l4 + 1] * (1 - t) + sd[r4 + 1] * t;
              hFill[p3 + 2] = sd[l4 + 2] * (1 - t) + sd[r4 + 2] * t;
            } else if (lx >= 0) {
              const l4 = (y * w + lx) * 4;
              hFill[p3] = sd[l4]; hFill[p3 + 1] = sd[l4 + 1]; hFill[p3 + 2] = sd[l4 + 2];
            } else if (rx >= 0) {
              const r4 = (y * w + rx) * 4;
              hFill[p3] = sd[r4]; hFill[p3 + 1] = sd[r4 + 1]; hFill[p3 + 2] = sd[r4 + 2];
            }
          }
        }
      }

      for (let x = 0; x < w; x++) {
        let lastT = -1;
        const topIdx = new Int32Array(h).fill(-1);
        for (let y = 0; y < h; y++) { if (!hole[y * w + x]) lastT = y; topIdx[y] = lastT; }
        for (let y = 0; y < h; y++) {
          if (!hole[y * w + x]) continue;
          const i4 = (y * w + x) * 4, p3 = (y * w + x) * 3;
          const ty = topIdx[y];
          if (ty >= 0) {
            const t4 = (ty * w + x) * 4;
            const vw = maskSpec.vWeight ?? 0.28;
            const hw = 1.0 - vw;
            bd[i4] = Math.round(hFill[p3] * hw + sd[t4] * vw);
            bd[i4 + 1] = Math.round(hFill[p3 + 1] * hw + sd[t4 + 1] * vw);
            bd[i4 + 2] = Math.round(hFill[p3 + 2] * hw + sd[t4 + 2] * vw);
          } else {
            bd[i4] = Math.round(hFill[p3]); bd[i4 + 1] = Math.round(hFill[p3 + 1]); bd[i4 + 2] = Math.round(hFill[p3 + 2]);
          }
        }
      }

      const bgC = document.createElement("canvas");
      bgC.width = w; bgC.height = h;
      const bgCtx = bgC.getContext("2d");
      bgCtx.putImageData(bgImg, 0, 0);
      const blurC = document.createElement("canvas");
      blurC.width = w; blurC.height = h;
      const blurCtx = blurC.getContext("2d");
      blurCtx.filter = "blur(6px)";
      blurCtx.drawImage(bgC, 0, 0);
      const bData = blurCtx.getImageData(0, 0, w, h).data;
      for (let idx = 0; idx < w * h; idx++) {
        if (hole[idx]) {
          const i4 = idx * 4;
          bd[i4] = Math.round(bd[i4] * 0.35 + bData[i4] * 0.65);
          bd[i4 + 1] = Math.round(bd[i4 + 1] * 0.35 + bData[i4 + 1] * 0.65);
          bd[i4 + 2] = Math.round(bd[i4 + 2] * 0.35 + bData[i4 + 2] * 0.65);
        }
      }
      bgCtx.putImageData(bgImg, 0, 0);

      return { bg: bgC.toDataURL("image/jpeg", 0.90), fg: fgC.toDataURL("image/png") };
    }, { b64, maskB64, maskSpec });

    outList.push(res);
  }

  await browser.close();
  fs.writeFileSync(path.join(dir, "assets/hybrid_layers.js"), "window.HYBRID_LAYERS = " + JSON.stringify(outList) + ";\n");
  console.log("Built 10 FG/BG layers ->", (fs.statSync(path.join(dir, "assets/hybrid_layers.js")).size / 1024 / 1024).toFixed(2), "MB");
})();
