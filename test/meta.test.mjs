import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const CLI = path.join(ROOT, "bin", "shotflow.mjs");

test("DX-1: lint script exists, passes, and CI runs lint + tests", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.ok(pkg.scripts?.lint, "package.json must define a lint script");
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "lint.mjs")], { cwd: ROOT, stdio: "pipe" });
  const ci = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(ci, /npm run lint/);
  assert.match(ci, /npm test/);
});
