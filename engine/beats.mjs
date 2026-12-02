/**
 * ShotFlow Audio Beat & Onset Detector
 * Inspired by cth9191/animate (beat-mapped cuts & loudest moment after silence).
 * Decodes any audio track via ffmpeg into mono 16kHz f32le PCM and extracts
 * energy peaks for music-synced video transitions.
 */

import fs from "node:fs";
import { execFileSync } from "node:child_process";

const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME}/.shotflow-venv/bin:${process.env.PATH || ""}`,
};

export function detectBeats(audioPath, opts = {}) {
  if (!fs.existsSync(audioPath)) {
    throw new Error(`Audio file not found: ${audioPath}`);
  }
  const sampleRate = 16000;
  const winSec = 0.05; // 50ms RMS energy windows
  const winSamples = Math.floor(sampleRate * winSec);
  const minGapSec = opts.minGapSec ?? 1.2;
  const targetCount = opts.count ?? 8;

  const pcmBuf = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", audioPath, "-ac", "1", "-ar", String(sampleRate), "-f", "f32le", "-"],
    { maxBuffer: 64 * 1024 * 1024, env: ENV_WITH_PATH }
  );

  const totalSamples = Math.floor(pcmBuf.length / 4);
  const durationSec = Number((totalSamples / sampleRate).toFixed(2));
  const energies = [];

  for (let i = 0; i + winSamples <= totalSamples; i += winSamples) {
    let sumSq = 0;
    for (let j = 0; j < winSamples; j++) {
      const s = pcmBuf.readFloatLE((i + j) * 4);
      sumSq += s * s;
    }
    energies.push({ t: Number((i / sampleRate).toFixed(3)), rms: Math.sqrt(sumSq / winSamples) });
  }

  // Compute onset flux (positive energy delta)
  const onsets = [];
  for (let i = 1; i < energies.length - 1; i++) {
    const flux = energies[i].rms - energies[i - 1].rms;
    if (flux > 0 && energies[i].rms >= energies[i - 1].rms && energies[i].rms >= energies[i + 1].rms) {
      onsets.push({ t: energies[i].t, flux, rms: energies[i].rms });
    }
  }

  // Pick top spaced peaks
  const sorted = [...onsets].sort((a, b) => b.flux - a.flux);
  const picked = [];
  for (const cand of sorted) {
    if (picked.every((p) => Math.abs(p.t - cand.t) >= minGapSec)) {
      picked.push(cand);
      if (picked.length >= targetCount) break;
    }
  }
  picked.sort((a, b) => a.t - b.t);

  const loudest = energies.reduce((best, cur) => (cur.rms > best.rms ? cur : best), { t: 0, rms: 0 });

  return {
    audioPath,
    durationSec,
    loudestMomentSec: loudest.t,
    beats: picked.map((b, idx) => ({ index: idx + 1, timeSec: b.t, strength: Number(b.flux.toFixed(4)) })),
  };
}
