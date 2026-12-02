/**
 * ShotFlow GPU WebGL Probe & Sub-Frame Motion Blur Utilities
 * Inspired by cth9191/animate:
 * - Detects hardware GPU vs software SwiftShader rendering
 * - Provides deterministic sub-frame motion blur accumulation for Canvas 2D
 */

import { spawnSync } from "node:child_process";

export function probeWebGLStatus(chromePath) {
  if (!chromePath) {
    return { available: false, hardwareAccelerated: false, warning: "No Chrome/Chromium binary found." };
  }
  const res = spawnSync(
    chromePath,
    ["--headless", "--disable-gpu-sandbox", "--dump-dom", "about:blank"],
    { encoding: "utf8", timeout: 5000 }
  );
  const stderr = res.stderr || "";
  const isSwiftShader = /SwiftShader|software/i.test(stderr);
  return {
    available: res.status === 0,
    hardwareAccelerated: !isSwiftShader,
    renderer: isSwiftShader ? "SwiftShader (Software)" : "Hardware/Default",
    warning: isSwiftShader ? "WebGL is running on software rendering (SwiftShader); 3D scenes may render slower." : null,
  };
}

export function motionBlurAccumulate(ctx, width, height, drawFn, t, shutterSec = 1 / 60, samples = 4) {
  const n = Math.max(1, samples);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i < n; i++) {
    const subT = t - (i / n) * shutterSec;
    ctx.globalAlpha = 1 / (i + 1);
    drawFn(subT);
  }
  ctx.restore();
}
