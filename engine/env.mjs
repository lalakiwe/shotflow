import fs from "node:fs";
import { execFileSync } from "node:child_process";

/** Same lookup order as scripts/setup.sh: Homebrew, /usr/local, then the ShotFlow virtualenv (SHOTFLOW_VENV_DIR or ~/.shotflow-venv). */
export function buildToolPath(env = process.env) {
  const venv = env.SHOTFLOW_VENV_DIR || `${env.HOME}/.shotflow-venv`;
  return `/opt/homebrew/bin:/usr/local/bin:${venv}/bin:${env.PATH || ""}`;
}

export const ENV_WITH_PATH = {
  ...process.env,
  PATH: buildToolPath(),
};

export function which(cmd) {
  try {
    return execFileSync("which", [cmd], { encoding: "utf8", env: ENV_WITH_PATH }).trim() || null;
  } catch {
    return null;
  }
}

export function findChrome() {
  const candidates = [
    process.env.SHOTFLOW_CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    which("google-chrome"),
    which("chromium"),
    which("chromium-browser"),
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
