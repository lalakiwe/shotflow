#!/usr/bin/env node
/**
 * ShotFlow Side-by-Side Reference Style Comparator
 * Inspired by cth9191/animate (compare.mjs).
 * Builds a side-by-side comparison PNG (Reference | ShotFlow Render) via ffmpeg
 * and extracts basic image dimensions & metadata into style_tokens.json.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
};

export function compareStyleImages(refPath, renderPath, outPath = "compare.png") {
  if (!fs.existsSync(refPath)) throw new Error(`Reference image not found: ${refPath}`);
  if (!fs.existsSync(renderPath)) throw new Error(`Rendered image not found: ${renderPath}`);

  execFileSync(
    "ffmpeg",
    [
      "-y", "-v", "error",
      "-i", refPath,
      "-i", renderPath,
      "-filter_complex",
      "[0:v]scale=-1:640[left];[1:v]scale=-1:640[right];[left][right]hstack=inputs=2",
      outPath,
    ],
    { env: ENV_WITH_PATH }
  );

  const probeRef = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", refPath], { encoding: "utf8", env: ENV_WITH_PATH })
  );
  const vs = (probeRef.streams || []).find((s) => s.codec_type === "video") || {};
  const tokensPath = path.join(path.dirname(path.resolve(outPath)), "style_tokens.json");
  const tokens = {
    reference: path.resolve(refPath),
    render: path.resolve(renderPath),
    comparisonSheet: path.resolve(outPath),
    referenceDimensions: { width: vs.width || 0, height: vs.height || 0 },
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(tokensPath, JSON.stringify(tokens, null, 2));
  return tokens;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [ref, ren, out = "compare.png"] = process.argv.slice(2);
  if (!ref || !ren) {
    console.error("Usage: node scripts/compare_style.mjs <ref-image> <render-image> [out.png]");
    process.exit(1);
  }
  const res = compareStyleImages(path.resolve(ref), path.resolve(ren), path.resolve(out));
  console.log(JSON.stringify(res, null, 2));
}
