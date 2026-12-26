import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { ENV_WITH_PATH } from "./env.mjs";

const require = createRequire(import.meta.url);

export const FONT_CACHE_DIR = process.env.SHOTFLOW_FONT_CACHE || path.join(os.homedir(), ".shotflow-cache", "fonts");

/**
 * Whether `name` is an icon ShotFlow can draw. Returns null when the icon set is not installed (then no
 * icon can be checked, and none is drawn).
 */
export function lucideIconExists(name) {
  try {
    const pkgDir = path.dirname(require.resolve("lucide-static/package.json"));
    return fs.existsSync(path.join(pkgDir, "icons", `${String(name).toLowerCase().replace(/[^a-z0-9-]/g, "")}.svg`));
  } catch {
    return null;
  }
}

/**
 * Loads an inline SVG string from lucide-static (1,800+ icons) at runtime.
 * Returns "" gracefully if lucide-static is not installed or icon name is unknown.
 */
export function loadLucideIcon(name, size = 32, stroke = "currentColor") {
  if (!name) return "";
  const safeName = String(name).toLowerCase().replace(/[^a-z0-9-]/g, "");
  try {
    const pkgDir = path.dirname(require.resolve("lucide-static/package.json"));
    const iconPath = path.join(pkgDir, "icons", `${safeName}.svg`);
    if (!fs.existsSync(iconPath)) return "";
    let svg = fs.readFileSync(iconPath, "utf8");
    svg = svg
      .replace(/width="[^"]*"/, `width="${size}"`)
      .replace(/height="[^"]*"/, `height="${size}"`)
      .replace(/stroke="[^"]*"/, `stroke="${stroke}"`);
    return svg;
  } catch {
    return "";
  }
}

let katexCssSource = null;
const katexFontData = new Map();

/**
 * KaTeX's stylesheet with the fonts this formula uses inlined as data URLs and the other font faces
 * removed. The stock stylesheet refers to `fonts/KaTeX_*.woff2` relative to itself; inlined into a page
 * with no base URL those never load and the formula falls back to system fonts.
 */
function katexCssFor(html) {
  const cssPath = require.resolve("katex/dist/katex.min.css");
  if (katexCssSource === null) katexCssSource = fs.readFileSync(cssPath, "utf8");
  const fontsDir = path.join(path.dirname(cssPath), "fonts");
  const classes = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));

  // A font family is used when some rule that sets it can match: every class its selector names is in the markup.
  const used = new Set(["KaTeX_Main"]);
  for (const [, selectors, body] of katexCssSource.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectors.includes("@font-face")) continue;
    const family = /font(?:-family)?:[^;]*?(KaTeX_\w+)/.exec(body)?.[1];
    if (!family || used.has(family)) continue;
    const matches = selectors.split(",").some((selector) => [...selector.matchAll(/\.([\w-]+)/g)].every((m) => classes.has(m[1])));
    if (matches) used.add(family);
  }

  return katexCssSource.replace(/@font-face\{([^}]*)\}/g, (_block, body) => {
    const family = /font-family:\s*(KaTeX_\w+)/.exec(body)?.[1];
    const file = /url\(fonts\/([\w-]+\.woff2)\)/.exec(body)?.[1];
    if (!family || !file || !used.has(family)) return "";
    if (!katexFontData.has(file)) {
      try {
        katexFontData.set(file, fs.readFileSync(path.join(fontsDir, file)).toString("base64"));
      } catch {
        katexFontData.set(file, null);
      }
    }
    const data = katexFontData.get(file);
    if (!data) return "";
    return `@font-face{${body.replace(/src:[^;}]*/, `src:url(data:font/woff2;base64,${data}) format("woff2")`)}}`;
  });
}

/**
 * Renders a LaTeX math expression via KaTeX at runtime (with graceful fallback).
 */
export async function renderKatex(latex, displayMode = true) {
  if (!latex) return { html: "", css: "" };
  try {
    const katexMod = await import("katex");
    const katex = katexMod.default || katexMod;
    const html = katex.renderToString(latex, { displayMode, throwOnError: false });
    let css = "";
    try {
      css = katexCssFor(html);
    } catch {
      css = "";
    }
    return { html, css };
  } catch {
    const escaped = String(latex).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return { html: `<code class="formula-fallback">${escaped}</code>`, css: "" };
  }
}

/**
 * Loads Rough.js browser bundle source string at runtime for sketch-style overlays.
 */
export function loadRoughJsInlineScript() {
  try {
    const roughPath = require.resolve("roughjs/bundled/rough.js");
    return fs.readFileSync(roughPath, "utf8");
  } catch {
    return "";
  }
}

/**
 * Loads any cached .woff2/.ttf fonts from ~/.shotflow-cache/fonts as inline @font-face CSS.
 * Also supports optional Google Fonts <link> stylesheet tag when online.
 */
export function loadCachedFontCss(googleFontFamilies = []) {
  const cssBlocks = [];
  if (fs.existsSync(FONT_CACHE_DIR)) {
    for (const file of fs.readdirSync(FONT_CACHE_DIR)) {
      const ext = path.extname(file).toLowerCase();
      if (ext !== ".woff2" && ext !== ".ttf") continue;
      const family = path.basename(file, ext).replace(/[_-]+/g, " ");
      const b64 = fs.readFileSync(path.join(FONT_CACHE_DIR, file)).toString("base64");
      const mime = ext === ".woff2" ? "font/woff2" : "font/ttf";
      const fmt = ext === ".woff2" ? "woff2" : "truetype";
      cssBlocks.push(
        `@font-face { font-family: '${family}'; src: url('data:${mime};base64,${b64}') format('${fmt}'); }`
      );
    }
  }
  const links = googleFontFamilies
    .filter(Boolean)
    .map((f) => `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(f)}:wght@400;600;700;800&display=swap" />`)
    .join("\n");
  return { inlineCss: cssBlocks.join("\n"), headLinks: links };
}

/**
 * Generates clean procedural transition SFX using pure FFmpeg (zero external audio assets).
 * Supported kinds: "whoosh" | "pop" | "chime"
 */
export function generateProceduralSfx(kind, outPath) {
  // Levels: narration peaks sit near 0 dBFS before the mix is normalized, so effects peak about 10 dB under
  // that (pop -10, chime -12, whoosh -11 dBFS). They were near -27 dBFS before and could not be heard.
  // FFmpeg's `sine` source has an amplitude of 0.125, hence the gains above 1.
  let filter;
  if (kind === "pop") {
    filter = "sine=frequency=520:duration=0.09,afade=t=in:d=0.01,afade=t=out:st=0.03:d=0.06,volume=2.5";
  } else if (kind === "chime") {
    filter = "sine=frequency=880:duration=0.35,afade=t=in:d=0.02,afade=t=out:st=0.10:d=0.25,volume=2.0";
  } else {
    filter = "anoisesrc=color=pink:duration=0.35:seed=20260,lowpass=f=900,highpass=f=180,afade=t=in:d=0.10,afade=t=out:st=0.18:d=0.17,volume=1.1";
  }

  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-f", "lavfi", "-i", filter, "-c:a", "libmp3lame", "-b:a", "128k", outPath],
    { env: ENV_WITH_PATH }
  );
  return outPath;
}
