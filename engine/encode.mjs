/**
 * Shared FFmpeg video encode settings so every mode writes the same kind of file:
 * H.264 High, yuv420p, limited range, BT.709 (converted and tagged), closed 2-second GOP.
 */

/**
 * Converts any decoded input (full-range RGB screenshots, full-range BT.601 JPEG, raw BGRA)
 * to limited-range BT.709 yuv420p exactly once, and tags the frames so no later stage has to guess.
 */
export const COLOR_VF =
  "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p," +
  "setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709";

export const FASTSTART = ["-movflags", "+faststart"];

/** Prepends extra video filters (e.g. fps or overlay chains) to the shared color conversion. */
export function colorVf(...before) {
  return [...before.filter(Boolean), COLOR_VF].join(",");
}

/**
 * libx264 arguments shared by every MP4 encode. `fps` and `gopSec` set the keyframe interval.
 * rc-lookahead is capped at 20 frames: with a GOP this short a longer lookahead buys nothing
 * and costs memory (about 125 MiB per 1080x1920 encode).
 */
export function h264Args({ fps = 30, crf = 18, preset = "medium", gopSec = 2 } = {}) {
  const rate = Number(fps) > 0 ? Number(fps) : 30;
  const gop = Math.max(1, Math.round(rate * gopSec));
  return [
    "-c:v", "libx264",
    "-preset", preset,
    "-crf", String(crf),
    "-profile:v", "high",
    "-pix_fmt", "yuv420p",
    "-g", String(gop),
    "-keyint_min", String(gop),
    "-sc_threshold", "0",
    "-x264-params", "rc-lookahead=20",
    "-color_range", "tv",
    "-colorspace", "bt709",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
  ];
}

/**
 * `-t` value for a mux whose picture lasts `seconds`. Printing n/fps with six decimals can round
 * down and trim the last frame, so 20 microseconds are added: enough to cover the rounding, far too
 * little to let the audio run measurably past the picture.
 */
export function muxDuration(seconds) {
  return (Number(seconds) + 0.00002).toFixed(6);
}

/**
 * MP4/MOV edit lists store durations in the movie timescale, which defaults to 1/1000 s.
 * A clip of 163 frames at 30 fps (5.4333 s) is then written as 5.433 s, and stream copies and
 * concatenation inherit the missing third of a millisecond as a short frame at every cut.
 * A timescale that is a multiple of the frame rate keeps every duration exact.
 * `fpsArg` is the rational string from parseFps ("30", "24000/1001").
 */
export function movieTimescaleArgs(fpsArg) {
  const [num] = String(fpsArg || "30").split("/").map(Number);
  const base = Number.isFinite(num) && num > 0 ? Math.round(num) : 30;
  return ["-movie_timescale", String(base >= 1000 ? base * 10 : base * 1000)];
}
