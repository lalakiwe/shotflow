import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ENV_WITH_PATH, which } from "./env.mjs";

export function probeAudioDuration(audioPath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioPath],
    { encoding: "utf8", env: ENV_WITH_PATH }
  ).trim();
  const seconds = Number.parseFloat(out);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`Could not read audio duration of ${audioPath} (ffprobe returned '${out}'). The file is empty or not audio.`);
  }
  return seconds;
}

function parseSrtTimestamp(ts) {
  const m = ts.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

export function parseVttCues(vttText) {
  const lines = vttText.split(/\r?\n/);
  const cues = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.includes("-->")) {
      const [startStr, endStr] = line.split("-->").map((s) => s.trim().split(" ")[0]);
      const textLines = [];
      while (i + 1 < lines.length && lines[i + 1].trim() !== "") {
        i++;
        textLines.push(lines[i].trim());
      }
      const text = textLines.join(" ").replace(/<[^>]+>/g, "").trim();
      if (text) {
        cues.push({
          startSec: parseSrtTimestamp(startStr.includes(":") && startStr.split(":").length === 2 ? `00:${startStr}` : startStr),
          endSec: parseSrtTimestamp(endStr.includes(":") && endStr.split(":").length === 2 ? `00:${endStr}` : endStr),
          text,
        });
      }
    }
  }
  return cues;
}

/**
 * Estimates word-level timestamps proportionally when only full duration is known
 * (e.g., --no-tts dry render or macOS `say` fallback).
 */
/**
 * Chinese, Japanese or Korean text: at least a third of its letters are CJK characters. (Counting spaces
 * misread Chinese narration that names a few Latin words or numbers as Latin text.)
 */
export function isCjkText(text = "") {
  const cjkCount = (String(text).match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  const letterCount = (String(text).match(/[\p{L}\p{N}]/gu) || []).length;
  return cjkCount > 0 && cjkCount >= letterCount / 3;
}

export function estimateWordTimings(text, durationSec) {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];
  // Chinese, Japanese and Korean text: one token per character, with a run of Latin letters or digits (a
  // command name, a number) kept whole, whether or not the text has spaces. Other text: one token per word.
  const tokens = isCjkText(trimmed) ? trimmed.match(/[A-Za-z0-9][A-Za-z0-9.%°'’_-]*|\S/gu) || [] : trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalChars = tokens.reduce((acc, t) => acc + t.length, 0) || 1;
  let cursor = 0.15;
  const usable = Math.max(0.5, durationSec - 0.35);
  return tokens.map((word) => {
    const span = (word.length / totalChars) * usable;
    const item = { word, startSec: Number(cursor.toFixed(3)), endSec: Number((cursor + span).toFixed(3)) };
    cursor += span;
    return item;
  });
}

/**
 * How fine a cue list is for a narration: "word" when there is roughly a cue per word (per two characters
 * for Chinese, Japanese and Korean), "sentence" for coarser cues, "none" without cues.
 */
export function cueGrain(text, cues) {
  const timed = (cues || []).filter((c) => typeof c.startSec === "number" && typeof c.endSec === "number");
  if (timed.length === 0) return "none";
  const clean = String(text || "").trim();
  const cjkChars = (clean.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  const latinWords = clean.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const expected = latinWords + cjkChars / 2.5;
  return timed.length >= Math.max(2, expected * 0.6) ? "word" : "sentence";
}

/** Voiced stretches of a narration recording as `[{ startSec, endSec }]`, found from its silences. */
export function detectSpeechSegments(audioPath, { noiseDb = -38, minSilenceSec = 0.15 } = {}) {
  const run = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", audioPath, "-af", `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`, "-f", "null", "-"],
    { encoding: "utf8", env: ENV_WITH_PATH, maxBuffer: 16 * 1024 * 1024 }
  );
  if (run.error || run.status !== 0) return [];
  const total = probeAudioDuration(audioPath);
  const silences = [];
  let open = null;
  for (const m of (run.stderr || "").matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    if (m[1] === "start") open = Math.max(0, Number(m[2]));
    else if (open !== null) {
      silences.push([open, Math.min(total, Number(m[2]))]);
      open = null;
    }
  }
  if (open !== null) silences.push([open, total]);
  const segments = [];
  let cursor = 0;
  for (const [from, to] of silences) {
    if (from - cursor > 0.03) segments.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(from.toFixed(3)) });
    cursor = to;
  }
  if (total - cursor > 0.03) segments.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(total.toFixed(3)) });
  return segments;
}

