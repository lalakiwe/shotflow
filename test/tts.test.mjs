// TTS selection and robustness tests. Synthesis tests run only where macOS `say` exists.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { defaultVoiceFor, detectLang, listSayVoices, pickSayVoice, synthesizeSceneAudio } from "../engine/tts.mjs";
import { tmpDir } from "./helpers.mjs";

const HAS_SAY = process.platform === "darwin" && listSayVoices().some((v) => v.locale.startsWith("en_"));
const SAY = HAS_SAY ? {} : { skip: "macOS say with an English voice is not available" };
const VOICES = [
  { name: "Albert", locale: "en_US" },
  { name: "Bad News", locale: "en_US" },
  { name: "Daniel", locale: "en_GB" },
  { name: "Samantha", locale: "en_US" },
  { name: "Meijia", locale: "zh_TW" },
  { name: "Tingting", locale: "zh_CN" },
];

test("GN-1: the default voice follows the narration's language", () => {
  assert.equal(detectLang("Water at ninety two degrees pulls sugars out."), "en");
  assert.equal(detectLang("自動依旁白長度切分段落"), "zh");
  assert.equal(detectLang("これは日本語のナレーションです。"), "ja");
  assert.match(defaultVoiceFor("Water at ninety two degrees."), /^en-/);
  assert.match(defaultVoiceFor("三十五種手繪與印刷風格"), /^zh-/);
  assert.match(defaultVoiceFor("テスト音声です"), /^ja-/);
});

test("GN-2: macOS voice selection matches the language or reports that none is installed", () => {
  assert.equal(pickSayVoice("en-US-AndrewNeural", VOICES), "Samantha");
  assert.equal(pickSayVoice("en-GB-RyanNeural", VOICES), "Daniel");
  assert.equal(pickSayVoice("zh-TW-HsiaoChenNeural", VOICES), "Meijia");
  assert.equal(pickSayVoice("zh-CN-XiaoxiaoNeural", VOICES), "Tingting");
  assert.equal(pickSayVoice("ja-JP-NanamiNeural", VOICES), null);
  assert.equal(pickSayVoice("en-US-AndrewNeural", [{ name: "Bad News", locale: "en_US" }]), null, "novelty voices are never chosen");
});

test("GN-1 / GN-2: English narration without --voice is spoken by an English voice; a missing language fails loudly", SAY, () => {
  const dir = tmpDir("tts");
  try {
    const en = synthesizeSceneAudio({ id: "en", narration: "Water at ninety two degrees pulls sugars out of the grounds." }, dir, { ttsEngine: "say" });
    const picked = listSayVoices().find((v) => v.name === en.voiceUsed);
    assert.ok(picked && picked.locale.startsWith("en_"), `voice used: ${en.voiceUsed}`);
    assert.ok(en.durationSec > 2, `duration ${en.durationSec}`);

    assert.throws(
      () => synthesizeSceneAudio({ id: "ja", narration: "これは日本語のナレーションです。" }, dir, { ttsEngine: "say", voice: "ja-JP-NanamiNeural", sayVoices: VOICES }),
      /No installed macOS voice can speak 'ja-JP-NanamiNeural'/
    );
    // A voice that cannot read the script returns almost no audio: that must be an error, not a 0.5 s scene.
    assert.throws(
      () => synthesizeSceneAudio({ id: "mis", narration: "これは日本語のナレーションです。" }, dir, { ttsEngine: "say", voice: "en-US-AndrewNeural" }),
      /produced .* of audio for \d+ characters/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("GN-3: narration that starts with a dash is spoken, not parsed as an option", SAY, () => {
  const dir = tmpDir("dash");
  try {
    const res = synthesizeSceneAudio({ id: "dash", narration: "-v is a flag. This narration starts with a dash." }, dir, { ttsEngine: "say" });
    assert.ok(fs.statSync(res.audioPath).size > 2000);
    assert.ok(res.durationSec > 2, `duration ${res.durationSec}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
