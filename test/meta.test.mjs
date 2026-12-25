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

test("DX-2: doctor probes for real, separates required from optional, and setup --check agrees", async () => {
  const { collectDoctorChecks, doctorExitCode, formatDoctorReport } = await import("../engine/doctor.mjs");
  assert.equal(doctorExitCode([{ name: "ffmpeg", ok: false, required: true, detail: "" }]), 1);
  assert.equal(doctorExitCode([{ name: "yt-dlp", ok: false, required: false, detail: "" }, { name: "node", ok: true, required: true, detail: "" }]), 0);
  assert.match(formatDoctorReport([{ name: "chrome", ok: false, required: true, detail: "x" }]), /\[FAIL\] chrome/);

  const checks = await collectDoctorChecks();
  const by = Object.fromEntries(checks.map((c) => [c.name, c]));
  for (const name of ["node", "ffmpeg", "ffprobe", "libx264", "playwright", "chrome"]) assert.equal(by[name].required, true, `${name} is required`);
  for (const name of ["edge-tts", "yt-dlp", "blender", "libass"]) assert.equal(by[name].required, false, `${name} is optional`);
  assert.match(by.ffmpeg.detail, /ffmpeg version/, "doctor prints the FFmpeg version");
  if (by.chrome.ok) {
    assert.ok(by.webgl && by.webgl.detail !== "Hardware/Default", "WebGL renderer comes from the browser, not a guess");
    assert.ok(by.record, "doctor reports whether 'shotflow record' can capture video");
  }

  const json = JSON.parse(execFileSync(process.execPath, [CLI, "doctor", "--json"], { encoding: "utf8" }));
  assert.equal(json.ok, doctorExitCode(checks) === 0);

  // setup.sh --check must not fail only because optional tools (edge-tts with a say fallback, yt-dlp) are missing.
  if (json.ok && (by.say.ok || by["edge-tts"].ok)) {
    execFileSync("bash", [path.join(ROOT, "scripts", "setup.sh"), "--check"], { cwd: ROOT, stdio: "pipe" });
  }
});

test("TS-2: tests do not depend on the working directory", () => {
  for (const file of fs.readdirSync(path.join(ROOT, "test")).filter((f) => f.endsWith(".test.mjs"))) {
    const src = fs.readFileSync(path.join(ROOT, "test", file), "utf8");
    assert.doesNotMatch(src, /\[\s*"bin\/shotflow\.mjs"/, `${file} invokes the CLI through a cwd-relative path`);
    assert.doesNotMatch(src, /path\.resolve\("\."\)/, `${file} resolves paths against the cwd`);
  }
});
