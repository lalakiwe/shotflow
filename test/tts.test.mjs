// TTS selection and robustness tests. Synthesis tests run only where macOS `say` exists.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { defaultVoiceFor, detectLang, listSayVoices, pickSayVoice, synthesizeSceneAudio } from "../engine/tts.mjs";
import { POSIX_SKIP, canRender, runCli, tmpDir, writeProject } from "./helpers.mjs";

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

test("GN-4: a trigger word matches the spoken word itself, not a longer word that contains it", async () => {
  const { estimateWordTimings, findTriggerTime } = await import("../engine/tts.mjs");
  const narration = "Render every frame locally, then confirm it runs completely local.";
  const cues = estimateWordTimings(narration, 6);
  const locally = cues.find((c) => c.word.startsWith("locally")).startSec;
  const local = cues.find((c) => c.word === "local.").startSec;
  assert.ok(local > locally);
  assert.equal(findTriggerTime("local", cues, narration, 6), local);
  assert.equal(findTriggerTime("Locally", cues, narration, 6), locally);
  // Phrases and sentence-level cues keep the previous substring behavior.
  assert.equal(findTriggerTime("MP4", [{ startSec: 1.1, endSec: 2.4, text: "and render your MP4" }], "x", 3), 1.1);
});

test("RL-8: an unreadable audio file fails with a clear duration error", async () => {
  const { probeAudioDuration } = await import("../engine/tts.mjs");
  const dir = tmpDir("probe");
  try {
    const { execFileSync } = await import("node:child_process");
    const empty = `${dir}/empty.wav`;
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "0", empty]);
    assert.throws(() => probeAudioDuration(empty), /Could not read audio duration/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("UR-2: narration defaults to the edge-tts neural voice; piper is the local voice for --offline, by name, and as the fallback", async () => {
  const { planNarration } = await import("../engine/tts.mjs");
  const all = { piper: true, piperModel: (name) => (name === "en_US-lessac-high" || name === "en_US-ryan-high" ? `/voices/${name}.onnx` : null), edge: true, say: true };
  const engines = (plan) => plan.attempts.map((a) => `${a.engine}:${a.voice}`);
  const EN = "Water at ninety two degrees pulls sugars out of the grounds.";
  const ZH = "九十二度的水先把糖分帶出來。";

  // No voice asked for: the online neural voice first, piper high as the local stand-by, then the system voice.
  const def = planNarration({ text: EN, available: all });
  assert.deepEqual(engines(def), ["edge-tts:en-US-AndrewNeural", "piper:en_US-lessac-high", "say:en-US-AndrewNeural"]);
  assert.equal(def.attempts[1].model, "/voices/en_US-lessac-high.onnx");
  assert.match(def.notices.join(" "), /edge-tts, an online service.*--offline/, "the plan says the text goes to an online service");
  assert.deepEqual(engines(planNarration({ text: ZH, available: all })), ["edge-tts:zh-TW-HsiaoChenNeural", "say:zh-TW-HsiaoChenNeural"]);
  // A named edge-tts voice.
  assert.deepEqual(engines(planNarration({ text: EN, voice: "en-US-AvaNeural", available: all })), ["edge-tts:en-US-AvaNeural", "piper:en_US-lessac-high", "say:en-US-AvaNeural"]);
  // A piper voice by name stays on piper.
  const ryan = planNarration({ text: EN, voice: "en_US-ryan-high", available: all });
  assert.equal(engines(ryan)[0], "piper:en_US-ryan-high");
  assert.doesNotMatch(ryan.notices.join(" "), /online service/);
  // --offline never plans the online engine: piper high speaks, without a complaint when no voice was named.
  const offline = planNarration({ text: EN, offline: true, available: all });
  assert.deepEqual(engines(offline), ["piper:en_US-lessac-high", "say:en-US-AndrewNeural"]);
  assert.deepEqual(offline.notices, []);
  const offlineNamed = planNarration({ text: EN, voice: "en-US-AvaNeural", offline: true, available: all });
  assert.deepEqual(engines(offlineNamed), ["piper:en_US-lessac-high", "say:en-US-AvaNeural"]);
  assert.match(offlineNamed.notices.join(" "), /'en-US-AvaNeural' needs edge-tts, which --offline does not allow/);
  const offlineZh = planNarration({ text: ZH, offline: true, available: all });
  assert.deepEqual(engines(offlineZh), ["say:zh-TW-HsiaoChenNeural"]);
  assert.match(offlineZh.notices.join(" "), /needs edge-tts, which --offline does not allow/);

  // An engine or voice missing: say so, and fall back rather than fail.
  const noEdge = planNarration({ text: EN, available: { ...all, edge: false } });
  assert.deepEqual(engines(noEdge), ["piper:en_US-lessac-high", "say:en-US-AndrewNeural"]);
  assert.match(noEdge.notices.join(" "), /edge-tts is not installed, so the default narration voice is unavailable.*setup\.sh/);
  const noEdgeNamed = planNarration({ text: EN, voice: "en-US-AvaNeural", available: { ...all, edge: false } });
  assert.match(noEdgeNamed.notices.join(" "), /'en-US-AvaNeural' needs edge-tts, which is not installed/);
  const noPiper = planNarration({ text: EN, voice: "en_US-lessac-high", available: { ...all, piper: false } });
  assert.deepEqual(engines(noPiper), ["edge-tts:en-US-AndrewNeural", "say:en-US-AndrewNeural"]);
  assert.match(noPiper.notices.join(" "), /piper is not installed/);
  const noVoice = planNarration({ text: EN, voice: "en_GB-cori-high", available: all });
  assert.deepEqual(engines(noVoice), ["piper:en_US-lessac-high", "edge-tts:en-US-AndrewNeural", "say:en-US-AndrewNeural"]);
  assert.match(noVoice.notices.join(" "), /voice 'en_GB-cori-high' is not installed.*shotflow voices install en_GB-cori-high/);
  // A forced engine is respected.
  assert.deepEqual(engines(planNarration({ text: EN, ttsEngine: "say", available: all })), ["say:en-US-AndrewNeural"]);
});

test("UR-2: the CLI speaks with edge-tts by default, says it is online, and with piper offline or by name", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("piperdefault");
  try {
    // Stand-in engines that record how they were called and write two seconds of tone.
    const venv = path.join(dir, "venv");
    const voices = path.join(dir, "voices");
    const log = path.join(dir, "calls.log");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(voices, { recursive: true });
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx"), "stand-in");
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx.json"), "{}");
    fs.writeFileSync(path.join(venv, "bin", "piper"), `#!/bin/bash
out=""; args="$*"
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; esac; shift; done
echo "piper $args" >> "${log}"
ffmpeg -y -v error -f lavfi -i "sine=frequency=220:duration=2" -ar 22050 -ac 1 "$out"
`, { mode: 0o755 });
    fs.writeFileSync(path.join(venv, "bin", "edge-tts"), `#!/bin/bash
media=""; subs=""; args="$*"
while [ $# -gt 0 ]; do case "$1" in --write-media) media="$2"; shift;; --write-subtitles) subs="$2"; shift;; esac; shift; done
echo "edge-tts $args" >> "${log}"
ffmpeg -y -v error -f lavfi -i "sine=frequency=330:duration=2" -c:a libmp3lame "$media"
printf 'WEBVTT\\n\\n00:00:00.100 --> 00:00:01.900\\nstand in\\n' > "$subs"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: voices };
    delete env.SHOTFLOW_PIPER_MODEL;
    const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
    const tts = (...args) => {
      const res = runCli(["tts", ...args], { env });
      assert.equal(res.status, 0, res.stderr);
      return res;
    };

    const first = tts("Water at ninety two degrees pulls sugars out of the grounds.", "--out", path.join(dir, "a.mp3"));
    assert.match(calls().at(-1), /^edge-tts --voice en-US-AndrewNeural /, "the neural voice is the default");
    assert.match(first.stdout, /edge-tts \(en-US-AndrewNeural\)/);
    assert.match(first.stderr, /Note: .*edge-tts, an online service/);
    assert.ok(fs.statSync(path.join(dir, "a.mp3")).size > 1000);

    tts("Water at ninety two degrees pulls sugars out of the grounds.", "--voice", "en-US-AvaNeural", "--out", path.join(dir, "b.mp3"));
    assert.match(calls().at(-1), /^edge-tts --voice en-US-AvaNeural /, "a named edge-tts voice");
    tts("Water at ninety two degrees pulls sugars out of the grounds.", "--voice", "en_US-lessac-high", "--out", path.join(dir, "b2.mp3"));
    assert.match(calls().at(-1), /^piper --model \S+en_US-lessac-high\.onnx /, "a piper voice by name stays on piper");

    tts("九十二度的水先把糖分帶出來，苦味還來不及出現。", "--out", path.join(dir, "c.mp3"));
    assert.match(calls().at(-1), /^edge-tts --voice zh-TW-HsiaoChenNeural /, "the neural voice of the narration's language");

    tts("Water at ninety two degrees pulls sugars out of the grounds.", "--voice", "en-US-AvaNeural", "--offline", "--out", path.join(dir, "d.mp3"));
    assert.match(calls().at(-1), /^piper /, "--offline stays local");

    const local = tts("Water at ninety two degrees pulls sugars out of the grounds.", "--offline", "--out", path.join(dir, "d2.mp3"));
    assert.match(calls().at(-1), /^piper --model \S+en_US-lessac-high\.onnx /, "--offline with no voice named: piper high");
    assert.doesNotMatch(local.stderr, /Note:/);
    tts("Slower narration for a calm scene with a longer line.", "--pace", "0.8", "--offline", "--out", path.join(dir, "e.mp3"));
    assert.match(calls().at(-1), /--length_scale 1\.25/, "pace maps to piper's length scale");

    // A rendered project records the voice that spoke, and new projects name the default voice.
    const proj = path.join(dir, "proj");
    assert.equal(runCli(["init", proj, "--format", "product-launch", "--lang", "en"], { env }).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(proj, "video.json"), "utf8")).voice, "en-US-AndrewNeural");
    writeProject(proj, { title: "V", look: "studio", size: "1:1", voice: "en-US-AndrewNeural" }, [{ id: "a", layout: "hero", headline: "One", narration: "This line is spoken by the default voice." }]);
    if (canRender()) {
      const render = runCli(["render", proj, "--no-tts-cache"], { env });
      assert.equal(render.status, 0, render.stderr);
      const scene = JSON.parse(fs.readFileSync(path.join(proj, "out", "render.json"), "utf8")).scenes[0];
      assert.deepEqual([scene.ttsEngine, scene.voice], ["edge-tts", "en-US-AndrewNeural"]);
      assert.match(render.stderr + render.stdout, /edge-tts, an online service/);
      const offlineRender = runCli(["render", proj, "--no-tts-cache", "--offline"], { env });
      assert.equal(offlineRender.status, 0, offlineRender.stderr);
      const local = JSON.parse(fs.readFileSync(path.join(proj, "out", "render.json"), "utf8")).scenes[0];
      assert.deepEqual([local.ttsEngine, local.voice], ["piper", "en_US-lessac-high"]);
    }

    const doctor = runCli(["voices"], { env });
    assert.equal(doctor.status, 0, doctor.stderr);
    assert.match(doctor.stdout, /en_US-lessac-high/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("UR-2: the skill tells agents to narrate with the edge-tts neural voice, with piper as the local voice; setup installs both", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
  assert.match(skill, /## Narration Voice Policy/);
  assert.match(skill, /Narrate with the `edge-tts` neural voice of the narration's language/);
  assert.match(skill, /online service/);
  assert.match(skill, /The piper "high" voice is the local voice/);
  assert.doesNotMatch(skill, /Always narrate with the piper "high" voice|piper high voice by default|narration by the piper high voice by default/);
  assert.ok(!/tts_gen/.test(skill), "no hand-written TTS wrapper is asked for any more");
  // T7A-7-7 / T7B-7-3: no leftover instruction contradicts the policy.
  assert.ok(!/--pitch|--rate=/.test(skill), "no rate or pitch options are prescribed: the CLI has only --pace");
  assert.ok(!/MultilingualNeural/.test(skill), "no edge-tts voice is recommended by mood");
  assert.ok(!/do not write `"voice"` into `video\.json`/.test(skill), "init writes the default voice; the policy must not forbid it");
  assert.match(skill, /`shotflow init` writes the default there/);
  const setup = fs.readFileSync(path.join(root, "scripts", "setup.sh"), "utf8");
  assert.match(setup, /pip" install -q --upgrade piper-tts/);
  assert.match(setup, /piper\.download_voices "\$PIPER_VOICE"/);
  assert.match(setup, /PIPER_VOICE="en_US-lessac-high"/);
});

test("FU-6-5: estimated word timings follow the pauses in the recording instead of spreading words over the whole clip", async () => {
  const { alignWordTimings, detectSpeechSegments, estimateWordTimings } = await import("../engine/tts.mjs");
  const { execFileSync } = await import("node:child_process");
  const text = "Meet My Product. We rebuilt the entire workflow from the ground up, so you can ship faster.";
  const at = (cues, word) => cues.find((c) => c.word === word);

  // Two sentences, one pause between them and a comma pause inside the second (piper: 0.3 s after each sentence).
  const speech = [{ startSec: 0.04, endSec: 1.08 }, { startSec: 1.51, endSec: 3.9 }, { startSec: 4.08, endSec: 5.21 }];
  const cues = alignWordTimings(text, speech, 5.83);
  assert.equal(cues.length, text.split(" ").length);
  assert.ok(Math.abs(at(cues, "Meet").startSec - 0.04) < 0.01);
  assert.ok(Math.abs(at(cues, "Product.").endSec - 1.08) < 0.01, "the first sentence ends when its speech ends");
  assert.ok(Math.abs(at(cues, "We").startSec - 1.51) < 0.01, "the second sentence starts after the pause");
  assert.ok(Math.abs(at(cues, "up,").endSec - 3.9) < 0.01, "a clause ends at its comma pause");
  assert.ok(Math.abs(at(cues, "so").startSec - 4.08) < 0.01);
  assert.ok(Math.abs(at(cues, "faster.").endSec - 5.21) < 0.01, "the last word ends with the speech, not with the padded clip");
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].startSec >= cues[i - 1].endSec - 1e-6, "words do not overlap");
  // The plain estimate, for contrast, starts the second sentence during the first one's pause or earlier.
  assert.ok(estimateWordTimings(text, 5.83).find((c) => c.word === "We").startSec < 1.3);

  // Pauses that do not match the sentences: stay inside the spoken span, proportionally.
  const one = alignWordTimings(text, [{ startSec: 0.2, endSec: 5.0 }], 5.83);
  assert.ok(Math.abs(one[0].startSec - 0.2) < 0.01 && Math.abs(one.at(-1).endSec - 5.0) < 0.01);
  // No usable segments: same as the plain estimate.
  assert.deepEqual(alignWordTimings(text, [], 5.83), estimateWordTimings(text, 5.83));
  // More pauses than sentence breaks: the longest ones are the sentence breaks.
  const extra = alignWordTimings("One two three. Four five six.", [{ startSec: 0, endSec: 0.5 }, { startSec: 0.6, endSec: 1.0 }, { startSec: 1.5, endSec: 2.4 }], 3);
  assert.ok(Math.abs(at(extra, "three.").endSec - 1.0) < 0.01 && Math.abs(at(extra, "Four").startSec - 1.5) < 0.01);

  // Segments are measured from the audio itself.
  const dir = tmpDir("segments");
  try {
    const wav = path.join(dir, "speech.wav");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=200:duration=4", "-af", "volume='if(between(t,0.3,1.1)+between(t,1.6,3.5),1,0)':eval=frame", wav]);
    const found = detectSpeechSegments(wav);
    assert.equal(found.length, 2, JSON.stringify(found));
    assert.ok(Math.abs(found[0].startSec - 0.3) < 0.05 && Math.abs(found[0].endSec - 1.1) < 0.05, JSON.stringify(found));
    assert.ok(Math.abs(found[1].startSec - 1.6) < 0.05 && Math.abs(found[1].endSec - 3.5) < 0.05, JSON.stringify(found));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T3-7-1: edge-tts narration gets real word times, and the timing label says what was actually delivered", { skip: POSIX_SKIP }, async () => {
  const { cueGrain, findTriggerTime } = await import("../engine/tts.mjs");
  const ZH = "模式有四種。外觀可以換。";
  const words = [
    { text: "模式", startSec: 0.1, endSec: 0.5 }, { text: "有", startSec: 0.5, endSec: 0.6 }, { text: "四種", startSec: 0.6, endSec: 1.0 },
    { text: "外觀", startSec: 1.4, endSec: 1.8 }, { text: "可以", startSec: 1.8, endSec: 2.0 }, { text: "換", startSec: 2.0, endSec: 2.2 },
  ];
  const sentences = [{ text: "模式有四種。", startSec: 0.1, endSec: 1.0 }, { text: "外觀可以換。", startSec: 1.4, endSec: 2.2 }];
  assert.equal(cueGrain(ZH, words), "word");
  assert.equal(cueGrain(ZH, sentences), "sentence");
  assert.equal(cueGrain("Water at ninety two degrees. Then bloom.", [{ text: "Water at ninety two degrees.", startSec: 0, endSec: 2 }, { text: "Then bloom.", startSec: 2.3, endSec: 3 }]), "sentence");
  assert.equal(cueGrain("anything", []), "none");
  // A trigger is found at its own word, also when it spans two cues ("四種" + "外觀" never; "可以換" = 可以 + 換).
  assert.equal(findTriggerTime("外觀", words, ZH, 2.65), 1.4);
  assert.equal(findTriggerTime("可以換", words, ZH, 2.65), 1.8);

  const dir = tmpDir("edgewords");
  try {
    const venv = path.join(dir, "venv");
    const log = path.join(dir, "calls.log");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    // Stand-in for the edge-tts command: one cue per sentence, as edge-tts 7.x writes.
    fs.writeFileSync(path.join(venv, "bin", "edge-tts"), `#!/bin/bash
media=""; subs=""
while [ $# -gt 0 ]; do case "$1" in --write-media) media="$2"; shift;; --write-subtitles) subs="$2"; shift;; esac; shift; done
echo "cli" >> "${log}"
ffmpeg -y -v error -f lavfi -i "sine=frequency=330:duration=2.3" -c:a libmp3lame "$media"
printf 'WEBVTT\\n\\n00:00:00.100 --> 00:00:01.000\\n模式有四種。\\n\\n00:00:01.400 --> 00:00:02.200\\n外觀可以換。\\n' > "$subs"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: path.join(dir, "no-voices") };
    const wordsFile = path.join(dir, "words.json");
    const tts = () => {
      const res = runCli(["tts", ZH, "--out", path.join(dir, "zh.mp3"), "--words", wordsFile], { env });
      assert.equal(res.status, 0, res.stderr);
      return { stdout: res.stdout, cues: JSON.parse(fs.readFileSync(wordsFile, "utf8")) };
    };

    // Only the command line is available: sentence times, said so, with the words placed inside their sentence.
    const viaCli = tts();
    assert.match(viaCli.stdout, /timing: sentence/);
    const second = viaCli.cues.find((c) => c.text.startsWith("外"));
    assert.ok(second.startSec >= 1.4 - 0.001 && second.startSec < 1.6, `second sentence starts at ${second.startSec}`);
    assert.ok(viaCli.cues.every((c) => c.endSec <= 2.2 + 0.001), "no word runs past the last sentence");

    // With the Python that has edge-tts installed next to the command, the helper returns a time for every word.
    fs.writeFileSync(path.join(venv, "bin", "python"), `#!/bin/bash
media=""; words=""; args="$*"
while [ $# -gt 0 ]; do case "$1" in --write-media) media="$2"; shift;; --write-words) words="$2"; shift;; esac; shift; done
echo "helper $args" >> "${log}"
ffmpeg -y -v error -f lavfi -i "sine=frequency=330:duration=2.3" -c:a libmp3lame "$media"
cat > "$words" <<'JSON'
${JSON.stringify(words)}
JSON
`, { mode: 0o755 });
    const viaHelper = tts();
    assert.match(fs.readFileSync(log, "utf8").trim().split("\n").at(-1), /^helper \S*edge_tts_words\.py --voice zh-TW-HsiaoChenNeural /);
    assert.match(viaHelper.stdout, /timing: word/);
    assert.deepEqual(viaHelper.cues, words);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T9-8-1 / T9-8-4: a failing edge-tts call is retried with the same voice, never swapped for another narrator silently; mixed voices and the online note are reported", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("onevoice");
  try {
    const venv = path.join(dir, "venv");
    const voices = path.join(dir, "voices");
    const log = path.join(dir, "calls.log");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(voices, { recursive: true });
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx"), "stand-in");
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx.json"), "{}");
    fs.writeFileSync(path.join(venv, "bin", "piper"), `#!/bin/bash
out=""
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; esac; shift; done
echo "piper" >> "${log}"
ffmpeg -y -v error -f lavfi -i "sine=frequency=220:duration=2" -ar 22050 -ac 1 "$out"
`, { mode: 0o755 });
    // edge-tts stand-in: text containing FLAKY fails twice then works; text containing DOWN always fails.
    fs.writeFileSync(path.join(venv, "bin", "edge-tts"), `#!/bin/bash
media=""; subs=""; voice=""; file=""
while [ $# -gt 0 ]; do case "$1" in --write-media) media="$2"; shift;; --write-subtitles) subs="$2"; shift;; --voice) voice="$2"; shift;; --file) file="$2"; shift;; esac; shift; done
echo "edge-tts $voice" >> "${log}"
if grep -q DOWN "$file"; then echo "service unavailable" >&2; exit 1; fi
if grep -q FLAKY "$file"; then n=$(cat "${dir}/flaky.count" 2>/dev/null || echo 0); echo $((n+1)) > "${dir}/flaky.count"; if [ "$n" -lt 2 ]; then echo "NoAudioReceived" >&2; exit 1; fi; fi
ffmpeg -y -v error -f lavfi -i "sine=frequency=330:duration=2" -c:a libmp3lame "$media"
printf 'WEBVTT\\n\\n00:00:00.100 --> 00:00:01.900\\nstand in\\n' > "$subs"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: voices, SHOTFLOW_TTS_RETRY_MS: "20" };
    delete env.SHOTFLOW_PIPER_MODEL;
    const calls = () => fs.readFileSync(log, "utf8").trim().split("\n");

    // Two failures in a row: the same voice is tried again and speaks; no other narrator is called.
    const flaky = runCli(["tts", "This FLAKY line is spoken after two failed calls.", "--out", path.join(dir, "flaky.mp3")], { env });
    assert.equal(flaky.status, 0, flaky.stderr);
    assert.match(flaky.stdout, /edge-tts \(en-US-AndrewNeural\)/);
    assert.deepEqual(calls(), ["edge-tts en-US-AndrewNeural", "edge-tts en-US-AndrewNeural", "edge-tts en-US-AndrewNeural"]);

    // The service stays down: the local voice speaks and the Note says so. No second online voice is tried.
    fs.rmSync(log);
    const down = runCli(["tts", "The service is DOWN for this line.", "--out", path.join(dir, "down.mp3")], { env });
    assert.equal(down.status, 0, down.stderr);
    assert.match(down.stdout, /piper \(en_US-lessac-high\)/);
    assert.match(down.stderr, /Note: edge-tts failed \(.*service unavailable.*\); used the next engine\./);
    assert.ok(calls().every((c) => c === "edge-tts en-US-AndrewNeural" || c === "piper"), calls().join(" | "));
    assert.ok(!calls().some((c) => /GuyNeural/.test(c)));

    if (canRender()) {
      // Mode 1B: one scene on the neural voice and one on the fallback is reported as mixed narration.
      const proj = path.join(dir, "proj");
      writeProject(proj, { title: "V", look: "studio", size: "1:1" }, [
        { id: "a", layout: "hero", headline: "One", narration: "This line is spoken by the default voice." },
        { id: "b", layout: "hero", headline: "Two", narration: "The service is DOWN for this line." },
      ]);
      const render = runCli(["render", proj, "--no-tts-cache"], { env });
      assert.equal(render.status, 0, render.stderr);
      assert.match(render.stderr + render.stdout, /the narration was spoken by more than one voice \(a: en-US-AndrewNeural, b: en_US-lessac-high\)/);
      // Mode 1C: the render prints the online Note, says how each beat was timed, and reports mixed voices too.
      const spec = path.join(dir, "beats.json");
      fs.writeFileSync(spec, JSON.stringify({ title: "T", beats: [{ title: "One", narration: "This line is spoken by the default voice." }, { title: "Two", narration: "The service is DOWN for this line." }] }));
      const c = runCli(["style-gallery", "--render", "--from-spec", spec, "--style", "riso", "--aspect", "1:1", "--fps", "12", "--out", path.join(dir, "c")], { env });
      assert.equal(c.status, 0, c.stderr);
      assert.match(c.stderr, /Note: narration is spoken by edge-tts, an online service/);
      assert.match(c.stderr, /\[warn\] the narration was spoken by more than one voice/);
      const result = JSON.parse(c.stdout.slice(c.stdout.lastIndexOf("\n{") + 1));
      assert.deepEqual(result.ttsVoices, ["en-US-AndrewNeural", "en_US-lessac-high"]);
      assert.equal(result.ttsTiming.length, 2);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T2-8-1: Chinese narration with digits or Latin words is timed token by token, not in space-separated chunks", async () => {
  const { estimateWordTimings, alignWordTimings } = await import("../engine/tts.mjs");
  const text = "同一包咖啡豆，水溫只差幾度。為什麼 92 度沖出來特別甘甜？";
  const words = estimateWordTimings(text, 10).map((c) => c.word);
  assert.ok(words.length >= 20, `one token per character or Latin run: ${JSON.stringify(words)}`);
  assert.ok(words.includes("92"), "the number is one token");
  assert.ok(!words.some((w) => [...w].length > 3 && /[\u4e00-\u9fff]/.test(w)), `no multi-character Chinese chunk: ${JSON.stringify(words)}`);
  assert.equal(words.join(""), text.replace(/\s+/g, ""), "nothing is lost");
  const aligned = alignWordTimings(text, [{ startSec: 0.3, endSec: 4.0 }, { startSec: 4.6, endSec: 9.4 }], 10);
  assert.equal(aligned.length, words.length);
  assert.ok(aligned.every((c, i) => i === 0 || c.startSec >= aligned[i - 1].startSec));
  // English is unchanged: one token per word.
  assert.deepEqual(estimateWordTimings("Water at 92 degrees.", 3).map((c) => c.word), ["Water", "at", "92", "degrees."]);
  // "用ShotFlow做" keeps the Latin word whole.
  assert.deepEqual(estimateWordTimings("用ShotFlow做影片", 3).map((c) => c.word), ["用", "ShotFlow", "做", "影", "片"]);
});

test("T1-8-1: 'shotflow narrate' speaks the clips before the keyframe images exist and says how to get the subtitles later", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("narrate-early");
  try {
    const venv = path.join(dir, "venv");
    const voices = path.join(dir, "voices");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(voices, { recursive: true });
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx"), "stand-in");
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx.json"), "{}");
    fs.writeFileSync(path.join(venv, "bin", "piper"), `#!/bin/bash
out=""
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; esac; shift; done
ffmpeg -y -v error -f lavfi -i "sine=frequency=220:duration=2" -ar 22050 -ac 1 "$out"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: voices };
    delete env.SHOTFLOW_PIPER_MODEL;
    const proj = path.join(dir, "proj");
    fs.mkdirSync(proj);
    fs.writeFileSync(path.join(proj, "a01.txt"), "The first line of the story.");
    fs.writeFileSync(path.join(proj, "a02.txt"), "The second line of the story.");
    const early = runCli(["narrate", proj, "--offline"], { env });
    assert.equal(early.status, 0, early.stderr);
    assert.ok(fs.existsSync(path.join(proj, "a01.mp3")) && fs.existsSync(path.join(proj, "a02.mp3")));
    assert.ok(!fs.existsSync(path.join(proj, "subtitles.srt")));
    assert.match(early.stdout + early.stderr, /subtitles\.srt is not written yet: there are no keyframe images \(p01\.png, p02\.png, \.\.\.\) in .*proj\. Add them, then run 'shotflow subtitles .*proj'/);
    // With the images in place the same command writes the subtitles; `subtitles` alone still needs images.
    for (const id of ["01", "02"]) fs.writeFileSync(path.join(proj, `p${id}.png`), fs.readFileSync(path.join(import.meta.dirname, "..", "examples", "story.json")).subarray(0, 0));
    const later = runCli(["narrate", proj, "--offline"], { env });
    assert.equal(later.status, 0, later.stderr);
    assert.ok(fs.existsSync(path.join(proj, "subtitles.srt")));
    const empty = path.join(dir, "empty");
    fs.mkdirSync(empty);
    const none = runCli(["subtitles", empty], { env });
    assert.notEqual(none.status, 0);
    assert.match(none.stderr, /No keyframe images/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T7B-8-1: --no-tts-cache speaks again and replaces the cached clip, so the next render does not bring the old one back", { skip: POSIX_SKIP || (canRender() ? false : "Chrome/Chromium or playwright-core not available") }, async () => {
  const { createHash } = await import("node:crypto");
  const dir = tmpDir("cache-refresh");
  try {
    const venv = path.join(dir, "venv");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    // Each call writes a tone of a different pitch, so two recordings of the same text differ.
    fs.writeFileSync(path.join(venv, "bin", "edge-tts"), `#!/bin/bash
media=""; subs=""
while [ $# -gt 0 ]; do case "$1" in --write-media) media="$2"; shift;; --write-subtitles) subs="$2"; shift;; esac; shift; done
n=$(cat "${dir}/calls" 2>/dev/null || echo 0); echo $((n+1)) > "${dir}/calls"
ffmpeg -y -v error -f lavfi -i "sine=frequency=$((300 + n * 100)):duration=2" -c:a libmp3lame "$media"
printf 'WEBVTT\\n\\n00:00:00.100 --> 00:00:01.900\\nstand in\\n' > "$subs"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: path.join(dir, "novoices") };
    const proj = path.join(dir, "proj");
    writeProject(proj, { title: "V", look: "studio", size: "1:1" }, [{ id: "a", layout: "hero", headline: "One", narration: "This line is spoken by the default voice." }]);
    const cached = () => {
      const cacheDir = path.join(proj, ".shotflow_cache", "tts");
      const mp3 = fs.readdirSync(cacheDir).filter((f) => f.endsWith(".mp3"));
      assert.equal(mp3.length, 1);
      return createHash("md5").update(fs.readFileSync(path.join(cacheDir, mp3[0]))).digest("hex");
    };
    const scene = () => JSON.parse(fs.readFileSync(path.join(proj, "out", "render.json"), "utf8")).scenes[0];
    const calls = () => Number(fs.readFileSync(path.join(dir, "calls"), "utf8"));
    assert.equal(runCli(["render", proj], { env }).status, 0);
    const first = cached();
    assert.equal(runCli(["render", proj, "--no-tts-cache"], { env }).status, 0);
    assert.equal(calls(), 2, "the clip was spoken again");
    assert.equal(scene().ttsCached, false);
    const second = cached();
    assert.notEqual(second, first, "the cache now holds the new recording");
    assert.equal(runCli(["render", proj], { env }).status, 0);
    assert.equal(calls(), 2, "a plain render reuses it");
    assert.equal(scene().ttsCached, true);
    assert.equal(cached(), second);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
