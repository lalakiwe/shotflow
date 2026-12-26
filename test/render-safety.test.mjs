// Render robustness: one render per project at a time, atomic final output, clean interrupts, TTS cache.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { CLI, IS_WIN, POSIX_SKIP, canRender, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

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

test("RL-5: an interrupted render removes its temp files and lock and leaves no partial output", { ...RENDER, skip: RENDER.skip || (IS_WIN ? "child.kill('SIGINT') does not trigger POSIX signal handlers on Windows" : false) }, async () => {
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

test("GN-5: narration is synthesized once and reused from the project cache until the text, voice or pace changes", { ...RENDER, skip: RENDER.skip || POSIX_SKIP }, () => {
  const dir = tmpDir("ttscache");
  try {
    // Fast stand-in piper engine that counts real synthesis calls (cross-platform, zero network/say latency).
    const venv = path.join(dir, "venv");
    const voices = path.join(dir, "voices");
    const counter = path.join(dir, "piper-calls");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(voices, { recursive: true });
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx"), "stand-in");
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx.json"), "{}");
    fs.writeFileSync(path.join(venv, "bin", "piper"), `#!/bin/bash
out=""
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; esac; shift; done
echo x >> "${counter}"
ffmpeg -y -v error -f lavfi -i "sine=frequency=220:duration=1.2" -ar 22050 -ac 1 "$out"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: voices };
    delete env.SHOTFLOW_PIPER_MODEL;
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
    assert.match(second.stderr, /\[tts\] a: piper \([^)]+\), cached/);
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

test("NF-17: a Chrome that hangs at startup is given up on quickly and started again, and every engine launch goes through that", async () => {
  const { launchChrome, CHROME_LAUNCH } = await import("../engine/env.mjs");
  const timeoutError = () => Object.assign(new Error("browserType.launch: Timeout 40000ms exceeded."), { name: "TimeoutError" });
  // Two hung starts, then a good one.
  const seen = [];
  const notes = [];
  const flaky = { launch: async (options) => { seen.push(options); if (seen.length < 3) throw timeoutError(); return { ok: true }; } };
  const browser = await launchChrome(flaky, { headless: true, executablePath: "/x/chrome" }, { note: (line) => notes.push(line) });
  assert.deepEqual(browser, { ok: true });
  assert.equal(seen.length, 3);
  assert.ok(seen.every((o) => o.timeout === CHROME_LAUNCH.timeoutMs && o.headless === true && o.executablePath === "/x/chrome"), JSON.stringify(seen));
  assert.ok(CHROME_LAUNCH.timeoutMs <= 60000 && CHROME_LAUNCH.tries >= 3);
  assert.equal(notes.length, 2);
  assert.match(notes[0], /Chrome did not start within \d+ s; starting it again \(try 2 of \d\)/);
  // Never starts: a message that says what happened and what to do, not a bare Playwright timeout.
  let calls = 0;
  await assert.rejects(
    () => launchChrome({ launch: async () => { calls++; throw timeoutError(); } }, { headless: true }, { note: () => {} }),
    /Chrome did not start after \d tries of \d+ s each\. The machine may be busy \(other renders, a GPU job\); wait for them or stop them and run the command again\./
  );
  assert.equal(calls, CHROME_LAUNCH.tries);
  // Another kind of failure is not retried.
  let other = 0;
  await assert.rejects(() => launchChrome({ launch: async () => { other++; throw new Error("executable doesn't exist"); } }, {}, { note: () => {} }), /executable doesn't exist/);
  assert.equal(other, 1);
  // No engine module starts Chrome on its own.
  const engineDir = path.join(import.meta.dirname, "..", "engine");
  const direct = fs.readdirSync(engineDir).filter((f) => f.endsWith(".mjs") && f !== "env.mjs" && /chromium\.launch\(/.test(fs.readFileSync(path.join(engineDir, f), "utf8")));
  assert.deepEqual(direct, [], "these modules call chromium.launch directly");
});
