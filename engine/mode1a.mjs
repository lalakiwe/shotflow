/**
 * Mode 1A helpers: narration clips and subtitles for a folder of stills rendered by
 * scripts/render_ffmpeg.sh (p01.png ... with a01.mp3 ...).
 *
 * The segment timing here repeats the render script's own arithmetic, so subtitle cues land on the
 * cuts the script will make: a segment is its clip's length + 0.5 s (two decimals), in whole frames;
 * a still without a clip lasts the default length; the voice starts on the segment's first frame.
 */
import fs from "node:fs";
import path from "node:path";
import { alignWordTimings, buildSrt, detectSpeechSegments, narrateToFile, probeAudioDuration } from "./tts.mjs";

const IMAGE = /^p(\d\d)\.(png|jpe?g|webp)$/i;
const AUDIO_EXTS = ["mp3", "wav", "m4a", "aac"];
export const MODE1A_FPS = 30;
export const MODE1A_TAIL_SEC = 0.5;

/** Segments in render order: `{ num, image, audio, textPath, wordsPath, frames, startSec, durationSec }`. */
export function mode1aSegments(projectDir, { defaultSec = 5, fps = MODE1A_FPS } = {}) {
  const dir = path.resolve(projectDir);
  const images = fs.readdirSync(dir).filter((f) => IMAGE.test(f)).sort((a, b) => path.join(dir, a).localeCompare(path.join(dir, b)));
  if (images.length === 0) throw new Error(`No keyframe images (p01.png, p02.png, ...) in ${dir}.`);
  let frameCursor = 0;
  return images.map((image) => {
    const num = IMAGE.exec(image)[1];
    const audioName = AUDIO_EXTS.map((ext) => `a${num}.${ext}`).find((f) => fs.existsSync(path.join(dir, f))) || null;
    const audio = audioName ? path.join(dir, audioName) : null;
    const seconds = audio ? Number((probeAudioDuration(audio) + MODE1A_TAIL_SEC).toFixed(2)) : Number(defaultSec);
    const frames = Math.max(1, Math.floor(seconds * fps + 0.5));
    const segment = {
      num,
      image: path.join(dir, image),
      audio,
      textPath: path.join(dir, `a${num}.txt`),
      wordsPath: path.join(dir, `a${num}.words.json`),
      frames,
      startSec: frameCursor / fps,
      durationSec: frames / fps,
    };
    frameCursor += frames;
    return segment;
  });
}

/**
 * Speaks every `aNN.txt` in the folder into `aNN.mp3` (with `aNN.words.json`), using the narration voice
 * policy. A clip that is newer than its text is kept. Returns one entry per text file.
 */
export function narrateMode1a(projectDir, opts = {}) {
  const dir = path.resolve(projectDir);
  const texts = fs.readdirSync(dir).filter((f) => /^a\d\d\.txt$/.test(f)).sort();
  if (texts.length === 0) throw new Error(`No narration texts (a01.txt, a02.txt, ...) in ${dir}. Write one text file per keyframe that should be narrated.`);
  return texts.map((name) => {
    const num = name.slice(1, 3);
    const textPath = path.join(dir, name);
    const out = path.join(dir, `a${num}.mp3`);
    const wordsPath = path.join(dir, `a${num}.words.json`);
    const text = fs.readFileSync(textPath, "utf8").trim();
    if (!text) throw new Error(`${textPath} is empty.`);
    const fresh = fs.existsSync(out) && fs.existsSync(wordsPath) && fs.statSync(out).mtimeMs >= fs.statSync(textPath).mtimeMs;
    if (fresh && !opts.force) return { num, audio: out, reused: true };
    const res = narrateToFile(text, out, { voice: opts.voice, pace: opts.pace, offline: opts.offline });
    fs.writeFileSync(wordsPath, JSON.stringify(res.cues, null, 1));
    return { num, audio: out, reused: false, engine: res.engine, voiceUsed: res.voiceUsed, timing: res.timing, speechSec: res.speechSec, notices: res.notices };
  });
}

/**
 * Writes `subtitles.srt` for the folder: each narrated segment's text (aNN.txt, or the words file when
 * there is no text file) is split into caption lines and timed from its word times, offset by the
 * segment's start. Returns `{ srtPath, segments, cueCount }`.
 */
export function writeMode1aSubtitles(projectDir, opts = {}) {
  const dir = path.resolve(projectDir);
  const segments = mode1aSegments(dir, opts);
  const timings = segments.map((seg) => {
    let words = [];
    if (fs.existsSync(seg.wordsPath)) {
      try {
        words = JSON.parse(fs.readFileSync(seg.wordsPath, "utf8"));
      } catch {
        throw new Error(`${seg.wordsPath} is not valid JSON. Recreate it with 'shotflow narrate' or 'shotflow tts --words'.`);
      }
    }
    let narration = fs.existsSync(seg.textPath) ? fs.readFileSync(seg.textPath, "utf8").trim() : "";
    if (!narration && words.length) {
      const pieces = words.map((w) => String(w.text || ""));
      narration = pieces.some((p) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(p)) ? pieces.join("") : pieces.join(" ");
    }
    if (narration && words.length === 0 && seg.audio) {
      // A clip made elsewhere: place the words between the pauses of the recording.
      words = alignWordTimings(narration, detectSpeechSegments(seg.audio), seg.durationSec).map((c) => ({ text: c.word, startSec: c.startSec, endSec: c.endSec }));
    }
    return { scene: { narration: seg.audio ? narration : "" }, cues: words, durationSec: seg.durationSec };
  });
  const srt = buildSrt(timings);
  if (!srt.trim()) throw new Error(`Nothing to subtitle in ${dir}: no segment has both a clip (aNN.mp3) and its text (aNN.txt or aNN.words.json).`);
  const srtPath = path.join(dir, opts.outName || "subtitles.srt");
  fs.writeFileSync(srtPath, srt, "utf8");
  return { srtPath, segments, cueCount: srt.split("\n\n").filter((b) => b.trim()).length };
}