const SENTENCE_END = /[.!?。！？]["'”’)\]]*$/;
const CLAUSE_END = /[,;:，、；：]["'”’)\]]*$/;

/**
 * Word timings for engines that return none (piper, macOS say), anchored on the pauses in the recording:
 * each sentence is placed between the pauses that surround it (the longest pauses are taken as sentence
 * breaks), clauses are placed on comma pauses when their counts match, and words share the voiced time
 * in between by length. Falls back to the plain estimate when there are no segments.
 */
export function alignWordTimings(text, segments, durationSec) {
  const base = estimateWordTimings(text, durationSec);
  const segs = (segments || []).filter((s) => s.endSec > s.startSec);
  if (base.length === 0 || segs.length === 0) return base;
  const words = base.map((c) => c.word);

  // Spread `list` over the voiced time of `spans`, by word length, never placing a word inside a pause.
  const spread = (list, spans) => {
    const voiced = spans.reduce((n, s) => n + (s.endSec - s.startSec), 0);
    const chars = list.reduce((n, w) => n + w.length, 0) || 1;
    const toTime = (offset) => {
      let left = offset;
      for (const s of spans) {
        const len = s.endSec - s.startSec;
        if (left <= len + 1e-9) return s.startSec + Math.min(len, left);
        left -= len;
      }
      return spans.at(-1).endSec;
    };
    let done = 0;
    return list.map((word) => {
      const from = (done / chars) * voiced;
      done += word.length;
      const to = (done / chars) * voiced;
      // A word that begins exactly at a pause starts after it.
      return { word, startSec: Number(toTime(from + 1e-6).toFixed(3)), endSec: Number(toTime(to).toFixed(3)) };
    });
  };
  const groupBy = (list, isEnd) => {
    const groups = [];
    let current = [];
    for (const w of list) {
      current.push(w);
      if (isEnd.test(w)) {
        groups.push(current);
        current = [];
      }
    }
    if (current.length) groups.push(current);
    return groups;
  };

  const sentences = groupBy(words, SENTENCE_END);
  const gaps = segs.slice(1).map((s, i) => ({ after: i, length: s.startSec - segs[i].endSec }));
  if (sentences.length - 1 > gaps.length) return spread(words, segs);
  const breaks = gaps
    .slice()
    .sort((x, y) => y.length - x.length)
    .slice(0, sentences.length - 1)
    .map((g) => g.after)
    .sort((x, y) => x - y);

  const out = [];
  let from = 0;
  sentences.forEach((sentence, k) => {
    const to = k < breaks.length ? breaks[k] + 1 : segs.length;
    const spans = segs.slice(from, to);
    from = to;
    const clauses = groupBy(sentence, CLAUSE_END);
    if (clauses.length === spans.length && clauses.length > 1) clauses.forEach((clause, i) => out.push(...spread(clause, [spans[i]])));
    else out.push(...spread(sentence, spans));
  });
  return out;
}

/**
 * Finds the start timestamp (seconds) of a triggerWord inside word/cue timings.
 */
export function findTriggerTime(triggerWord, cues, narration, durationSec, fallbackRatio = 0.25) {
  if (!triggerWord) return Number((durationSec * fallbackRatio).toFixed(3));
  const needle = triggerWord.toLowerCase();

  // Word-grained cues: prefer the cue that IS the word ("local"), not one that merely contains it ("locally").
  const bare = (w) => String(w || "").toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const exact = cues.find((c) => bare(c.text || c.word) === bare(needle));
  if (exact) return exact.startSec;

  for (const c of cues) {
    const hay = (c.text || c.word || "").toLowerCase();
    const pos = hay.indexOf(needle);
    if (pos >= 0) {
      // If edge-tts returned a single sentence-level cue, interpolate within [startSec, endSec]
      const wordCount = hay.trim().split(/\s+/).length;
      if (cues.length <= 1 && wordCount > 5 && typeof c.endSec === "number" && c.endSec > c.startSec && hay.length > 0) {
        const frac = pos / hay.length;
        return Number((c.startSec + frac * (c.endSec - c.startSec)).toFixed(3));
      }
      return c.startSec;
    }
  }

  // A trigger made of several word cues ("可以換" spoken as 可以 + 換): find it in the cues read together.
  if (cues.length > 1) {
    let joined = "";
    const starts = [];
    for (const c of cues) {
      const piece = String(c.text || c.word || "").toLowerCase().replace(/\s+/g, "");
      for (let k = 0; k < piece.length; k++) starts.push(c.startSec);
      joined += piece;
    }
    const at = joined.indexOf(needle.replace(/\s+/g, ""));
    if (at >= 0) return starts[at];
  }

  const idx = (narration || "").toLowerCase().indexOf(needle);
  if (idx >= 0 && narration.length > 0) {
    return Number(((idx / narration.length) * Math.max(0.5, durationSec - 0.4)).toFixed(3));
  }
  return Number((durationSec * fallbackRatio).toFixed(3));
}

/** Language of a narration string, from its script: "ja", "ko", "zh", or "en" for everything else. */
export function detectLang(text = "") {
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af]/.test(text)) return "ko";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  return "en";
}

const DEFAULT_VOICES = {
  en: "en-US-AndrewNeural",
  zh: "zh-TW-HsiaoChenNeural",
  ja: "ja-JP-NanamiNeural",
  ko: "ko-KR-SunHiNeural",
};

/** Default online neural voice for a narration string (edge-tts id; also names the locale for the system voice). */
export function defaultVoiceFor(text = "") {
  return DEFAULT_VOICES[detectLang(text)];
}

/**
 * Default narration voices: the piper "high" model of each language that has one. Languages missing
 * here (Chinese, Japanese and Korean have no high model) are spoken by edge-tts.
 */
export const PIPER_DEFAULT_VOICES = {
  en: "en_US-lessac-high",
};

const PIPER_VOICE_NAME = /^[a-z]{2,3}_[A-Z]{2}-[A-Za-z0-9_]+-(x_low|low|medium|high)$/;

/** True for piper voice names such as "en_US-lessac-high" and for paths to a piper .onnx model. */
export function isPiperVoice(voice) {
  const v = String(voice || "");
  return PIPER_VOICE_NAME.test(v) || /\.onnx$/i.test(v);
}

/** Folder that holds downloaded piper voices (<name>.onnx plus <name>.onnx.json). */
export function piperVoiceDir() {
  return process.env.SHOTFLOW_PIPER_DIR || path.join(os.homedir(), ".shotflow-cache", "piper");
}

/** Path of an installed piper model for a voice name or .onnx path, or null. */
export function findPiperModel(voice) {
  const v = String(voice || "");
  if (!v) return null;
  const file = /\.onnx$/i.test(v) ? path.resolve(v) : path.join(piperVoiceDir(), `${v}.onnx`);
  return fs.existsSync(file) && fs.existsSync(`${file}.json`) ? file : null;
}

/** Names of the piper voices installed in the voice folder. */
export function listPiperVoices() {
  try {
    return fs
      .readdirSync(piperVoiceDir())
      .filter((f) => f.endsWith(".onnx") && fs.existsSync(path.join(piperVoiceDir(), `${f}.json`)))
      .map((f) => f.slice(0, -".onnx".length))
      .sort();
  } catch {
    return [];
  }
}

/** What can run on this machine. `piperModel(name)` returns a model path or null. */
export function ttsAvailability() {
  return {
    piper: Boolean(findPiperBinary()),
    piperModel: findPiperModel,
    edge: Boolean(which("edge-tts")),
    say: process.platform === "darwin" && Boolean(which("say")),
  };
}

/**
 * Decides which engines to try for one narration, in order.
 *
 * - No voice asked for: the edge-tts neural voice of the narration's language (an online service), with
 *   the piper high voice as the local stand-by.
 * - An edge-tts voice asked for (such as "en-US-AvaNeural"): that voice.
 * - A piper voice asked for: that voice, on this machine.
 * - `offline` never plans edge-tts (it sends the text to an online service): the piper high voice speaks.
 * Later entries are fallbacks so a render does not stop when an engine is missing or fails; `notices`
 * says, once, why the first choice was not available.
 */
/**
 * One sentence when the clips of a video were not all spoken by the same voice, or null.
 * `spoken` is [{ id, voice }] for the clips that have narration.
 */
export function mixedVoiceNotice(spoken) {
  const voiced = spoken.filter((s) => s.voice);
  if (new Set(voiced.map((s) => s.voice)).size <= 1) return null;
  return `the narration was spoken by more than one voice (${voiced.map((s) => `${s.id}: ${s.voice}`).join(", ")}). Render again with --no-tts-cache, or with --offline to keep one local voice.`;
}

/** Calls to edge-tts per clip before the next engine is used, and the base pause between them. */
const EDGE_TRIES = 4;
const EDGE_RETRY_MS = Number(process.env.SHOTFLOW_TTS_RETRY_MS) >= 0 && process.env.SHOTFLOW_TTS_RETRY_MS !== undefined ? Number(process.env.SHOTFLOW_TTS_RETRY_MS) : 1500;

