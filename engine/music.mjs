/**
 * ShotFlow Procedural Music & Key-Tuned SFX Synthesizer (Pure Node.js WAV)
 * Inspired by alexgreensh/anidoodle (21 music vocabularies) & david-d2c2/motion-promo-reels (10 styles + scene-aware arrangement).
 */

import fs from "node:fs";
import { createRNG, clamp } from "./styles/index.mjs";

export const MUSIC_STYLES = {
  lofi: { bpm: 78, keyMidi: 60, scale: [0, 2, 4, 7, 9], prog: [0, 5, 3, 4], wave: "sine", drums: "boom-bap", swing: 0.08 },
  house: { bpm: 122, keyMidi: 57, scale: [0, 2, 3, 5, 7, 10], prog: [0, 5, 3, 4], wave: "saw", drums: "four-on-floor", swing: 0.0 },
  synthwave: { bpm: 108, keyMidi: 55, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 5, 6, 4], wave: "saw", drums: "retro-80s", swing: 0.0 },
  jazz: { bpm: 96, keyMidi: 65, scale: [0, 2, 4, 7, 9, 11], prog: [1, 4, 0, 5], wave: "triangle", drums: "ride-swing", swing: 0.14 },
  piano: { bpm: 72, keyMidi: 62, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 4, 5, 3], wave: "sine", drums: "none", swing: 0.0 },
  orchestral: { bpm: 84, keyMidi: 60, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 3, 5, 4], wave: "triangle", drums: "timpani", swing: 0.0 },
  folk: { bpm: 92, keyMidi: 67, scale: [0, 2, 4, 7, 9], prog: [0, 3, 4, 0], wave: "triangle", drums: "shaker", swing: 0.04 },
  cinematic: { bpm: 80, keyMidi: 53, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 5, 2, 6], wave: "saw", drums: "cinematic", swing: 0.0 },
  ambient: { bpm: 64, keyMidi: 65, scale: [0, 2, 4, 7, 9], prog: [0, 3, 5, 4], wave: "sine", drums: "none", swing: 0.0 },
  "upbeat-pop": { bpm: 118, keyMidi: 60, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 4, 5, 3], wave: "triangle", drums: "pop", swing: 0.0 },
  "chilled-beats": { bpm: 82, keyMidi: 58, scale: [0, 2, 3, 5, 7, 10], prog: [0, 3, 5, 4], wave: "sine", drums: "boom-bap", swing: 0.06 },
  "deep-house": { bpm: 120, keyMidi: 55, scale: [0, 2, 3, 5, 7, 9, 10], prog: [0, 3, 5, 2], wave: "triangle", drums: "four-on-floor", swing: 0.0 },
  "dream-pop": { bpm: 98, keyMidi: 64, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 5, 3, 4], wave: "sine", drums: "pop", swing: 0.0 },
  "bossa-nova": { bpm: 104, keyMidi: 60, scale: [0, 2, 4, 7, 9, 11], prog: [0, 1, 4, 0], wave: "triangle", drums: "shaker", swing: 0.05 },
  "acoustic-guitar": { bpm: 88, keyMidi: 67, scale: [0, 2, 4, 7, 9], prog: [0, 4, 5, 3], wave: "triangle", drums: "none", swing: 0.02 },
  "string-quartet": { bpm: 76, keyMidi: 62, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 3, 4, 0], wave: "saw", drums: "none", swing: 0.0 },
  "chamber-strings": { bpm: 70, keyMidi: 60, scale: [0, 2, 4, 5, 7, 9, 11], prog: [0, 5, 3, 4], wave: "triangle", drums: "none", swing: 0.0 },
  "retro-arcade": { bpm: 132, keyMidi: 60, scale: [0, 2, 4, 7, 9], prog: [0, 3, 4, 5], wave: "square", drums: "retro-80s", swing: 0.0 },
  "minimal-techno": { bpm: 126, keyMidi: 53, scale: [0, 3, 5, 7, 10], prog: [0, 0, 5, 3], wave: "saw", drums: "four-on-floor", swing: 0.0 },
  "neo-classical": { bpm: 68, keyMidi: 57, scale: [0, 2, 3, 5, 7, 8, 10], prog: [0, 5, 3, 4], wave: "sine", drums: "none", swing: 0.0 },
  "warm-soul": { bpm: 86, keyMidi: 65, scale: [0, 2, 4, 7, 9, 10], prog: [1, 4, 0, 3], wave: "triangle", drums: "boom-bap", swing: 0.1 },
};

