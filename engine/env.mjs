import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const IS_WIN = process.platform === "win32";

/** Lookup order on POSIX matches scripts/setup.sh; on Windows uses semicolon delimiter and venv\Scripts. */
export function buildToolPath(env = process.env, platform = process.platform) {
  const isWin = platform === "win32";
  const join = isWin ? path.win32.join : path.posix.join;
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const venv = env.SHOTFLOW_VENV_DIR || join(home, ".shotflow-venv");
  const current = isWin ? (env.Path || env.PATH || "") : (env.PATH || "");
  if (isWin) {
    const parts = [join(venv, "Scripts"), current].filter(Boolean);
    return parts.join(";");
  }
  return `/opt/homebrew/bin:/usr/local/bin:${join(venv, "bin")}:${current}`;
}

export const ENV_WITH_PATH = (() => {
  const toolPath = buildToolPath();
  return IS_WIN
    ? { ...process.env, PATH: toolPath, Path: toolPath }
    : { ...process.env, PATH: toolPath };
})();

/** Pure-JS PATH + PATHEXT resolver (no subprocess `which`, works natively on Windows, macOS, and Linux). */
export function which(cmd, env = ENV_WITH_PATH, platform = process.platform) {
  if (!cmd) return null;
  const isWin = platform === "win32";
  const sep = isWin ? ";" : ":";
  const pathVal = isWin ? (env.Path || env.PATH || "") : (env.PATH || "");
  const exts = isWin
    ? (path.extname(cmd) ? [""] : (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean))
    : [""];

  const checkCandidate = (candidate) => {
    try {
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) return false;
      if (!isWin) fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };

  if (cmd.includes("/") || (isWin && cmd.includes("\\"))) {
    for (const ext of exts) {
      const cand = cmd + ext;
      if (checkCandidate(cand)) return cand;
    }
    return null;
  }

  for (const dir of pathVal.split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      const cand = path.join(dir, cmd + ext);
      if (checkCandidate(cand)) return cand;
    }
  }
  return null;
}

/** Resolves a working Python 3 interpreter across POSIX (`python3`) and Windows (`python`). */
export function findPython(env = ENV_WITH_PATH) {
  for (const name of IS_WIN ? ["python", "python3"] : ["python3", "python"]) {
    const bin = which(name, env);
    if (!bin) continue;
    try {
      // Avoid the Windows Store redirect stub in WindowsApps by confirming --version exits 0.
      execFileSync(bin, ["--version"], { stdio: "ignore", env, timeout: 5000 });
      return bin;
    } catch {
      continue;
    }
  }
  return null;
}

export function findChrome() {
  const candidates = [
    process.env.SHOTFLOW_CHROME,
    ...(IS_WIN
      ? [
          process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
          process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe"),
          process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
          process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Microsoft", "Edge", "Application", "msedge.exe"),
          process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
          process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        ]
      : [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
          "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ]),
    which("google-chrome"),
    which("chromium"),
    which("chromium-browser"),
    which("chrome"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export async function loadPlaywright() {
  try {
    return await import("playwright-core");
  } catch {
    throw new Error("Missing 'playwright-core'. Run './scripts/setup.sh --mode 1b' (or 'npm install') first.");
  }
}

/** A headless Chrome that has not come up in this time is given up on and started again, this many times. */
export const CHROME_LAUNCH = { timeoutMs: 40000, tries: 3 };

/**
 * Starts Chrome through Playwright. On a busy machine (other renders, a GPU job) Chrome sometimes hangs at
 * startup: the process exists but never answers. Waiting does not help, starting again does, so a start
 * that times out is retried instead of failing the render after minutes.
 */
export async function launchChrome(chromium, options = {}, { note = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const seconds = Math.round(CHROME_LAUNCH.timeoutMs / 1000);
  for (let attempt = 1; ; attempt++) {
    try {
      return await chromium.launch({ ...options, timeout: CHROME_LAUNCH.timeoutMs });
    } catch (err) {
      const timedOut = err?.name === "TimeoutError" || /Timeout \d+ms exceeded/.test(String(err?.message));
      if (!timedOut) throw err;
      if (attempt >= CHROME_LAUNCH.tries) {
        throw new Error(
          `Chrome did not start after ${CHROME_LAUNCH.tries} tries of ${seconds} s each. The machine may be busy (other renders, a GPU job); wait for them or stop them and run the command again.`
        );
      }
      note(`Note: Chrome did not start within ${seconds} s; starting it again (try ${attempt + 1} of ${CHROME_LAUNCH.tries}).`);
    }
  }
}