/** Printed once per run when narration goes to edge-tts. */
export const ONLINE_NOTICE =
  "narration is spoken by edge-tts, an online service: the narration text is sent to it. Use --offline (or a piper voice such as en_US-lessac-high) to keep it on this machine.";

export function planNarration({ text = "", voice, offline = false, ttsEngine, available = ttsAvailability() } = {}) {
  const lang = detectLang(text);
  const notices = [];
  const attempts = [];
  const wantsPiper = isPiperVoice(voice);
  const edgeVoice = voice && !wantsPiper ? voice : DEFAULT_VOICES[lang];
  const defaultPiper = process.env.SHOTFLOW_PIPER_MODEL || PIPER_DEFAULT_VOICES[lang] || null;
  const piperName = (v) => path.basename(String(v)).replace(/\.onnx$/i, "");

  const addPiper = (requested, { explain }) => {
    if (!requested || attempts.some((a) => a.engine === "piper")) return;
    if (!available.piper) {
      if (explain) notices.push("piper is not installed, so the default narration voice is unavailable: run './scripts/setup.sh --mode 1b'.");
      return;
    }
    const model = available.piperModel(requested);
    if (model) {
      attempts.push({ engine: "piper", voice: piperName(requested), model });
      return;
    }
    if (explain) notices.push(`piper voice '${piperName(requested)}' is not installed: run 'shotflow voices install ${piperName(requested)}'.`);
    if (requested !== defaultPiper) addPiper(defaultPiper, { explain: false });
  };
  const askedEdge = Boolean(voice) && !wantsPiper;
  const addEdge = ({ explain }) => {
    if (offline) {
      // With no voice named, the piper high voice is simply the offline voice; a language without one is told why.
      if (explain && (askedEdge || !defaultPiper)) notices.push(`voice '${edgeVoice}' needs edge-tts, which --offline does not allow.`);
      return;
    }
    if (!available.edge) {
      if (explain) {
        notices.push(
          askedEdge
            ? `voice '${edgeVoice}' needs edge-tts, which is not installed: run './scripts/setup.sh --mode 1b'.`
            : "edge-tts is not installed, so the default narration voice is unavailable: run './scripts/setup.sh --mode 1b'."
        );
      }
      return;
    }
    if (explain) notices.push(ONLINE_NOTICE);
    attempts.push({ engine: "edge-tts", voice: edgeVoice });
  };
  const addSay = () => {
    if (available.say) attempts.push({ engine: "say", voice: edgeVoice });
  };

  if (wantsPiper) {
    // The user asked for a piper voice: narration stays on this machine.
    addPiper(voice, { explain: true });
    addEdge({ explain: false });
  } else {
    // The default, or a named edge-tts voice: the online neural voice, with piper high as the local stand-by.
    addEdge({ explain: true });
    addPiper(defaultPiper, { explain: false });
  }
  addSay();

  const forced = ttsEngine === "say" || ttsEngine === "piper" || ttsEngine === "edge-tts" ? ttsEngine : null;
  return { attempts: forced ? attempts.filter((a) => a.engine === forced) : attempts, notices, lang };
}

const SAY_PREFERRED = {
  en: ["Samantha", "Alex", "Ava", "Allison", "Daniel", "Karen", "Moira"],
  zh: ["Meijia", "Tingting", "Sinji"],
  ja: ["Kyoko", "Otoya"],
  ko: ["Yuna"],
  fr: ["Thomas", "Amelie"],
  de: ["Anna"],
  es: ["Monica", "Paulina"],
  it: ["Alice"],
  pt: ["Luciana", "Joana"],
};
const SAY_NOVELTY = new Set([
  "Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Good News", "Jester", "Organ",
  "Superstar", "Trinoids", "Whisper", "Wobble", "Zarvox", "Fred", "Junior", "Kathy", "Ralph",
]);

let sayVoiceCache = null;

/** Installed macOS voices as `{ name, locale }` (locale like "en_US"). Empty off macOS. */
export function listSayVoices() {
  if (sayVoiceCache) return sayVoiceCache;
  sayVoiceCache = [];
  if (process.platform !== "darwin" || !which("say")) return sayVoiceCache;
  try {
    const out = execFileSync("say", ["-v", "?"], { encoding: "utf8", env: ENV_WITH_PATH });
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^(.+?)\s{2,}([a-z]{2,3}_[A-Za-z0-9]+)\s+#/);
      if (m) sayVoiceCache.push({ name: m[1].replace(/\s*\(.*\)$/, "").trim(), locale: m[2] });
    }
  } catch {
    // leave the list empty
  }
  return sayVoiceCache;
}

/**
 * Picks an installed macOS voice for a neural voice id or locale such as "ja-JP-NanamiNeural".
 * Returns null when no voice for that language is installed.
 */
export function pickSayVoice(voiceOrLocale, voices = listSayVoices()) {
  const parts = String(voiceOrLocale || "en-US").split("-");
  const lang = parts[0].toLowerCase();
  const locale = parts[1] ? `${lang}_${parts[1].toUpperCase()}` : null;
  const sameLang = voices.filter((v) => v.locale.toLowerCase().startsWith(`${lang}_`) && !SAY_NOVELTY.has(v.name));
  if (sameLang.length === 0) return null;
  const preferred = SAY_PREFERRED[lang] || [];
  const byName = (list) => preferred.map((n) => list.find((v) => v.name === n)).find(Boolean);
  const sameLocale = locale ? sameLang.filter((v) => v.locale === locale) : [];
  return (byName(sameLocale) || byName(sameLang) || sameLocale[0] || sameLang[0]).name;
}

/**
 * Guards against a voice that cannot speak the text: such engines return a fraction of a second
 * of audio and exit 0, which used to yield a near-empty scene with no error.
 */
function assertPlausibleSpeech(text, audioSec, voiceLabel) {
  const chars = Array.from(text.replace(/\s+/g, "")).length;
  if (chars < 8) return;
  const maxCharsPerSec = detectLang(text) === "en" ? 45 : 18;
  const minSec = chars / maxCharsPerSec;
  if (!(audioSec >= minSec)) {
    throw new Error(
      `TTS voice '${voiceLabel}' produced ${Number(audioSec || 0).toFixed(2)}s of audio for ${chars} characters ` +
        `(expected at least ${minSec.toFixed(1)}s). The voice probably cannot speak this language; choose a matching --voice.`
    );
  }
}

/** Time limit for one TTS call: 30 s for short lines, 0.2 s per character for long ones, at most ten minutes. */
export function ttsTimeoutMs(text = "") {
  return Math.min(600_000, Math.max(30_000, Array.from(text).length * 200));
}

