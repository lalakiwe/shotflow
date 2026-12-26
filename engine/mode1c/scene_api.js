// Mode 1C scene toolkit. This file is inlined into the Mode 1C page (it is not an ES module): it uses
// the page's own `ctx`, `W`, `H`, `clamp`, `easeOutExpo`, `springOut`, `createRNG`, `slicePolyline`,
// `drawAdaptiveStroke`, `drawAdaptiveWash` and `wrapLines`.
//
// A scene file (scene.js) defines  SHOTFLOW_SCENE = { drawBeat(ctx, s) { ... } }  and draws one beat
// with the `s` object built here. Every helper is a pure function of the time `s.t`, so the same frame
// is drawn in the preview, in the render and in any style. The strokes and fills go through the active
// style kit, so switching the style changes how things are drawn, not only their colours.

/* global ctx, W, H, clamp, easeOutExpo, springOut, createRNG, slicePolyline, drawAdaptiveStroke, drawAdaptiveWash, wrapLines */

// Filled in by createSceneApi on every frame; read by window.sceneAudit().
const sceneStats = { elements: 0, texts: [] };

function sceneArea(isPortrait) {
  // Free space between the title heading and the tallest caption card.
  const top = H * (isPortrait ? 0.11 : 0.1) + Math.round(W * 0.09);
  // The tallest card the render draws: two caption lines (see MODE1C_CAPTION in engine/preview.mjs).
  const cardH = Math.round(Math.min(W, H) * (0.105 + 2 * 0.062));
  const bottom = H - cardH - H * (isPortrait ? 0.14 : 0.09) - Math.round(Math.min(W, H) * 0.02);
  const x = Math.round(W * 0.07);
  return { x, y: Math.round(top), w: W - x * 2, h: Math.round(bottom - top), cx: W * 0.5, cy: Math.round((top + bottom) / 2) };
}