export const SFX_PACKS = {
  digital: { type: "square", decay: 0.35, harmonic: 2.0 },
  organico: { type: "sine", decay: 0.85, harmonic: 1.5 },
  cinematico: { type: "triangle", decay: 1.2, harmonic: 0.5 },
  minimo: { type: "sine", decay: 0.45, harmonic: 1.0 },
  juguete: { type: "triangle", decay: 0.5, harmonic: 2.5 },
};

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function oscSample(wave, phase) {
  const p = phase - Math.floor(phase);
  if (wave === "saw") return 2 * p - 1;
  if (wave === "square") return p < 0.5 ? 0.7 : -0.7;
  if (wave === "triangle") return 1 - 4 * Math.abs(p - 0.5);
  return Math.sin(phase * Math.PI * 2);
}

function encodeWavStereo(left, right, sampleRate = 48000) {
  const numFrames = left.length;
  const buf = Buffer.alloc(44 + numFrames * 4);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + numFrames * 4, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(numFrames * 4, 40);

  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = clamp(left[i], -1, 1);
    const r = clamp(right[i], -1, 1);
    buf.writeInt16LE(l < 0 ? l * 0x8000 : l * 0x7fff, off);
    buf.writeInt16LE(r < 0 ? r * 0x8000 : r * 0x7fff, off + 2);
    off += 4;
  }
  return buf;
}

