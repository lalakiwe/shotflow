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

/** libx264 arguments shared by every MP4 encode. `fps` drives the keyframe interval (2 s). */
export function h264Args({ fps = 30, crf = 18, preset = "medium" } = {}) {
  const rate = Number(fps) > 0 ? Number(fps) : 30;
  const gop = Math.max(1, Math.round(rate * 2));
  return [
    "-c:v", "libx264",
    "-preset", preset,
    "-crf", String(crf),
    "-profile:v", "high",
    "-pix_fmt", "yuv420p",
    "-g", String(gop),
    "-keyint_min", String(gop),
    "-sc_threshold", "0",
    "-color_range", "tv",
    "-colorspace", "bt709",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
  ];
}
