/**
 * Environment checks behind `shotflow doctor`. Each check is `{ name, ok, required, detail }`.
 * Required checks decide the exit code; optional ones only inform.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ENV_WITH_PATH, findChrome, which, launchChrome } from "./env.mjs";
import { PIPER_DEFAULT_VOICES, findPiperBinary, listPiperVoices, listSayVoices } from "./tts.mjs";
import { findBlenderBinary } from "./blender.mjs";

function firstLine(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", env: ENV_WITH_PATH, stdio: ["ignore", "pipe", "pipe"] }).split(/\r?\n/)[0].trim();
  } catch {
    return null;
  }
}

function ffmpegHas(listArg, pattern) {
  try {
    const out = execFileSync("ffmpeg", ["-hide_banner", listArg], { encoding: "utf8", env: ENV_WITH_PATH, stdio: ["ignore", "pipe", "pipe"] });
    return pattern.test(out);
  } catch {
    return false;
  }
}

/** Launches the browser once and asks it what it can do: WebGL renderer and whether `record` can capture video. */
async function probeBrowser(chromePath) {
  const result = { launched: false, error: null, webglRenderer: null, softwareWebgl: null, canRecord: false, recordError: null };
  let chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch {
    result.error = "playwright-core is not installed";
    return result;
  }
  let browser;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-doctor-"));
  try {
    browser = await launchChrome(chromium, { headless: true, executablePath: chromePath || undefined });
    result.launched = true;
    const page = await browser.newPage();
    result.webglRenderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl");
      if (!gl) return null;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    });
    result.softwareWebgl = result.webglRenderer ? /swiftshader|llvmpipe|software/i.test(result.webglRenderer) : null;
    try {
      const ctx = await browser.newContext({ recordVideo: { dir: tmp, size: { width: 320, height: 240 } } });
      await ctx.newPage(); // video capture starts (and its ffmpeg is required) when a page opens
      await ctx.close();
      result.canRecord = true;
    } catch (err) {
      result.recordError = /ffmpeg/i.test(String(err?.message)) ? "Playwright's ffmpeg build is not installed" : String(err?.message).split("\n")[0];
    }
  } catch (err) {
    result.error = String(err?.message || err).split("\n")[0];
  } finally {
    if (browser) await browser.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return result;
}

export async function collectDoctorChecks() {
  const checks = [];
  const add = (name, ok, required, detail) => checks.push({ name, ok: Boolean(ok), required, detail });

  add("node", true, true, process.version);

  const ffmpegPath = which("ffmpeg");
  add("ffmpeg", ffmpegPath, true, ffmpegPath ? `${firstLine("ffmpeg", ["-version"]) || "unknown version"} (${ffmpegPath})` : "MISSING: required by every mode");
  add("ffprobe", which("ffprobe"), true, which("ffprobe") || "MISSING: required by every mode");
  if (ffmpegPath) {
    add("libx264", ffmpegHas("-encoders", /\blibx264\b/), true, ffmpegHas("-encoders", /\blibx264\b/) ? "H.264 encoder available" : "MISSING: FFmpeg was built without libx264");
    const libass = ffmpegHas("-filters", /\bsubtitles\b/);
    add("libass", libass, false, libass ? "subtitles filter available" : "not built in (Mode 1A falls back to the CoreGraphics overlay on macOS, or a soft subtitle track)");
  }

  let playwrightOk = true;
  try {
    await import("playwright-core");
  } catch {
    playwrightOk = false;
  }
  add("playwright", playwrightOk, true, playwrightOk ? "playwright-core installed" : "MISSING: run 'npm install' in the ShotFlow directory");

  const chrome = findChrome();
  const browser = playwrightOk ? await probeBrowser(chrome) : { launched: false, error: "skipped (playwright-core missing)" };
  add("chrome", browser.launched, true, browser.launched ? chrome || "Playwright Chromium" : `CANNOT LAUNCH (${browser.error || "no Chrome/Chromium found"}): install Chrome or run 'npx playwright-core install chromium'`);
  if (browser.launched) {
    add(
      "webgl",
      browser.webglRenderer && !browser.softwareWebgl,
      false,
      browser.webglRenderer ? `${browser.webglRenderer}${browser.softwareWebgl ? " (software rendering: 3D scenes will be slow)" : ""}` : "WebGL unavailable"
    );
    add("record", browser.canRecord, false, browser.canRecord ? "video capture available" : `${browser.recordError}: run 'npx playwright-core install ffmpeg' to use 'shotflow record'`);
  }

  const edge = which("edge-tts");
  const sayVoices = listSayVoices();
  const piper = findPiperBinary();
  const piperVoices = listPiperVoices();
  const defaultVoice = PIPER_DEFAULT_VOICES.en;
  const piperReady = Boolean(piper) && piperVoices.includes(defaultVoice);
  add(
    "piper",
    piperReady,
    false,
    piperReady
      ? `${piper}, voices: ${piperVoices.join(", ")} (local narration voice: --offline, by name, and the fallback)`
      : piper
        ? `${piper}, but the local voice is missing: run 'shotflow voices install ${defaultVoice}'`
        : "not installed (local narration voice for --offline): run './scripts/setup.sh --mode 1b'"
  );
  add("edge-tts", edge, false, edge ? `${edge} (default narration voice, online)` : "not installed (default narration voice, online): run './scripts/setup.sh --mode 1b'");
  add("say", sayVoices.length > 0, false, sayVoices.length > 0 ? `${sayVoices.length} macOS voices (last-resort fallback, robotic)` : "not available (macOS only)");
  add("tts", edge || sayVoices.length > 0 || piperReady, false, edge || sayVoices.length > 0 || piperReady ? "at least one TTS engine available" : "NO TTS ENGINE: narration needs piper, edge-tts, or macOS say (or render with --no-tts)");

  add("swift", which("swiftc"), false, which("swiftc") || "not installed (macOS Ken Burns renderer, subtitle overlay and Vision segmentation)");
  add("yt-dlp", which("yt-dlp"), false, which("yt-dlp") || "not installed (only needed to analyze reference video URLs)");
  const blender = findBlenderBinary();
  add("blender", blender.found, false, blender.found ? `${blender.version} (${blender.gpuBackend})` : "not installed (only needed for Mode 1D)");
  return checks;
}

/** 0 when every required check passes, 1 otherwise. */
export function doctorExitCode(checks) {
  return checks.some((c) => c.required && !c.ok) ? 1 : 0;
}

export function formatDoctorReport(checks) {
  const lines = ["=== ShotFlow Engine Doctor ==="];
  for (const c of checks) {
    const tag = c.ok ? "OK" : c.required ? "FAIL" : "WARN";
    lines.push(`  [${tag}] ${c.name.padEnd(10)} ${c.detail}`);
  }
  const failed = checks.filter((c) => c.required && !c.ok).map((c) => c.name);
  lines.push(failed.length ? `Required components missing: ${failed.join(", ")}` : "All required components are ready.");
  return lines.join("\n");
}
