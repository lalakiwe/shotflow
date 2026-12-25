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
