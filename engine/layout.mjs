/**
 * ShotFlow Multi-Aspect Adaptive Layout Engine
 * Inspired by cth9191/animate & alexgreensh/anidoodle:
 * Re-lays out shapes, safe zones, and proportional typography for 9:16, 1:1, 4:5, and 16:9
 * from a single normalized coordinate definition (never cropped).
 */

import { SIZES } from "./presets.mjs";

export function createAdaptiveStage(sizeKey = "9:16") {
  const dim = SIZES[sizeKey] || SIZES["9:16"];
  const isPortrait = dim.height > dim.width;
  const isSquare = dim.width === dim.height;

  const safeZone = isPortrait
    ? { top: 0.10, bottom: 0.20, left: 0.065, right: 0.065 }
    : isSquare
      ? { top: 0.08, bottom: 0.12, left: 0.07, right: 0.07 }
      : { top: 0.08, bottom: 0.10, left: 0.06, right: 0.06 };

  const minSide = Math.min(dim.width, dim.height);

  return {
    sizeKey,
    width: dim.width,
    height: dim.height,
    isPortrait,
    isSquare,
    safeZone,
    x(normX) {
      return Number((normX * dim.width).toFixed(2));
    },
    y(normY) {
      return Number((normY * dim.height).toFixed(2));
    },
    safeRect() {
      return {
        x: Math.round(safeZone.left * dim.width),
        y: Math.round(safeZone.top * dim.height),
        w: Math.round((1 - safeZone.left - safeZone.right) * dim.width),
        h: Math.round((1 - safeZone.top - safeZone.bottom) * dim.height),
      };
    },
    fontPx(scale = 0.045) {
      return Math.max(12, Math.round(minSide * scale));
    },
  };
}