export function synthesizeTrack({
  style = "lofi",
  sfxPack = "organico",
  durationSec = 20,
  seed = 1024,
  cutTimes = [],
  sampleRate = 48000,
  motif = null,
  chords = null,
  sampleMap = null,
} = {}) {
  const cfg = MUSIC_STYLES[style] || MUSIC_STYLES.lofi;
  const sfx = SFX_PACKS[sfxPack] || SFX_PACKS.organico;
  const rng = createRNG(seed);
  const totalFrames = Math.max(1, Math.ceil(durationSec * sampleRate));
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);

  const beatSec = 60 / cfg.bpm;
  const barSec = beatSec * 4;
  const chordProg = Array.isArray(chords) && chords.length > 0 ? chords : cfg.prog;
  const melodyOffsets =
    Array.isArray(motif) && motif.length > 0
      ? motif
      : Array.from({ length: 16 }, () => cfg.scale[Math.floor(rng() * cfg.scale.length)]);

  const loadedSamples = [];
  if (sampleMap && typeof sampleMap === "object") {
    for (const [inst, wavPath] of Object.entries(sampleMap)) {
      if (!ACOUSTIC_INSTRUMENTS.includes(inst)) continue;
      const pcm = loadAcousticSamplePcm(wavPath);
      if (pcm && pcm.length > 0) loadedSamples.push(pcm);
    }
  }

  for (let i = 0; i < totalFrames; i++) {
    const t = i / sampleRate;
    const normT = t / durationSec;

    // Scene-aware arrangement envelope: sparse intro -> full band -> gentle outro
    const introDuck = normT < 0.12 ? 0.55 + (normT / 0.12) * 0.45 : 1.0;
    const outroFade = t > durationSec - 1.5 ? clamp((durationSec - t) / 1.5, 0, 1) : 1.0;
    const envMaster = introDuck * outroFade;

    const barIdx = Math.floor(t / barSec);
    const chordDeg = chordProg[barIdx % chordProg.length];
    const rootMidi = cfg.keyMidi + cfg.scale[Math.abs(chordDeg) % cfg.scale.length];

    // Warm chord pad (root + 5th)
    const chordEnv = 0.08 * envMaster;
    const padL = oscSample(cfg.wave, t * midiToHz(rootMidi)) * chordEnv;
    const padR = oscSample(cfg.wave, t * midiToHz(rootMidi + 7)) * chordEnv;

    // Seeded arpeggio or custom motif melody on 8th notes
    const eighthSec = beatSec * 0.5;
    const stepIdx = Math.floor(t / eighthSec);
    const stepLocal = (t % eighthSec) / eighthSec;
    const noteMidi = rootMidi + 12 + melodyOffsets[stepIdx % melodyOffsets.length];
    const noteEnv = Math.exp(-stepLocal * 4.5) * 0.09 * (normT > 0.1 ? 1.0 : 0.4) * envMaster;
    let mel = oscSample("sine", t * midiToHz(noteMidi)) * noteEnv;

    // Mix optional acoustic instrument PCM sample on step triggers
    if (loadedSamples.length > 0) {
      const pcm = loadedSamples[stepIdx % loadedSamples.length];
      const stepFrame = Math.floor((t % eighthSec) * sampleRate);
      if (stepFrame < pcm.length) {
        mel += pcm[stepFrame] * 0.22 * envMaster;
      }
    }

    // Bassline on quarter beats
    const beatLocal = (t % beatSec) / beatSec;
    const bassEnv = Math.exp(-beatLocal * 3.8) * 0.14 * envMaster;
    const bass = Math.sin(t * midiToHz(rootMidi - 12) * Math.PI * 2) * bassEnv;

    // Synthesized drum kit (kick + hi-hat)
    let drum = 0;
    if (cfg.drums !== "none" && normT > 0.08) {
      const beatNum = Math.floor(t / beatSec) % 4;
      if (beatNum === 0 || (cfg.drums === "four-on-floor") || (beatNum === 2 && cfg.drums !== "shaker")) {
        const kEnv = Math.exp(-beatLocal * 22);
        const kFreq = 48 + 90 * Math.exp(-beatLocal * 30);
        drum += Math.sin(beatLocal * beatSec * kFreq * Math.PI * 2) * kEnv * 0.22 * envMaster;
      }
      // Hi-hat noise burst on 8ths
      const hEnv = Math.exp(-stepLocal * 35) * 0.035 * envMaster;
      const noise = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 2 - 1;
      drum += noise * hEnv;
    }

    // Key-tuned SFX chimes on scene cuts
    let sfxSig = 0;
    for (let c = 0; c < cutTimes.length; c++) {
      const dt = t - cutTimes[c];
      if (dt >= 0 && dt < sfx.decay) {
        const sEnv = Math.exp(-dt * (4 / sfx.decay)) * 0.11;
        const chimeHz = midiToHz(cfg.keyMidi + 12 + cfg.scale[c % cfg.scale.length]);
        sfxSig += oscSample(sfx.type, dt * chimeHz * sfx.harmonic) * sEnv;
      }
    }

    left[i] = clamp(padL + mel * 0.9 + bass + drum + sfxSig, -0.95, 0.95);
    right[i] = clamp(padR + mel * 1.1 + bass + drum + sfxSig, -0.95, 0.95);
  }

  return encodeWavStereo(left, right, sampleRate);
}

export function writeMusicWav(outPath, opts = {}) {
  const wav = synthesizeTrack(opts);
  fs.writeFileSync(outPath, wav);
  return { outPath, bytes: wav.length, style: opts.style || "lofi", durationSec: opts.durationSec || 20 };
}

export const ACOUSTIC_INSTRUMENTS = [
  "piano",
  "acoustic-guitar",
  "cello",
  "violin",
  "flute",
  "upright-bass",
  "brush-kit",
  "marimba",
];

export function loadAcousticSamplePcm(wavPath) {
  if (!wavPath || !fs.existsSync(wavPath)) return null;
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44 || buf.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  const dataOff = 44;
  const samples = new Float32Array(Math.floor((buf.length - dataOff) / 2));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = buf.readInt16LE(dataOff + i * 2) / 32768;
  }
  return samples;
}

export function auditMusicCraft({ style = "lofi", durationSec = 20, cutTimes = [], duckingDb = 8.0 } = {}) {
  const cfg = MUSIC_STYLES[style] || MUSIC_STYLES.lofi;
  const beatSec = 60 / cfg.bpm;
  const hasArc = durationSec >= 4;
  const duckingPass = duckingDb >= 6.0 && duckingDb <= 12.0;
  const passed = hasArc && duckingPass && Boolean(cfg.scale?.length);
  return {
    style,
    bpm: cfg.bpm,
    beatSec: Number(beatSec.toFixed(3)),
    hasArc,
    duckingDb,
    duckingPass,
    cutCount: cutTimes.length,
    passed,
  };
}
