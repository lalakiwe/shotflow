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
test("DX-5: temp and review directories are git-ignored", () => {
  const ignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8").split(/\r?\n/);
  for (const entry of [".parallax_frames/", ".trio_frames/", ".raw_record/", ".agents/"]) {
    assert.ok(ignore.includes(entry), `.gitignore should list ${entry}`);
  }
});

test("CQ-4: --help reports the package.json version", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const help = execFileSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.ok(help.includes(`(v${pkg.version})`), `help should mention v${pkg.version}`);
});

test("RL-3: init refuses to overwrite an existing project unless --force is given", async () => {
  const os = await import("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shotflow-init-"));
  try {
    const run = (extra = []) => {
      try {
        execFileSync(process.execPath, [CLI, "init", dir, ...extra], { encoding: "utf8", stdio: "pipe" });
        return 0;
      } catch (err) {
        return { status: err.status, stderr: String(err.stderr) };
      }
    };
    assert.equal(run(), 0);
    const mine = '[{"id":"mine","layout":"hero","headline":"MY EDITS"}]';
    fs.writeFileSync(path.join(dir, "scenes.json"), mine);
    const second = run();
    assert.equal(second.status, 1, "second init must fail");
    assert.match(second.stderr, /already contains .*--force/);
    assert.equal(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"), mine, "user edits are untouched");
    assert.equal(run(["--force"]), 0);
    assert.notEqual(fs.readFileSync(path.join(dir, "scenes.json"), "utf8"), mine);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
