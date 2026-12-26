// QC (`shotflow check`) must catch the defects it exists for. Fixtures are generated with FFmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkVideo } from "../engine/check.mjs";
import { findPythonBin, runCli, tmpDir } from "./helpers.mjs";

const ff = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
const codes = (report) => report.actionableIssues.map((i) => i.code);
const TAGS = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];

test("OB-2: check flags VFR, black flashes, dropouts, A/V length mismatch, clipping, bad pixel formats; passes a clean file", () => {
  const dir = tmpDir("qc");
  try {
    const clean = path.join(dir, "clean.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:seed=5,volume=0.25",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", clean]);
    const ok = checkVideo(clean);
    assert.equal(ok.passed, true, `clean file should pass: ${JSON.stringify(ok.actionableIssues)}`);
    assert.equal(typeof ok.audio.lufs.integratedLufs, "number", "loudness is always measured");
    assert.ok(Math.abs(ok.sync.audioMinusVideoSec) < 0.1);

    const vfr = path.join(dir, "vfr.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
      "-vf", "select='not(between(n,20,45))*not(eq(mod(n,7),3))'", "-fps_mode", "vfr", "-c:v", "libx264", "-pix_fmt", "yuv420p", ...TAGS, "-c:a", "aac", vfr]);
    const v = checkVideo(vfr);
    assert.ok(codes(v).includes("VFR"), `VFR not flagged: ${codes(v)}`);
    assert.equal(v.passed, false);
    assert.equal(v.video.variableFrameRate, true);

    const defects = path.join(dir, "defects.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=6,drawbox=t=fill:c=black:enable='between(t,2,2.35)'",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=5.2,volume='if(between(t,3,3.8),0,8)':eval=frame",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", ...TAGS, "-c:a", "aac", "-ar", "44100", defects]);
    const d = checkVideo(defects);
    for (const code of ["BLACK_FRAMES", "SILENCE_GAP", "AV_DURATION_MISMATCH", "TRUE_PEAK", "LUFS_TOO_LOUD"]) {
      assert.ok(codes(d).includes(code), `${code} not flagged: ${codes(d)}`);
    }
    assert.equal(d.passed, false);
    const cli = runCli(["check", defects]);
    assert.equal(cli.status, 2);
    assert.match(cli.stdout, /Loudness:\s+-?\d+(\.\d+)? LUFS/);
    assert.match(cli.stdout, /TRUE_PEAK/);
    assert.match(cli.stdout, /AV_DURATION_MISMATCH: Audio ends 0\.8\d*s before the video/, "NF-8: no negative sign next to 'before'");

    const odd = path.join(dir, "noaudio_444_10bit.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=642x362:r=24000/1001:d=3", "-c:v", "libx264", "-pix_fmt", "yuv444p10le", odd]);
    const o = checkVideo(odd);
    assert.ok(codes(o).includes("PIX_FMT"), `PIX_FMT not flagged: ${codes(o)}`);
    assert.ok(codes(o).includes("NO_AUDIO"));
    assert.ok(codes(o).includes("COLOR_TAGS"));
    assert.equal(o.passed, false);

    const fullRange = path.join(dir, "full.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=7", "-c:v", "libx264", "-pix_fmt", "yuvj420p", "-color_range", "pc", "-g", "250", fullRange]);
    const f = checkVideo(fullRange);
    assert.ok(codes(f).includes("FULL_RANGE") && codes(f).includes("LONG_GOP"), `got ${codes(f)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("OB-3: the reference-video report lists cuts, distinct frame times, and only captions inside the window", () => {
  const dir = tmpDir("refvid");
  try {
    const video = path.join(dir, "ref.mp4");
    // Three shots with hard cuts at 2.0 s and 4.0 s.
    ff(["-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=2", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=2",
      "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0", "-c:v", "libx264", "-pix_fmt", "yuv420p", video]);
    fs.writeFileSync(path.join(dir, "ref.vtt"), "WEBVTT\n\n00:00.500 --> 00:01.000\nBefore the window\n\n00:03.000 --> 00:03.500\nInside the window\n\n00:05.500 --> 00:05.900\nAfter the window\n");
    const out = execFileSync(findPythonBin(), [path.join(import.meta.dirname, "..", "scripts", "analyze_ref_video.py"), video, "--start", "0:01", "--end", "0:05", "--max-frames", "8", "--out-dir", path.join(dir, "out")], { encoding: "utf8" }).replace(/\r\n/g, "\n");
    assert.match(out, /## Cuts\n2 scene change\(s\) detected/);
    assert.match(out, /- 00:0[12]\.\d\n- 00:0[34]\.\d\n/);
    assert.match(out, /Inside the window/);
    assert.doesNotMatch(out, /Before the window|After the window/);
    const frameTimes = [...out.matchAll(/\(t=([\d:.]+)\)/g)].map((m) => m[1]);
    assert.equal(new Set(frameTimes).size, frameTimes.length, `frame labels must be distinct: ${frameTimes}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-14: a silent audio track is reported as silent, not as something to normalize", () => {
  const dir = tmpDir("silent");
  try {
    const silent = path.join(dir, "silent.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "4",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", silent]);
    const s = checkVideo(silent);
    assert.equal(s.passed, false);
    assert.ok(codes(s).includes("AUDIO_SILENT"), `got ${codes(s)}`);
    assert.ok(!codes(s).includes("AUDIO_TOO_QUIET"), "normalizing cannot fix a silent track");
    assert.ok(!codes(s).includes("SILENCE_GAP"), "one message for one problem");
    assert.match(s.actionableIssues.find((i) => i.code === "AUDIO_SILENT").fix, /silent for the whole video/i);
    assert.equal(s.audio.silent, true);

    // Very quiet but real audio still gets the normalize advice.
    const quiet = path.join(dir, "quiet.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:seed=5,volume=0.0008",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", quiet]);
    const q = checkVideo(quiet);
    assert.ok(codes(q).includes("AUDIO_TOO_QUIET") && !codes(q).includes("AUDIO_SILENT"), `got ${codes(q)} (mean ${q.audio.meanVolumeDb} dB, max ${q.audio.maxVolumeDb} dB)`);
    assert.equal(q.audio.silent, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-1 / TR-6-1: check fails a file whose audio timestamps have a hole", () => {
  const dir = tmpDir("audiogap");
  try {
    const noise = (seed, out) => ff(["-f", "lavfi", "-i", `anoisesrc=color=pink:duration=3:seed=${seed},volume=0.2`, "-c:a", "aac", "-ar", "44100", "-ac", "2", out]);
    noise(1, path.join(dir, "a.m4a"));
    noise(2, path.join(dir, "b.m4a"));
    // The concat list claims the first part lasts 3.1 s, so the second part starts late: a hole of about 60 ms.
    fs.writeFileSync(path.join(dir, "list.txt"), "file 'a.m4a'\nduration 3.1\nfile 'b.m4a'\n");
    const gap = path.join(dir, "gap.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=6.1", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-map", "0:v", "-map", "1:a",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "copy", gap]);
    const g = checkVideo(gap);
    assert.ok(codes(g).includes("AUDIO_GAP"), `got ${codes(g)}`);
    assert.equal(g.passed, false);
    assert.equal(g.audio.gaps.length, 1);
    assert.ok(Math.abs(g.audio.gaps[0].atSec - 3.02) < 0.05 && g.audio.gaps[0].missingMs > 40 && g.audio.gaps[0].missingMs < 80, JSON.stringify(g.audio.gaps));
    assert.match(g.actionableIssues.find((i) => i.code === "AUDIO_GAP").fix, /skip \d+ ms at 3\.0\d? s/);
    const cli = runCli(["check", gap]);
    assert.equal(cli.status, 2);
    assert.match(cli.stdout, /AUDIO_GAP/);

    const clean = path.join(dir, "clean.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:seed=5,volume=0.25",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", clean]);
    const ok = checkVideo(clean);
    assert.deepEqual(ok.audio.gaps, []);
    assert.equal(ok.passed, true, JSON.stringify(ok.actionableIssues));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T5-7-1: an intentionally silent video passes check with --silent-ok, and the advice covers every mode", () => {
  const dir = tmpDir("silentok");
  try {
    const silent = path.join(dir, "silent.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "4",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", silent]);
    // Default: still an error (a narrated video that came out silent must not pass).
    const strict = checkVideo(silent);
    assert.equal(strict.passed, false);
    const advice = strict.actionableIssues.find((i) => i.code === "AUDIO_SILENT").fix;
    assert.match(advice, /--silent-ok/);
    assert.match(advice, /parallax.*--audio/, "the advice also covers a parallax render");
    assert.equal(runCli(["check", silent]).status, 2);

    const ok = checkVideo(silent, { silentOk: true });
    assert.equal(ok.passed, true, JSON.stringify(ok.actionableIssues));
    assert.equal(ok.actionableIssues.find((i) => i.code === "AUDIO_SILENT").severity, "info");
    const cli = runCli(["check", silent, "--silent-ok"]);
    assert.equal(cli.status, 0, cli.stdout);
    assert.match(cli.stdout, /\[info\] AUDIO_SILENT/);
    assert.match(runCli(["--help"]).stdout, /check <video\.mp4>.*--silent-ok/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T7A-7-8: the triplet sheet covers every cut asked for and the report says how many", () => {
  const dir = tmpDir("triplets");
  try {
    const video = path.join(dir, "v.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=12", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=12:seed=5,volume=0.25",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", video]);
    const sheet = path.join(dir, "triplets.jpg");
    const cuts = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const report = checkVideo(video, { tripletsPath: sheet, cutTimes: cuts });
    assert.deepEqual(report.tripletCuts, { inspected: 9, requested: 9 });
    const size = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", sheet], { encoding: "utf8" }).trim().split(",").map(Number);
    assert.equal(size[1], 9 * 180, `nine rows of 180 px, got ${size}`);
    const cli = runCli(["check", video, "--triplets", sheet, "--cuts", cuts.join(",")]);
    assert.match(cli.stdout, /Triplets:\s+\S+triplets\.jpg \(9 of 9 cuts\)/);
    // More cuts than a sheet holds: said plainly.
    const many = Array.from({ length: 30 }, (_, i) => 0.3 + i * 0.38);
    const capped = runCli(["check", video, "--triplets", sheet, "--cuts", many.join(",")]);
    assert.match(capped.stdout, /\(24 of 30 cuts; the sheet holds at most 24/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T4-7-4: check reports loudness more than 1 LU off target and a bitrate far above what the picture needs", () => {
  const dir = tmpDir("qc-loud");
  try {
    const base = path.join(dir, "base.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=5", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=5:seed=7,volume=0.2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", base]);
    const measured = checkVideo(base).audio.lufs.integratedLufs;
    const at = (target, name) => {
      const out = path.join(dir, name);
      ff(["-i", base, "-c:v", "copy", "-af", `volume=${(target - measured).toFixed(2)}dB`, "-c:a", "aac", "-ar", "44100", "-ac", "2", out]);
      return out;
    };
    const onTarget = checkVideo(at(-14, "on.mp4"));
    assert.ok(!codes(onTarget).includes("LUFS_OUT_OF_RANGE"), JSON.stringify(onTarget.audio.lufs));
    // 1.8 LU under the target used to pass without a word (the tolerance was 2.5 LU).
    const off = checkVideo(at(-15.8, "off.mp4"));
    const issue = off.actionableIssues.find((i) => i.code === "LUFS_OUT_OF_RANGE");
    assert.ok(issue, `-15.8 LUFS is reported: ${JSON.stringify(off.audio.lufs)}`);
    assert.equal(issue.severity, "warn");
    assert.match(issue.fix, /shotflow master/);
    assert.equal(off.passed, true, "a warning by default");
    assert.equal(checkVideo(at(-15.8, "off2.mp4"), { strictLufs: true }).passed, false, "--strict-lufs fails it");
    assert.equal(off.audio.lufs.toleranceLu, 1);

    // 10 s of 720p at about 20 Mb/s: far more than delivery needs.
    const big = path.join(dir, "big.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=10,noise=alls=40:allf=t", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=10:seed=5,volume=0.25",
      "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "20M", "-minrate", "20M", "-maxrate", "20M", "-bufsize", "20M", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS, "-c:a", "aac", "-shortest", big]);
    const heavy = checkVideo(big);
    const bitrate = heavy.actionableIssues.find((i) => i.code === "BITRATE_HIGH");
    assert.ok(bitrate, `bitrate ${heavy.video.bitrateMbps} Mb/s, ${heavy.video.fileSizeMB} MB: ${codes(heavy)}`);
    assert.equal(bitrate.severity, "warn");
    assert.match(bitrate.fix, /\d+(\.\d+)? Mb\/s .*\d+(\.\d+)? MB/);
    assert.ok(heavy.video.bitrateMbps > 12 && heavy.video.fileSizeMB > 20);
    assert.ok(!codes(onTarget).includes("BITRATE_HIGH"));
    assert.ok(onTarget.video.bitrateMbps > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TR-8-13 / TR-8-14: check knows a file the tool made silent on purpose, and a draft render, from a tag in the file", () => {
  const dir = tmpDir("qc-tags");
  try {
    const make = (name, comment, audio) => {
      const out = path.join(dir, name);
      ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-f", "lavfi", "-i", audio, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60", ...TAGS,
        "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", ...(comment ? ["-metadata", `comment=${comment}`] : []), out]);
      return out;
    };
    const silence = "anullsrc=r=44100:cl=stereo";
    const noise = "anoisesrc=color=pink:duration=4:seed=5,volume=0.25";
    // Silent, no tag: an error, as before. Silent with the tool's tag: reported as information, passes.
    const plain = checkVideo(make("silent.mp4", null, silence));
    assert.ok(codes(plain).includes("AUDIO_SILENT") && plain.passed === false);
    const tagged = checkVideo(make("parallax.mp4", "shotflow:silent-by-request", silence));
    assert.equal(tagged.passed, true, JSON.stringify(tagged.actionableIssues));
    const note = tagged.actionableIssues.find((i) => i.code === "AUDIO_SILENT");
    assert.equal(note.severity, "info");
    assert.match(note.fix, /without sound on purpose/);
    // A draft is said to be one; it still passes as a file.
    const draft = checkVideo(make("draft.mp4", "shotflow:draft", noise));
    const flag = draft.actionableIssues.find((i) => i.code === "DRAFT_RENDER");
    assert.ok(flag && flag.severity === "warn", JSON.stringify(codes(draft)));
    assert.match(flag.fix, /draft render.*--final/);
    assert.ok(!codes(checkVideo(make("final.mp4", null, noise))).includes("DRAFT_RENDER"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
