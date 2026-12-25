import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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
export function estimateWordTimings(text, durationSec) {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];
  let tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1 && /[\u4e00-\u9fff\u3040-\u30ff]/.test(trimmed)) {
    tokens = Array.from(trimmed).filter((ch) => !/\s/.test(ch));
  }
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

  const idx = (narration || "").toLowerCase().indexOf(needle);
  if (idx >= 0 && narration.length > 0) {
    return Number(((idx / narration.length) * Math.max(0.5, durationSec - 0.4)).toFixed(3));
  }
  return Number((durationSec * fallbackRatio).toFixed(3));
}

/** Second voice to try when the first fails. Never crosses languages: a wrong-language voice garbles or drops the text. */
function fallbackVoiceFor(voice) {
  const v = String(voice || "");
  const lang = v.slice(0, 2).toLowerCase();
  if (lang === "zh") return v === "zh-TW-HsiaoYuNeural" ? "zh-TW-HsiaoChenNeural" : "zh-TW-HsiaoYuNeural";
  if (lang === "en") return v === "en-US-GuyNeural" ? "en-US-AndrewNeural" : "en-US-GuyNeural";
  return null;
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

/** Default neural voice for a narration string when the caller did not choose one. */
export function defaultVoiceFor(text = "") {
  return DEFAULT_VOICES[detectLang(text)];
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
 * pace and engine choice are unchanged, so re-renders are fast and sound identical.
 */
export function synthesizeSceneAudio(scene, outDir, opts = {}) {
  const text = (scene.narration || "").trim();
  if (!opts.cacheDir || opts.noTts || !text) return { ...synthesizeFresh(scene, outDir, opts), cached: false };

  const voice = opts.voice || defaultVoiceFor(text);
  const key = createHash("sha256")
    .update(JSON.stringify({
      v: 1,
      text,
      voice,
      pace: opts.pace || 1.0,
      ttsEngine: opts.ttsEngine || null,
      piperModel: opts.piperModel || process.env.SHOTFLOW_PIPER_MODEL || null,
      online: Boolean(which("edge-tts")) && !opts.offline && opts.ttsEngine !== "say",
    }))
    .digest("hex")
    .slice(0, 24);
  const cachedAudio = path.join(opts.cacheDir, `${key}.mp3`);
  const cachedMeta = path.join(opts.cacheDir, `${key}.json`);
  const mp3Path = path.join(outDir, `${scene.id}.mp3`);

  if (fs.existsSync(cachedAudio) && fs.existsSync(cachedMeta)) {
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
  const voice = opts.voice || defaultVoiceFor(text);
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

  const piperBin = findPiperBinary();
  const piperModel = opts.piperModel || process.env.SHOTFLOW_PIPER_MODEL;
  // opts.offline: only local engines (piper, macOS say) may run; edge-tts sends the text to an online service.
  if (piperBin && piperModel && fs.existsSync(piperModel) && (opts.ttsEngine === "piper" || opts.offline || !which("edge-tts"))) {
    const wavPath = path.join(outDir, `${scene.id}_piper.wav`);
    execFileSync(piperBin, ["--model", piperModel, "--output_file", wavPath], {
      input: text + "\n",
      env: ENV_WITH_PATH,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: ttsTimeoutMs(text),
    });
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", wavPath, "-c:a", "libmp3lame", "-b:a", "192k", mp3Path], {
      env: ENV_WITH_PATH,
    });
    fs.rmSync(wavPath, { force: true });
    const durationSec = probeAudioDuration(mp3Path) + 0.45;
    return { audioPath: mp3Path, durationSec, cues: estimateWordTimings(text, durationSec), engine: "piper" };
  }

  const edgeTts = which("edge-tts");
  let edgeTtsFailed = false;
  let lastEdgeError = "";
  if (edgeTts && opts.ttsEngine !== "say" && !opts.offline) {
    const ratePct = Math.round((pace - 1) * 100);
    const rateArg = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
    fs.writeFileSync(textPath, text + "\n", "utf8");
    const candidateVoices = [voice, fallbackVoiceFor(voice)].filter(Boolean);
    for (const candidate of candidateVoices) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          execFileSync(
            edgeTts,
            ["--voice", candidate, `--rate=${rateArg}`, "--file", textPath, "--write-media", mp3Path, "--write-subtitles", vttPath],
            { env: ENV_WITH_PATH, stdio: "pipe", timeout: ttsTimeoutMs(text) }
          );
          if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 512) {
            const speechSec = probeAudioDuration(mp3Path);
            assertPlausibleSpeech(text, speechSec, candidate);
            fs.rmSync(textPath, { force: true });
            const durationSec = speechSec + 0.45;
            const cues = fs.existsSync(vttPath) ? parseVttCues(fs.readFileSync(vttPath, "utf8")) : estimateWordTimings(text, durationSec);
            return { audioPath: mp3Path, durationSec, cues, engine: "edge-tts", voiceUsed: candidate };
          }
          lastEdgeError = "edge-tts produced empty or truncated audio";
        } catch (err) {
          lastEdgeError = err?.stderr?.toString()?.trim() || err?.message || String(err);
          fs.rmSync(mp3Path, { force: true });
          fs.rmSync(vttPath, { force: true });
        }
      }
    }
    edgeTtsFailed = true;
    fs.rmSync(mp3Path, { force: true });
    fs.rmSync(vttPath, { force: true });
  }

  const macSay = which("say");
  if (macSay && process.platform === "darwin") {
    const aiffPath = path.join(outDir, `${scene.id}.aiff`);
    const sayVoice = pickSayVoice(voice, opts.sayVoices || listSayVoices());
    if (!sayVoice) {
      throw new Error(
        `No installed macOS voice can speak '${voice}'. Install one in System Settings > Accessibility > Spoken Content, ` +
          "install edge-tts ('./scripts/setup.sh --mode 1b'), pass a --voice for an installed language, or use --no-tts."
      );
    }
    const sayRate = String(Math.round(180 * pace));
    fs.writeFileSync(textPath, text + "\n", "utf8");
    execFileSync(macSay, ["-v", sayVoice, "-r", sayRate, "-o", aiffPath, "-f", textPath], {
      env: ENV_WITH_PATH,
      stdio: "pipe",
      timeout: ttsTimeoutMs(text),
    });
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", aiffPath, "-c:a", "libmp3lame", "-b:a", "192k", mp3Path], {
      env: ENV_WITH_PATH,
    });
    fs.rmSync(aiffPath, { force: true });
    fs.rmSync(textPath, { force: true });
    const speechSec = probeAudioDuration(mp3Path);
    assertPlausibleSpeech(text, speechSec, `say:${sayVoice}`);
    const durationSec = speechSec + 0.45;
    return {
      audioPath: mp3Path,
      durationSec,
      cues: estimateWordTimings(text, durationSec),
      engine: edgeTtsFailed ? "macos-say-fallback" : "macos-say",
      voiceUsed: sayVoice,
    };
  }

  const detail = lastEdgeError ? ` Last edge-tts error: ${lastEdgeError}` : "";
  if (opts.offline) {
    throw new Error("No local TTS engine found for --offline (macOS 'say', or piper with SHOTFLOW_PIPER_MODEL). Install one or pass --no-tts.");
  }
  throw new Error(`No TTS engine found (edge-tts or macOS 'say'). Run './scripts/setup.sh --mode 1a' or pass --no-tts.${detail}`);
}

function fmtSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(rem).padStart(3, "0")}`;
}

const CJK_CHAR = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;

/**
 * Splits narration into short caption lines with start/end times inside the scene.
 * Latin text breaks on spaces (about 32 characters per line, and after sentence punctuation);
 * CJK text breaks per character (about 14 per line). Timings come from word-level cues when
 * the cue list is word-grained, otherwise from a proportional estimate.
 */
export function buildCaptionChunks(text, cues = [], durationSec = 0) {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];
  const isCjk = CJK_CHAR.test(trimmed) && trimmed.split(/\s+/).length <= Math.max(1, trimmed.length / 12);
  const tokens = isCjk ? Array.from(trimmed).filter((ch) => !/\s/.test(ch)) : trimmed.split(/\s+/).filter(Boolean);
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
  // Greedy split of one sentence into `n` lines of similar length.
  const splitEven = (words, n) => {
    const lines = [];
    let rest = words.slice();
    for (let line = n; line >= 1; line--) {
      if (line === 1) {
        lines.push(rest);
        break;
      }
      const target = tokLen(rest) / line;
      let take = 1;
      while (take < rest.length - (line - 1)) {
        const withNext = tokLen(rest.slice(0, take + 1));
        if (Math.abs(withNext - target) > Math.abs(tokLen(rest.slice(0, take)) - target)) break;
        take++;
      }
      lines.push(rest.slice(0, take));
      rest = rest.slice(take);
    }
    return lines;
  };
  const groups = [];
  for (const words of sentences) {
    // Start with the fewest lines that could fit; add a line whenever word boundaries push one past the limit.
    let n = Math.max(1, Math.ceil(tokLen(words) / maxChars));
    let lines = splitEven(words, n);
    while (lines.some((l) => tokLen(l) > maxChars) && n < words.length) {
      n++;
      lines = splitEven(words, n);
    }
    groups.push(...lines);
  }

  // Token timings: word-grained cues if we have them, otherwise a proportional estimate.
  const wordCues = cues.filter((c) => typeof c.startSec === "number" && typeof c.endSec === "number");
  const timings =
    !isCjk && wordCues.length >= tokens.length * 0.8 && wordCues.length <= tokens.length * 1.25
      ? tokens.map((_, i) => wordCues[Math.min(wordCues.length - 1, Math.round((i * (wordCues.length - 1)) / Math.max(1, tokens.length - 1)))])
      : estimateTokenTimings(tokens, durationSec);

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