/**
 * Narration for one scene. With `opts.cacheDir`, a recording is reused as long as the text, voice,
 * pace and engine choice are unchanged, so re-renders are fast and sound identical. `opts.refreshCache`
 * speaks again and replaces the cached recording.
 */
export function synthesizeSceneAudio(scene, outDir, opts = {}) {
  const text = (scene.narration || "").trim();
  if (!opts.cacheDir || opts.noTts || !text) return { ...synthesizeFresh(scene, outDir, opts), cached: false };

  // The key covers what would speak (engine, voice, model) as well as what is said, so installing
  // piper or asking for another voice is never answered from an older recording.
  const plan = planNarration({ text, voice: opts.voice, offline: opts.offline, ttsEngine: opts.ttsEngine });
  const key = createHash("sha256")
    .update(JSON.stringify({ v: 2, text, pace: opts.pace || 1.0, attempts: plan.attempts }))
    .digest("hex")
    .slice(0, 24);
  const cachedAudio = path.join(opts.cacheDir, `${key}.mp3`);
  const cachedMeta = path.join(opts.cacheDir, `${key}.json`);
  const mp3Path = path.join(outDir, `${scene.id}.mp3`);

  if (!opts.refreshCache && fs.existsSync(cachedAudio) && fs.existsSync(cachedMeta)) {
    try {
      const meta = JSON.parse(fs.readFileSync(cachedMeta, "utf8"));
      fs.copyFileSync(cachedAudio, mp3Path);
      return { ...meta, audioPath: mp3Path, cached: true };
    } catch {
      // unreadable cache entry: fall through and synthesize again
    }
  }

  const fresh = synthesizeFresh(scene, outDir, opts);
  if (fresh.audioPath) {
    fs.mkdirSync(opts.cacheDir, { recursive: true });
    fs.copyFileSync(fresh.audioPath, cachedAudio);
    const { audioPath: _audioPath, ...meta } = fresh;
    fs.writeFileSync(cachedMeta, JSON.stringify(meta));
  }
  return { ...fresh, cached: false };
}

function synthesizeFresh(scene, outDir, opts = {}) {
  const text = (scene.narration || "").trim();
  const pace = opts.pace || 1.0;
  const mp3Path = path.join(outDir, `${scene.id}.mp3`);
  const vttPath = path.join(outDir, `${scene.id}.vtt`);
  // Narration is handed to TTS engines through a file: as a bare argument, text starting with "-" is parsed as an option.
  const textPath = path.join(outDir, `${scene.id}.txt`);

  if (opts.noTts || !text) {
    const dur = scene.durationSec || 4.5;
    return {
      audioPath: null,
      durationSec: dur,
      cues: estimateWordTimings(text, dur),
      engine: "silent",
    };
  }

  const plan = planNarration({ text, voice: opts.voice, offline: opts.offline, ttsEngine: opts.ttsEngine });
  const failures = [];
  for (const attempt of plan.attempts) {
    try {
      const done = RUNNERS[attempt.engine]({ attempt, text, pace, outDir, id: scene.id, mp3Path, vttPath, textPath, opts });
      return {
        ...done,
        audioPath: mp3Path,
        engine: attempt.engine === "say" ? (failures.length ? "macos-say-fallback" : "macos-say") : attempt.engine,
        notices: [...plan.notices, ...(done.notices || []), ...failures.map((f) => `${f.engine} failed (${f.message}); used the next engine.`)],
      };
    } catch (err) {
      for (const leftover of [mp3Path, vttPath, textPath]) fs.rmSync(leftover, { force: true });
      // A voice that cannot speak the text is the caller's mistake, not an engine outage: do not paper over it.
      if (err?.code === "SHOTFLOW_TTS_VOICE") throw err;
      failures.push({ engine: attempt.engine, message: String(err?.stderr?.toString()?.trim() || err?.message || err).split(/\r?\n/).slice(-1)[0] });
    }
  }

  const detail = failures.length ? ` Last error: ${failures.at(-1).engine}: ${failures.at(-1).message}` : "";
  const hints = plan.notices.length ? ` ${plan.notices.join(" ")}` : "";
  if (opts.offline) {
    throw new Error(`No local TTS engine could speak this narration with --offline (piper with an installed voice, or macOS 'say').${hints} Install one or pass --no-tts.${detail}`);
  }
  throw new Error(`No TTS engine could speak this narration (piper, edge-tts or macOS 'say').${hints} Run './scripts/setup.sh --mode 1b' or pass --no-tts.${detail}`);
}

const EDGE_WORDS_HELPER = fileURLToPath(new URL("../scripts/edge_tts_words.py", import.meta.url));

/** The Python interpreter that has edge-tts installed: the one next to the `edge-tts` command. */
function edgePython(edgeTtsPath) {
  if (!edgeTtsPath) return null;
  const dirs = [path.dirname(edgeTtsPath)];
  try {
    dirs.push(path.dirname(fs.realpathSync(edgeTtsPath)));
  } catch {
    // keep the first directory
  }
  for (const dir of dirs) {
    for (const name of process.platform === "win32" ? ["python.exe", "python"] : ["python", "python3"]) {
      const python = path.join(dir, name);
      if (fs.existsSync(python)) return python;
    }
  }
  return null;
}

/**
 * Turns whatever cues an engine returned into word cues, and says how good they are:
 * "word" (the engine timed every word), "sentence" (words spread inside each timed sentence),
 * or "pauses" (words placed between the pauses found in the recording).
 */
function toWordCues(text, cues, audioPath, durationSec) {
  const grain = cueGrain(text, cues);
  if (grain === "word") return { cues, source: "word" };
  if (grain === "sentence") {
    const sentences = splitSentences(estimateWordTimings(text, durationSec).map((c) => c.word));
    if (sentences.length === cues.length) {
      const out = [];
      sentences.forEach((words, i) => {
        const chars = words.reduce((n, w) => n + w.length, 0) || 1;
        const span = cues[i].endSec - cues[i].startSec;
        let done = 0;
        for (const word of words) {
          const from = cues[i].startSec + (done / chars) * span;
          done += word.length;
          out.push({ text: word, startSec: Number(from.toFixed(3)), endSec: Number((cues[i].startSec + (done / chars) * span).toFixed(3)) });
        }
      });
      return { cues: out, source: "sentence" };
    }
  }
  return { cues: alignWordTimings(text, detectSpeechSegments(audioPath), durationSec), source: "pauses" };
}

