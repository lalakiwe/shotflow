import path from "node:path";
// Unit tests for Mode 1B scene HTML (no browser needed).
import test from "node:test";
import assert from "node:assert/strict";
import { buildSceneHtml } from "../engine/renderer.mjs";
import { LOOKS, SIZES } from "../engine/presets.mjs";
import { estimateWordTimings } from "../engine/tts.mjs";
import { contrastRatio } from "../engine/color.mjs";

const html = (scene, t, dur, cues = [], opts = {}) => buildSceneHtml(scene, LOOKS.midnight, SIZES["16:9"], t, dur, cues, process.cwd(), opts);
const opacities = (page, cls) => [...page.matchAll(new RegExp(`class="${cls}[^"]*" style="opacity:([\\d.]+)`, "g"))].map((m) => Number(m[1]));

test("MP-6: every card, code line and bullet is revealed by the end of the scene, however many there are", async () => {
  for (const n of [1, 4, 5, 6, 9, 12]) {
    const cards = Array.from({ length: n }, (_, i) => ({ title: `T${i}`, body: `B${i}` }));
    const codeLines = Array.from({ length: n }, (_, i) => ({ text: `line ${i}` }));
    const bullets = Array.from({ length: n }, (_, i) => `bullet ${i}`);
    for (const dur of [1.5, 4, 8]) {
      const bento = opacities(await html({ id: "b", layout: "bento", headline: "h", cards }, dur, dur), "bento-card");
      const code = opacities(await html({ id: "c", layout: "code", headline: "h", codeLines }, dur, dur), "code-line");
      const feature = await html({ id: "f", layout: "feature", headline: "h", bullets }, dur, dur);
      const lis = [...feature.matchAll(/<li style="opacity:([\d.]+)/g)].map((m) => Number(m[1]));
      for (const [name, list] of [["cards", bento], ["code lines", code], ["bullets", lis]]) {
        assert.equal(list.length, n, `${name} n=${n}`);
        assert.ok(list.every((o) => o === 1), `${name} n=${n} dur=${dur}: opacities ${list}`);
      }
    }
  }
});

test("MP-7: a reveal triggered by the last spoken word still gets at least one second at full opacity", async () => {
  const narration = "Run a single command to initialize your project, render every frame locally, and export a crisp MP4.";
  const dur = 6.733;
  const cues = estimateWordTimings(narration, dur);
  const scene = { id: "c", layout: "code", headline: "h", narration, codeLines: [{ text: "one", triggerWord: "command" }, { text: "out", triggerWord: "MP4" }] };
  const plain = opacities(await html(scene, dur - 1.0, dur, cues), "code-line");
  assert.deepEqual(plain, [1, 1], "without a transition: full opacity one second before the cut");
  // With an end-of-scene wipe (0.45 s) the hold must end before the wipe starts.
  const wiped = opacities(await html({ ...scene, transition: "iris" }, dur - 1.45, dur, cues), "code-line");
  assert.deepEqual(wiped, [1, 1], "with a transition: full opacity 1 s before the wipe");
  // Early triggers are not moved.
  const early = opacities(await html(scene, 0.2, dur, cues), "code-line");
  assert.equal(early[0], 0, "the first line still waits for its word");
});

test("MP-14: CTA pill text keeps WCAG AA contrast on every look", async () => {
  for (const look of Object.values(LOOKS)) {
    const page = await buildSceneHtml({ id: "x", layout: "cta", headline: "h", ctaPill: "Go" }, look, SIZES["16:9"], 2, 3, [], process.cwd(), {});
    const css = page.match(/\.cta-pill \{[^}]*\}/)[0];
    const color = css.match(/;\s*color:\s*(#[0-9a-fA-F]{6})/)[1];
    for (const bg of [look.accent, look.accent2]) {
      const ratio = contrastRatio(color, bg);
      assert.ok(ratio >= 4.5, `${look.name}: CTA text ${color} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("UX-3: captions follow the narration when video.json asks for them, and SRT blocks are short lines", async () => {
  const { buildCaptionChunks, buildSrt } = await import("../engine/tts.mjs");
  const narration = "Everything is synced to your voice, runs completely local, verifies quality automatically, and exports for every platform.";
  const dur = 7.8;
  const cues = estimateWordTimings(narration, dur);
  const chunks = buildCaptionChunks(narration, cues, dur);
  assert.ok(chunks.length >= 3, "long narration is split into several caption lines");
  assert.ok(chunks.every((c) => c.text.length <= 42), `caption lines: ${chunks.map((c) => c.text.length)}`);
  assert.equal(chunks.map((c) => c.text).join(" "), narration, "no words are lost or reordered");
  for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i].startSec >= chunks[i - 1].startSec);

  const scene = { id: "c", layout: "hero", headline: "h", narration };
  const captionText = (page) => (page.match(/<div class="sf-caption (bold|subtle)"><span>([^<]*)<\/span>/) || [])[2] || null;
  assert.equal(captionText(await html(scene, 0.5, dur, cues)), null, "no captions unless requested");
  assert.equal(captionText(await html(scene, 0.5, dur, cues, { captions: "bold" })), chunks[0].text);
  assert.equal(captionText(await html(scene, chunks[2].startSec + 0.2, dur, cues, { captions: "subtle" })), chunks[2].text);
  const page916 = await buildSceneHtml(scene, LOOKS.midnight, SIZES["9:16"], 0.5, dur, cues, process.cwd(), { captions: "bold", sizeKey: "9:16" });
  assert.match(page916, /\.sf-caption \{[^}]*bottom: 320px/, "captions sit on the bottom edge of the 9:16 safe area");

  const srt = buildSrt([{ scene: { narration }, durationSec: dur, cues }, { scene: { narration: "Hello world." }, durationSec: 2.5, cues: [] }]);
  const lines = srt.split("\n").filter((l) => l && !/^\d+$/.test(l) && !l.includes("-->"));
  assert.ok(lines.length >= 4 && lines.every((l) => l.length <= 42), `SRT lines: ${lines.map((l) => l.length)}`);
  assert.match(srt, /00:00:07,900 --> 00:00:10,050\nHello world\./, "a short narration keeps one block per scene");
  // CJK narration is split by characters.
  const zh = buildCaptionChunks("內建詞級音畫同步、全本地零點數渲染、自動品質檢查，並支援各大社群平台尺寸。", [], 7);
  assert.ok(zh.length >= 2 && zh.every((c) => c.text.length <= 16));
});

test("UX-4: the HUD stays inside the safe area and on one line", async () => {
  const scene = { id: "h", layout: "hero", headline: "h", hud: "tape-measure" };
  const wide = await buildSceneHtml(scene, LOOKS.midnight, SIZES["16:9"], 1, 3, [], process.cwd(), {});
  const tall = await buildSceneHtml(scene, LOOKS.midnight, SIZES["9:16"], 1, 3, [], process.cwd(), { sizeKey: "9:16" });
  assert.match(wide, /\.sf-hud \{ position: fixed; top: 24px; right: 96px; white-space: nowrap;/);
  assert.match(tall, /\.sf-hud \{ position: fixed; top: 132px; right: 140px; white-space: nowrap;/);
});

test("NF-7: caption lines are balanced instead of leaving one- or two-word orphans", async () => {
  const { buildCaptionChunks } = await import("../engine/tts.mjs");
  const samples = [
    "Meet My Product. We rebuilt the entire workflow from the ground up so you can ship faster.",
    "Run a single command to initialize your project, render every frame locally, and export a crisp MP4.",
    "Try My Product today and ship your next launch video in minutes.",
  ];
  for (const text of samples) {
    const chunks = buildCaptionChunks(text, [], 6).map((c) => c.text);
    assert.equal(chunks.join(" "), text);
    assert.ok(chunks.every((c) => c.length <= 42), `lines: ${JSON.stringify(chunks)}`);
    // Within a sentence that needs several lines, no line is shorter than half the longest one.
    const sentences = text.match(/[^.!?]+[.!?]+/g).map((s) => s.trim());
    for (const sentence of sentences) {
      const own = chunks.filter((c) => sentence.includes(c));
      if (own.length > 1) {
        const lens = own.map((c) => c.length);
        assert.ok(Math.min(...lens) >= 0.5 * Math.max(...lens), `unbalanced lines for "${sentence}": ${JSON.stringify(own)}`);
      }
    }
  }
});

test("NF-9 / PF-2: the number of capture processes is bounded and a bad --workers value is refused", async () => {
  const { captureLayout, MAX_CAPTURE_WORKERS } = await import("../engine/renderer.mjs");
  const GB = 1024 ** 3;
  const saved = process.env.SHOTFLOW_RENDER_WORKERS;
  delete process.env.SHOTFLOW_RENDER_WORKERS;
  try {
    // Default: two processes on a machine with room for them, otherwise one. Never more without being asked.
    for (const cpus of [1, 2, 3]) assert.deepEqual(captureLayout(undefined, cpus, 64 * GB), { browsers: 1 });
    for (const cpus of [4, 8, 12, 64, 256]) assert.deepEqual(captureLayout(undefined, cpus, 64 * GB), { browsers: 2 });
    assert.deepEqual(captureLayout(undefined, 12, 4 * GB), { browsers: 1 }, "little memory: one process");
    assert.deepEqual(captureLayout(1, 12, 64 * GB), { browsers: 1 });
    assert.deepEqual(captureLayout("3", 2, 2 * GB), { browsers: 3 }, "an explicit request wins");
    assert.equal(captureLayout(MAX_CAPTURE_WORKERS).browsers, MAX_CAPTURE_WORKERS);
    for (const bad of [0, -2, 1.5, "abc", MAX_CAPTURE_WORKERS + 1, 1000]) {
      assert.throws(() => captureLayout(bad), /--workers must be a whole number from 1 to 8/, `refused: ${bad}`);
    }
    process.env.SHOTFLOW_RENDER_WORKERS = "3";
    assert.deepEqual(captureLayout(undefined, 12, 64 * GB), { browsers: 3 }, "environment variable is the fallback");
    assert.deepEqual(captureLayout(1, 12, 64 * GB), { browsers: 1 }, "the option beats the environment variable");
  } finally {
    if (saved === undefined) delete process.env.SHOTFLOW_RENDER_WORKERS;
    else process.env.SHOTFLOW_RENDER_WORKERS = saved;
  }
});

test("T3-7-2 / T3-7-3: Chinese captions break on words and punctuation, keep Latin words whole, and follow word times", async () => {
  const { buildCaptionChunks } = await import("../engine/tts.mjs");
  const PUNCT = /[，、。！？；：,.!?;:）」』》]/;
  const width = (s) => Array.from(s.replace(/\s+/g, " ")).reduce((n, ch) => n + (/[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef\u3000-\u303f]/.test(ch) ? 1 : 0.55), 0);
  const text = "從一個想法、一份文件，或一個創意開始，一條指令就能畫分鏡、錄旁白、上字幕。最後，還要人工檢查黑畫面和音量。ShotFlow 幫你自動完成 Mode 1B 的影片。";
  const lines = buildCaptionChunks(text, [], 20).map((c) => c.text);
  assert.equal(lines.join("").replace(/\s+/g, ""), text.replace(/\s+/g, ""), `lines: ${JSON.stringify(lines)}`);
  for (const line of lines) {
    assert.ok(!PUNCT.test(line[0]), `a line starts with punctuation: ${JSON.stringify(lines)}`);
    assert.ok(width(line.replace(new RegExp(`${PUNCT.source}+$`), "")) <= 14.01, `line too wide: "${line}"`);
    assert.ok(Array.from(line.replace(new RegExp(PUNCT.source, "g"), "").trim()).length >= 2, `a line holds a single character: ${JSON.stringify(lines)}`);
  }
  for (const word of ["檢查", "字幕", "旁白", "分鏡", "ShotFlow", "Mode 1B", "影片"]) {
    assert.ok(lines.some((l) => l.includes(word)), `"${word}" is split across lines: ${JSON.stringify(lines)}`);
  }

  // Word times from the engine decide when each line appears: the second sentence is spoken after a long pause.
  const timed = "模式有四種，外觀可以換。接著輸出影片。";
  const cues = [
    { text: "模式", startSec: 0.1, endSec: 0.5 }, { text: "有", startSec: 0.5, endSec: 0.6 }, { text: "四種", startSec: 0.6, endSec: 1.0 },
    { text: "外觀", startSec: 1.3, endSec: 1.7 }, { text: "可以", startSec: 1.7, endSec: 1.9 }, { text: "換", startSec: 1.9, endSec: 2.1 },
    { text: "接著", startSec: 5.0, endSec: 5.4 }, { text: "輸出", startSec: 5.4, endSec: 5.8 }, { text: "影片", startSec: 5.8, endSec: 6.2 },
  ];
  const chunks = buildCaptionChunks(timed, cues, 6.65);
  assert.ok(Math.abs(chunks[0].startSec - 0.1) < 0.01, JSON.stringify(chunks));
  const last = chunks.find((c) => c.text.includes("接著"));
  assert.ok(Math.abs(last.startSec - 5.0) < 0.01, `"接著…" appears at ${last.startSec}s, spoken at 5.0s`);
  assert.ok(Math.abs(chunks.at(-1).endSec - 6.2) < 0.01, JSON.stringify(chunks));
  for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i].startSec >= chunks[i - 1].endSec - 1e-6);
  // Without cues the estimate still covers the scene.
  const plain = buildCaptionChunks(timed, [], 6.65);
  assert.ok(plain[0].startSec < 0.3 && plain.at(-1).endSec > 6);
});

test("FU-7-3: Mode 1B content is sized to fill the free area of the frame, stays readable on a phone, and clears the captions", async () => {
  const { chromium } = await import("playwright-core");
  const { findChrome } = await import("../engine/env.mjs");
  const { LAYOUT_FIT } = await import("../engine/renderer.mjs");
  const cards = (n) => Array.from({ length: n }, (_, i) => ({ title: `重點 ${i + 1}`, body: "畫面跟著旁白精準進場，不必手動對時間" }));
  const scenes = {
    bento: { id: "b", layout: "bento", headline: "核心亮點一次掌握", cards: cards(4), narration: "內建詞級音畫同步、全本地零點數渲染、自動品質檢查，並支援各大社群平台尺寸。" },
    feature: { id: "f", layout: "feature", headline: "三個步驟完成", bullets: ["寫下每一段的旁白", "選擇版面與外觀", "一行指令輸出影片"], narration: "寫下旁白，選擇版面，然後輸出影片。" },
    code: { id: "c", layout: "code", headline: "Quick start", codeLines: [{ text: "shotflow init ./launch --format product-launch" }, { text: "shotflow render ./launch" }], narration: "Two commands make the video." },
    hero: { id: "h", layout: "hero", badge: "INTRODUCING", headline: "My Product", subheadline: "從想法到成片，一條流程完成。", narration: "歡迎認識我們的產品。" },
    dense: { id: "d", layout: "bento", headline: "很多很多的重點需要一次放進同一個畫面裡", cards: cards(16), narration: "這一段放了太多東西。" },
  };
  const browser = await chromium.launch({ headless: true, executablePath: findChrome() });
  try {
    const measure = async (scene, sizeKey) => {
      const size = SIZES[sizeKey];
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height } });
      const dur = 6;
      await page.setContent(await buildSceneHtml(scene, LOOKS.midnight, size, dur - 0.2, dur, [], process.cwd(), { captions: "bold", sizeKey }), { waitUntil: "load" });
      const seen = await page.evaluate(() => {
        const stage = document.querySelector(".stage");
        const px = (sel) => { const el = document.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : null; };
        const boxes = [...stage.querySelectorAll("h1, h2, p, li, .badge, .bento-card, .terminal")].map((el) => el.getBoundingClientRect());
        const caption = document.querySelector(".sf-caption span").getBoundingClientRect();
        const lineHeights = [...document.querySelectorAll(".code-line")].map((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).fontSize)));
        return {
          fit: window.sfFit ? window.sfFit().scale : null, columns: window.sfFit ? window.sfFit().columns : null,
          body: px(".bento-body"), bullet: px(".feature-list"), code: px(".term-body"), title: px(".hero-title"),
          top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)),
          left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)),
          captionTop: caption.top, bulletWidth: document.querySelector(".feature-list li")?.getBoundingClientRect().width ?? null, lineHeights,
          safe: { top: parseFloat(getComputedStyle(document.body).paddingTop), left: parseFloat(getComputedStyle(document.body).paddingLeft), width: stage.clientWidth },
        };
      });
      await page.close();
      return { ...seen, free: seen.captionTop - seen.safe.top, used: seen.bottom - seen.top };
    };
    for (const sizeKey of ["16:9", "9:16", "4:5", "1:1"]) {
      for (const name of ["bento", "feature", "code", "hero"]) {
        const m = await measure(scenes[name], sizeKey);
        const label = `${name} ${sizeKey}: ${JSON.stringify(m)}`;
        assert.ok(m.fit >= 1 && m.fit <= LAYOUT_FIT.max, label);
        assert.ok(m.top >= m.safe.top - 1 && m.left >= m.safe.left - 1 && m.right <= m.safe.left + m.safe.width + 1, `inside the safe area: ${label}`);
        assert.ok(m.bottom <= m.captionTop - 12, `clear of the captions: ${label}`);
        // Readable at phone size: body text is at least 3.4% of the frame's short side (37 px on 1080).
        for (const key of ["body", "bullet"]) if (m[key] !== null) assert.ok(m[key] >= 37, `${key} text ${m[key]}px: ${label}`);
        if (name === "hero") assert.ok(m.title >= 100, label);
        // Code keeps one line per line on a wide frame; on a narrow one a long line may wrap once rather than shrink.
        if (name === "code") assert.ok(m.code >= 30 && m.lineHeights.every((h) => h <= (sizeKey === "16:9" ? 2 : 4)), `code text: ${label}`);
        if (name === "bento") assert.ok(m.used >= 0.6 * m.free, `content uses ${Math.round(m.used)} of ${Math.round(m.free)} px: ${label}`);
        if (name === "feature") assert.ok(m.bulletWidth >= 0.9 * m.safe.width || sizeKey === "16:9", `bullets span the frame: ${label}`);
      }
    }
    // Too much content is shrunk, down to a floor, instead of being enlarged.
    const dense = await measure(scenes.dense, "9:16");
    assert.ok(dense.fit < 1 && dense.fit >= LAYOUT_FIT.min, JSON.stringify(dense));
    // A fixed fit can be passed in so every frame of a scene uses the same size without measuring again.
    const fixed = await buildSceneHtml(scenes.bento, LOOKS.midnight, SIZES["16:9"], 1, 6, [], process.cwd(), { fit: { scale: 1.25, captionReserve: 90, columns: 1 } });
    assert.match(fixed, /--fit: 1\.25; --cap: 90px; --cols: 1;/);
    assert.doesNotMatch(fixed, /function sfFit/);
  } finally {
    await browser.close();
  }
});

test("T13-9-1 / T1-8-10: a slower pace (a negative edge-tts rate) still reaches the word-time helper, so captions keep word timing", async () => {
  const { edgeWordsArgs } = await import("../engine/tts.mjs");
  const { spawnSync } = await import("node:child_process");
  const helper = path.join(import.meta.dirname, "..", "scripts", "edge_tts_words.py");
  const args = edgeWordsArgs({ voice: "zh-TW-HsiaoChenNeural", rateArg: "-10%", textPath: "t.txt", mp3Path: "o.mp3", wordsPath: "o.json" });
  const ok = spawnSync("python3", [helper, ...args, "--check-args"], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), "-10%");
  // What went wrong before: "--rate -10%" as two arguments reads "-10%" as an option.
  const old = spawnSync("python3", [helper, "--voice", "v", "--rate", "-10%", "--file", "t.txt", "--write-media", "o.mp3", "--write-words", "o.json", "--check-args"], { encoding: "utf8" });
  assert.notEqual(old.status, 0);
  assert.match(old.stderr, /argument --rate: expected one argument/);
});

test("T3-9-1: a Chinese caption line does not end on a number or a word like 每 that belongs to the measure word after it", async () => {
  const { buildCaptionChunks } = await import("../engine/tts.mjs");
  for (const text of ["ShotFlow 內建四種本地渲染模式。", "它用 Mode 1B 把每一張投影片變成動畫。", "這個工具會把三十張圖片接成一支影片。"]) {
    const lines = buildCaptionChunks(text, [], 5).map((c) => c.text);
    assert.equal(lines.join("").replace(/\s/g, ""), text.replace(/\s/g, ""), "no characters are lost");
    for (const line of lines.slice(0, -1)) assert.doesNotMatch(line, /[一二三四五六七八九十百千萬兩幾每這那第0-9]$/, `a line ends inside a number phrase: ${JSON.stringify(lines)}`);
  }
});

test("FU-8-15: an English caption line is not a fragment that flashes by (no line under three quarters of a second at a normal reading speed)", async () => {
  const { buildCaptionChunks } = await import("../engine/tts.mjs");
  // Narrations from the iteration 8 videos whose captions had lines such as "First," shown for half a second.
  const texts = [
    "There are two requests. First, you send the long address. The service stores it and hands back a short code. Later, someone opens the short link. The service looks up the code and redirects the browser to the original address.",
    "Where does the code come from? Give every new link a number from a counter. Then rewrite that number in base 62. Take the remainder, divide by 62, and repeat. Seven characters cover about three and a half trillion links.",
    "This video explains how it was made. It used Mode 1B: slides that animate.",
    "It starts with a short script. A computer voice reads it aloud, and the length of each spoken line sets how long each scene lasts.",
  ];
  for (const text of texts) {
    const chunks = buildCaptionChunks(text, [], text.length / 16); // about 16 characters a second
    const label = JSON.stringify(chunks.map((c) => `${(c.endSec - c.startSec).toFixed(2)} ${c.text}`));
    assert.equal(chunks.map((c) => c.text).join(" "), text, "no words are lost or reordered");
    assert.ok(chunks.every((c) => c.text.length <= 32), label);
    assert.ok(chunks.every((c) => c.endSec - c.startSec >= 0.75), `a line is on screen too briefly: ${label}`);
  }
  // With the voice's own word times, a quickly spoken phrase is not left alone on a line either.
  const fast = "A computer voice reads it aloud, and the length of each spoken line sets how long each scene lasts.";
  const words = fast.split(" ");
  let at = 0.1;
  const cues = words.map((w, i) => {
    const span = i >= 6 && i <= 8 ? 0.16 : 0.34; // "and the length" spoken in under half a second
    const cue = { text: w, startSec: Number(at.toFixed(3)), endSec: Number((at + span).toFixed(3)) };
    at += span;
    return cue;
  });
  const timed = buildCaptionChunks(fast, cues, at + 0.2);
  assert.ok(timed.every((c) => c.endSec - c.startSec >= 0.75), JSON.stringify(timed.map((c) => `${(c.endSec - c.startSec).toFixed(2)} ${c.text}`)));
});

test("FU-7-9 / TR-7-10 / FU-6-9: English captions break after commas and never strand a word that belongs to the next line", async () => {
  const { buildCaptionChunks } = await import("../engine/tts.mjs");
  const weak = /^(a|an|the|of|to|in|on|at|for|and|or|but|that|is|are|its|every|thirty)$/i;
  const cases = [
    ["For every scene, it names a layout, the words to show on screen, and the sentence to read aloud.", 2],
    ["A hidden web browser takes a screenshot of that page, thirty times for every second of video.", 1],
    ["The counter in the top corner is numbering those pictures right now.", 0],
    ["ShotFlow reads your project, speaks every line with a local voice, and renders the frames one by one.", 2],
  ];
  for (const [text, commaLines] of cases) {
    const lines = buildCaptionChunks(text, [], 8).map((c) => c.text);
    const label = JSON.stringify(lines);
    assert.equal(lines.join(" "), text, "no words are lost or reordered");
    assert.ok(lines.every((l) => l.length <= 32), label);
    for (const line of lines.slice(0, -1)) assert.ok(!weak.test(line.split(" ").pop()), `a line ends with a word that belongs to the next one: ${label}`);
    assert.ok(lines.slice(0, -1).filter((l) => /,$/.test(l)).length >= commaLines, `lines end at the commas: ${label}`);
    assert.ok(lines.every((l) => l.split(" ").length > 1 || l.length > 4), `no lone short word: ${label}`);
  }
  // Start times still rise line by line.
  const chunks = buildCaptionChunks(cases[0][0], [], 8);
  assert.ok(chunks.every((c, i) => i === 0 || c.startSec > chunks[i - 1].startSec));
});

test("T3-8-1: Chinese narration that names a few Latin words is still captioned as Chinese", async () => {
  const { buildCaptionChunks } = await import("../engine/tts.mjs");
  const text = "先用 init 建立專案。再用 render 逐格算出畫面。成品是一支 MP4，附上字幕檔與封面。最後用 check 檢查黑畫面、凍結畫面與響度。";
  const chunks = buildCaptionChunks(text, [], 16);
  const lines = chunks.map((c) => c.text);
  const label = JSON.stringify(lines);
  assert.ok(lines.length >= 4, `one caption per sentence at least: ${label}`);
  assert.ok(lines.every((l) => [...l].length <= 18), `no line runs across sentences: ${label}`);
  assert.ok(lines.every((l) => (l.match(/。/g) || []).length <= 1), `no line holds more than one sentence: ${label}`);
  for (const word of ["init", "render", "MP4", "check"]) assert.ok(lines.some((l) => l.includes(word)), `${word} is kept whole: ${label}`);
  assert.ok(chunks.every((c, i) => i === 0 || c.startSec > chunks[i - 1].startSec));
  // Mostly Latin text with one Chinese name stays on the Latin rules.
  const latin = buildCaptionChunks("Our Taipei cafe is called 老屋 and it opens at seven every morning.", [], 6).map((c) => c.text);
  assert.equal(latin.join(" "), "Our Taipei cafe is called 老屋 and it opens at seven every morning.");
});

test("T10-8-1: captions can be asked for large, and every mode's burned-in captions share the same sizes", async () => {
  const { CAPTION_FONT_SHARE, captionGeometry } = await import("../engine/captions.mjs");
  assert.deepEqual(CAPTION_FONT_SHARE, { subtle: 0.038, bold: 0.05, large: 0.066 });
  const scene = { id: "c", layout: "hero", headline: "h", narration: "A caption line." };
  const size = async (mode, sizeKey) => Number((await buildSceneHtml(scene, LOOKS.midnight, SIZES[sizeKey], 0.5, 3, [], process.cwd(), { captions: mode, sizeKey })).match(/\.sf-caption span \{ font-size: (\d+)px/)[1]);
  assert.deepEqual([await size("subtle", "9:16"), await size("bold", "9:16"), await size("large", "9:16")], [41, 54, 71]);
  assert.match(await buildSceneHtml(scene, LOOKS.midnight, SIZES["9:16"], 0.5, 3, [], process.cwd(), { captions: "large", sizeKey: "9:16" }), /<div class="sf-caption large"><span>A caption line\.<\/span>/);
  // Mode 1D and parallax captions (burned in after the render) use the same share of the frame.
  assert.deepEqual(["subtle", "bold", "large"].map((m) => captionGeometry(1080, 1920, m).fontPx), [41, 54, 71]);
  // The project loader accepts it and the reference documents it.
  const { loadProject } = await import("../engine/project.mjs");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-capl-"));
  try {
    fs.writeFileSync(path.join(dir, "video.json"), JSON.stringify({ title: "T", captions: "large" }));
    fs.writeFileSync(path.join(dir, "scenes.json"), JSON.stringify([scene]));
    assert.equal(loadProject(dir).config.captions, "large");
    fs.writeFileSync(path.join(dir, "video.json"), JSON.stringify({ title: "T", captions: "huge" }));
    assert.throws(() => loadProject(dir), /unknown captions mode 'huge'\. Use large, bold, subtle, or none\./);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const skill = fs.readFileSync(path.join(import.meta.dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /"large"[^\n]*6\.6%/);
});

test("TR-8-7 / FU-8-13: the first item of a Mode 1B scene appears within a second, so a scene does not open on a headline alone", async () => {
  const cues = [{ word: "alpha", startSec: 4.0, endSec: 4.4 }, { word: "beta", startSec: 8.0, endSec: 8.4 }, { word: "gamma", startSec: 12.0, endSec: 12.4 }];
  const scenes = [
    { id: "f", layout: "feature", headline: "Three points", bullets: [{ text: "One", triggerWord: "alpha" }, { text: "Two", triggerWord: "beta" }, { text: "Three", triggerWord: "gamma" }], narration: "Then alpha, later beta, at last gamma." },
    { id: "b", layout: "bento", headline: "Cards", cards: [{ title: "A", body: "a", triggerWord: "alpha" }, { title: "B", body: "b", triggerWord: "beta" }], narration: "Then alpha, later beta." },
    { id: "c", layout: "code", headline: "Code", codeLines: [{ text: "one()", triggerWord: "alpha" }, { text: "two()", triggerWord: "beta" }], narration: "Then alpha, later beta." },
  ];
  const cls = { f: "<li", b: "bento-card", c: "code-line" };
  for (const scene of scenes) {
    const at = async (t) => [...(await html(scene, t, 14, cues)).matchAll(new RegExp(`${cls[scene.id] === "<li" ? "<li" : `class="${cls[scene.id]}[^"]*"`} style="opacity:([\\d.]+)`, "g"))].map((m) => Number(m[1]));
    const early = await at(1.2);
    assert.equal(early[0], 1, `${scene.id}: the first item is on screen at 1.2 s (opacities ${early})`);
    assert.equal(early[1], 0, `${scene.id}: the second still waits for its word`);
    const later = await at(8.6);
    assert.equal(later[1], 1, `${scene.id}: the second arrives with its word`);
  }
});
