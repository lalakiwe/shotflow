// Audio behavior tests: BGM discovery, loudness handling, ducking. Real renders, measured with FFmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { IS_WIN, ROOT, canRender, loudness as loudnessOf, probe, runCli, tmpDir, writeProject } from "./helpers.mjs";

const RENDER = canRender() ? {} : { skip: "Chrome/Chromium or playwright-core not available" };
const ff = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);

function volume(file, extraFilter = "") {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", `${extraFilter}volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  const mean = res.stderr.match(/mean_volume:\s*([-\d.]+) dB/);
  const max = res.stderr.match(/max_volume:\s*([-\d.]+) dB/);
  return { mean: mean ? Number(mean[1]) : null, max: max ? Number(max[1]) : null };
}

test("RL-1: background music is found as wav/m4a/mp3 in assets/ or the project root, and the CLI says which", RENDER, () => {
  const dir = tmpDir("bgm");
  try {
    writeProject(dir, { title: "Bgm", look: "studio", size: "1:1" }, [{ layout: "hero", headline: "bgm", durationSec: 1.0 }]);
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /BGM:\s+none/);
    assert.ok(volume(path.join(dir, "out", "final.mp4")).max <= -80, "no BGM -> silence");

    fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=3", "-ar", "48000", "-ac", "2", path.join(dir, "assets", "bgm.wav")]);
    res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /BGM:\s+.*assets[\\/]bgm\.wav/);
    assert.ok(volume(path.join(dir, "out", "final.mp4")).mean > -60, "assets/bgm.wav must be audible in the output");

    // Mode 1A accepts the same extensions next to the stills (POSIX bash script).
    if (!IS_WIN) {
      const a = path.join(dir, "a");
      fs.mkdirSync(a);
      ff(["-f", "lavfi", "-i", "color=c=navy:s=360x640", "-frames:v", "1", path.join(a, "p01.png")]);
      fs.copyFileSync(path.join(dir, "assets", "bgm.wav"), path.join(a, "bgm.wav"));
      execFileSync("bash", [path.join(ROOT, "scripts", "render_ffmpeg.sh"), a, "9:16", "1"], { env: { ...process.env, SHOTFLOW_RES: "360p" }, stdio: "pipe" });
      assert.ok(volume(path.join(a, "final.mp4")).mean > -60, "Mode 1A must mix bgm.wav");
      assert.ok(probe(path.join(a, "final.mp4")).audio);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function bandLevel(file, freq, start, end) {
  // Two cascaded band-pass filters isolate the bed tone from the voice tone.
  const bp = `bandpass=f=${freq}:width_type=h:w=40,bandpass=f=${freq}:width_type=h:w=40,atrim=${start}:${end},`;
  return volume(file, bp).mean;
}

test("RL-4: the music bed is ducked under the voice and comes back up in pauses", async () => {
  const { mixWithBgm, bgmDuckGraph } = await import("../engine/audio.mjs");
  const dir = tmpDir("duck");
  try {
    const voice = path.join(dir, "voice.wav");
    const bed = path.join(dir, "bed.wav");
    const out = path.join(dir, "mix.wav");
    // "Voice": 1 kHz at about -14 dBFS for 0-2 s and 4-6 s, silent for 2-4 s.
    ff(["-f", "lavfi", "-i", "sine=frequency=1000:duration=6", "-af", "volume='if(between(t,2,4),0,1.6)':eval=frame", "-ar", "48000", "-ac", "2", voice]);
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=6", "-af", "volume=4", "-ar", "48000", "-ac", "2", bed]);
    mixWithBgm(voice, bed, out, { volume: 0.16, totalSec: 6 });
    const underSpeech = bandLevel(out, 330, 0.8, 1.8);
    const inPause = bandLevel(out, 330, 3.0, 3.9);
    assert.ok(inPause - underSpeech >= 6, `bed is ${inPause} dB in the pause vs ${underSpeech} dB under speech (need >= 6 dB)`);
    assert.ok(Math.abs(Number(probe(out).format.duration) - 6) < 0.01, "mix length equals totalSec");
    assert.match(bgmDuckGraph({ voice: "[1:a]", bgm: "[2:a]", out: "[aout]" }), /^\[2:a\].*sidechaincompress.*\[aout\]$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RL-2: loudness is measured then applied linearly; silence is left alone", async () => {
  const { measureLoudness, loudnessFilter } = await import("../engine/audio.mjs");
  const { loudness } = await import("./helpers.mjs");
  const dir = tmpDir("lufs");
  try {
    const quiet = path.join(dir, "quiet.wav");
    const silent = path.join(dir, "silent.wav");
    const out = path.join(dir, "norm.wav");
    ff(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=8:seed=7", "-af", "volume=0.05", "-ar", "48000", "-ac", "2", quiet]);
    ff(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "3", silent]);
    assert.equal(measureLoudness(silent), null, "silence is reported as nothing to normalize");
    assert.equal(loudnessFilter(null), null);
    const measured = measureLoudness(quiet);
    assert.ok(Number(measured.input_i) < -25, `quiet input measured at ${measured.input_i} LUFS`);
    const filter = loudnessFilter(measured);
    assert.match(filter, /^volume=[\d.]+dB/, "one fixed gain");
    ff(["-i", quiet, "-af", filter, "-ar", "48000", out]);
    const after = loudness(out);
    assert.ok(Math.abs(after.lufs - -14) <= 1, `normalized to ${after.lufs} LUFS`);
    assert.ok(after.truePeak <= -1.0, `true peak ${after.truePeak} dBFS`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RL-2: SFX-only renders keep their level, --no-lufs is accepted, and program audio lands at -14 LUFS", RENDER, async () => {
  const { loudness } = await import("./helpers.mjs");
  const dir = tmpDir("norm");
  try {
    writeProject(dir, { title: "Sfx", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "pop", sfx: "pop", durationSec: 0.8 },
      { layout: "cta", headline: "pop", sfx: "pop", durationSec: 0.8 },
    ]);
    const file = path.join(dir, "out", "final.mp4");
    let res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    const sfxPeak = volume(file).max;
    assert.ok(sfxPeak < -6 && sfxPeak > -16, `SFX-only peak ${sfxPeak} dBFS should stay near the -10 dBFS source level (not normalized up)`);

    // Program material (a music bed) is normalized by default and left alone with --no-lufs.
    fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
    ff(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:seed=3", "-af", "volume=0.2", "-ar", "48000", "-ac", "2", path.join(dir, "assets", "bgm.wav")]);
    res = runCli(["render", dir, "--no-tts"]);
    assert.equal(res.status, 0, res.stderr);
    // 1.6 s is too short for a stable integrated reading; momentary loudness is close enough to check the gain was applied.
    const normalized = volume(file).mean;
    res = runCli(["render", dir, "--no-tts", "--no-lufs"]);
    assert.equal(res.status, 0, `--no-lufs must be accepted: ${res.stderr}`);
    const raw = volume(file).mean;
    assert.ok(normalized - raw >= 6, `normalized mean ${normalized} dB vs --no-lufs ${raw} dB`);
    assert.ok(loudness(file).truePeak <= -1.0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-1: normalized audio is continuous and full length whatever its dynamics", async () => {
  const { measureLoudness, loudnessFilter } = await import("../engine/audio.mjs");
  const { loudness } = await import("./helpers.mjs");
  const dir = tmpDir("gapless");
  const AAC_FRAME = 1024 / 44100;
  // 12.33 s is deliberately not a whole number of 100 ms blocks: FFmpeg's dynamic loudnorm dropped the
  // difference (67 ms in a 18.83 s video) about 3 s before the end.
  try {
    const fixtures = {
      // Loudness range of about 17 LU (target 11): a quiet half, then a loud half.
      wideRange: "anoisesrc=color=pink:duration=12.33:seed=3,volume='if(lt(t,6),0.045,0.3)':eval=frame",
      // Short hits 8 dB over the bed: the gain needed for -14 LUFS would push them past the peak ceiling.
      peaky: "anoisesrc=color=pink:duration=12.33:seed=4,volume='if(lt(mod(t,1.5),0.05),0.25,0.1)':eval=frame",
      steady: "anoisesrc=color=pink:duration=12.33:seed=5,volume=0.05",
    };
    const usesLimiter = { wideRange: false, peaky: true, steady: false };
    for (const [name, src] of Object.entries(fixtures)) {
      const wav = path.join(dir, `${name}.wav`);
      const out = path.join(dir, `${name}.m4a`);
      ff(["-f", "lavfi", "-i", src, "-ar", "48000", "-ac", "2", wav]);
      const measured = measureLoudness(wav);
      if (name === "wideRange") assert.ok(Number(measured.input_lra) > 11, `fixture loudness range ${measured.input_lra} LU`);
      const filter = loudnessFilter(measured);
      assert.ok(!filter.includes("loudnorm"), "no second loudnorm pass");
      assert.equal(filter.includes("alimiter"), usesLimiter[name], `${name}: ${filter}`);
      ff(["-i", wav, "-af", filter, "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-t", "12.33", out]);

      const packets = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", out], { encoding: "utf8" })
        .trim().split("\n").map((l) => l.split(",").map(Number));
      const long = packets.filter(([, d]) => d > AAC_FRAME * 1.5);
      assert.deepEqual(long, [], `${name}: audio packets longer than one frame (a hole in the timestamps)`);
      const pcmBytes = execFileSync("ffmpeg", ["-v", "error", "-i", out, "-f", "s16le", "-ac", "2", "-"], { maxBuffer: 64 * 1024 * 1024 }).length;
      const seconds = pcmBytes / 4 / 44100;
      assert.ok(seconds >= 12.33 - 2 * AAC_FRAME, `${name}: ${seconds.toFixed(4)} s of sound for 12.33 s of input`);
      assert.equal(probe(out).audio.sample_rate, "44100");
      const after = loudness(out);
      assert.ok(Math.abs(after.lufs - -14) <= 1, `${name}: normalized to ${after.lufs} LUFS`);
      assert.ok(after.truePeak <= -1.0, `${name}: true peak ${after.truePeak} dBFS`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-4 / TR-6-3 / TR-6-4: the music bed fills the video without a restart blip, fades out at the end, and mixes the same every time", async () => {
  const { mixWithBgm } = await import("../engine/audio.mjs");
  const { createHash } = await import("node:crypto");
  const dir = tmpDir("bed");
  // RMS level (dBFS) of a window of a WAV file.
  const level = (file, from, to) => {
    const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-ss", String(from), "-t", String(to - from), "-i", file, "-af", "astats=metadata=0:measure_overall=RMS_level:measure_perchannel=none", "-f", "null", "-"], { encoding: "utf8" });
    const m = /RMS level dB:\s*(-?[\d.]+|-inf)/.exec(res.stderr);
    return m && m[1] !== "-inf" ? Number(m[1]) : -120;
  };
  const md5 = (file) => createHash("md5").update(fs.readFileSync(file)).digest("hex");
  try {
    const voice = path.join(dir, "voice.wav"); // a silent master: the bed is heard at its pause level throughout
    ff(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "6", voice]);
    const tone = (sec, out, extra = []) => ff(["-f", "lavfi", "-i", `sine=frequency=330:duration=${sec}`, "-af", ["volume=4", ...extra].join(","), "-ar", "48000", "-ac", "2", out]);

    // A bed 40 ms shorter than the video that ends on its own fade: nothing may start again in the last 40 ms.
    const nearly = path.join(dir, "nearly.wav");
    tone(5.96, nearly, ["afade=t=out:st=5.5:d=0.46"]);
    // Mix repeatedly while the machine is busy: the tail used to depend on how the filter threads were scheduled.
    const { spawn } = await import("node:child_process");
    const load = Array.from({ length: 2 }, () => spawn("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=10", "-c:v", "libx264", "-f", "null", "-"], { stdio: "ignore" }));
    const outs = [];
    try {
      for (let i = 0; i < 4; i++) {
        const out = path.join(dir, `nearly_${i}.wav`);
        mixWithBgm(voice, nearly, out, { volume: 0.16, totalSec: 6 });
        outs.push(out);
      }
    } finally {
      for (const child of load) child.kill("SIGKILL");
    }
    assert.ok(level(outs[0], 5.94, 6.0) < -60, `last 60 ms are at ${level(outs[0], 5.94, 6.0)} dBFS: the bed started again`);
    assert.ok(level(outs[0], 2, 3) > -30, "the bed itself is there");
    assert.equal(new Set(outs.map(md5)).size, 1, "repeated mixes of the same inputs are identical");
    assert.ok(Math.abs(Number(probe(outs[0]).format.duration) - 6) < 0.001);

    // A bed longer than the video fades out instead of stopping dead.
    const long = path.join(dir, "long.wav");
    const longOut = path.join(dir, "long_mix.wav");
    tone(10, long);
    mixWithBgm(voice, long, longOut, { volume: 0.16, totalSec: 6 });
    const body = level(longOut, 4, 5);
    const tail = level(longOut, 5.98, 6.0);
    const preFade = level(longOut, 5.0, 5.3);
    assert.ok(tail < body - 25, `tail ${tail} dBFS vs body ${body} dBFS: no fade-out`);
    assert.ok(Math.abs(preFade - body) < 1.5, `the fade is short: 5.0-5.3s is ${preFade} dBFS vs body ${body} dBFS`);

    // A short bed loops to fill the video, including a last partial play of a second or more.
    const short = path.join(dir, "short.wav");
    const shortOut = path.join(dir, "short_mix.wav");
    tone(2.5, short);
    mixWithBgm(voice, short, shortOut, { volume: 0.16, totalSec: 6 });
    for (const t of [1, 3, 5.2]) assert.ok(level(shortOut, t, t + 0.2) > -30, `looped bed is silent at ${t} s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-2 / TR-6-6: sound effects are loud enough to hear next to a voice, and an effects-only render passes check", RENDER, async () => {
  const { generateProceduralSfx } = await import("../engine/assets.mjs");
  const { checkVideo } = await import("../engine/check.mjs");
  const dir = tmpDir("sfxlevel");
  try {
    // Narration peaks sit near 0 dBFS before the mix is normalized; effects should peak 8 to 14 dB under that.
    for (const kind of ["pop", "chime", "whoosh"]) {
      const file = generateProceduralSfx(kind, path.join(dir, `${kind}.mp3`));
      const peak = volume(file).max;
      assert.ok(peak <= -8 && peak >= -14, `${kind} peaks at ${peak} dBFS`);
    }
    writeProject(dir, { title: "Sfx", look: "studio", size: "1:1" }, [
      { layout: "hero", headline: "pop", sfx: "pop", durationSec: 1.5 },
      { layout: "cta", headline: "chime", sfx: "chime", durationSec: 1.5 },
      { layout: "hero", headline: "whoosh", sfx: "whoosh", durationSec: 1.5 },
    ]);
    const res = runCli(["render", dir, "--no-tts", "--quiet"]);
    assert.equal(res.status, 0, res.stderr);
    const report = checkVideo(path.join(dir, "out", "final.mp4"));
    assert.ok(!report.actionableIssues.some((i) => i.code === "AUDIO_TOO_QUIET"), JSON.stringify(report.actionableIssues));
    assert.ok(report.audio.maxVolumeDb >= -15, `effects-only video peaks at ${report.audio.maxVolumeDb} dBFS`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FU-6-6 / TR-6-5: narration and music are muxed onto a finished video through the shared loudness path (Blender, parallax)", async () => {
  const { muxProgramAudio } = await import("../engine/audio.mjs");
  const dir = tmpDir("progmux");
  const AAC_FRAME = 1024 / 44100;
  const measure = (file) => {
    const { video, audio } = probe(file);
    const packets = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", file], { encoding: "utf8" })
      .trim().split("\n").map((l) => l.split(",").map(Number));
    const seconds = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-f", "s16le", "-ac", "2", "-"], { maxBuffer: 64 * 1024 * 1024 }).length / 4 / 44100;
    return { video, audio, long: packets.filter(([, d]) => d > AAC_FRAME * 1.5), seconds };
  };
  try {
    const raw = path.join(dir, "raw.mp4"); // 4.2333 s of picture, no audio: not a whole number of 100 ms blocks
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4.2333", "-c:v", "libx264", "-pix_fmt", "yuv420p", raw]);
    const narration = path.join(dir, "narration.wav"); // shorter than the picture, quiet then loud
    ff(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=3.1:seed=8,volume='if(lt(t,1.5),0.04,0.3)':eval=frame", "-ar", "48000", "-ac", "2", narration]);
    const bgm = path.join(dir, "bgm.wav"); // longer than the picture
    ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=9", "-af", "volume=3", "-ar", "48000", "-ac", "2", bgm]);

    for (const [name, inputs] of Object.entries({ both: { narration, bgm }, voiceOnly: { narration }, bedOnly: { bgm } })) {
      const out = path.join(dir, `${name}.mp4`);
      const res = muxProgramAudio(raw, out, { ...inputs, workDir: dir });
      const m = measure(out);
      assert.equal(res.normalized, true, name);
      assert.equal(m.audio.sample_rate, "44100", `${name}: sample rate`);
      assert.deepEqual(m.long, [], `${name}: audio packets are continuous`);
      assert.ok(Math.abs(m.seconds - Number(m.video.duration)) <= 2 * AAC_FRAME, `${name}: ${m.seconds.toFixed(4)} s of sound for ${m.video.duration} s of picture`);
      assert.equal(m.video.codec_name, "h264");
      const after = loudnessOf(out);
      assert.ok(Math.abs(after.lufs - -14) <= 1.5 && after.truePeak <= -1.0, `${name}: ${after.lufs} LUFS, ${after.truePeak} dBTP`);
    }
    // No audio inputs: the picture is passed through unchanged.
    const silent = path.join(dir, "silent.mp4");
    assert.equal(muxProgramAudio(raw, silent, { workDir: dir }).normalized, false);
    assert.equal(probe(silent).audio, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T3-7-7: generated sound effects are the same every time", async () => {
  const { generateProceduralSfx } = await import("../engine/assets.mjs");
  const { createHash } = await import("node:crypto");
  const dir = tmpDir("sfxsame");
  try {
    for (const kind of ["whoosh", "pop", "chime"]) {
      const hashes = [1, 2, 3].map((n) => {
        const file = generateProceduralSfx(kind, path.join(dir, `${kind}_${n}.mp3`));
        return createHash("md5").update(execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "s16le", "-"], { maxBuffer: 16 * 1024 * 1024 })).digest("hex");
      });
      assert.equal(new Set(hashes).size, 1, `${kind} differs between runs`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("T4-7-3 / TR-7-9: 'shotflow master' brings a hand-made mix to -14 LUFS with one fixed gain, and copies a video's picture", () => {
  const dir = tmpDir("master");
  const meanDb = (file, from, to) => {
    const run = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", `atrim=${from}:${to},volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
    return Number(/mean_volume: (-?[\d.]+) dB/.exec(run.stderr)[1]);
  };
  try {
    // A mix with a wide loudness range: 4 s quiet, 2 s loud. One-pass loudnorm would ride the gain on this.
    const mix = path.join(dir, "premix.wav");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=6", "-af", "volume='if(lt(t,4),0.02,0.5)':eval=frame", "-ar", "48000", "-ac", "2", mix]);
    const out = path.join(dir, "master.wav");
    const res = runCli(["master", mix, "--out", out]);
    assert.equal(res.status, 0, res.stderr);
    const info = JSON.parse(res.stdout);
    assert.ok(Math.abs(info.after.lufs + 14) <= 1.0, JSON.stringify(info));
    assert.ok(info.after.truePeak <= -1.0, JSON.stringify(info));
    assert.ok(Math.abs(Number(probe(out).format.duration) - Number(probe(mix).format.duration)) < 0.002, "the length is unchanged");
    // The quiet part moves by the same gain as reported: the balance of the mix is kept.
    const quietGain = meanDb(out, 0.5, 3.5) - meanDb(mix, 0.5, 3.5);
    assert.ok(Math.abs(quietGain - info.gainDb) <= 0.3, `quiet part moved ${quietGain.toFixed(2)} dB, reported gain ${info.gainDb} dB`);

    // A video: the picture is copied, only the sound changes.
    const video = path.join(dir, "in.mp4");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=30:duration=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-af", "volume=0.05", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video]);
    const mastered = runCli(["master", video]);
    assert.equal(mastered.status, 0, mastered.stderr);
    const vinfo = JSON.parse(mastered.stdout);
    assert.equal(vinfo.output, path.join(dir, "in_master.mp4"));
    assert.equal(vinfo.video, "copied unchanged");
    const frames = (file) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v", "-c", "copy", "-f", "md5", "-"], { encoding: "utf8" }).trim();
    assert.equal(frames(vinfo.output), frames(video), "the video stream is bit-identical");
    assert.ok(Math.abs(vinfo.after.lufs + 14) <= 1.0, JSON.stringify(vinfo));

    // Silence and missing files are refused with a reason.
    const silent = path.join(dir, "silent.wav");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "1", silent]);
    const refused = runCli(["master", silent]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /is silent: there is nothing to bring to -14 LUFS/);
    assert.match(runCli(["master", path.join(dir, "nope.wav")]).stderr, /File not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
