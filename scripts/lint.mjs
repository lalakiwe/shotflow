#!/usr/bin/env node
/**
 * Dependency-free lint: syntax-checks every tracked source file.
 *   .mjs -> node --check, .sh -> bash -n (+ shellcheck when installed), .py -> python3 -m py_compile
 * Exits non-zero on the first category with failures.
 */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

const has = (cmd) => spawnSync("which", [cmd]).status === 0;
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
  else if (f.endsWith(".sh")) run(f, "bash", ["-n", f]);
  else if (f.endsWith(".py") && has("python3")) run(f, "python3", ["-m", "py_compile", f]);
}
if (has("shellcheck")) {
  const sh = files.filter((f) => f.endsWith(".sh"));
  if (sh.length) run("shellcheck", "shellcheck", ["-S", "error", ...sh]);
}

console.log(`[lint] ${checked} checks, ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
