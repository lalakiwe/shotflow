# ShotFlow

> **Language**: **English** | [繁體中文 (Traditional Chinese)](README.zh-TW.md)

An AI short-video script, storyboard prompt, reference-video analyzer, and **standalone local MP4 rendering engine** (`SKILL.md` + native Node.js CLI) for producing Reels, Shorts, TikTok, and 16:9 Apple WWDC-style product keynote videos—supporting **100% local zero-watermark MP4 rendering (Modes 1A–1D)** and **[Google Flow](https://flow.google.com/) / Gemini Agent (Modes 2–5)**.

## Features

- **Three Automatic Input Tracks (Combinable)**:
  - **Track A — Creative Idea / Brief**: Turn a short concept into a full video script, turnaround sheets, and render prompts.
  - **Track B — Repo / Product Spec / PRD**: Reads your actual codebase, `README.md`, or PRD to extract verified features, real CLI/UI flows, a **Brand & Design System Anchor**, and an Apple WWDC-style keynote arc—with zero hallucinated specs.
  - **Track C — Reference Video Style & Pacing Analysis**: `scripts/analyze_ref_video.py` extracts auto-scaled timestamped frames (hard cap 100 frames / 2 fps) and captions from a local video (`.mp4`/`.mov`) or URL (YouTube, TikTok, Vimeo, Loom, X via `yt-dlp`) to capture editing cadence, framing, and hook structure.
- **Eight Generation Modes (Local + Cloud)**:
  - **Mode 1A (Local Pure FFmpeg)**: Still keyframes + 4x-supersampled anti-jitter Ken Burns zoom/pan (`scripts/render_ffmpeg.sh`) + narration from `shotflow tts` (the edge-tts neural voice by default; piper high voice with `--offline`) + proportional CoreGraphics subtitle overlay (`scripts/render_subtitles.swift`, with `SHOTFLOW_BRAND_TERMS` brand highlighting) → `final.mp4`.
  - **Mode 1B (ShotFlow Native Motion-Graphics Engine)**: Standalone Node.js engine (`bin/shotflow.mjs` + `engine/`) with narration-timed reveals (narrated by the edge-tts neural voice by default, or by the local piper high voice `en_US-lessac-high` with `--offline`; with piper, words are timed from the pauses between sentences and clauses; `edge-tts` gives word-exact times), optional on-screen captions (`"captions": "bold" | "subtle"`), HTML5/CSS/SVG WWDC & explainer layouts (`hero`, `feature`, `code`, `bento`, `cta`), website brand capture (`capture`), DOM overflow detection, FFmpeg muxing + BGM ducking, and automated QC (`check` + 4x3 contact sheet).
  - **Mode 1C (Single-File Procedural Code Video & Hybrid WebGL 2.5D — Canvas / SVG / Three.js + React 18 Player)**: Self-contained executable `render_mode1c.sh` encapsulating `index.html` via heredoc with a **React 18 Interactive Scrub-Bar Preview Player** (Play/Pause, draggable timeline scrub bar, Beat pills, `S` Safe-Zone toggle, `M` SFX mute, and `?render=1` headless export mode), 35 procedural 2D styles (`engine/styles/index.mjs`) + 10 curated 3D styles (`engine/styles/scene3d.mjs`), **Hybrid WebGL 2.5D Plate Animation** (HD story plates + macOS `Vision` pixel-accurate FG/BG cutout & directional inpainting + Three.js 2.5D depth displacement + UV-calibrated `headExcl` limb rigging + `UnrealBloomPass`), deterministic `window.renderAtTime(t)` + seeded `RNG()`, `ffprobe` zero-overlap audio-first sync, narration through `shotflow tts` (edge-tts neural voice by default), `OfflineAudioContext` `window.exportSfxWav()` tonal SFX export, `-14 LUFS` mastering with `shotflow master` (one measured gain, no gain riding), and 9:16/16:9/1:1 safe-area QC. Always delivers an interactive `index.html` preview first before rendering `out/final.mp4`.
  - **Mode 1D (`shotflow blender` — Procedural 3D Cinema via headless Blender `bpy`)**: Two-step pipeline (`engine/blender.mjs`) for cinema-grade 3D lighting, geometry, and reusable assets:
    - `shotflow blender init <dir> [--from-spec <beats.json>] [--size 9:16|16:9|1:1|4:5] [--fps 30] [--title <title>] [--voice <voice>] [--pace 1.0] [--music <style>] [--no-tts]` — Scaffolds without requiring Blender installed, producing a deterministic audio-first `timeline.json` (locked `startFrame`/`endFrame` + `audio/narration_master.wav` + `audio/bgm.wav`), editable `scene_builder.py` (`bpy`), and `preview.html`.
    - `shotflow blender render <dir> [--draft|--final] [--stills <sec,...>] [--samples <n>] [--scale <10-100>] [--no-captions] [--export-glb]` — burns the narration in as captions and writes `out/subtitles.srt`; `--stills` renders single frames to judge the look; `--samples` trades quality for time; `--scale` renders a smaller video than the project's frame size and is reported with a `[warn]` line; the settings used are in the result's `renderSettings`. Runs headless Blender for fast 50% 12fps Eevee `--draft` passes with `out/draft_qc.json`, `out/sheet.jpg`, and cut-transition triplets (`out/draft_triplets.jpg`) for visual inspection, then renders 100% Cycles `--final` with denoising, automatic GPU/CPU fallback (`METAL` on macOS, `CUDA`/`OPTIX` on Linux/Windows, fallback to `CPU`), `-14 LUFS` audio muxing, and optional `.glb` export (`out/scene.glb`).
  - **Mode 2 (Google Flow — Text-to-Video)**: Direct text-to-video clip generation (`v01`) using whole-second integer durations.
  - **Mode 3 (Google Flow — First Frame + Video)**: Image-to-video generation from a locked starting frame (`p01` + `v01`) with whole-second integer durations.
  - **Mode 4 (Google Flow — First & Last Frame + Video)**: Controlled start-to-end keyframe transition clips (`p01-1`/`p01-2` + `v01`) using whole-second integer durations.
  - **Mode 5 (Google Flow Gemini Agent Batch)**: 3x3 storyboard grid + **Unified Visual Spec** (Agent Instructions) + 5-step **Gemini Agent Command Pack**.

## Quick Start (Local Modes 1A, 1B, 1C, 1D & Track C)

> **Windows**: Modes **1B, 1C, 1D**, parallax (with `--mask-dir`), and core CLI commands run natively on Windows (install Node 20+, FFmpeg, and Chrome/Edge, then run `npm install` and `npx playwright-core install ffmpeg`). **Mode 1A** (`scripts/render_ffmpeg.sh`), `scripts/setup.sh`, and `scripts/install_agents.sh` require **WSL2** or **Git Bash**.

```bash
# 1. Check and install local dependencies (ffmpeg, piper + its en_US-lessac-high voice, edge-tts, yt-dlp, node, playwright-core)
chmod +x scripts/setup.sh scripts/render_ffmpeg.sh scripts/analyze_ref_video.py bin/shotflow.mjs
./scripts/setup.sh --check
./scripts/setup.sh --mode all

# 2. Verify the native engine (doctor exits non-zero when a required component is missing)
node bin/shotflow.mjs doctor
node bin/shotflow.mjs music --style lofi --duration 20 --out bgm.wav
node bin/shotflow.mjs beats bgm.wav --count 5 --out audio_beats.json   # beat times of an audio file, for cut planning
node bin/shotflow.mjs vary --variants 3 --out variations.json

# 3. Scaffold, render, and QC a Mode 1B product launch video
node bin/shotflow.mjs init ./my-launch --format product-launch --look midnight --size 16:9 --lang en
node bin/shotflow.mjs capture https://example.com --out ./my-launch/assets
#    capture writes assets/site_hero.png + assets/brand.json; to show the screenshot, add a scene with
#    "layout": "feature" and "imagePath": "assets/site_hero.png" to my-launch/scenes.json
cp bgm.wav ./my-launch/assets/bgm.wav        # optional music bed (bgm.mp3/.wav/.m4a in assets/ or the project root)
node bin/shotflow.mjs render ./my-launch     # writes out/final.mp4, subtitles.srt, cover.png, render.json
#    narration is cached in ./my-launch/.shotflow_cache/tts and reused until its text, voice or pace changes
#    (--no-tts-cache to re-synthesize); only one render per project runs at a time
#    frames are captured losslessly by 2 Chrome processes (about 2 GB of memory in total at 1080p);
#    --workers 1 uses less memory and takes about 1.7x as long, --workers 3 or more is faster and uses more
node bin/shotflow.mjs check ./my-launch/out/final.mp4 --contact-sheet ./my-launch/out/sheet.jpg

# 4. Render a Mode 1C procedural Canvas video from a story spec ([{ "title", "narration" }, ...])
node bin/shotflow.mjs style-gallery --render --from-spec examples/story.json --style riso --aspect 9:16 --out ./my-1c
#    renders 720x1280 by default (fast drafts); add --res 1080 for 1080x1920
#    to draw your own pictures instead of the built-in motifs, write only the scene and keep the built-in player:
node bin/shotflow.mjs style-gallery --new-scene ./my-1c/scene.js        # starter scene file; edit drawBeat()
node bin/shotflow.mjs style-gallery --from-spec examples/story.json --scene ./my-1c/scene.js --styles riso,mid-century-gouache --out ./my-1c   # preview
node bin/shotflow.mjs style-gallery --render --from-spec examples/story.json --scene ./my-1c/scene.js --style riso --out ./my-1c   # export
#    (a hand-written render_mode1c.sh page is only needed for Three.js scenes or rigged characters)

# 5. Scaffold, draft-inspect, and final-render a Mode 1D Blender (bpy) 3D scene
node bin/shotflow.mjs blender init ./my-3d --from-spec examples/story.json --size 9:16 --fps 30 --title "Product Reveal"
node bin/shotflow.mjs blender render ./my-3d --draft
node bin/shotflow.mjs blender render ./my-3d --final --export-glb
```

### Reference Video Analysis (Track C)

```bash
python3 scripts/analyze_ref_video.py "https://www.youtube.com/watch?v=..." --start 0:15 --end 1:00
python3 scripts/analyze_ref_video.py /path/to/reference.mp4 --max-frames 30
```

### Pure FFmpeg Slideshow / Ken Burns Render (Mode 1A)

```bash
# ./my_video_project holds p01.png, p02.png, ... and one narration text per image: a01.txt, a02.txt, ...
node bin/shotflow.mjs narrate ./my_video_project   # a01.mp3 ... (default neural voice; --offline for the local piper voice) + subtitles.srt timed to the cuts
SHOTFLOW_BRAND_TERMS="YourBrand" ./scripts/render_ffmpeg.sh ./my_video_project 9:16 5
#    burned-in subtitles are 5% of the frame's short side (54 px on 1080); to change them on macOS:
#    SHOTFLOW_SUB_FONT_SIZE=44 SHOTFLOW_SUB_FONT="PingFangTC-Semibold" ./scripts/render_ffmpeg.sh ./my_video_project 9:16 5
#   each image stays for its clip's length + 0.5 s; the last argument (5) is the length of an image without a clip
#   optional: bgm.mp3 / bgm.wav in the folder is mixed under the voice
```

## Mode 1B project files

`shotflow init` writes two files; edit them and run `shotflow render`.

**`video.json`** (one object): `title`, `look` (`midnight` | `studio` | `editorial` | `blueprint`), `size` (`16:9` | `9:16` | `4:5` | `1:1`), `fps` (default 30), `voice` (see **Narration Voice Policy**), `pace` (default 1.0; lower is slower), `captions` (`"subtle"` | `"bold"` | `"large"`; omit for none), `bgm` (path to a music file; otherwise `assets/bgm.*` is used), `bgmVolume` (default 0.16), `googleFonts`.

**`scenes.json`** (a list of scenes, shown in order). Every scene:

| Key | Meaning |
|---|---|
| `id` | Unique name (letters, digits, `_`, `-`); defaults to `scene_NN`. |
| `layout` | `hero`, `feature`, `code`, `bento` or `cta` (below). |
| `headline` | The scene's title (all layouts). |
| `narration` | What the voice says. Its spoken length sets the scene's length. |
| `durationSec` | Length in seconds **only when the scene has no narration** (or with `--no-tts`); ignored otherwise. |
| `sfx` | `pop`, `chime` or `whoosh`, played at the cut into the scene. |
| `hud` | Small read-out in the top corner; leave it out unless it helps. `scene-counter` prints the scene's place ("2 / 5") and suits any subject. The other four print production read-outs and belong only in a video about how videos are made: `frame-counter` ("FRAME 0123 / 0400"), `stitch-line` ("42 stitches"), `tape-measure` ("1.2s / 4.0s"), `beat-pulse` ("LIVE BEAT"). |
| `transition` | Wipe at the end of the scene: `diagonal`, `iris`, or any other value for a left-to-right wipe. Without it the cut is hard. |
| `visualGag` | `diagonal-tilt` tilts the stage; other values are reserved. |
| `icon` | A [Lucide](https://lucide.dev/icons) icon name above the headline (`hero`, `cta`). |
| `formula` | LaTeX, drawn with KaTeX under the headline (`hero`, `feature`). |
| `sketch` | `true` adds hand-drawn Rough.js accents. |

Per layout:

| Layout | Extra keys |
|---|---|
| `hero` | `badge` (small label above the headline), `subheadline`. |
| `feature` | `bullets`: list of strings or `{ "text", "icon", "triggerWord" }`; `imagePath`: a picture beside the bullets (relative to the project folder; visible from the scene's first frame). |
| `code` | `windowTitle`; `codeLines`: list of `{ "text", "triggerWord" }` (leading spaces are kept). |
| `bento` | `cards`: list of `{ "title", "body", "icon", "triggerWord" }` (up to six fit). |
| `cta` | `subheadline`, `ctaPill` (the button text). |

`triggerWord` is a word **that the scene's narration says**: the item appears when the voice reaches it. Without one, items appear in order, spread over the scene. A render prints `[warn]` for a key it does not know, a sound effect that does not exist, a missing picture, and a trigger word the narration never says; fix those before delivering.

## Network use

Rendering is local (headless Chrome + FFmpeg on your machine), but these parts talk to the network:

| Part | What leaves the machine | How to avoid it |
|---|---|---|
| `edge-tts` narration (the default voice for every language) | The narration text is sent to Microsoft's online speech service (an unofficial endpoint; check its terms before commercial use). The render prints a `Note:` saying so. | `--offline` (the piper high voice speaks on this machine; English only), a piper voice name such as `--voice en_US-lessac-high`, or `--no-tts` |
| `scripts/setup.sh`, `shotflow voices install <name>` | Download the piper voice model (about 110 MB) from Hugging Face. | Put `<name>.onnx` and `<name>.onnx.json` into `~/.shotflow-cache/piper` yourself |
| Google Fonts (`"googleFonts"` in `video.json`) | Chrome fetches the font stylesheet and files from `fonts.googleapis.com` while frames render. | `--offline`, or put `.woff2`/`.ttf` files in `~/.shotflow-cache/fonts` |
| `shotflow capture <url>` / `shotflow record <url>` | Loads the page you name in headless Chrome. | Only run them on pages you intend to load |
| Track C with a URL (`scripts/analyze_ref_video.py`) | Downloads the video and captions with `yt-dlp`; you are responsible for the source's terms. | Pass a local file instead |
| `scripts/setup.sh`, `npm install` | Download packages (Homebrew, PyPI, npm, Playwright's ffmpeg). | Install the dependencies yourself |

**Narration voice.** Every local mode speaks with the `edge-tts` neural voice of the narration's language (English `en-US-AndrewNeural`, Chinese `zh-TW-HsiaoChenNeural`; online) unless you name another one with `--voice` or `"voice"` in `video.json`. The piper "high" voice (`en_US-lessac-high`) is the local voice: it speaks with `--offline`, when you name it (`shotflow voices` lists piper voices, `shotflow voices install <name>` adds one), and as the fallback when `edge-tts` cannot be reached; it sounds duller than the neural voice (no content above 8 kHz). `shotflow tts "<text>" --out line.mp3` speaks a single file with the same rules. If the wanted engine is missing, the render prints a `Note:` and uses the next one (edge-tts, then piper, then macOS `say`).

`shotflow render <dir> --offline` drops web fonts and never starts the online TTS engine (`style-gallery --render` and `blender init` accept `--offline` for narration too); `out/render.json` records `"offline": true` and which voice spoke each scene.

## Sample Usage

> Looking for Traditional Chinese prompt templates? See [README.zh-TW.md](README.zh-TW.md).

**Track B + C — Repo + Reference Video to Apple WWDC-Style Keynote (Mode 1B):**

```text
Read my repo at ./my-app and analyze this reference video (https://youtu.be/example, 0:00 to 0:45) for pacing and motion style.
Use shotflow (Mode 1B) to generate an Apple WWDC-style 16:9 product launch video in English and run QC before delivering final.mp4.
```

**Track A — Hybrid WebGL 2.5D Cinematic Short (Mode 1C — HD Plates + Three.js Puppet Rig):**

```text
Use shotflow (Mode 1C, Hybrid WebGL 2.5D) to create a 5-beat 9:16 animated short "Night Market Braised Pork Rice":
- Protagonist: Haru, a red Shiba Inu wearing a sage-green cotton bandana (consistent across all shots)
- Visual Style: Japanese hand-drawn watercolor animated film, soft pencil outlines, warm low-saturation palette (no text inside generated plates)
- Pipeline: Generate 10 HD plates (01A/01B–05A/05B), pixel-accurate Vision FG/BG segmentation, Three.js 2.5D depth + head-isolated paw waving, and UnrealBloomPass
- Voiceover: English
- Workflow: Deliver the interactive index.html preview and motion strips first; wait for my confirmation before running render_mode1c.sh to export out/final.mp4.
```

**Track A — 2.5D Layered Parallax from Static Plates (`shotflow layers` + `shotflow parallax`):**

```bash
# Split any image(s) into RGBA foreground + inpainted background layers with automatic QC
node bin/shotflow.mjs layers ./plates --out ./my-parallax --size 9:16 --camera dolly-in --particles dust --fps 60
node bin/shotflow.mjs parallax ./my-parallax
#    writes ./my-parallax/out/parallax.mp4; add --audio bgm.wav for a music bed. Without it the clip is silent:
#    QC it with: node bin/shotflow.mjs check ./my-parallax/out/parallax.mp4 --silent-ok
```

**Track B — Live Website / SaaS Launch Video (Mode 1B `capture` + `render`):**

```text
Use shotflow (Mode 1B) to inspect my repo at ./my-saas and capture screenshots/palette from https://myapp.example.com.
Create a 6-beat 16:9 Studio-look launch video in English with animated code/UI callouts, English narration, lofi BGM ducking, and run `shotflow check` before delivering final.mp4.
```

**Track A — Procedural 3D Explainer Video (Mode 1C):**

```text
Use shotflow (Mode 1C) to build a 5-beat 9:16 3D blueprint explainer video in English using Three.js, spring physics, audio-first narration sync, and -14 LUFS QC.
```

**Track A — Creative Idea with Local Pure FFmpeg (Mode 1A):**

```text
Use shotflow to create a 5-segment bedtime fable video about a lantern-carrying owl.
- Aspect Ratio: 9:16
- Visual Style: Warm storybook watercolor illustration
- Generation Mode: 1A (Local Pure FFmpeg)
- Language: English
```

**Track A — 2D Hand-Drawn Risograph / Watercolor Social Post (Mode 1C Pure Canvas, 4:5):**

```text
Use shotflow (Mode 1C, 2D Canvas) to create a 4-beat 4:5 Instagram explainer "Why Pour-Over Coffee Tastes Sweeter at 92°C":
- Visual Style: pencil-watercolour with interactive style switcher (riso, ink-line-wash, folk-tale-storybook)
- Craft: >= 12 composed elements per beat, progressive pencil-to-wash reveal, and 9:16/4:5 safe-zone overlay
- Language: English
```

**Track C — Remix Reference Video Pacing for a New Topic (Mode 1B / 1C):**

```text
Analyze this 30-second product reel (https://www.youtube.com/watch?v=example, 0:00 to 0:30) using shotflow Track C.
Extract its hook cadence and cut timing, then apply that pacing to a brand-new 9:16 vertical launch short for my mechanical keyboard project at ./keycraft (Mode 1B, midnight look, English).
```

**Track A — Google Flow Gemini Agent Batch (Mode 5):**

```text
Use shotflow to plan a 9-segment healing brand animation about a Shiba Inu strolling through a quiet Japanese town.
- Aspect Ratio: 9:16
- Visual Style: Japanese hand-painted watercolor anime, soft pencil lines, warm low-saturation colors
- Generation Mode: 5 (Google Flow Gemini Agent Batch)
- Language: English
```

## Repository Structure

```text
shotflow/
├── package.json
├── README.md                    # Default English documentation
├── README.zh-TW.md              # Traditional Chinese documentation (繁體中文)
├── SKILL.md
├── bin/
│   └── shotflow.mjs             # Native CLI (run `node bin/shotflow.mjs --help` for all commands)
├── engine/
│   ├── presets.mjs              # Formats (product-launch, narrated-explainer, vertical-short), looks & safe zones
│   ├── project.mjs              # video.json / scenes.json loading and validation, fps parsing
│   ├── encode.mjs               # Shared H.264 delivery profile (limited-range BT.709, 2 s GOP, faststart)
│   ├── audio.mjs                # Single audio master, BGM discovery + sidechain ducking, two-pass loudness
│   ├── tts.mjs                  # narration: edge-tts neural voice by default (online), piper high voice offline and as the fallback, macOS say last; captions + SRT builder
│   ├── capture.mjs              # Playwright website screenshot & brand palette extractor
│   ├── renderer.mjs             # Headless Chromium frame renderer + DOM overflow check + FFmpeg muxing
│   ├── layers.mjs               # Generalized 2.5D RGBA layer splitting, directional inpainting, QC & 60fps parallax renderer
│   ├── blender.mjs              # Mode 1D headless Blender (bpy) scaffolder, Eevee/Cycles GPU-CPU fallback renderer & GLB export
│   ├── check.mjs                # Automated QC (black/freeze frames, VFR, A/V length, loudness + true peak, format, contact sheet)
│   ├── doctor.mjs               # Environment checks behind `shotflow doctor`
│   ├── preview.mjs              # Look previews, storyboard, Mode 1C style gallery + video export
│   ├── music.mjs / beats.mjs    # Procedural music + SFX synthesis, audio beat detection
│   ├── record.mjs / variation.mjs / backends.mjs / photo_recreate.mjs   # Site recording, catalog variations, Remotion/HyperFrames export, photo recreate
│   └── styles/
│       ├── index.mjs            # 35 procedural 2D Canvas style recipes
│       └── scene3d.mjs          # 10 curated 3D-native Three.js style profiles (STYLES_3D)
├── scripts/
│   ├── setup.sh                 # Cross-platform dependency checker & installer (piper + voice, edge-tts)
│   ├── segment_plates.swift     # Generic macOS Vision foreground instance segmentation (--split-instances)
│   ├── analyze_ref_video.py     # Track C reference video frame + caption analyzer
│   ├── render_ffmpeg.sh         # Mode 1A Ken Burns renderer (zoom/pan rotation, hard cuts or SHOTFLOW_TRANSITION=dissolve, one audio master)
│   ├── render_kenburns.swift    # macOS CoreGraphics zoom/pan frame generator used by render_ffmpeg.sh
│   ├── lint.mjs                 # Dependency-free lint (npm run lint)
│   └── render_subtitles.swift   # macOS CoreGraphics proportional subtitle & brand-highlight renderer
└── test/                        # node --test suites: unit tests plus short real renders checked with ffprobe/FFmpeg
    └── *.test.mjs               # npm test (render tests skip themselves when Chrome is unavailable)
```
