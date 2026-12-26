// Mode 1A (scripts/render_ffmpeg.sh) render tests: real renders at 360p, measured with ffprobe / FFmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { POSIX_SKIP, ROOT, assertDeliveryProfile, audioOnsets, frameTimes, pixelYuv, probe, tmpDir } from "./helpers.mjs";

const SCRIPT = path.join(ROOT, "scripts", "render_ffmpeg.sh");
const ff = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
const still = (file, color, size = "360x640") => ff(["-f", "lavfi", "-i", `color=c=${color}:s=${size}`, "-frames:v", "1", file]);

function render1a(projDir, defaultSec = "1", env = {}) {
  execFileSync("bash", [SCRIPT, projDir, "9:16", defaultSec], { env: { ...process.env, SHOTFLOW_RES: "360p", ...env }, stdio: "pipe" });
  return path.join(projDir, "final.mp4");
}

test("MP-1 / MP-10: Mode 1A audio stays locked to the picture across cuts", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("sync1a");
  try {
    const n = 8;
    for (let i = 1; i <= n; i++) {
      const id = String(i).padStart(2, "0");
      still(path.join(dir, `p${id}.png`), i % 2 ? "orange" : "navy");
      // 50 ms tone at the very start of a 0.6 s clip -> segment is 0.6 + 0.5 = 1.1 s = 33 frames
      ff(["-f", "lavfi", "-i", "sine=frequency=1000:duration=0.05", "-af", "apad=whole_dur=0.6", "-ar", "44100", "-ac", "1", path.join(dir, `a${id}.wav`)]);
    }
    const file = render1a(dir);
    const { video, audio } = probe(file);
    const frame = 1 / 30;
    assert.equal(Number(video.nb_frames), n * 33, "frame count");

    const times = frameTimes(file);
    for (let i = 1; i < times.length; i++) {
      assert.ok(Math.abs(times[i] - times[i - 1] - frame) < 0.002, `frame ${i} interval ${(times[i] - times[i - 1]).toFixed(4)}`);
    }
    const onsets = audioOnsets(file, 0.02, 0.4);
    assert.equal(onsets.length, n, `expected ${n} tone onsets, got ${onsets.length}`);
    onsets.forEach((t, i) => {
      const cut = times[i * 33];
      assert.ok(Math.abs(t - cut) < frame, `cut ${i + 1}: audio onset ${t.toFixed(4)} vs video ${cut.toFixed(4)}`);
    });
    const vEnd = Number(video.start_time) + Number(video.duration);
    const aEnd = Number(audio.start_time) + Number(audio.duration);
    assert.ok(Math.abs(aEnd - vEnd) < frame, `audio ends ${((aEnd - vEnd) * 1000).toFixed(1)} ms from video end`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP-2 / MP-4: Mode 1A stores limited-range BT.709 levels with and without subtitles", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("levels1a");
  try {
    for (const variant of ["plain", "subs"]) {
      const proj = path.join(dir, variant);
      fs.mkdirSync(proj, { recursive: true });
      still(path.join(proj, "p01.png"), "white");
      still(path.join(proj, "p02.png"), "black");
      still(path.join(proj, "p03.png"), "0xFF0000");
      if (variant === "subs") fs.writeFileSync(path.join(proj, "subtitles.srt"), "1\n00:00:00,100 --> 00:00:02,900\nRange probe\n");
      const file = render1a(proj);
      assertDeliveryProfile(assert, file, { fps: "30/1", label: `1A ${variant}` });
      const near = (actual, expected, tol, what) =>
        assert.ok(Math.abs(actual - expected) <= tol, `1A ${variant}: ${what} is ${actual}, expected ${expected}±${tol}`);
      // Sample the top-left area, away from the subtitle pill near the bottom.
      near(pixelYuv(file, 0.5, 40, 40).y, 235, 2, "white Y");
      near(pixelYuv(file, 1.5, 40, 40).y, 16, 2, "black Y");
      const red = pixelYuv(file, 2.5, 40, 40);
      near(red.y, 63, 3, "red Y");
      near(red.u, 102, 3, "red U");
      near(red.v, 240, 3, "red V");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("UX-4: Mode 1A portrait subtitles sit above the bottom 20% UI zone", { skip: process.platform !== "darwin" ? "CoreGraphics subtitle renderer is macOS-only" : false }, () => {
  const dir = tmpDir("subpos");
  try {
    const srt = path.join(dir, "s.srt");
    fs.writeFileSync(srt, "1\n00:00:00,000 --> 00:00:01,000\nSafe zone probe\n");
    const y2 = (w, h) => {
      const out = path.join(dir, `${w}x${h}`);
      const manifest = JSON.parse(execFileSync("swift", [path.join(ROOT, "scripts", "render_subtitles.swift"), srt, out, String(w), String(h)], { encoding: "utf8" }));
      const res = spawnSync("ffmpeg", ["-hide_banner", "-i", manifest[0].file, "-vf", "alphaextract,bbox", "-f", "null", "-"], { encoding: "utf8" });
      return Number(res.stderr.match(/y2:(\d+)/)[1]);
    };
    assert.ok((640 - y2(360, 640)) / 640 >= 0.2, "portrait pill bottom edge is at least 20% above the frame bottom");
    assert.ok((360 - y2(640, 360)) / 360 >= 0.14, "landscape placement is unchanged (15%)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MP-12: Mode 1A rotates zoom and pan moves, warns about heavy crops, and no longer promises crossfades", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("pan1a");
  try {
    // A bright vertical bar in the middle of a 4:5 still (a little wider than the 9:16 frame): zooms keep it
    // centered, pans move it sideways.
    for (const id of ["01", "02", "03", "04"]) {
      ff(["-f", "lavfi", "-i", "color=c=black:s=720x900,drawbox=x=350:y=0:w=20:h=900:c=white:t=fill", "-frames:v", "1", path.join(dir, `p${id}.png`)]);
    }
    // A fifth still that is far wider than the frame (16:9 in 9:16): the crop is reported and the move travels
    // along the picture instead of zooming on its middle third (T13-8-1).
    ff(["-f", "lavfi", "-i", "color=c=black:s=1280x720,drawbox=x=630:y=0:w=20:h=720:c=white:t=fill", "-frames:v", "1", path.join(dir, "p05.png")]);
    const log = execFileSync("bash", [SCRIPT, dir, "9:16", "1"], { env: { ...process.env, SHOTFLOW_RES: "360p" }, encoding: "utf8" });
    assert.match(log, /Note: p05\.png is 1280x720; about \d+% of it falls outside the 9:16 frame/);
    const file = path.join(dir, "final.mp4");
    const barX = (t) => {
      const row = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=360:1,format=gray", "-f", "rawvideo", "-"]);
      let best = 0;
      for (let x = 1; x < row.length; x++) if (row[x] > row[best]) best = x;
      return best;
    };
    // Sample around the middle of each 1 s segment, where a pan has the bar inside the frame.
    const travel = (seg) => Math.abs(barX(seg + 0.58) - barX(seg + 0.42));
    if (process.platform === "darwin") {
      assert.ok(travel(0) <= 4, `segment 1 (zoom in) keeps the bar centered, moved ${travel(0)} px`);
      assert.ok(travel(1) <= 4, `segment 2 (zoom out) keeps the bar centered, moved ${travel(1)} px`);
      assert.ok(travel(2) >= 18, `segment 3 pans, bar moved ${travel(2)} px`);
      assert.ok(travel(3) >= 18, `segment 4 pans back, bar moved ${travel(3)} px`);
      assert.ok(travel(4) >= 18, `segment 5 (a far wider still) travels along the picture, bar moved ${travel(4)} px`);
    }
    const script = fs.readFileSync(SCRIPT, "utf8");
    assert.doesNotMatch(script, /crossfade/i, "the script must not advertise crossfades it does not render");
    assert.doesNotMatch(script, /FADE_SEC/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("NF-5: Mode 1A keeps an exact frame rate when the total length is not a round number", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("exact1a");
  try {
    still(path.join(dir, "p01.png"), "navy");
    const file = render1a(dir, "0.3334"); // 10 frames = 0.333333... s
    const { video } = probe(file);
    assert.equal(Number(video.nb_frames), 10);
    assert.equal(video.avg_frame_rate, "30/1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PF-3 / NF-4: the Swift helpers are compiled once and reused from the cache", { skip: process.platform !== "darwin" ? "macOS only" : false }, () => {
  const dir = tmpDir("swiftcache");
  try {
    const cache = path.join(dir, "cache");
    const proj = path.join(dir, "proj");
    fs.mkdirSync(proj);
    still(path.join(proj, "p01.png"), "navy");
    fs.writeFileSync(path.join(proj, "subtitles.srt"), "1\n00:00:00,100 --> 00:00:00,900\nCache probe\n");
    // A binary left over from an older version of the source must be pruned when the new one is built (NF-10).
    fs.mkdirSync(path.join(cache, "bin"), { recursive: true });
    fs.writeFileSync(path.join(cache, "bin", "render_kenburns-0000000000000000"), "stale");
    render1a(proj, "1", { SHOTFLOW_CACHE_DIR: cache });
    const bins = fs.readdirSync(path.join(cache, "bin"));
    assert.equal(bins.includes("render_kenburns-0000000000000000"), false, "stale cached binary should be removed");
    assert.equal(bins.filter((b) => b.startsWith("render_kenburns-")).length, 1);
    assert.ok(bins.some((b) => b.startsWith("render_kenburns-")), `cached binaries: ${bins}`);
    // Second run: a swiftc that always fails proves nothing is recompiled.
    const shim = path.join(dir, "shim");
    fs.mkdirSync(shim);
    fs.writeFileSync(path.join(shim, "swiftc"), "#!/bin/bash\necho 'swiftc must not run' >&2\nexit 9\n", { mode: 0o755 });
    fs.writeFileSync(path.join(shim, "swift"), "#!/bin/bash\necho 'swift must not run' >&2\nexit 9\n", { mode: 0o755 });
    fs.rmSync(path.join(proj, "final.mp4"));
    const script = fs.readFileSync(SCRIPT, "utf8").replace(/^export PATH=.*$/m, `export PATH="${shim}:$PATH"`);
    const patched = path.join(dir, "render_ffmpeg.sh");
    fs.writeFileSync(patched, script, { mode: 0o755 });
    for (const f of ["render_kenburns.swift", "render_subtitles.swift"]) fs.copyFileSync(path.join(ROOT, "scripts", f), path.join(dir, f));
    execFileSync("bash", [patched, proj, "9:16", "1"], { env: { ...process.env, SHOTFLOW_RES: "360p", SHOTFLOW_CACHE_DIR: cache }, stdio: "pipe" });
    assert.ok(fs.existsSync(path.join(proj, "final.mp4")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PF-4: burned-in subtitles use one overlay stream, so many cues work under a low open-file limit and timing holds", { skip: process.platform !== "darwin" ? "CoreGraphics subtitle renderer is macOS-only" : false }, () => {
  const dir = tmpDir("manycues");
  try {
    // 1. Timing: two cues on a white still; the dark pill must be there during each cue and gone otherwise.
    const a = path.join(dir, "timing");
    fs.mkdirSync(a);
    still(path.join(a, "p01.png"), "white");
    fs.writeFileSync(path.join(a, "subtitles.srt"), "1\n00:00:00,500 --> 00:00:01,000\nCue A\n\n2\n00:00:02,000 --> 00:00:02,500\nCue B\n");
    const file = render1a(a, "3");
    const pillY = (t) => execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "crop=40:10:160:494,scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-"])[0];
    for (const t of [0.6, 0.75, 0.9, 2.1, 2.25, 2.4]) assert.ok(pillY(t) < 180, `subtitle should be visible at ${t}s (Y=${pillY(t)})`);
    for (const t of [0.2, 0.4, 1.1, 1.5, 1.9, 2.6, 2.9]) assert.ok(pillY(t) > 220, `no subtitle expected at ${t}s (Y=${pillY(t)})`);
    assert.equal(Number(probe(file).video.nb_frames), 90);

    // 2. Scale: 120 cues with only 64 file descriptors available. One FFmpeg input per cue cannot open them all.
    const b = path.join(dir, "many");
    fs.mkdirSync(b);
    still(path.join(b, "p01.png"), "white");
    const ts = (s) => `00:00:${String(Math.floor(s)).padStart(2, "0")},${String(Math.round((s % 1) * 1000)).padStart(3, "0")}`;
    const srt = Array.from({ length: 120 }, (_, i) => `${i + 1}\n${ts(i * 0.1)} --> ${ts(i * 0.1 + 0.08)}\nCue ${i + 1}\n`).join("\n");
    fs.writeFileSync(path.join(b, "subtitles.srt"), srt);
    execFileSync("bash", ["-c", `ulimit -n 64 && bash "${SCRIPT}" "${b}" 9:16 12`], { env: { ...process.env, SHOTFLOW_RES: "360p" }, stdio: "pipe" });
    const many = path.join(b, "final.mp4");
    assert.equal(Number(probe(many).video.nb_frames), 360);
    const yAt = (t) => execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", many, "-frames:v", "1", "-vf", "crop=40:10:160:494,scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-"])[0];
    assert.ok(yAt(6.04) < 180, "cue 61 is burned in");
    assert.ok(yAt(11.94) < 180, "the last cue is burned in");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-1 / TR-6-1: Mode 1A audio is continuous and full length when the mix has a wide loudness range", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("gap1a");
  try {
    still(path.join(dir, "p01.png"), "teal");
    still(path.join(dir, "p02.png"), "maroon");
    // 4.6 s of "narration" per still -> 2 x 5.1 s = 10.2 s... plus a bed that is quiet, then loud: range above 11 LU.
    for (const id of ["01", "02"]) {
      ff(["-f", "lavfi", "-i", `anoisesrc=color=pink:duration=4.63:seed=${id},volume=${id === "01" ? 0.03 : 0.3}`, "-ar", "44100", "-ac", "1", path.join(dir, `a${id}.wav`)]);
    }
    const file = render1a(dir);
    const { video, audio } = probe(file);
    const frame = 1024 / 44100;
    const packets = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", file], { encoding: "utf8" })
      .trim().split("\n").map((l) => l.split(",").map(Number));
    assert.deepEqual(packets.filter(([, d]) => d > frame * 1.5), [], "no audio packet spans a hole");
    const seconds = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-f", "s16le", "-ac", "2", "-"], { maxBuffer: 64 * 1024 * 1024 }).length / 4 / 44100;
    assert.ok(Math.abs(seconds - Number(video.duration)) <= 2 * frame, `${seconds.toFixed(4)} s of sound for ${video.duration} s of picture`);
    assert.equal(audio.sample_rate, "44100");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-7 / TR-6-3: a Mode 1A music bed longer than the video fades out; a shorter one does not restart at the end", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("bed1a");
  const level = (file, from, to) => {
    const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-ss", String(from), "-t", String(to - from), "-i", file, "-vn", "-af", "astats=metadata=0:measure_overall=RMS_level:measure_perchannel=none", "-f", "null", "-"], { encoding: "utf8" });
    const m = /RMS level dB:\s*(-?[\d.]+|-inf)/.exec(res.stderr);
    return m && m[1] !== "-inf" ? Number(m[1]) : -120;
  };
  try {
    still(path.join(dir, "p01.png"), "teal");
    still(path.join(dir, "p02.png"), "maroon");
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=10", "-af", "volume=3", "-ar", "44100", "-ac", "2", path.join(dir, "bgm.wav")]);
    const file = render1a(dir, "2"); // two stills, 2 s each
    const total = Number(probe(file).video.duration);
    assert.ok(Math.abs(total - 4) < 0.05, `video is ${total} s`);
    const body = level(file, 2, 3);
    assert.ok(level(file, total - 0.03, total) < body - 20, `tail ${level(file, total - 0.03, total)} dBFS vs body ${body} dBFS`);

    // 3.96 s bed with its own ending under a 4 s video: silence at the end, not the first 40 ms again.
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=3.96", "-af", "volume=3,afade=t=out:st=3.4:d=0.56", "-ar", "44100", "-ac", "2", path.join(dir, "bgm.wav")]);
    const again = render1a(dir, "2");
    assert.ok(level(again, total - 0.035, total) < -55, `last 35 ms at ${level(again, total - 0.035, total)} dBFS`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T7A-7-3: 'shotflow narrate' speaks a Mode 1A folder and writes subtitles that land on the script's cuts", { skip: POSIX_SKIP }, () => {
  const dir = tmpDir("narrate1a");
  const { CLI } = { CLI: path.join(ROOT, "bin", "shotflow.mjs") };
  try {
    // Stand-in piper: 1.0 s of tone, a 0.4 s pause, 1.2 s of tone (two sentences).
    const venv = path.join(dir, "venv");
    const voices = path.join(dir, "voices");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(voices, { recursive: true });
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx"), "stand-in");
    fs.writeFileSync(path.join(voices, "en_US-lessac-high.onnx.json"), "{}");
    fs.writeFileSync(path.join(venv, "bin", "piper"), `#!/bin/bash
out=""
while [ $# -gt 0 ]; do case "$1" in --output_file) out="$2"; shift;; esac; shift; done
ffmpeg -y -v error -f lavfi -i "sine=frequency=220:duration=2.6" -af "volume='if(between(t,1.0,1.4),0,1)':eval=frame" -ar 22050 -ac 1 "$out"
`, { mode: 0o755 });
    const env = { ...process.env, SHOTFLOW_VENV_DIR: venv, SHOTFLOW_PIPER_DIR: voices };
    const proj = path.join(dir, "proj");
    fs.mkdirSync(proj);
    for (const id of ["01", "02", "03"]) still(path.join(proj, `p${id}.png`), id === "02" ? "navy" : "teal");
    fs.writeFileSync(path.join(proj, "a01.txt"), "The old house wakes up slowly. Steam rises from the first cup.\n");
    fs.writeFileSync(path.join(proj, "a02.txt"), "A cat watches from the window. Rain taps on the glass.\n");

    const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env });
    const first = run("narrate", proj, "--default-sec", "2");
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /a01\.mp3: piper \(en_US-lessac-high\), 2\.6\ds, timing: pauses/);
    // MP3 encoder padding differs slightly by platform/FFmpeg build (e.g. 2.60s on Linux vs 2.62s on macOS).
    const segFrames = (clip) => Math.max(1, Math.floor(Number((Number(probe(path.join(proj, clip)).format.duration) + 0.5).toFixed(2)) * 30 + 0.5));
    const f1 = segFrames("a01.mp3");
    const f2 = segFrames("a02.mp3");
    const f3 = 60;
    const totalSec = ((f1 + f2 + f3) / 30).toFixed(2);
    const clip2Start = f1 / 30;
    const clip2End = (f1 + f2) / 30;
    assert.match(first.stdout, new RegExp(`subtitles\\.srt: \\d+ cues over 3 segments \\(${totalSec.replace(".", "\\.")}s\\)`), first.stdout);
    for (const f of ["a01.mp3", "a01.words.json", "a02.mp3", "a02.words.json", "subtitles.srt"]) assert.ok(fs.existsSync(path.join(proj, f)), f);

    const cues = fs.readFileSync(path.join(proj, "subtitles.srt"), "utf8").trim().split(/\n\n+/).map((block) => {
      const [, time, ...text] = block.split("\n");
      const [from, to] = time.split(" --> ").map((t) => { const [h, m, s] = t.replace(",", ".").split(":").map(Number); return h * 3600 + m * 60 + s; });
      return { from, to, text: text.join(" ") };
    });
    const at = (needle) => cues.find((c) => c.text.includes(needle));
    assert.ok(at("old house").from < 0.2, JSON.stringify(cues));
    assert.ok(Math.abs(at("Steam").from - 1.4) < 0.1, `second sentence of clip 1 appears at ${at("Steam").from}s, spoken at 1.4s`);
    assert.ok(Math.abs(at("cat watches").from - clip2Start) < 0.15, `clip 2 starts at ${at("cat watches").from}s; its segment starts at ${clip2Start.toFixed(3)}s`);
    assert.ok(Math.abs(at("Rain").from - (clip2Start + 1.4)) < 0.1, JSON.stringify(cues));
    assert.ok(cues.every((c) => c.to <= clip2End + 0.01), "no cue runs into the silent third segment");

    // The render script cuts exactly where the subtitles assume.
    const file = render1a(proj, "2");
    const { video } = probe(file);
    assert.equal(Number(video.nb_frames), f1 + f2 + f3, `segments of ${f1}, ${f2} and ${f3} frames, as the subtitles assumed`);

    // Unchanged texts are not spoken again.
    const again = run("narrate", proj, "--default-sec", "2");
    assert.match(again.stdout, /a01\.mp3: kept/);
    assert.equal(run("subtitles", proj, "--default-sec", "2").status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-7-19 / T1-7-2: Mode 1A subtitles are sized for a phone, keep an author's line break, and take a font and size from the environment", { skip: process.platform !== "darwin" ? "CoreGraphics subtitle renderer is macOS-only" : false }, () => {
  const dir = tmpDir("subsize");
  try {
    const srt = path.join(dir, "s.srt");
    fs.writeFileSync(srt, "1\n00:00:00,000 --> 00:00:01,000\n老屋裡的咖啡香\n\n2\n00:00:01,000 --> 00:00:02,000\n老屋裡的咖啡香\n從清晨開始\n\n3\n00:00:02,000 --> 00:00:03,000\nSafe zone probe\n");
    const pills = (w, h, env = {}) => {
      const out = path.join(dir, `${w}x${h}-${Object.values(env).join("-") || "default"}`);
      const manifest = JSON.parse(execFileSync("swift", [path.join(ROOT, "scripts", "render_subtitles.swift"), srt, out, String(w), String(h)], { encoding: "utf8", env: { ...process.env, ...env } }));
      return manifest.map((cue) => {
        const res = spawnSync("ffmpeg", ["-hide_banner", "-i", cue.file, "-vf", "alphaextract,bbox", "-f", "null", "-"], { encoding: "utf8" });
        const [, y1, y2] = res.stderr.match(/y1:(\d+) y2:(\d+)/).map(Number);
        const [, x1, x2] = res.stderr.match(/x1:(\d+) x2:(\d+)/).map(Number);
        return { height: y2 - y1 + 1, width: x2 - x1 + 1, bottomGap: (h - y2) / h };
      });
    };
    // 1080x1920: the text is 5% of the frame width (54 px), so a one-line pill is about 100 px tall (it was 74).
    const [one, two, latin] = pills(1080, 1920);
    assert.ok(one.height >= 95 && one.height <= 125, JSON.stringify(one));
    assert.ok(two.height >= one.height + 50, `a cue written on two lines is drawn on two lines: ${JSON.stringify({ one, two })}`);
    assert.ok(two.width <= one.width + 4, "the two lines are not joined into one longer line");
    assert.ok(one.bottomGap >= 0.2 && two.bottomGap >= 0.2 && latin.bottomGap >= 0.2, "still above the bottom 20% on a portrait frame");
    // The size and the font can be chosen.
    const [small] = pills(1080, 1920, { SHOTFLOW_SUB_FONT_SIZE: "36" });
    assert.ok(small.height < one.height - 20, JSON.stringify({ small, one }));
    const [, , mono] = pills(1080, 1920, { SHOTFLOW_SUB_FONT: "Menlo-Regular" });
    assert.ok(Math.abs(mono.width - latin.width) > 20, `another font changes the line's width: ${JSON.stringify({ mono, latin })}`);
    // render_ffmpeg.sh documents both.
    const script = fs.readFileSync(path.join(ROOT, "scripts", "render_ffmpeg.sh"), "utf8");
    assert.match(script, /SHOTFLOW_SUB_FONT_SIZE/);
    assert.match(script, /SHOTFLOW_SUB_FONT\b/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-8-9: Mode 1A takes the move of each picture from SHOTFLOW_MOVES, and names the moves when one is unknown", { skip: process.platform !== "darwin" ? "needs the CoreGraphics Ken Burns helper" : false }, () => {
  const dir = tmpDir("moves1a");
  const rgb = (file, t) => {
    const px = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    return [px[0], px[1], px[2]];
  };
  try {
    // Left half white, right half black: a pan changes the frame's brightness, a hold does not.
    for (const name of ["p01.png", "p02.png", "p03.png"]) {
      ff(["-f", "lavfi", "-i", "color=c=white:s=1280x720,drawbox=x=640:y=0:w=640:h=720:c=black:t=fill", "-frames:v", "1", path.join(dir, name)]);
    }
    const run = (moves) => execFileSync("bash", [SCRIPT, dir, "16:9", "2"], { env: { ...process.env, SHOTFLOW_RES: "360p", ...(moves === null ? {} : { SHOTFLOW_MOVES: moves }) }, stdio: "pipe", encoding: "utf8" });
    const f = path.join(dir, "final.mp4");
    const change = (from, to) => rgb(f, to)[0] - rgb(f, from)[0];
    // Picture 1 holds, picture 2 pans left, picture 3 pans right (the rotation would zoom in, zoom out, pan right).
    const log = run("hold,left,right");
    assert.ok(Math.abs(change(0.1, 1.9)) < 3, `picture 1 holds still: ${change(0.1, 1.9)}`);
    const second = change(2.1, 3.9);
    const third = change(4.1, 5.9);
    assert.ok(Math.abs(second) > 12 && Math.abs(third) > 12 && Math.sign(second) !== Math.sign(third), `pictures 2 and 3 pan in opposite directions: ${second}, ${third}`);
    assert.match(log, /moves: hold, left, right/);
    // "auto" and a short list leave the rotation in place for the other pictures.
    run("auto,hold");
    assert.ok(Math.abs(change(2.1, 3.9)) < 3, "picture 2 holds");
    assert.ok(Math.abs(change(4.1, 5.9)) > 12, "picture 3 keeps its place in the rotation (pan right)");
    let message = "";
    try {
      run("in,spin");
    } catch (err) {
      message = String(err.stderr || "");
    }
    assert.match(message, /SHOTFLOW_MOVES: unknown move 'spin' for picture 2\. Moves: auto, in, out, right, left, up, down, hold\./);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T13-8-1 / T1-8-12: Mode 1A can dissolve between stills and fade out without changing the length, and sweeps a tall picture vertically in a wide frame", { skip: process.platform !== "darwin" ? "needs the CoreGraphics Ken Burns helper" : false }, () => {
  const dir = tmpDir("dissolve1a");
  const rgb = (file, t) => {
    const px = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    return [px[0], px[1], px[2]];
  };
  try {
    still(path.join(dir, "p01.png"), "red", "640x360");
    still(path.join(dir, "p02.png"), "0x00ff00", "640x360");
    still(path.join(dir, "p03.png"), "blue", "640x360");
    const run = (env) => {
      execFileSync("bash", [SCRIPT, dir, "16:9", "2"], { env: { ...process.env, SHOTFLOW_RES: "360p", ...env }, stdio: "pipe" });
      const out = path.join(dir, `final_${env.SHOTFLOW_TRANSITION || "cut"}.mp4`);
      fs.renameSync(path.join(dir, "final.mp4"), out);
      return out;
    };
    const cut = run({});
    const soft = run({ SHOTFLOW_TRANSITION: "dissolve" });
    const length = (f) => Number(probe(f).format.duration);
    assert.ok(Math.abs(length(cut) - 6) < 0.05 && Math.abs(length(soft) - length(cut)) < 0.001, `cut ${length(cut)} s, dissolve ${length(soft)} s`);
    // 0.25 s after the first cut: hard cut shows the second still; the dissolve shows both.
    const [cr, cg] = rgb(cut, 2.25);
    const [sr, sg] = rgb(soft, 2.25);
    assert.ok(cr < 40 && cg > 150, `cut: ${cr},${cg}`);
    assert.ok(sr > 50 && sg > 50, `dissolve is half way: red ${sr}, green ${sg}`);
    // Before the cut the first still is untouched, and the video fades out at the very end.
    const [br, bg] = rgb(soft, 1.9);
    assert.ok(br > 150 && bg < 40, `before the cut: ${br},${bg}`);
    const end = rgb(soft, 5.95);
    assert.ok(end[2] < 60, `the last frames fade to black: blue ${end[2]}`);
    assert.ok(rgb(cut, 5.95)[2] > 150, "a hard-cut render does not fade");

    // A tall picture (white top, black bottom) in a 16:9 frame: the move travels down the picture.
    const tall = tmpDir("tall1a");
    try {
      ff(["-f", "lavfi", "-i", "color=c=white:s=360x1280,drawbox=x=0:y=640:w=360:h=640:c=black:t=fill", "-frames:v", "1", path.join(tall, "p01.png")]);
      execFileSync("bash", [SCRIPT, tall, "16:9", "2"], { env: { ...process.env, SHOTFLOW_RES: "360p" }, stdio: "pipe" });
      const f = path.join(tall, "final.mp4");
      const first = rgb(f, 0.05)[0];
      const last = rgb(f, 1.9)[0];
      assert.ok(Math.abs(first - last) > 150, `the frame travels from one end of the picture to the other: ${first} -> ${last}`);
    } finally {
      fs.rmSync(tall, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
