import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ENV_WITH_PATH } from "./env.mjs";

const MAX_FFMPEG_BUFFER = 32 * 1024 * 1024;

/** Markers ShotFlow writes into the comment tag of files it makes, so the check knows what they are. */
export const SHOTFLOW_TAGS = { silent: "shotflow:silent-by-request", draft: "shotflow:draft" };

/** Loudness within this many LU of -14 LUFS is on target (platforms normalize around -14). */
const LUFS_TOLERANCE_LU = 1.0;
/** Overall bitrate above this is more than a delivery file of up to 1080p needs (30 fps; 1.5x for higher frame rates). */
const BITRATE_WARN_MBPS = 12;
const BITRATE_WARN_MIN_MB = 20;

function formatProbeError(label, run) {
  if (run.error) return `${label}: ${run.error.message}`;
  const detail = (run.stderr || "").trim().split(/\r?\n/).slice(-3).join(" | ");
  return `${label}: exit ${run.status ?? run.signal}${detail ? ` (${detail})` : ""}`;
}

function parseMatches(stderr, regex) {
  const out = [];
  let m;
  while ((m = regex.exec(stderr)) !== null) {
    out.push(m.groups || m.slice(1));
  }
  return out;
}

function parseFreezeSegments(stderr, durationSec) {
  const segments = [];
  let openStart = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/freeze_start:\s*([\d.]+)/);
    if (startMatch) {
      openStart = startMatch[1];
      continue;
    }
    const durMatch = line.match(/freeze_duration:\s*([\d.]+)/);
    if (durMatch && openStart !== null) {
      segments.push({ start: openStart, duration: durMatch[1] });
      openStart = null;
    }
  }
  if (openStart !== null && Number.isFinite(durationSec)) {
    const dur = Number(Math.max(0, durationSec - Number(openStart)).toFixed(3));
    segments.push({ start: openStart, duration: String(dur) });
  }
  return segments;
}

export function measureLufs(mediaPath) {
  if (!fs.existsSync(mediaPath)) throw new Error(`Media file not found: ${mediaPath}`);
  const run = spawnSync(
    "ffmpeg",
    ["-i", mediaPath, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: MAX_FFMPEG_BUFFER }
  );
  if (run.error || run.status !== 0) {
    throw new Error(formatProbeError(`ffmpeg ebur128 probe failed for ${mediaPath}`, run));
  }
  const log = run.stderr || "";
  const iMatches = [...log.matchAll(/I:\s*([-\d.]+)\s*LUFS/g)];
  const tpMatches = [...log.matchAll(/Peak:\s*([-\d.]+)\s*dBFS/g)];
  const integratedLufs = iMatches.length ? Number(iMatches[iMatches.length - 1][1]) : null;
  const truePeakDbfs = tpMatches.length ? Number(tpMatches[tpMatches.length - 1][1]) : null;
  return {
    integratedLufs,
    truePeakDbfs,
    targetLufs: -14.0,
    toleranceLu: LUFS_TOLERANCE_LU,
    withinTolerance: integratedLufs !== null ? Math.abs(integratedLufs - -14.0) <= LUFS_TOLERANCE_LU : false,
  };
}

export function measureDuckingDb(voicePath, bgmPath) {
  const probeMean = (p) => {
    const r = spawnSync(
      "ffmpeg",
      ["-i", p, "-vn", "-af", "volumedetect", "-f", "null", "-"],
      { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: MAX_FFMPEG_BUFFER }
    );
    if (r.error || r.status !== 0) {
      throw new Error(formatProbeError(`ffmpeg volumedetect probe failed for ${p}`, r));
    }
    const m = (r.stderr || "").match(/mean_volume:\s*([-\d.]+)\s*dB/);
    return m ? Number(m[1]) : null;
  };
  const voiceDb = probeMean(voicePath);
  const bgmDb = probeMean(bgmPath);
  if (voiceDb === null || bgmDb === null) return null;
  return Number((voiceDb - bgmDb).toFixed(2));
}