/** Groups a word list into sentences (a sentence ends with . ! ? or their full-width forms). */
function splitSentences(words) {
  const groups = [];
  let current = [];
  for (const w of words) {
    current.push(w);
    if (SENTENCE_END.test(w)) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

/** Seconds of silence piper leaves after each sentence: long enough to find the sentence boundaries again. */
const PIPER_SENTENCE_SILENCE_SEC = 0.3;

const RUNNERS = {
  piper({ attempt, text, pace, outDir, id, mp3Path }) {
    const wavPath = path.join(outDir, `${id}_piper.wav`);
    // Text goes in on stdin (one utterance: line breaks would start new files in some piper builds).
    execFileSync(
      findPiperBinary(),
      ["--model", attempt.model, "--output_file", wavPath, "--length_scale", (1 / pace).toFixed(3), "--sentence_silence", String(PIPER_SENTENCE_SILENCE_SEC)],
      { input: text.replace(/\s*\r?\n\s*/g, " ") + "\n", env: ENV_WITH_PATH, stdio: ["pipe", "pipe", "pipe"], timeout: ttsTimeoutMs(text) }
    );
    try {
      execFileSync("ffmpeg", ["-y", "-v", "error", "-i", wavPath, "-c:a", "libmp3lame", "-b:a", "192k", mp3Path], { env: ENV_WITH_PATH });
    } finally {
      fs.rmSync(wavPath, { force: true });
    }
    const speechSec = probeAudioDuration(mp3Path);
    assertPlausibleSpeech(text, speechSec, attempt.voice);
    const durationSec = speechSec + 0.45;
    return { durationSec, cues: alignWordTimings(text, detectSpeechSegments(mp3Path), durationSec), cueSource: "pauses", voiceUsed: attempt.voice };
  },

  "edge-tts"({ attempt, text, pace, mp3Path, vttPath, textPath }) {
    const edgeTts = which("edge-tts");
    const python = edgePython(edgeTts);
    const wordsPath = `${mp3Path}.words.json`;
    const ratePct = Math.round((pace - 1) * 100);
    const rateArg = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
    fs.writeFileSync(textPath, text + "\n", "utf8");
    const finish = (candidate, rawCues, source) => {
      const speechSec = probeAudioDuration(mp3Path);
      assertPlausibleSpeech(text, speechSec, candidate);
      for (const leftover of [textPath, wordsPath]) fs.rmSync(leftover, { force: true });
      const durationSec = speechSec + 0.45;
      const timed = toWordCues(text, rawCues, mp3Path, durationSec);
      return { durationSec, cues: timed.cues, cueSource: source || timed.source, voiceUsed: candidate };
    };
    let lastError = "edge-tts produced empty or truncated audio";
    // One narrator per video: a failed call is tried again with the same voice (the service drops calls
    // when several renders use it at once). Another voice is never substituted here; if every try fails,
    // the next engine of the plan speaks and the caller prints a Note.
    const candidate = attempt.voice;
    const hasWordsApi = Boolean(python && fs.existsSync(EDGE_WORDS_HELPER));
    for (let tryNo = 0; tryNo < EDGE_TRIES; tryNo++) {
      if (tryNo > 0) spawnSync("sleep", [String((EDGE_RETRY_MS * tryNo) / 1000)]);
      // 1. The Python API, which returns a time for every word (the command line only gives sentences).
      if (hasWordsApi) {
        try {
          execFileSync(python, [EDGE_WORDS_HELPER, ...edgeWordsArgs({ voice: candidate, rateArg, textPath, mp3Path, wordsPath })], {
            env: ENV_WITH_PATH,
            stdio: "pipe",
            timeout: ttsTimeoutMs(text),
          });
          if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 512) {
            const words = JSON.parse(fs.readFileSync(wordsPath, "utf8"));
            if (Array.isArray(words) && words.length > 0) return finish(candidate, words, "word");
          }
        } catch (err) {
          lastError = err?.stderr?.toString()?.trim() || err?.message || String(err);
          for (const leftover of [mp3Path, wordsPath]) fs.rmSync(leftover, { force: true });
        }
        // Word times are worth another try before settling for the command line's sentence times.
        if (tryNo < EDGE_TRIES - 1) continue;
      }
      // 2. The command line.
      try {
        execFileSync(
          edgeTts,
          ["--voice", candidate, `--rate=${rateArg}`, "--file", textPath, "--write-media", mp3Path, "--write-subtitles", vttPath],
          { env: ENV_WITH_PATH, stdio: "pipe", timeout: ttsTimeoutMs(text) }
        );
        if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 512) {
          const done = finish(candidate, fs.existsSync(vttPath) ? parseVttCues(fs.readFileSync(vttPath, "utf8")) : [], null);
          if (hasWordsApi && done.cueSource !== "word") {
            done.notices = [`edge-tts returned no word times for one or more clips (${lastError.split(/\r?\n/).pop().slice(0, 120)}); their captions and reveals follow sentence times. Render again with --no-tts-cache to retry.`];
          }
          return done;
        }
      } catch (err) {
        lastError = err?.stderr?.toString()?.trim() || err?.message || String(err);
        fs.rmSync(mp3Path, { force: true });
        fs.rmSync(vttPath, { force: true });
      }
    }
    throw new Error(lastError);
  },

  say({ attempt, text, pace, outDir, id, mp3Path, textPath, opts }) {
    const aiffPath = path.join(outDir, `${id}.aiff`);
    const sayVoice = pickSayVoice(attempt.voice, opts.sayVoices || listSayVoices());
    if (!sayVoice) {
      const err = new Error(
        `No installed macOS voice can speak '${attempt.voice}'. Install one in System Settings > Accessibility > Spoken Content, ` +
          "install edge-tts ('./scripts/setup.sh --mode 1b'), pass a --voice for an installed language, or use --no-tts."
      );
      err.code = "SHOTFLOW_TTS_VOICE";
      throw err;
    }
    fs.writeFileSync(textPath, text + "\n", "utf8");
    execFileSync(which("say"), ["-v", sayVoice, "-r", String(Math.round(180 * pace)), "-o", aiffPath, "-f", textPath], {
      env: ENV_WITH_PATH,
      stdio: "pipe",
      timeout: ttsTimeoutMs(text),
    });
    try {
      execFileSync("ffmpeg", ["-y", "-v", "error", "-i", aiffPath, "-c:a", "libmp3lame", "-b:a", "192k", mp3Path], { env: ENV_WITH_PATH });
    } finally {
      fs.rmSync(aiffPath, { force: true });
      fs.rmSync(textPath, { force: true });
    }
    const speechSec = probeAudioDuration(mp3Path);
    try {
      assertPlausibleSpeech(text, speechSec, `say:${sayVoice}`);
    } catch (err) {
      err.code = "SHOTFLOW_TTS_VOICE";
      throw err;
    }
    const durationSec = speechSec + 0.45;
    return { durationSec, cues: alignWordTimings(text, detectSpeechSegments(mp3Path), durationSec), cueSource: "pauses", voiceUsed: sayVoice };
  },
};

function fmtSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(rem).padStart(3, "0")}`;
}

const CJK_CHAR = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;

const CJK_WIDE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f]/;
const CJK_CLOSING = /^[，、。！？；：,.!?;:）」』》〉】”’)\]]+$/;
const CJK_OPENING = /^[（「『《〈【“‘(\[]+$/;
const CJK_LINE_WIDTH = 14;

/** Display width of caption text in full-width characters (a Latin letter counts as about half). */
function captionWidth(text) {
  let n = 0;
  for (const ch of text) n += CJK_WIDE.test(ch) ? 1 : 0.55;
  return n;
}

/**
 * Words of Chinese, Japanese or Korean narration, from the ICU dictionary segmenter. Closing punctuation
 * stays with the word before it and opening brackets with the word after, so a line can never start with
 * "，" or end with "「". Latin words keep their spaces ("Mode 1B" is one unit).
 */
function cjkCaptionTokens(text) {
  let pieces;
  try {
    pieces = [...new Intl.Segmenter("zh-Hant", { granularity: "word" }).segment(text)].map((p) => p.segment);
  } catch {
    pieces = Array.from(text); // no segmenter in this Node build: fall back to single characters
  }
  const tokens = [];
  let prefix = "";
  for (const piece of pieces) {
    if (/^\s+$/.test(piece)) {
      // Chinese text has spaces only around Latin words and numbers: keep one.
      if (tokens.length && !tokens.at(-1).endsWith(" ")) tokens[tokens.length - 1] += " ";
    } else if (CJK_CLOSING.test(piece) && tokens.length) {
      tokens[tokens.length - 1] = tokens.at(-1).trimEnd() + piece;
    } else if (CJK_OPENING.test(piece)) {
      prefix += piece;
    } else if (tokens.length && /[A-Za-z0-9] $/.test(tokens.at(-1)) && /^[A-Za-z0-9]/.test(piece) && captionWidth(tokens.at(-1) + piece) <= 8) {
      tokens[tokens.length - 1] += piece;
    } else {
      tokens.push(prefix + piece);
      prefix = "";
    }
  }
  if (prefix && tokens.length) tokens[tokens.length - 1] += prefix;
  return tokens.map((t, i) => (i === tokens.length - 1 ? t.trimEnd() : t));
}

/** Caption lines for CJK narration: break after sentences, then after commas, then between words. */
const OPENS_MEASURE = /[一二三四五六七八九十百千萬兩幾每這那第0-9]\s*$/;

function cjkCaptionLines(tokens) {
  const lineText = (list) => list.join("").trim();
  const visible = (list) => captionWidth(lineText(list).replace(/[，、。！？；：,.!?;:）」』》〉】”’)\]]+$/, ""));
  const letters = (list) => Array.from(lineText(list).replace(/[^\p{L}\p{N}]/gu, "")).length;
  const endsSentence = (t) => /[。！？!?]["”’」』）)]*\s*$/.test(t) || /\.\s*$/.test(t);
  const endsClause = (t) => /[，、；：,;:]\s*$/.test(t);
  // Split a run of words into `n` lines of similar width, preferring to break after a comma.
  const splitEven = (list, n) => {
    const out = [];
    let rest = list.slice();
    for (let left = n; left >= 1; left--) {
      if (left === 1) {
        out.push(rest);
        break;
      }
      const target = visible(rest) / left;
      let best = 1;
      let bestCost = Infinity;
      for (let take = 1; take <= rest.length - (left - 1); take++) {
        const w = visible(rest.slice(0, take));
        if (w > CJK_LINE_WIDTH && take > 1) break;
        // A number or a word such as 每 / 這 / 第 belongs to the measure word after it (四種, 每一張):
        // breaking there splits a word.
        const cost = Math.abs(w - target) - (endsClause(rest[take - 1]) ? 2 : 0) + (take < rest.length && OPENS_MEASURE.test(rest[take - 1]) ? 6 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = take;
        }
      }
      out.push(rest.slice(0, best));
      rest = rest.slice(best);
    }
    return out;
  };
  const fit = (run) => {
    let n = Math.max(1, Math.ceil(visible(run) / CJK_LINE_WIDTH));
    let parts = splitEven(run, n);
    while (parts.some((part) => visible(part) > CJK_LINE_WIDTH) && n < run.length) parts = splitEven(run, ++n);
    return parts;
  };

  // 1. Sentences, each packed clause by clause.
  const sentences = [];
  let sentence = [];
  for (const token of tokens) {
    sentence.push(token);
    if (endsSentence(token)) {
      sentences.push(sentence);
      sentence = [];
    }
  }
  if (sentence.length) sentences.push(sentence);

  const lines = [];
  for (const words of sentences) {
    const own = [];
    let current = [];
    let clause = [];
    const place = () => {
      if (clause.length === 0) return;
      if (visible([...current, ...clause]) <= CJK_LINE_WIDTH) {
        current.push(...clause);
      } else {
        if (current.length) own.push(current);
        const parts = fit(clause);
        parts.slice(0, -1).forEach((part) => own.push(part));
        current = parts.at(-1).slice();
      }
      clause = [];
    };
    for (const token of words) {
      clause.push(token);
      if (endsClause(token)) place();
    }
    place();
    if (current.length) own.push(current);
    // 2. A line of fewer than four characters is merged with its neighbour and the pair is split evenly.
    for (let guard = 0; guard < 8 && own.length > 1; guard++) {
      const at = own.findIndex((line) => letters(line) < 4);
      if (at < 0) break;
      const from = at > 0 ? at - 1 : at;
      const merged = fit([...own[from], ...own[from + 1]]);
      if (merged.some((line) => letters(line) < 2)) break;
      own.splice(from, 2, ...merged);
      if (merged.length > 1 && merged.every((line) => letters(line) >= 4)) continue;
      if (merged.length > 1) break;
    }
    // 3. A very short sentence shares the previous line when both fit.
    if (own.length === 1 && lines.length && letters(own[0]) < 4 && visible([...lines.at(-1), ...own[0]]) <= CJK_LINE_WIDTH) {
      lines.at(-1).push(...own[0]);
    } else {
      lines.push(...own);
    }
  }
  return lines;
}

/**
 * Start and end time of every token, read from engine cues: each cue's text is found in the narration
 * and its span is shared between the characters it covers. Returns null when the cues do not match the text.
 */
function tokenTimesFromCues(tokens, cues) {
  const bare = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const flat = tokens.map(bare);
  const all = flat.join("");
  const charStart = new Array(all.length).fill(null);
  const charEnd = new Array(all.length).fill(null);
  let cursor = 0;
  let matched = 0;
  for (const cue of cues) {
    const piece = bare(String(cue.text || cue.word || ""));
    if (!piece) continue;
    const at = all.indexOf(piece, cursor);
    if (at < 0 || at - cursor > 12) continue; // spoken differently from how it is written (numbers, symbols)
    const span = cue.endSec - cue.startSec;
    for (let k = 0; k < piece.length; k++) {
      charStart[at + k] = cue.startSec + (span * k) / piece.length;
      charEnd[at + k] = cue.startSec + (span * (k + 1)) / piece.length;
    }
    matched += piece.length;
    cursor = at + piece.length;
  }
  if (all.length === 0 || matched < all.length * 0.6) return null;
  // Characters no cue covered take the time between their neighbours.
  let lastEnd = charStart.find((v) => v !== null) ?? 0;
  for (let k = 0; k < all.length; k++) {
    if (charStart[k] === null) {
      const next = charStart.slice(k).find((v) => v !== null);
      charStart[k] = lastEnd;
      charEnd[k] = next ?? lastEnd;
    }
    lastEnd = charEnd[k];
  }
  const times = [];
  let pos = 0;
  let previousEnd = charStart[0];
  for (const piece of flat) {
    if (piece.length === 0) {
      times.push({ startSec: previousEnd, endSec: previousEnd });
      continue;
    }
    times.push({ startSec: Number(charStart[pos].toFixed(3)), endSec: Number(charEnd[pos + piece.length - 1].toFixed(3)) });
    previousEnd = times.at(-1).endSec;
    pos += piece.length;
  }
  return times;
}

/**
 * Arguments of scripts/edge_tts_words.py. The rate is passed as `--rate=<value>`: a slower pace gives a
 * negative rate ("-10%"), which as a separate argument would be read as an option.
 */
export function edgeWordsArgs({ voice, rateArg, textPath, mp3Path, wordsPath }) {
  return ["--voice", voice, `--rate=${rateArg}`, "--file", textPath, "--write-media", mp3Path, "--write-words", wordsPath];
}

/** A caption line should be on screen at least this long; shorter lines are avoided when splitting. */
export const MIN_CAPTION_LINE_SEC = 1.0;

/**
 * Splits narration into short caption lines with start/end times inside the scene.
 * Latin text breaks on spaces (about 32 characters per line, and after sentence punctuation).
 * Chinese, Japanese and Korean text breaks after sentences, then after commas, then between words
 * (about 14 full-width characters per line), never before punctuation and never inside a Latin word.
 * Timings come from the engine's word cues when they match the text, otherwise from a proportional estimate.
 */
export function buildCaptionChunks(text, cues = [], durationSec = 0) {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];
  const isCjk = isCjkText(trimmed);
  if (isCjk) {
    const cjkTokens = cjkCaptionTokens(trimmed);
    if (cjkTokens.length === 0) return [];
    const timed = cues.filter((c) => typeof c.startSec === "number" && typeof c.endSec === "number");
    const times = (timed.length > 1 && tokenTimesFromCues(cjkTokens, timed)) || estimateTokenTimings(cjkTokens, durationSec);
    const out = [];
    let at = 0;
    for (const line of cjkCaptionLines(cjkTokens)) {
      out.push({ text: line.join("").trim(), startSec: times[at].startSec, endSec: times[at + line.length - 1].endSec });
      at += line.length;
    }
    return out;
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const maxChars = isCjk ? 14 : 32;
  const joiner = isCjk ? "" : " ";

  // Split into sentences, then give each sentence as many lines as it needs, of similar length.
  const tokLen = (list) => list.reduce((n, t) => n + t.length, 0) + (isCjk ? 0 : Math.max(0, list.length - 1));
  const sentences = [];
  let sentence = [];
  for (const tok of tokens) {
    sentence.push(tok);
    if (/[.!?。！？]$/.test(tok)) {
      sentences.push(sentence);
      sentence = [];
    }
  }
  if (sentence.length) sentences.push(sentence);
  // A very short sentence joins its neighbour when the pair still fits on one line.
  for (let i = sentences.length - 1; i > 0; i--) {
    if (tokLen(sentences[i]) <= (isCjk ? 3 : 8) && tokLen(sentences[i - 1]) + 1 + tokLen(sentences[i]) <= maxChars) {
      sentences[i - 1].push(...sentences[i]);
      sentences.splice(i, 1);
    }
  }
  // Lines of one sentence: as few as fit, broken after commas and clause punctuation where possible, never
  // right after a word that belongs to what follows ("a", "the", "of", "and" ...), and of similar length.
  const WEAK_END = /^(a|an|the|of|to|in|on|at|for|from|with|by|as|and|or|but|nor|so|that|which|who|whose|is|are|was|were|be|its|it's|their|your|our|my|his|her|this|these|those|than|into|onto|per|every|each|no|not|if|when|while|then|about|over|under|between)$/i;
  const PHRASE_START = /^(of|to|in|on|at|for|from|with|without|by|as|and|or|but|so|that|which|who|is|are|was|were|then|when|while|if|into|onto|than|because|before|after|until|through|over|under|between)$/i;
  const NUMBER_WORD = /^(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|hundred|thousand|\d[\d.,]*)$/i;
  // Token timings: word-grained cues if we have them, otherwise a proportional estimate.
  const wordCues = cues.filter((c) => typeof c.startSec === "number" && typeof c.endSec === "number");
  const timings =
    !isCjk && wordCues.length >= tokens.length * 0.8 && wordCues.length <= tokens.length * 1.25
      ? tokens.map((_, i) => wordCues[Math.min(wordCues.length - 1, Math.round((i * (wordCues.length - 1)) / Math.max(1, tokens.length - 1)))])
      : estimateTokenTimings(tokens, durationSec);
  const timed = durationSec > 0 || wordCues.length > 0;
  // `offset` is the index of the sentence's first word among all tokens (for the timings).
  const splitPhrases = (words, offset = 0) => {
    const total = tokLen(words);
    const fewest = Math.max(1, Math.ceil(total / maxChars));
    let chosen = null;
    // Try the fewest lines that could fit and up to two more; each extra line has to pay for itself.
    for (let count = fewest; count <= Math.min(words.length, fewest + 2); count++) {
      const ideal = total / count;
      // best[used][end]: cheapest way to put the first `end` words on `used` lines.
      const best = Array.from({ length: count + 1 }, () => new Array(words.length + 1).fill(null));
      best[0][0] = { cost: 0, from: -1 };
      for (let used = 1; used <= count; used++) {
        for (let end = used; end <= words.length; end++) {
          for (let start = end - 1; start >= used - 1; start--) {
            const before = best[used - 1][start];
            const line = words.slice(start, end);
            const len = tokLen(line);
            if (len > maxChars && line.length > 1) break;
            if (!before) continue;
            const last = line[line.length - 1];
            let cost = before.cost + ((len - ideal) * (len - ideal)) / 4;
            // A line that is spoken in under a second flashes by ("First," for half a second): the
            // shorter it is on screen, the more it costs.
            if (timed && count > 1) {
              const spokenSec = timings[offset + end - 1].endSec - timings[offset + start].startSec;
              if (spokenSec < MIN_CAPTION_LINE_SEC) cost += (MIN_CAPTION_LINE_SEC - spokenSec) * 260;
            }
            if (end < words.length) {
              if (/[,;:\u2014\u2013)]$/.test(last)) cost -= 70; // a clause ends here
              else if (WEAK_END.test(last) || NUMBER_WORD.test(last)) cost += 90; // the next line would start mid-phrase
              if (PHRASE_START.test(words[end])) cost -= 35; // the next line opens a phrase ("with ...", "and ...", "is ...")
              // A clause that ends inside the line, with the start of the next clause left dangling after it.
              if (!/[,;:\u2014\u2013)]$/.test(last) && line.slice(0, -1).some((w) => /[,;:\u2014\u2013]$/.test(w))) cost += 40;
            }
            if (!best[used][end] || cost < best[used][end].cost) best[used][end] = { cost, from: start };
          }
        }
      }
      const done = best[count][words.length];
      if (!done) continue;
      const cost = done.cost + 100 * count;
      if (!chosen || cost < chosen.cost) {
        const lines = [];
        for (let used = count, end = words.length; used > 0; used--) {
          const from = best[used][end].from;
          lines.unshift(words.slice(from, end));
          end = from;
        }
        chosen = { cost, lines };
      }
    }
    return chosen ? chosen.lines : [words];
  };
  const groups = [];
  let sentenceStart = 0;
  for (const words of sentences) {
    groups.push(...splitPhrases(words, sentenceStart));
    sentenceStart += words.length;
  }

  const chunks = [];
  let idx = 0;
  for (const group of groups) {
    const first = timings[idx];
    const last = timings[idx + group.length - 1];
    chunks.push({ text: group.join(joiner), startSec: first.startSec, endSec: last.endSec });
    idx += group.length;
  }
  return chunks;
}

function estimateTokenTimings(tokens, durationSec) {
  const totalChars = tokens.reduce((acc, t) => acc + t.length, 0) || 1;
  let cursor = 0.15;
  const usable = Math.max(0.5, durationSec - 0.35);
  return tokens.map((tok) => {
    const span = (tok.length / totalChars) * usable;
    const item = { startSec: Number(cursor.toFixed(3)), endSec: Number((cursor + span).toFixed(3)) };
    cursor += span;
    return item;
  });
}

export function buildSrt(sceneTimings) {
  const blocks = [];
  let idx = 1;
  let offset = 0;
  for (const item of sceneTimings) {
    const text = (item.scene.narration || "").trim();
    if (text) {
      const chunks = buildCaptionChunks(text, item.cues || [], item.durationSec);
      if (chunks.length <= 1) {
        const start = offset + 0.1;
        const end = offset + Math.max(0.8, item.durationSec - 0.25);
        blocks.push(`${idx}\n${fmtSrtTime(start)} --> ${fmtSrtTime(end)}\n${text}\n`);
        idx++;
      } else {
        // One block per caption line, each ending where the next begins (never past the scene end).
        chunks.forEach((chunk, i) => {
          const start = offset + Math.max(0, chunk.startSec);
          const nextStart = i + 1 < chunks.length ? chunks[i + 1].startSec : item.durationSec - 0.1;
          const end = offset + Math.min(item.durationSec, Math.max(chunk.startSec + 0.4, nextStart));
          blocks.push(`${idx}\n${fmtSrtTime(start)} --> ${fmtSrtTime(end)}\n${chunk.text}\n`);
          idx++;
        });
      }
    }
    offset += item.durationSec;
  }
  return blocks.join("\n");
}

export function findPiperBinary() {
  return which("piper");
}

/**
 * Speaks `text` into one MP3 with the same voice policy as a render (see planNarration).
 * For scripts that need a narration file outside a ShotFlow project, such as Mode 1A stills.
 */
export function narrateToFile(text, outPath, opts = {}) {
  const outDir = path.dirname(outPath);
  fs.mkdirSync(outDir, { recursive: true });
  const id = `.shotflow_tts_${process.pid}`;
  const res = synthesizeSceneAudio({ id, narration: text }, outDir, { voice: opts.voice, pace: opts.pace || 1.0, offline: Boolean(opts.offline) });
  fs.renameSync(res.audioPath, outPath);
  fs.rmSync(path.join(outDir, `${id}.vtt`), { force: true });
  const cues = (res.cues || []).map((c) => ({ text: c.text || c.word, startSec: c.startSec, endSec: c.endSec }));
  return { engine: res.engine, voiceUsed: res.voiceUsed, speechSec: probeAudioDuration(outPath), notices: res.notices || [], cues, timing: res.cueSource || "estimated" };
}

/** Downloads a piper voice into the voice folder with piper's own downloader (from Hugging Face). */
export function installPiperVoice(name) {
  if (!/^[a-z]{2,3}_[A-Z]{2}-[A-Za-z0-9_]+-(x_low|low|medium|high)$/.test(String(name))) {
    throw new Error(`'${name}' is not a piper voice name (expected something like en_US-lessac-high).`);
  }
  const piper = findPiperBinary();
  if (!piper) throw new Error("piper is not installed: run './scripts/setup.sh --mode 1b' first.");
  const pyNames = process.platform === "win32" ? ["python.exe", "python"] : ["python", "python3"];
  const realDir = path.dirname(fs.realpathSync(piper));
  const rawDir = path.dirname(piper);
  const venvPython = [realDir, rawDir]
    .flatMap((d) => pyNames.map((n) => path.join(d, n)))
    .find((p) => fs.existsSync(p));
  if (!venvPython) {
    throw new Error(`Cannot find the Python that runs piper next to ${piper}. Download ${name}.onnx and ${name}.onnx.json into ${piperVoiceDir()} by hand.`);
  }
  fs.mkdirSync(piperVoiceDir(), { recursive: true });
  execFileSync(venvPython, ["-m", "piper.download_voices", name, "--download-dir", piperVoiceDir()], { env: ENV_WITH_PATH, stdio: "inherit" });
  if (!findPiperModel(name)) throw new Error(`The download finished but ${name}.onnx is not in ${piperVoiceDir()}.`);
}

export function enforceCharacterBudget(text = "", targetDurationSec = 5, charsPerSec = 15) {
  const clean = String(text).trim();
  const maxChars = Math.max(12, Math.floor(targetDurationSec * charsPerSec));
  if (clean.length <= maxChars) {
    return { text: clean, truncated: false, maxChars, originalLength: clean.length };
  }
  return {
    text: clean.slice(0, Math.max(1, maxChars - 1)).trimEnd() + "…",
    truncated: true,
    maxChars,
    originalLength: clean.length,
  };
}
