import fs from "node:fs";
import { execFileSync } from "node:child_process";

export const ENV_WITH_PATH = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME}/.shotflow-venv/bin:${process.env.PATH || ""}`,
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