export function checkTextOverArt(textBoxes = [], artBoxes = []) {
  const overlaps = [];
  for (const t of textBoxes) {
    for (const a of artBoxes) {
      const ix = Math.max(0, Math.min(t.x + t.w, a.x + a.w) - Math.max(t.x, a.x));
      const iy = Math.max(0, Math.min(t.y + t.h, a.y + a.h) - Math.max(t.y, a.y));
      if (ix > 4 && iy > 4) {
        overlaps.push({ textId: t.id || "text", artId: a.id || "art", overlapArea: Math.round(ix * iy) });
      }
    }
  }
  return { passed: overlaps.length === 0, overlaps };
}

/**
 * Generates a 3-column transition-triplet contact sheet, one row per cut (at most MAX_TRIPLET_CUTS):
 * each row captures [t-0.15s | t+0.05s | t+0.25s] to catch crossfade ghosting or jump cuts.
 * `cutsRequested` and `cutsInspected` say whether any cut was left out.
 */
export const MAX_TRIPLET_CUTS = 24;

export function generateTransitionTriplets(videoPath, cutTimes = [], outPath, opts = {}) {
  if (!fs.existsSync(videoPath)) throw new Error(`Video file not found: ${videoPath}`);
  const requested = cutTimes.map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  const cuts = requested.slice(0, opts.maxCuts || MAX_TRIPLET_CUTS);
  if (cuts.length === 0) return { tripletsPath: null, cutsInspected: 0, cutsRequested: 0 };

  let durationSec = opts.durationSec;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    const out = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath],
      { encoding: "utf8", env: ENV_WITH_PATH }
    ).trim();
    durationSec = Math.max(0.1, Number.parseFloat(out) || 1);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-triplets-"));
  const safeEnd = Math.max(0, durationSec - 0.05);
  try {
    let idx = 0;
    for (const cut of cuts) {
      const times = [
        Math.max(0, Math.min(safeEnd, cut - 0.15)),
        Math.max(0, Math.min(safeEnd, cut + 0.05)),
        Math.max(0, Math.min(safeEnd, cut + 0.25)),
      ];
      for (const t of times) {
        idx++;
        const framePath = path.join(tmpDir, `t_${String(idx).padStart(3, "0")}.png`);
        execFileSync(
          "ffmpeg",
          ["-y", "-v", "error", "-ss", t.toFixed(3), "-i", videoPath, "-frames:v", "1", "-vf", "scale=320:-2", framePath],
          { env: ENV_WITH_PATH }
        );
      }
    }
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-framerate",
        "1",
        "-i",
        path.join(tmpDir, "t_%03d.png"),
        "-vf",
        `tile=3x${cuts.length}`,
        "-frames:v",
        "1",
        outPath,
      ],
      { env: ENV_WITH_PATH }
    );
    return { tripletsPath: outPath, cutsInspected: cuts.length, cutsRequested: requested.length };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function checkVideo(videoPath, opts = {}) {
  if (!fs.existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }

  const probeJson = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_format", "-show_streams", "-of", "json", videoPath],
    { encoding: "utf8", env: ENV_WITH_PATH }
  );
  const probe = JSON.parse(probeJson);
  const vStream = (probe.streams || []).find((s) => s.codec_type === "video");
  const aStream = (probe.streams || []).find((s) => s.codec_type === "audio");

  const ratio = (value) => {
    const [n, d] = String(value || "").split("/").map(Number);
    return d ? n / d : NaN;
  };
  const nominalFps = ratio(vStream?.r_frame_rate);
  const averageFps = ratio(vStream?.avg_frame_rate);
  const fps = Number.isFinite(nominalFps) ? Number(nominalFps.toFixed(2)) : 30;
  // A constant-frame-rate file has matching nominal and average rates; a gap of more than 1% means frames are unevenly spaced.
  const variableFrameRate =
    Number.isFinite(nominalFps) && Number.isFinite(averageFps) && averageFps > 0 && Math.abs(nominalFps - averageFps) / nominalFps > 0.01;
  const durationSec = Number(Number.parseFloat(probe.format?.duration || "0").toFixed(2));
  // Tags ShotFlow writes into its own files (see SHOTFLOW_TAGS): silent on purpose, or a draft render.
  const fileComment = String(probe.format?.tags?.comment || "");
  const silentByRequest = fileComment.includes(SHOTFLOW_TAGS.silent);
  const isDraft = fileComment.includes(SHOTFLOW_TAGS.draft);
  const silentOk = Boolean(opts.silentOk) || silentByRequest;
  // Size and overall bitrate: a delivery file far above BITRATE_WARN_MBPS is reported (it uploads slowly and gains nothing).
  const fileBytes = Number(probe.format?.size) || fs.statSync(videoPath).size;
  const fileSizeMB = Number((fileBytes / 1e6).toFixed(1));
  const bitrateMbps = durationSec > 0 ? Number(((fileBytes * 8) / durationSec / 1e6).toFixed(1)) : 0;

  // Stream ends (start + duration): audio and video should finish together.
  const streamEnd = (st) => {
    const d = Number.parseFloat(st?.duration);
    return Number.isFinite(d) ? d + (Number.parseFloat(st?.start_time) || 0) : null;
  };
  const videoEndSec = streamEnd(vStream);
  const audioEndSec = streamEnd(aStream);
  const audioMinusVideoSec = videoEndSec !== null && audioEndSec !== null ? Number((audioEndSec - videoEndSec).toFixed(3)) : null;

  // Keyframe spacing (seeking and platform transcodes want a keyframe at least every ~2 s).
  let maxKeyframeIntervalSec = null;
  if (vStream) {
    const kf = spawnSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries", "frame=pts_time", "-of", "csv=p=0", videoPath],
      { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: MAX_FFMPEG_BUFFER }
    );
    const keys = (kf.stdout || "").split(/\s+/).map((x) => Number.parseFloat(x)).filter((n) => Number.isFinite(n));
    if (keys.length > 0 && videoEndSec !== null) {
      const gaps = keys.map((t, i) => (i + 1 < keys.length ? keys[i + 1] : videoEndSec) - t);
      maxKeyframeIntervalSec = Number(Math.max(...gaps).toFixed(3));
    }
  }

  const probeErrors = [];

  // Black frame + freeze frame detection
  const vfRun = spawnSync(
    "ffmpeg",
    ["-i", videoPath, "-vf", "blackdetect=d=0.1:pix_th=0.10,freezedetect=n=0.003:d=3.0", "-f", "null", "-"],
    { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: MAX_FFMPEG_BUFFER }
  );
  if (vfRun.error || vfRun.status !== 0) {
    probeErrors.push(formatProbeError("video_detect", vfRun));
  }
  const vfLog = vfRun.stderr || "";
  const blackSegments = parseMatches(
    vfLog,
    /black_start:(?<start>[\d.]+)\s+black_end:(?<end>[\d.]+)\s+black_duration:(?<duration>[\d.]+)/g
  );
  const freezeSegments = parseFreezeSegments(vfLog, durationSec);

  // Audio loudness + optional EBU R128 -14 LUFS check
  let meanVolumeDb = null;
  let maxVolumeDb = null;
  let lufs = null;
  let silenceSegments = [];
  const audioGaps = [];
  if (aStream) {
    const afRun = spawnSync(
      "ffmpeg",
      ["-i", videoPath, "-vn", "-af", "silencedetect=noise=-50dB:d=0.75,volumedetect", "-f", "null", "-"],
      { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: MAX_FFMPEG_BUFFER }
    );
    if (afRun.error || afRun.status !== 0) {
      probeErrors.push(formatProbeError("volumedetect", afRun));
    }
    const afLog = afRun.stderr || "";
    const meanMatch = afLog.match(/mean_volume:\s*([-\d.]+)\s*dB/);
    const maxMatch = afLog.match(/max_volume:\s*([-\d.]+)\s*dB/);
    if (meanMatch) meanVolumeDb = Number(meanMatch[1]);
    if (maxMatch) maxVolumeDb = Number(maxMatch[1]);
    silenceSegments = parseMatches(afLog, /silence_end:\s*(?<end>[\d.]+)\s*\|\s*silence_duration:\s*(?<duration>[\d.]+)/g).map((m) => ({
      start: Number((Number(m.end) - Number(m.duration)).toFixed(3)),
      end: Number(m.end),
      duration: Number(m.duration),
    }));
    // Packet continuity: every audio packet should start where the previous one ended. A hole shows up as
    // one packet "lasting" much longer than the rest (containers store the jump as a longer duration).
    const pkRun = spawnSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "a:0", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", videoPath],
      { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: MAX_FFMPEG_BUFFER }
    );
    if (pkRun.error || pkRun.status !== 0) {
      probeErrors.push(formatProbeError("audio packets", pkRun));
    } else {
      const packets = pkRun.stdout
        .split("\n")
        .map((line) => line.split(",").map(Number))
        .filter(([pts, dur]) => Number.isFinite(pts) && Number.isFinite(dur) && dur > 0);
      const nominal = packets.map(([, dur]) => dur).sort((x, y) => x - y)[Math.floor(packets.length / 2)] || 0;
      for (let i = 0; i < packets.length - 1 && nominal > 0; i++) {
        const [pts, dur] = packets[i];
        const step = Math.max(dur, packets[i + 1][0] - pts);
        if (step > nominal * 1.5) {
          audioGaps.push({ atSec: Number(pts.toFixed(3)), missingMs: Math.round((step - nominal) * 1000) });
        }
      }
    }
    // Loudness and true peak are always measured; --strict-lufs only tightens the pass criteria.
    if (opts.checkLufs !== false) {
      try {
        lufs = measureLufs(videoPath);
      } catch (err) {
        probeErrors.push(err.message);
      }
    }
  }

  // Optional 4x3 contact sheet for agent visual inspection
  let contactSheetPath = opts.contactSheetPath || null;
  if (contactSheetPath) {
    const tileFps = Math.max(0.1, 12 / Math.max(1, durationSec));
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-i",
        videoPath,
        "-vf",
        `fps=${tileFps.toFixed(4)},scale=360:-2,tile=4x3`,
        "-frames:v",
        "1",
        contactSheetPath,
      ],
      { env: ENV_WITH_PATH }
    );
  }

  // Optional transition-triplet contact sheet for ghosting/cut inspection
  let tripletsPath = null;
  let tripletCuts = null;
  if (opts.tripletsPath && Array.isArray(opts.cutTimes) && opts.cutTimes.length > 0) {
    const tripRes = generateTransitionTriplets(videoPath, opts.cutTimes, opts.tripletsPath, { durationSec });
    tripletsPath = tripRes.tripletsPath;
    tripletCuts = { inspected: tripRes.cutsInspected, requested: tripRes.cutsRequested };
  }

  const audioTooQuiet = aStream && meanVolumeDb !== null && meanVolumeDb < -45;
  // volumedetect bottoms out at -91 dB: a peak that low means there is no signal at all.
  const audioSilent = Boolean(aStream) && maxVolumeDb !== null && maxVolumeDb <= -90;
  const aiPeople = Boolean(opts.aiGeneratedPeople);
  const aiDisclosed = Boolean(opts.aiDisclosed);
  const complianceIssues = [];
  if (aiPeople && !aiDisclosed) {
    complianceIssues.push("EU AI Act Art. 50: AI-generated people require visible disclosure label (--ai-disclosed)");
  }

  let duckingAudit = null;
  if (opts.voicePath && opts.bgmPath) {
    try {
      const measured = measureDuckingDb(opts.voicePath, opts.bgmPath);
      if (measured !== null) duckingAudit = { duckingDb: measured, passed: measured >= 6.0 };
    } catch (err) {
      probeErrors.push(err.message);
    }
  } else if (typeof opts.duckingDb === "number") {
    duckingAudit = { duckingDb: opts.duckingDb, passed: opts.duckingDb >= 6.0 };
  }

  let beatAudit = null;
  if (Array.isArray(opts.beats) && Array.isArray(opts.cutTimes) && opts.cutTimes.length > 0 && opts.beats.length > 0) {
    const offsets = opts.cutTimes.map((cut) => {
      const nearest = opts.beats.reduce((best, b) => (Math.abs(b.timeSec - cut) < Math.abs(best - cut) ? b.timeSec : best), opts.beats[0].timeSec);
      return Number(Math.abs(nearest - cut).toFixed(3));
    });
    const maxOffsetSec = Math.max(...offsets);
    beatAudit = {
      aligned: maxOffsetSec <= (opts.beatToleranceSec ?? 0.35),
      maxOffsetSec,
      offsets,
      loudestMomentSec: opts.loudestMomentSec ?? null,
    };
  }

  const TRUE_PEAK_LIMIT_DBFS = -1.0;
  const truePeakTooHigh = Boolean(lufs && lufs.truePeakDbfs !== null && lufs.truePeakDbfs > TRUE_PEAK_LIMIT_DBFS);
  const farTooLoud = Boolean(lufs && lufs.integratedLufs !== null && lufs.integratedLufs > -9);
  const avMismatch = audioMinusVideoSec !== null && Math.abs(audioMinusVideoSec) > 0.1;
  const pixFmt = vStream?.pix_fmt || null;
  const isDeliveryCodec = ["h264", "hevc"].includes(vStream?.codec_name);
  const fullRange = pixFmt === "yuvj420p" || vStream?.color_range === "pc";
  const badPixFmt = isDeliveryCodec && pixFmt !== null && pixFmt !== "yuv420p" && pixFmt !== "yuvj420p";
  const missingColorTags = isDeliveryCodec && (!vStream?.color_space || vStream.color_space === "unknown" || !vStream?.color_range || vStream.color_range === "unknown");
  const longGop = isDeliveryCodec && maxKeyframeIntervalSec !== null && maxKeyframeIntervalSec > 2.5;

  const passed =
    Boolean(vStream) &&
    !variableFrameRate &&
    !avMismatch &&
    !truePeakTooHigh &&
    !farTooLoud &&
    !badPixFmt &&
    durationSec > 0 &&
    probeErrors.length === 0 &&
    blackSegments.length === 0 &&
    freezeSegments.length === 0 &&
    (!audioTooQuiet || (audioSilent && silentOk)) &&
    (!audioSilent || silentOk) &&
    audioGaps.length === 0 &&
    complianceIssues.length === 0 &&
    (beatAudit ? beatAudit.aligned : true) &&
    (duckingAudit ? duckingAudit.passed : true) &&
    (lufs && opts.strictLufs ? lufs.withinTolerance : true);

  const bitrateLimit = BITRATE_WARN_MBPS * (fps > 31 ? 1.5 : 1) * Math.max(1, ((vStream?.width || 0) * (vStream?.height || 0)) / (1920 * 1080));
  const bitrateHigh = bitrateMbps > bitrateLimit && fileSizeMB > BITRATE_WARN_MIN_MB;
  const actionableIssues = [];
  if (probeErrors.length > 0) {
    actionableIssues.push({
      code: "PROBE_ERROR",
      severity: "error",
      fix: `Fix failing FFmpeg QC probe(s): ${probeErrors.join("; ")}`,
    });
  }
  if (blackSegments.length > 0) {
    actionableIssues.push({
      code: "BLACK_FRAMES",
      severity: "error",
      fix: "Eliminate black frame gaps at listed timestamps before final render.",
    });
  }
  if (freezeSegments.length > 0) {
    actionableIssues.push({
      code: "FREEZE_FRAMES",
      severity: "warn",
      fix: "Add micro-motion or shorten static holds > 3s.",
    });
  }
  if (variableFrameRate) {
    actionableIssues.push({
      code: "VFR",
      severity: "error",
      fix: `Frame timing is uneven (nominal ${nominalFps.toFixed(3)} fps, average ${averageFps.toFixed(3)} fps). Re-encode at a constant frame rate.`,
    });
  }
  if (avMismatch) {
    actionableIssues.push({
      code: "AV_DURATION_MISMATCH",
      severity: "error",
      fix: `Audio ends ${Math.abs(audioMinusVideoSec)}s ${audioMinusVideoSec > 0 ? "after" : "before"} the video. Pad or trim the audio to the picture length.`,
    });
  }
  if (truePeakTooHigh) {
    actionableIssues.push({
      code: "TRUE_PEAK",
      severity: "error",
      fix: `True peak ${lufs.truePeakDbfs} dBFS exceeds ${TRUE_PEAK_LIMIT_DBFS} dBTP; lower the gain or limit before encoding.`,
    });
  }
  if (farTooLoud) {
    actionableIssues.push({
      code: "LUFS_TOO_LOUD",
      severity: "error",
      fix: `Integrated loudness ${lufs.integratedLufs} LUFS is far above the -14 LUFS target.`,
    });
  }
  if (badPixFmt) {
    actionableIssues.push({
      code: "PIX_FMT",
      severity: "error",
      fix: `Pixel format ${pixFmt} is not widely playable; deliver yuv420p.`,
    });
  }
  if (fullRange) {
    actionableIssues.push({
      code: "FULL_RANGE",
      severity: "warn",
      fix: "Video is full range; convert to limited range (scale=out_range=tv) for consistent playback.",
    });
  }
  if (missingColorTags) {
    actionableIssues.push({
      code: "COLOR_TAGS",
      severity: "warn",
      fix: "Color range/matrix are not tagged; players will guess. Tag as tv / bt709.",
    });
  }
  if (longGop) {
    actionableIssues.push({
      code: "LONG_GOP",
      severity: "warn",
      fix: `Longest keyframe interval is ${maxKeyframeIntervalSec}s; use a GOP of about 2 s (-g 2*fps).`,
    });
  }
  if (audioGaps.length > 0) {
    actionableIssues.push({
      code: "AUDIO_GAP",
      severity: "error",
      fix: `Audio timestamps ${audioGaps.map((g) => `skip ${g.missingMs} ms at ${g.atSec.toFixed(2)} s`).join(", ")}: the track holds less sound than its length. Re-encode the audio from a continuous source.`,
    });
  }
  if (audioSilent) {
    // One message for one problem: gaps, level and loudness advice do not apply to a track with no signal.
    // Silence is an error unless the caller says it is intended (opts.silentOk / --silent-ok).
    actionableIssues.push({
      code: "AUDIO_SILENT",
      severity: silentOk ? "info" : "error",
      fix: silentByRequest
        ? "The audio track is silent for the whole video: ShotFlow made this file without sound on purpose (no --audio was given)."
        : opts.silentOk
        ? "The audio track is silent for the whole video (accepted: --silent-ok)."
        : "The audio track is silent for the whole video. If that is intended, run check with --silent-ok. Otherwise add sound and render again: narration (render without --no-tts), a music bed (assets/bgm.wav), or for a parallax render --audio <file>.",
    });
  }
  if (silenceSegments.length > 0 && !audioSilent) {
    actionableIssues.push({
      code: "SILENCE_GAP",
      severity: "warn",
      fix: `Audio is silent for ${silenceSegments.map((x) => `${x.duration}s at ${x.start}s`).join(", ")}; confirm these pauses are intended.`,
    });
  }
  if (vStream && !aStream) {
    actionableIssues.push({
      code: "NO_AUDIO",
      severity: "warn",
      fix: "No audio stream; some platforms reject or mishandle video-only uploads.",
    });
  }
  if (audioTooQuiet && !audioSilent) {
    actionableIssues.push({
      code: "AUDIO_TOO_QUIET",
      severity: "error",
      fix: "Normalize narration/mix to -14 LUFS.",
    });
  }
  if (lufs && !lufs.withinTolerance && !audioSilent) {
    actionableIssues.push({
      code: "LUFS_OUT_OF_RANGE",
      severity: "warn",
      fix: `Integrated loudness is ${lufs.integratedLufs} LUFS; the target is -14 (within ${LUFS_TOLERANCE_LU} LU). Render again without --no-lufs, or run 'shotflow master <file>' (a fixed gain of ${(-14 - lufs.integratedLufs).toFixed(1)} dB, with a limiter if peaks would pass -1.5 dBTP).`,
    });
  }
  if (isDraft) {
    actionableIssues.push({
      code: "DRAFT_RENDER",
      severity: "warn",
      fix: "This file is a draft render (reduced size or frame rate, preview quality). Render the final ('shotflow blender render <dir> --final', or '--final --eevee') before delivering.",
    });
  }
  if (bitrateHigh) {
    actionableIssues.push({
      code: "BITRATE_HIGH",
      severity: "warn",
      fix: `The file is ${bitrateMbps} Mb/s (${fileSizeMB} MB for ${durationSec} s), more than a ${vStream?.width || 0}x${vStream?.height || 0} delivery needs. Re-encode with a quality setting (for example ffmpeg -c:v libx264 -crf 18 -preset slow) unless you need a mezzanine file.`,
    });
  }
  if (complianceIssues.length > 0) {
    actionableIssues.push({
      code: "COMPLIANCE",
      severity: "error",
      fix: complianceIssues.join("; "),
    });
  }
  if (beatAudit && !beatAudit.aligned) {
    actionableIssues.push({
      code: "BEAT_MISALIGNED",
      severity: "warn",
      fix: "Snap cut timestamps within 0.35s of detected beats.",
    });
  }
  if (duckingAudit && !duckingAudit.passed) {
    actionableIssues.push({
      code: "INSUFFICIENT_DUCKING",
      severity: "warn",
      fix: "Lower BGM gain so voice-to-BGM separation is >= 6 dB.",
    });
  }

  return {
    video: {
      path: videoPath,
      width: vStream?.width || 0,
      height: vStream?.height || 0,
      fps,
      averageFps: Number.isFinite(averageFps) ? Number(averageFps.toFixed(3)) : null,
      variableFrameRate,
      durationSec,
      codec: vStream?.codec_name || null,
      bitrateMbps,
      fileSizeMB,
      pixFmt,
      colorRange: vStream?.color_range || null,
      colorSpace: vStream?.color_space || null,
      maxKeyframeIntervalSec,
    },
    sync: { videoEndSec, audioEndSec, audioMinusVideoSec },
    audio: {
      present: Boolean(aStream),
      meanVolumeDb,
      maxVolumeDb,
      tooQuiet: Boolean(audioTooQuiet),
      silent: audioSilent,
      gaps: audioGaps,
      lufs,
    },
    beatAudit,
    duckingAudit,
    compliance: {
      aiGeneratedPeople: aiPeople,
      aiDisclosed,
      issues: complianceIssues,
    },
    issues: {
      blackSegments,
      freezeSegments,
      silenceSegments,
    },
    probeErrors,
    actionableIssues,
    contactSheetPath,
    tripletsPath,
    tripletCuts,
    passed,
  };
}
