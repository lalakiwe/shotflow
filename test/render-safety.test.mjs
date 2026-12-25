// Render robustness: one render per project at a time, atomic final output, clean interrupts, TTS cache.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { CLI, canRender, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

const RENDER = canRender() ? {} : { skip: "Chrome/Chromium or playwright-core not available" };

test("RL-5: one render per project at a time; a stale lock is ignored and the lock is released", RENDER, () => {
  const dir = tmpDir("lock");
  try {
    writeProject(dir, { title: "Lock", look: "studio", size: "1:1" }, [{ layout: "hero", headline: "lock", durationSec: 0.3 }]);
    const lock = path.join(dir, ".shotflow_render.lock");
    fs.writeFileSync(lock, String(process.pid)); // this test process is alive, so the lock is live
    let res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 1, "a second render in the same project must be refused");
    assert.match(res.stderr, /Another render is running for this project \(pid \d+\)/);
    assert.equal(fs.existsSync(path.join(dir, "out", "final.mp4")), false);

    fs.writeFileSync(lock, "999999999"); // no such process: stale lock from a crashed run
    res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.existsSync(lock), false, "the lock is removed when the render ends");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RL-5: the final file is written under a temporary name and renamed when complete", RENDER, () => {
  const dir = tmpDir("atomic");
  try {
    writeProject(dir, { title: "Atomic", look: "studio", size: "1:1" }, [{ layout: "hero", headline: "atomic", sfx: "pop", durationSec: 0.3 }]);
    for (const [format, file] of [["mp4", "final.mp4"], ["gif", "final.gif"]]) {
      const res = runCli(["render", dir, "--no-tts", "--quiet", "--format", format]);
      assert.equal(res.status, 0, res.stderr);
      const out = fs.readdirSync(path.join(dir, "out"));
      assert.ok(out.includes(file), `${file} exists`);
      assert.deepEqual(out.filter((f) => f.includes(".partial.")), [], "no partial file is left behind");
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, "out", "render.json"), "utf8"));
      const last = manifest.commands[manifest.commands.length - 1];
      assert.match(last, /final\.partial\.(mp4|gif)$/, `the last FFmpeg command should write a partial file, got: ...${last.slice(-60)}`);
    }
    assert.ok(Number(probe(path.join(dir, "out", "final.mp4")).video.nb_frames) > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RL-5: an interrupted render removes its temp files and lock and leaves no partial output", RENDER, async () => {
  const dir = tmpDir("sigint");
  try {
    // Long enough (20 s of frames) that the interrupt always lands mid-render.
    writeProject(dir, { title: "Int", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "interrupt me", sfx: "pop", durationSec: 20 },
      { layout: "cta", headline: "never reached", durationSec: 1 },
    ]);
    const child = spawn(process.execPath, [CLI, "render", dir, "--no-tts"], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const started = new Promise((resolve) => {
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
        if (stderr.includes("[render] scene 1/2")) resolve();
      });
    });
    const exited = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    await started;
    await new Promise((r) => setTimeout(r, 700)); // let it write some frames
    assert.ok(fs.existsSync(path.join(dir, ".shotflow_build")), "frames are being written");
    child.kill("SIGINT");
    const { code } = await exited;
    assert.equal(code, 130, `interrupted render should exit 130, got ${code}: ${stderr.slice(-200)}`);
    assert.equal(fs.existsSync(path.join(dir, ".shotflow_build")), false, "temp directory must be removed");
    assert.equal(fs.existsSync(path.join(dir, ".shotflow_render.lock")), false, "lock must be removed");
    const out = fs.existsSync(path.join(dir, "out")) ? fs.readdirSync(path.join(dir, "out")) : [];
    assert.deepEqual(out.filter((f) => f.startsWith("final")), [], "no final or partial video may exist");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("GN-5: narration is synthesized once and reused from the project cache until the text, voice or pace changes", { ...RENDER, skip: RENDER.skip || (process.platform !== "darwin" ? "needs macOS say as the local voice" : false) }, () => {
  const dir = tmpDir("ttscache");
  try {
    // A `say` wrapper earlier on PATH counts real synthesis calls (those that write an audio file).
    const venv = path.join(dir, "venv");
    const counter = path.join(dir, "say-calls");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.writeFileSync(path.join(venv, "bin", "say"), `#!/bin/bash\nfor a in "$@"; do if [ "$a" = "-o" ]; then echo x >> "${counter}"; fi; done\nexec /usr/bin/say "$@"\n`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv };
    const calls = () => (fs.existsSync(counter) ? fs.readFileSync(counter, "utf8").trim().split("\n").length : 0);
    const proj = path.join(dir, "proj");
    const scenes = [
      { id: "a", layout: "hero", headline: "One", narration: "The first line is spoken once." },
      { id: "b", layout: "cta", headline: "Two", narration: "The second line is spoken once too." },
    ];
    writeProject(proj, { title: "Cache", look: "studio", size: "1:1" }, scenes);
    const render = (...extra) => {
      const res = runCli(["render", proj, "--offline", ...extra], { env });
      assert.equal(res.status, 0, res.stderr);
      return { stderr: res.stderr, manifest: JSON.parse(fs.readFileSync(path.join(proj, "out", "render.json"), "utf8")) };
    };

    const first = render();
    assert.equal(calls(), 2, "first render synthesizes both scenes");
    assert.deepEqual(first.manifest.scenes.map((s) => s.ttsCached), [false, false]);

    const second = render();
    assert.equal(calls(), 2, "second render must not synthesize again");
    assert.deepEqual(second.manifest.scenes.map((s) => s.ttsCached), [true, true]);
    assert.match(second.stderr, /\[tts\] a: macos-say \(\w+\), cached/);
    assert.deepEqual(second.manifest.scenes.map((s) => [s.frames, s.voice]), first.manifest.scenes.map((s) => [s.frames, s.voice]), "cached narration gives the same timing and voice");

    scenes[1].narration = "The second line changed.";
    writeProject(proj, { title: "Cache", look: "studio", size: "1:1" }, scenes);
    assert.deepEqual(render().manifest.scenes.map((s) => s.ttsCached), [true, false]);
    assert.equal(calls(), 3, "only the edited scene is synthesized again");

    writeProject(proj, { title: "Cache", look: "studio", size: "1:1", pace: 1.2 }, scenes);
    render();
    assert.equal(calls(), 5, "a different pace is a different recording");

    render("--no-tts-cache");
    assert.equal(calls(), 7, "--no-tts-cache always synthesizes");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("GN-5: the TTS time limit grows with the length of the narration", async () => {
  const { ttsTimeoutMs } = await import("../engine/tts.mjs");
  assert.equal(ttsTimeoutMs("short line"), 30_000);
  assert.equal(ttsTimeoutMs("x".repeat(1000)), 200_000);
  assert.ok(ttsTimeoutMs("x".repeat(100_000)) <= 600_000, "capped at ten minutes");
});
