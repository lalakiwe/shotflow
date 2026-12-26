// Untrusted input handling: ids used as path segments and text embedded in generated HTML.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { safeJson } from "../engine/html.mjs";
import { toSafeId } from "../engine/project.mjs";
import { createVariationPlan, runCatalogBatch } from "../engine/variation.mjs";
import { initBlenderProject } from "../engine/blender.mjs";
import { generateStoryboardSheet } from "../engine/preview.mjs";
import { generatePhotoRecreateHtml } from "../engine/photo_recreate.mjs";
import { buildLayersManifest, buildParallaxHtml } from "../engine/layers.mjs";
import { tmpDir, writeProject } from "./helpers.mjs";

const EVIL = '</script><script>window.__pwned=1</script>';

test("SE-1: ids from catalogs and beat specs cannot escape the output directory", async () => {
  assert.equal(toSafeId("../../etc/passwd"), "etc_passwd");
  assert.equal(toSafeId("", "fallback"), "fallback");
  assert.equal(createVariationPlan([{ id: "../../escape", title: "x" }])[0].id, "escape");

  const dir = tmpDir("ids");
  try {
    const batchOut = path.join(dir, "nested", "batch");
    const batch = await runCatalogBatch([{ id: "../../../escaped-item", title: "Cup" }], batchOut, { durationSec: 1 });
    assert.ok(batch.items[0].dir.startsWith(batchOut + path.sep), `batch item dir ${batch.items[0].dir}`);
    assert.equal(fs.existsSync(path.join(dir, "escaped-item")), false);

    const blend = path.join(dir, "nested", "blend");
    initBlenderProject(blend, { noTts: true, beats: [{ id: "../../../evil", title: "t", narration: "n", durationSec: 1 }] });
    const stray = fs.readdirSync(dir).filter((f) => f !== "nested");
    assert.deepEqual(stray, [], `files written outside the project: ${stray}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SE-3: text embedded in generated HTML cannot close the script element", async () => {
  assert.equal(safeJson(EVIL).includes("</script>"), false);
  assert.deepEqual(JSON.parse(safeJson({ a: EVIL, b: "\u2028" })), { a: EVIL, b: "\u2028" });

  const dir = tmpDir("html");
  try {
    const proj = path.join(dir, "proj");
    writeProject(proj, { title: EVIL, look: "midnight", size: "16:9" }, [{ id: "a", layout: "hero", headline: EVIL, narration: EVIL }]);
    const sb = await generateStoryboardSheet(proj, path.join(dir, "sb"), { renderThumbnails: false });
    assert.equal(fs.readFileSync(sb.htmlPath, "utf8").includes(EVIL), false, "storyboard.html");

    const png = path.join(dir, "p.png");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=orange:s=32x32", "-frames:v", "1", png]);
    const rec = generatePhotoRecreateHtml(png, path.join(dir, "rec"), { style: EVIL, gridW: 8, gridH: 8 });
    assert.equal(fs.readFileSync(rec.outHtml, "utf8").includes(EVIL), false, "photo recreate index.html");

    const manifest = buildLayersManifest([{ id: EVIL, duration: 1, layers: [{ id: "bg", role: "background", src: EVIL, zDepth: 1, parallax: 0.2 }] }], {});
    assert.equal(buildParallaxHtml(manifest).includes(EVIL), false, "parallax index.html");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
