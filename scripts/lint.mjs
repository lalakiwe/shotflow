#!/usr/bin/env node
/**
 * Dependency-free lint: syntax-checks every tracked source file.
 *   .mjs -> node --check, .sh -> bash -n (+ shellcheck when installed), .py -> python -m py_compile
 * Works natively on Linux, macOS, and Windows (no `which` subprocess).
 */
import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IS_WIN = process.platform === "win32";
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split(/\r?\n/)
  .filter(Boolean);

function findBin(cmd) {
  const sep = IS_WIN ? ";" : ":";
  const pathVal = IS_WIN ? (process.env.Path || process.env.PATH || "") : (process.env.PATH || "");
  const exts = IS_WIN ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  for (const dir of pathVal.split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, cmd + ext);
      try {
        if (fs.statSync(candidate).isFile()) {
          if (!IS_WIN) fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

const hasBash = Boolean(findBin("bash"));
const shellcheckBin = findBin("shellcheck");
const pythonBin = (() => {
  for (const name of IS_WIN ? ["python", "python3"] : ["python3", "python"]) {
    const bin = findBin(name);
    if (!bin) continue;
    if (spawnSync(bin, ["--version"], { stdio: "ignore", timeout: 5000 }).status === 0) return bin;
  }
  return null;
})();

let failures = 0;
let checked = 0;

function run(label, cmd, args) {
  const res = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
  checked++;
  if (res.status !== 0) {
    failures++;
    console.error(`[lint] ${label} failed:\n${(res.stderr || res.stdout || "").trim()}`);
  }
}

for (const f of files) {
  if (f.endsWith(".mjs")) run(f, process.execPath, ["--check", f]);
  else if (f.endsWith(".sh") && hasBash) run(f, "bash", ["-n", f]);
  else if (f.endsWith(".py") && pythonBin) run(f, pythonBin, ["-m", "py_compile", f]);
}
if (shellcheckBin) {
  const sh = files.filter((f) => f.endsWith(".sh"));
  if (sh.length) run("shellcheck", shellcheckBin, ["-S", "error", ...sh]);
}

console.log(`[lint] ${checked} checks, ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
