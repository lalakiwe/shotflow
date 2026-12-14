import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";

const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME}/.shotflow-venv/bin:${process.env.PATH || ""}`,
};

function parseMatches(stderr, regex) {
  const out = [];
  let m;
  while ((m = regex.exec(stderr)) !== null) {
    out.push(m.groups || m.slice(1));
  }
  return out;
}

export function measureLufs(mediaPath) {
  if (!fs.existsSync(mediaPath)) throw new Error(`Media file not found: ${mediaPath}`);
  const run = spawnSync(
    "ffmpeg",
    ["-i", mediaPath, "-af", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8", env: ENV_WITH_PATH }
  );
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
    const r = spawnSync("ffmpeg", ["-i", p, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8", env: ENV_WITH_PATH });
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

  // Black frame + freeze frame detection
  const vfRun = spawnSync(
    "ffmpeg",
    ["-i", videoPath, "-vf", "blackdetect=d=0.4:pix_th=0.10,freezedetect=n=0.003:d=3.0", "-f", "null", "-"],
    { encoding: "utf8", env: ENV_WITH_PATH }
  );
  const vfLog = vfRun.stderr || "";
  const blackSegments = parseMatches(
    vfLog,
    /black_start:(?<start>[\d.]+)\s+black_end:(?<end>[\d.]+)\s+black_duration:(?<duration>[\d.]+)/g
  );
  const freezeSegments = parseMatches(
    vfLog,
    /freeze_start:\s*(?<start>[\d.]+)[\s\S]*?freeze_duration:\s*(?<duration>[\d.]+)/g
  );

  // Audio loudness + optional EBU R128 -14 LUFS check
  let meanVolumeDb = null;
  let maxVolumeDb = null;
  let lufs = null;
  if (aStream) {
    const afRun = spawnSync(
      "ffmpeg",
      ["-i", videoPath, "-af", "volumedetect", "-f", "null", "-"],
      { encoding: "utf8", env: ENV_WITH_PATH }
    );
    const afLog = afRun.stderr || "";
    const meanMatch = afLog.match(/mean_volume:\s*([-\d.]+)\s*dB/);
    const maxMatch = afLog.match(/max_volume:\s*([-\d.]+)\s*dB/);
    if (meanMatch) meanVolumeDb = Number(meanMatch[1]);
    if (maxMatch) maxVolumeDb = Number(maxMatch[1]);
    if (opts.checkLufs) {
      lufs = measureLufs(videoPath);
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
        `fps=${tileFps.toFixed(4)},scale=360:-1,tile=4x3`,
        "-frames:v",
        "1",
        contactSheetPath,
      ],
      { env: ENV_WITH_PATH }
    );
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
    const measured = measureDuckingDb(opts.voicePath, opts.bgmPath);
    if (measured !== null) duckingAudit = { duckingDb: measured, passed: measured >= 6.0 };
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
    blackSegments.length === 0 &&
    freezeSegments.length === 0 &&
    !audioTooQuiet &&
    complianceIssues.length === 0 &&
    (beatAudit ? beatAudit.aligned : true) &&
    (duckingAudit ? duckingAudit.passed : true) &&
    (lufs && opts.strictLufs ? lufs.withinTolerance : true);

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
    contactSheetPath,
    passed,
  };
}
