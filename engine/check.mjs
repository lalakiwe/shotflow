import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ENV_WITH_PATH } from "./env.mjs";

const MAX_FFMPEG_BUFFER = 32 * 1024 * 1024;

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
    withinTolerance: integratedLufs !== null ? Math.abs(integratedLufs - -14.0) <= 2.5 : false,
  };
}

export function normalizeAudioLufs(inPath, outPath, targetLufs = -14) {
  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-i", inPath, "-c:v", "copy", "-af", `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11`, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outPath],
    { env: ENV_WITH_PATH }
  );
  return { outPath, targetLufs };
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
 * Generates a 3-column transition-triplet contact sheet for up to 6 cut timestamps:
 * each row captures [t-0.15s | t+0.05s | t+0.25s] to catch crossfade ghosting or jump cuts.
 */
export function generateTransitionTriplets(videoPath, cutTimes = [], outPath, opts = {}) {
  if (!fs.existsSync(videoPath)) throw new Error(`Video file not found: ${videoPath}`);
  const cuts = cutTimes
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0)
    .slice(0, opts.maxCuts || 6);
  if (cuts.length === 0) return { tripletsPath: null, cutsInspected: 0 };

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
    return { tripletsPath: outPath, cutsInspected: cuts.length };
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

  const [num, den] = (vStream?.r_frame_rate || "30/1").split("/").map(Number);
  const fps = den ? Number((num / den).toFixed(2)) : 30;
  const durationSec = Number(Number.parseFloat(probe.format?.duration || "0").toFixed(2));

  const probeErrors = [];

  // Black frame + freeze frame detection
  const vfRun = spawnSync(
    "ffmpeg",
    ["-i", videoPath, "-vf", "blackdetect=d=0.4:pix_th=0.10,freezedetect=n=0.003:d=3.0", "-f", "null", "-"],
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
  if (aStream) {
    const afRun = spawnSync(
      "ffmpeg",
      ["-i", videoPath, "-vn", "-af", "volumedetect", "-f", "null", "-"],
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
    if (opts.checkLufs) {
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
  if (opts.tripletsPath && Array.isArray(opts.cutTimes) && opts.cutTimes.length > 0) {
    const tripRes = generateTransitionTriplets(videoPath, opts.cutTimes, opts.tripletsPath, { durationSec });
    tripletsPath = tripRes.tripletsPath;
  }

  const audioTooQuiet = aStream && meanVolumeDb !== null && meanVolumeDb < -45;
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

  const passed =
    Boolean(vStream) &&
    durationSec > 0 &&
    probeErrors.length === 0 &&
    blackSegments.length === 0 &&
    freezeSegments.length === 0 &&
    !audioTooQuiet &&
    complianceIssues.length === 0 &&
    (beatAudit ? beatAudit.aligned : true) &&
    (duckingAudit ? duckingAudit.passed : true) &&
    (lufs && opts.strictLufs ? lufs.withinTolerance : true);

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
  if (audioTooQuiet) {
    actionableIssues.push({
      code: "AUDIO_TOO_QUIET",
      severity: "error",
      fix: "Normalize narration/mix to -14 LUFS.",
    });
  }
  if (lufs && !lufs.withinTolerance) {
    actionableIssues.push({
      code: "LUFS_OUT_OF_RANGE",
      severity: "warn",
      fix: "Run loudnorm=I=-14:TP=-1.5:LRA=11 during final mux.",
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
      durationSec,
    },
    audio: {
      present: Boolean(aStream),
      meanVolumeDb,
      maxVolumeDb,
      tooQuiet: Boolean(audioTooQuiet),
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
    },
    probeErrors,
    actionableIssues,
    contactSheetPath,
    tripletsPath,
    passed,
  };
}