function createSceneApi(env) {
  const { kit, beat, index, local, dur, t, boil, pal, dark } = env;
  const isPortrait = W < H;
  const area = sceneArea(isPortrait);
  const p = clamp(local / Math.max(0.2, dur), 0, 1);
  const unit = Math.min(area.w, area.h);
  sceneStats.elements = 0;
  sceneStats.texts = [];

  const lerp = (a, b, x) => a + (b - a) * x;
  // Progress of element i of n: the elements start one after another over the first `span` of the beat
  // and each takes `each` seconds to arrive (eased).
  const reveal = (i, n, span = 0.55, each = 0.6) => {
    const startAt = (dur * span * i) / Math.max(1, n);
    return easeOutExpo(clamp((local - startAt) / each, 0, 1));
  };
  // Progress that starts when the narration says `word` (falls back to `fallback` seconds into the beat).
  const said = (word, fallback = 0.3, each = 0.6) => {
    const bare = (v) => String(v || "").toLowerCase().replace(/\s+/g, "");
    const needle = bare(word);
    const words = beat.words || [];
    let hit = needle ? words.find((w) => bare(w.text).includes(needle)) : null;
    if (!hit && needle) {
      // The word may be spread over several timed entries (Chinese is timed character by character, and
      // the voice service splits words where it likes): the entry that holds its first character counts.
      const parts = words.map((w) => bare(w.text));
      const at = parts.join("").indexOf(needle);
      for (let i = 0, pos = 0; at >= 0 && i < parts.length; pos += parts[i].length, i++) {
        if (at < pos + parts[i].length) {
          hit = words[i];
          break;
        }
      }
    }
    const startAt = hit ? hit.startSec - beat.start : fallback;
    return easeOutExpo(clamp((local - startAt) / each, 0, 1));
  };
  // A slow, endless offset for secondary motion (steam, leaves, floating dust): returns [dx, dy].
  const drift = (seed = 1, amp = 4, speed = 1) => [Math.sin(t * 0.9 * speed + seed * 1.7) * amp, Math.cos(t * 0.7 * speed + seed * 2.3) * amp * 0.6];
  // Fade + rise + scale entrance around (x, y); draws nothing while progress is 0.
  const enter = (progress, x, y, draw) => {
    const e = clamp(progress, 0, 1);
    if (e <= 0.001) return;
    ctx.save();
    ctx.globalAlpha *= e;
    ctx.translate(x, y + (1 - e) * unit * 0.04);
    ctx.scale(0.94 + 0.06 * e, 0.94 + 0.06 * e);
    ctx.translate(-x, -y);
    draw();
    ctx.restore();
  };

  // A line through `points` ([[x, y], ...]) in the style's own stroke, drawn progressively.
  const stroke = (points, opts = {}) => {
    const progress = opts.progress === undefined ? 1 : opts.progress;
    const pts = slicePolyline(points, progress);
    if (pts.length < 2) return;
    sceneStats.elements++;
    ctx.save();
    if (opts.alpha !== undefined) ctx.globalAlpha *= opts.alpha;
    drawAdaptiveStroke(kit, pts, opts.color || pal.ink, opts.width || Math.max(2, unit * 0.006), boil + (opts.seed || 0));
    ctx.restore();
  };
  // A soft area of colour in the style's own fill (watercolour bloom, halftone dots, pixels, ...).
  const wash = (x, y, rx, ry, opts = {}) => {
    const progress = clamp(opts.progress === undefined ? 1 : opts.progress, 0, 1);
    if (progress <= 0.001) return;
    sceneStats.elements++;
    drawAdaptiveWash(kit, x, y, rx * (0.6 + 0.4 * progress), ry * (0.6 + 0.4 * progress), opts.color || pal.primary, (opts.alpha === undefined ? 0.3 : opts.alpha) * progress);
  };
  // A closed outline: pencil first (first half of `progress`), then its colour washes in.
  const shape = (points, opts = {}) => {
    const progress = clamp(opts.progress === undefined ? 1 : opts.progress, 0, 1);
    if (progress <= 0.001 || points.length < 3) return;
    sceneStats.elements++;
    const closed = points.concat([points[0]]);
    const fillP = clamp((progress - 0.4) / 0.6, 0, 1);
    if (opts.fill && fillP > 0 && typeof kit.washFill === "function") {
      // The style paints its own fill (pencil-watercolour: a wash, not flat colour).
      ctx.save();
      ctx.globalAlpha *= fillP;
      kit.washFill(ctx, points, opts.fill, opts.alpha === undefined ? 0.85 : opts.alpha, opts.seed || 1);
      ctx.restore();
    } else if (opts.fill && fillP > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
      ctx.closePath();
      ctx.clip();
      const xs = points.map((q) => q[0]);
      const ys = points.map((q) => q[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const rx = (Math.max(...xs) - Math.min(...xs)) / 2;
      const ry = (Math.max(...ys) - Math.min(...ys)) / 2;
      ctx.globalAlpha *= (opts.alpha === undefined ? 0.85 : opts.alpha) * fillP;
      ctx.fillStyle = opts.fill;
      ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
      // The style's own texture on top of the flat colour (bloom, dots, grain), kept inside the outline.
      drawAdaptiveWash(kit, cx, cy, rx * 1.1, ry * 1.1, opts.shade || pal.ink, 0.1 * fillP);
      ctx.restore();
    }
    if (opts.stroke !== null) {
      const pts = slicePolyline(closed, clamp(progress / 0.6, 0, 1));
      if (pts.length >= 2) drawAdaptiveStroke(kit, pts, opts.stroke || pal.ink, opts.width || Math.max(2, unit * 0.006), boil + (opts.seed || 0));
    }
  };
  const ellipsePoints = (x, y, rx, ry, steps = 28) => Array.from({ length: steps }, (_, i) => [x + Math.cos((i / steps) * Math.PI * 2) * rx, y + Math.sin((i / steps) * Math.PI * 2) * ry]);
  const ellipse = (x, y, rx, ry, opts = {}) => shape(ellipsePoints(x, y, rx, ry), opts);
  const circle = (x, y, r, opts = {}) => ellipse(x, y, r, r, opts);
  const rect = (x, y, w, h, opts = {}) => shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], opts);

  // Text with a three-property entrance. Its box is recorded so the render can check the safe area.
  const text = (value, x, y, opts = {}) => {
    const progress = clamp(opts.progress === undefined ? 1 : opts.progress, 0, 1);
    const size = Math.round(opts.size || unit * 0.06);
    const font = (opts.weight || 700) + " " + size + "px " + (opts.font || "'PingFang TC', 'Noto Sans TC', -apple-system, BlinkMacSystemFont, sans-serif");
    const lines = opts.maxWidth ? wrapLines(String(value), opts.maxWidth, font) : [String(value)];
    ctx.save();
    ctx.font = font;
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
    ctx.restore();
    const lineH = size * 1.3;
    const align = opts.align || "center";
    const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
    sceneStats.texts.push({ text: lines.join(" "), x: Math.round(left), y: Math.round(y - size), w: Math.round(width), h: Math.round(lineH * lines.length), shown: progress > 0.5 });
    if (progress <= 0.001) return;
    sceneStats.elements++;
    enter(progress, x, y, () => {
      ctx.font = font;
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = opts.color || pal.ink;
      lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineH));
    });
  };

  return {
    ctx, W, H, t, local, dur, p, index, beat, boil, kit, pal, dark, area, unit,
    clamp, lerp, ease: easeOutExpo, spring: springOut, rng: (seed) => createRNG(seed),
    reveal, said, drift, enter, stroke, wash, shape, ellipse, circle, rect, text,
  };
}
