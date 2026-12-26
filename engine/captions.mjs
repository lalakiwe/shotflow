/**
 * Burns captions into a finished video, for modes whose picture is not drawn by the Mode 1B page
 * (Blender). The caption pill looks like Mode 1B's and sits in the same safe area.
 *
 * Each distinct caption line is drawn once in headless Chrome as a transparent full-frame PNG. The
 * overlay is then fed to FFmpeg one PNG per video frame, so a caption appears and disappears on exactly
 * the frame its time falls on (a concat list of stills is only accurate to 1/25 s).
 */
import { execFileSync, spawn } from "node:child_process";
import { ENV_WITH_PATH, findChrome, loadPlaywright, launchChrome } from "./env.mjs";
import { FASTSTART, h264Args, movieTimescaleArgs } from "./encode.mjs";
import { SIZES } from "./presets.mjs";
import { escapeHtml } from "./html.mjs";

/** Safe-area padding for a frame of this size: the preset with the nearest aspect ratio, scaled. */
/**
 * Caption text height as a share of the frame's short side, the same in every mode:
 * subtle 3.8% (41 px on 1080), bold 5% (54 px), large 6.6% (71 px).
 */
export const CAPTION_FONT_SHARE = { subtle: 0.038, bold: 0.05, large: 0.066 };

export function captionGeometry(width, height, mode = "bold") {
  const ratio = width / height;
  const nearest = Object.values(SIZES).reduce((best, size) =>
    Math.abs(size.width / size.height - ratio) < Math.abs(best.width / best.height - ratio) ? size : best
  );
  const scale = height / nearest.height;
  const minSide = Math.min(width, height);
  return {
    left: Math.round(nearest.safePadding.left * scale),
    right: Math.round(nearest.safePadding.right * scale),
    bottom: Math.round(nearest.safePadding.bottom * scale),
    fontPx: Math.max(12, Math.round(minSide * (CAPTION_FONT_SHARE[mode] || CAPTION_FONT_SHARE.bold))),
  };
}

function captionPage(text, { width, height, mode }) {
  const g = captionGeometry(width, height, mode);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${width}px; height: ${height}px; background: transparent; overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Noto Sans CJK TC", "Segoe UI", Roboto, sans-serif; }
  .sf-caption { position: fixed; left: ${g.left}px; right: ${g.right}px; bottom: ${g.bottom}px; display: flex; justify-content: center; }
  .sf-caption span { font-size: ${g.fontPx}px; line-height: 1.3; text-align: center; text-wrap: balance; padding: 0.35em 0.8em; border-radius: 0.5em;
    background: rgba(8, 10, 16, ${mode === "subtle" ? 0.5 : 0.72}); color: #ffffff; font-weight: ${mode === "subtle" ? 600 : 800}; }
  </style></head><body>${text ? `<div class="sf-caption"><span>${escapeHtml(text)}</span></div>` : ""}</body></html>`;
}

/** One transparent full-frame PNG per distinct text ("" gives an empty frame). Returns a Map text -> Buffer. */
export async function renderCaptionImages(texts, { width, height, mode = "bold", chromePath } = {}) {
  const { chromium } = await loadPlaywright();
  const browser = await launchChrome(chromium, { headless: true, executablePath: chromePath || findChrome() || undefined });
  const images = new Map();
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    for (const text of new Set(["", ...texts])) {
      await page.setContent(captionPage(text, { width, height, mode }), { waitUntil: "load" });
      images.set(text, await page.screenshot({ type: "png", omitBackground: true }));
    }
  } finally {
    await browser.close();
  }
  return images;
}

/**
 * Re-encodes `videoIn` to `videoOut` with `cues` (`[{ text, startSec, endSec }]`, in video time) burned in.
 * The audio stream is copied. Returns `{ frames, cuesShown }`.
 */
export async function burnCaptions(videoIn, videoOut, cues, opts = {}) {
  const probe = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,nb_frames:format=duration", "-of", "json", videoIn], {
      encoding: "utf8",
      env: ENV_WITH_PATH,
    })
  );
  const stream = probe.streams[0];
  const [num, den] = String(stream.r_frame_rate).split("/").map(Number);
  const fps = num / (den || 1);
  const frames = Number(stream.nb_frames) || Math.round(Number(probe.format.duration) * fps);
  const timed = (cues || []).filter((c) => c && c.text && c.endSec > c.startSec).sort((a, b) => a.startSec - b.startSec);
  const images = await renderCaptionImages(timed.map((c) => c.text), { width: stream.width, height: stream.height, mode: opts.mode || "bold", chromePath: opts.chromePath });

  const fpsArg = den && den !== 1 ? `${num}/${den}` : String(num);
  const args = [
    "-y", "-v", "error",
    "-i", videoIn,
    "-f", "image2pipe", "-vcodec", "png", "-framerate", fpsArg, "-i", "-",
    // The RGBA overlay is converted to the picture's range and matrix before blending.
    "-filter_complex", `[1:v]scale=out_range=tv:out_color_matrix=bt709,format=yuva420p[cap];[0:v][cap]overlay=0:0:format=yuv420:eof_action=pass[v];[v]format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709[out]`,
    "-map", "[out]", "-map", "0:a?",
    ...h264Args({ fps }), "-c:a", "copy", ...movieTimescaleArgs(fpsArg), ...FASTSTART,
    videoOut,
  ];
  const ff = spawn("ffmpeg", args, { env: ENV_WITH_PATH, stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  ff.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  ff.stdin.on("error", () => {});
  const done = new Promise((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg could not burn captions: ${stderr.trim().split(/\r?\n/).slice(-2).join(" | ")}`))));
  });
  let cueIndex = 0;
  for (let f = 0; f < frames; f++) {
    const t = (f + 0.5) / fps; // the middle of the frame decides which caption it shows
    while (cueIndex < timed.length && timed[cueIndex].endSec <= t) cueIndex++;
    const active = cueIndex < timed.length && timed[cueIndex].startSec <= t ? timed[cueIndex].text : "";
    if (!ff.stdin.write(images.get(active))) await new Promise((resolve) => ff.stdin.once("drain", resolve));
  }
  ff.stdin.end();
  await done;
  return { frames, cuesShown: timed.length };
}
