---
name: shotflow
description: Generate customizable AI short-video scripts, structured high-detail storyboard prompts, character turnaround sheets (or brand design anchors), asset naming specs, standalone local MP4 rendering pipelines (pure FFmpeg, native ShotFlow HTML/CSS/SVG motion graphics, and single-file deterministic HTML5 Canvas/SVG/Three.js procedural animations with 3-stage check-in gates, Motion Craft rules, audio-first duration sync, fact verification, and multi-aspect safe-area QC), and Google Flow Gemini Agent batch-generation command packs. Supports creative briefs, full repo/PRD ingestion, and reference video style/pacing analysis. Use when planning or rendering AI short videos, explainers, 3D showcases, or product launch presentations (Reels, Shorts, TikTok, or 16:9 keynotes) with custom segment counts, auto-paced durations, aspect ratios, visual styles, generation modes (1A/1B/1C for local MP4 output; 2–5 for Google Flow), and multi-language dialogue/voiceover integration (defaults to English).
---
# ShotFlow: Local Procedural Render Engine, Storyboard & AI Video Workflow

## Summary

This skill generates a complete, production-ready video workflow from:
- **Track A**: A simple creative idea or brief.
- **Track B**: A real GitHub repository, codebase, product spec, or PRD (e.g., Apple WWDC-style keynote presentations).
- **Track C**: An existing **reference video** (local `.mp4`/`.mov` or YouTube/TikTok/Vimeo/Loom URL) analyzed for editing style, pacing, framing, transitions, and narrative structure—usable standalone or combined with Track A or Track B.

It prioritizes **100% standalone local direct-to-MP4 rendering** (**Mode 1A** via pure FFmpeg + TTS + SRT, **Mode 1B** via the built-in **ShotFlow Native Slide Engine**, and **Mode 1C** via **Single-File Deterministic Canvas / SVG / Three.js Procedural Animation** packaged into a self-contained executable render script with Motion Craft rules, zero-overlap audio-first duration sync, 3 interactive check-in gates, and multi-aspect safe-area QC), alongside **[Google Flow](https://flow.google.com/) / Gemini Agent** cloud video generation (**Modes 2–5**).

## Built-In CLI & Scripts (`https://github.com/lalakiwe/shotflow`)

- `bin/shotflow.mjs`: Standalone Node.js engine CLI:
  - `shotflow init <dir> --format product-launch|narrated-explainer|vertical-short --look midnight|studio|editorial|blueprint --size 16:9|9:16|4:5|1:1 --lang en|zh-TW`
  - `shotflow capture <url> --out <dir>` (captures website hero screenshot, palette, fonts, and headings)
  - `shotflow record <url> --out <dir> [--steps steps.json] [--duration 6]` (records browser walkthrough with animated cursor to MP4)
  - `shotflow render <dir> [--format mp4|gif|mov] [--transparent]` (narration by the piper high voice by default, see **Narration Voice Policy**; + Playwright headless Chromium frame-by-frame rendering + runtime Lucide/Rough.js/KaTeX/SFX assets + DOM overflow check + FFmpeg muxing + BGM ducking → `out/final.mp4`, `out/subtitles.srt`, `out/cover.png`)
  - `shotflow music [--style lofi|house|synthwave|jazz|piano|orchestral|folk|cinematic|ambient|upbeat-pop] [--sfx digital|organico|cinematico|minimo|juguete] [--duration 20] [--seed 1024] [--out bgm.wav]` (pure Node.js procedural music & key-tuned SFX synthesizer)
  - `shotflow beats <audio-file> [--count 8] [--min-gap 1.2] [--out beats.json]` (music beat & loudest-moment detector for beat-mapped cuts)
  - `shotflow vary [--catalog items.json] [--variants 3] [--sensitive] [--seed 2026] [--out variations.json]` (seeded catalog & A/B/C variation planner with WCAG contrast check)
  - `shotflow compare <ref-image> <render-image> [--out compare.png]` (side-by-side reference comparison sheet + `style_tokens.json`)
  - `shotflow layers <image-or-dir> --out <dir> [--from-spec <spec.json>] [--layers 5] [--size 9:16|16:9|4:5|1:1] [--depth low|medium|high] [--camera orbit-lite|dolly-in|dolly-out|pan-left|pan-right|push-pull] [--particles dust|snow|bokeh|embers|fairy_motes|stars|rain|none] [--fps 60] [--mask-dir <dir>] [--split-instances]` (2.5D RGBA foreground extraction + directional background inpainting, OR semantic multi-layer assembly with `--from-spec` white-exterior BFS keying + checkerboard `qa/*_composite.png` & `verify.json` QC → `layers.json`, `index.html`)
  - `shotflow parallax <dir> [--fps 60] [--out-name parallax.mp4] [--audio <bgm.wav|mp3>]` (deterministic 60fps 2.5D parallax MP4 render to `<dir>/out/parallax.mp4` with optical background DOF and cross-dissolve; `--audio` adds a music bed at `-14 LUFS`. Without `--audio` the file carries a silent track, which `shotflow check` reports as an error unless the silence is intended: QC such a clip with `shotflow check <file> --silent-ok`)
    - *2.5D Semantic Layering Rules (Mandatory for True Multi-Plane Parallax)*:
      - **Never fake 5 layers by slicing one flat background into horizontal bands**: Local-only `shotflow layers` without `--from-spec` only has one Vision foreground mask (`L4`), so `L2`/`L3` band slices visually read as 2 layers.
      - For true 3–6 plane parallax, extract **physically distinct semantic objects** (`L1` inpainted far background → `L2..LN` distinct midground/foreground objects, max 3 concurrent `image-generator` calls, fail-fast on 429/503), request true RGBA PNG or pure `#FFFFFF` solid background fallback (never green-screen), then run `shotflow layers --from-spec <spec.json> --out <dir>` to key white exteriors to RGBA and verify painter's order in `qa/*_composite.png` (confirming `Re-Composited` matches `Original` before rendering).
  - `shotflow style-gallery [--out <html-or-dir>] [--style <kit-id>] [--aspect 9:16|4:5|1:1|16:9] [--from-spec <beats.json>] [--title <title>] [--duration 6] [--render] [--voice <tts-voice>] [--music <style>] [--no-tts] [--fps 24]` (generates a self-contained Mode 1C interactive HTML with categorized 2-column 35-style `STYLE_KITS` swatch sidebar, aspect/safe-zone toggles, `shotCaptions` per-shot splitting, CJK non-leading punctuation guard, and data-driven N-beat procedural scenes; with `--render`, runs TTS audio-first sync + procedural BGM + Playwright `?render=1` headless capture to `-14 LUFS` `out/final.mp4`, `out/cover.png`, and `out/sheet.jpg`)
  - `shotflow blender init <dir> [--from-spec <beats.json>] [--size 9:16|16:9|1:1|4:5] [--fps 30] [--title <title>] [--voice <voice>] [--pace 1.0] [--music <style>] [--no-tts] [--offline] [--force]` (Mode 1D scaffolder — works even without Blender installed; running it again rebuilds `timeline.json` and the audio but keeps an edited `scene_builder.py` unless `--force` is passed; produces Audio-First `timeline.json` with exact `startFrame`/`endFrame`, `scene_builder.py` draft Eevee / final Cycles `bpy` template with GPU `METAL`/`CUDA`/`CPU` fallback and `--export-glb`, plus `preview.html`)
  - `shotflow blender render <dir> [--draft|--final] [--stills <sec,sec,...>] [--samples <n>] [--scale <10-100>] [--no-captions] [--export-glb] [--timeout <seconds>]` (Mode 1D headless render; adds narration and music at `-14 LUFS`, burns the captions in and writes `out/subtitles.srt`; writes `out/<mode>.mp4`, `<mode>_cover.png`, `<mode>_sheet.jpg`, `<mode>_triplets.jpg` and `<mode>_qc.json` with `actionableIssues`. `--stills` renders single frames to `out/stills/` instead of the video)
  - `shotflow check <video.mp4> [--json] [--silent-ok] [--contact-sheet <out.jpg>] [--triplets <out.jpg>] [--cuts <t1,t2,...>] [--ai-people] [--ai-disclosed]` (automated QC for black frames, freeze frames, `-14 LUFS` audio loudness, EU AI Act Art. 50 disclosure, transition triplets `[t-0.15s | t+0.05s | t+0.25s]` to catch ghosting/jump cuts, `actionableIssues`, and 4x3 visual contact sheet—works on any MP4 from Modes 1A–5)
  - `shotflow tts "<text>" --out <file.mp3> [--words <times.json>] [--file <text-file>] [--voice <voice>] [--pace 1.0] [--offline]` (speaks one narration file with the **Narration Voice Policy**; use it for every narration clip a script needs, for example Mode 1A `a01.mp3`–`a[N].mp3`. `--words` writes `[{ "text", "startSec", "endSec" }]` for every word, measured from the start of the clip: build subtitle cues from these times, do not estimate them)
  - `shotflow narrate <mode-1a-dir> [--voice <voice>] [--pace 1.0] [--offline] [--force]` (Mode 1A: speaks every `aNN.txt` into `aNN.mp3` + `aNN.words.json`, then writes `subtitles.srt` timed to the cuts `render_ffmpeg.sh` will make) and `shotflow subtitles <mode-1a-dir>` (rebuilds `subtitles.srt` only)
  - `shotflow voices [install <piper-voice>]` (lists installed piper voices and the default; downloads another piper voice)
  - `shotflow doctor` (verifies Node, FFmpeg, piper and its voice, `edge-tts`, `yt-dlp`, and Chrome/Chromium)
- `scripts/setup.sh`: Idempotent dependency checker and installer (`--check`, `--mode 1a`, `--mode 1b`, `--mode 1c`, `--mode ref`, `--mode all`).
- `scripts/analyze_ref_video.py`: Track C reference-video analyzer (auto-scaled frames capped at 100 frames / 2 fps, optional `--start`/`--end`, plus time-synced captions).
- `scripts/render_ffmpeg.sh`: Mode 1A pure-FFmpeg 4x-supersampled Ken Burns + TTS + BGM + SRT renderer (burns compact proportional subtitles via `libass` or macOS CoreGraphics PNG overlay via `scripts/render_subtitles.swift`).

## Input Track Detection (Automatic)

Automatically detect all applicable input tracks—do **not** ask the user to pick a track:
- **Track A — Idea / Creative Brief**: Proceed directly to Parameter Check & Step 1.
- **Track B — Repo / Product Spec / PRD**: Run **Step 0A (Repo/PRD Ingestion & Product Brief)** before scripting.
- **Track C — Reference Video (URL or Local File)**: Run **Step 0B (Reference Video Analysis & Style DNA Extraction)** before scripting. *(Track B and Track C can run together.)*

## Parameter Check & Defaults

Before generating the full output, verify whether the user has provided:

1. **Segment Count**: Required. Ask if not specified *(for Track B keynotes, suggest `6`–`8` beats; for Mode 5 grids, `9` pairs with 3x3; if Track C reference video has a clear beat count, propose matching it)*.
2. **Duration per Segment**: **Do NOT ask.** Automatically allocate durations per segment based on narrative pacing (or matched to Track C reference cadence). In **Modes 1A–1C**, always enforce **Zero-Overlap Audio-First Duration Sync**: generate all TTS segments first, measure each clip's exact duration via `ffprobe`, and let the measured length set each segment so segment `i+1` never starts before segment `i` ends—never hardcode fixed `adelay` intervals. **The built-in renderers do this themselves, with fixed padding you cannot change from the command line**: `render_ffmpeg.sh` (Mode 1A) makes each segment its clip length + `0.5s` with the voice on the segment's first frame; `shotflow render` (Mode 1B) makes each scene its speech + `0.45s` with the voice on the first frame; `style-gallery --render` (Mode 1C) and `blender init` (Mode 1D) start the voice `0.2s` into the beat and leave about `0.9s` after it. Only a hand-written Mode 1C render script places clips itself: there, use a `0.25s` lead-in + `0.75s` inter-beat pause and write those exact `[start, end]` timestamps into `index.html` and FFmpeg `adelay`. In **Modes 2–5 (Google Flow)**, always use **whole-second integer durations** (e.g., `5s`, `6s`, `8s`—never decimals like `5.5s`, as Flow/Omni models require integer seconds).
3. **Aspect Ratio**: Required (`9:16`, `16:9`, `4:5`, `1:1`—suggest `16:9` for WWDC/keynote videos or match Track C; Mode 1C supports multi-aspect export from a single codebase). Ask if not specified.
4. **Visual Style**: Required—*unless a Track C reference video or local style reference image already defines the target visual style*.
5. **Generation Mode (`1A`, `1B`, `1C`, `2`, `3`, `4`, or `5`)**: Ask if not specified:
   - `Mode 1A`: **Local Pure FFmpeg** *(No Google Flow — still keyframes + Ken Burns + audio-first local TTS + SRT → `final.mp4`)*
   - `Mode 1B`: **ShotFlow Native Motion-Graphics Engine** *(No Google Flow — `shotflow init / capture / record / render / check` with narration-timed reveals, HTML5/CSS/SVG layouts, runtime Lucide/Rough.js/KaTeX assets, DOM overflow check, and FFmpeg → `final.mp4` / `final.gif` / transparent `final.mov`; **Recommended default for Track B Repo/PRD & WWDC-style product videos**)*
   - `Mode 1C`: **Single-File Procedural Code Video (Canvas / SVG / Three.js)** *(No Google Flow — delivered as a **single self-contained executable `.sh` render script with the complete `index.html` encapsulated inside via heredoc**, driven by deterministic `renderAtTime(t)` + Seeded RNG, `ffprobe`-measured zero-overlap audio-first timeline patching, Motion Craft rules, progressive stroke/wash reveal, optional 2D lip-sync character rig, key-tuned Web Audio SFX with `OfflineAudioContext` WAV export, 3 interactive check-in gates, fact verification, and multi-aspect safe-area QC; **Recommended for animated explainers, 3D geometric showcases, physics/audio-reactive simulations, and zero-external-asset viral motion graphics**)*
   - `Mode 1D`: **Blender Headless / MCP 3D Cinema (`bpy`)** *(No Google Flow — `shotflow blender init` scaffolds Audio-First `timeline.json` with exact frame indices + `scene_builder.py` + `preview.html`; `shotflow blender render --draft` renders fast 50% 12fps Eevee drafts with `*_qc.json` and transition triplets, and `--final` renders 100% Cycles with Denoise and `-14 LUFS` muxing + optional `.glb` export; **Recommended when Blender is installed for cinema-grade 3D lighting, physics, and reusable `.blend`/`.glb` character/scene assets**)*
   - `Mode 2`: Text-to-Video (Direct Google Flow prompts)
   - `Mode 3`: First Frame Image + Video Prompt (Google Flow)
   - `Mode 4`: First & Last Frame Images + Video Prompt *(Recommended for transition control in Google Flow)*
   - `Mode 5`: Google Flow Gemini Agent Batch Workflow *(Recommended for fast multi-shot batching via storyboard grid)*
6. **Language**: If the user names a language, use it for prompts, on-screen copy, and dialogue/voiceover. If they do not, **use the language the request is written in** (a request written in Traditional Chinese gets Traditional Chinese copy and Taiwanese Mandarin narration; a request in Japanese gets Japanese). Use English only when the request is in English or its language cannot be told. Ask only when the request mixes languages and the choice is unclear.
7. **Target Model(s) (Ask & Recommend)**: **Always ask** the user to confirm which model(s) they want to use, and proactively recommend the best fit for their chosen mode:
   - *Mode 1A (Local Pure FFmpeg)*: Recommend **Imagen 4 / Nano Banana** (or Flux/Midjourney) for still keyframes + the **piper high voice** for narration (see **Narration Voice Policy**).
   - *Mode 1B & Mode 1C (Local Code / Native Engine)*: No video diffusion model needed (renders natively via Playwright + FFmpeg); narration uses the **piper high voice** without asking (see **Narration Voice Policy**), plus `OfflineAudioContext` Web Audio SFX + optional BGM track.
   - *Modes 2–5 (Google Flow)*: Recommend **Veo 3.1** (*Fast* for pilot testing / lower credit spend; *Quality* for final shots; supports native dialogue & Frames-to-Video) + **Imagen 4 / Nano Banana** for turnaround/keyframe/grid images (also adapt if the user picks another model like Kling, Seedance, Sora, or Runway).

> If any required parameter (Segment Count, Aspect Ratio, Style, Mode, Language, or Target Model) is missing, ask concisely in a single bulleted message—including your recommended model(s)—before generating. Once confirmed (or if the user asks to proceed with defaults), execute the workflow below. *(Note: Modes 1A and 2–5 deliver in a single complete response. For **both Mode 1B and Mode 1C**, always generate and present the **interactive HTML preview first**, wait for explicit user confirmation, and **only then** render `final.mp4` unless the user explicitly asks to render immediately.)*

## Narration Voice Policy (All Local Modes: 1A, 1B, 1C, 1D)

1. **Always narrate with the piper "high" voice.** It is the default of `shotflow render`, `shotflow style-gallery --render`, `shotflow blender init` and `shotflow tts` (English: `en_US-lessac-high`, offline, installed by `./scripts/setup.sh`). Do not ask the user which TTS engine to use, and do not change `"voice"` in `video.json` (`shotflow init` writes the default there) or pass `--voice` unless the user asked for a particular voice.
2. **Fall back to `edge-tts` only when the user wants a voice piper does not have**: a named edge-tts voice (for example `--voice en-US-AvaNeural`), or narration in a language without a piper high voice (Chinese, Japanese, Korean; ShotFlow picks edge-tts for those by itself). Tell the user that edge-tts sends the narration text to an online service. Another piper voice (`shotflow voices`, `shotflow voices install <name>`) stays on piper.
3. **Never call `edge-tts`, `piper` or `say` directly, and never write your own TTS wrapper.** Every narration clip comes from `shotflow render` or from `node bin/shotflow.mjs tts "<text>" --out <file.mp3>`, which apply this policy, retry, and fall back (piper → edge-tts → macOS `say`) with a printed `Note:` when the first choice was unavailable. If a `Note:` says piper or its voice is missing, run `./scripts/setup.sh --mode <mode>` (or `shotflow voices install en_US-lessac-high`) and synthesize again rather than delivering the fallback voice.
4. The render log and `render.json` say how each scene was timed (`cue timing: word | sentence | pauses`). edge-tts returns a time for every word (`word`). With piper, ShotFlow places each sentence (and each comma clause, when it can) on the pauses it finds in the recording and spreads the words in between; end sentences with a full stop and keep one idea per sentence so captions and reveals stay close to the voice.

## Mode 1B Project Reference (`video.json` and `scenes.json`)

**`video.json`** (one object): `title`, `look` (`midnight` | `studio` | `editorial` | `blueprint`), `size` (`16:9` | `9:16` | `4:5` | `1:1`), `fps` (default 30), `voice` (see **Narration Voice Policy**), `pace` (default 1.0; lower is slower), `captions` (`"bold"` | `"subtle"`; omit for none), `bgm` (path to a music file; otherwise `assets/bgm.*` is used), `bgmVolume` (default 0.16), `googleFonts`.

**`scenes.json`** (a list of scenes, shown in order). Every scene:

| Key | Meaning |
|---|---|
| `id` | Unique name (letters, digits, `_`, `-`); defaults to `scene_NN`. |
| `layout` | `hero`, `feature`, `code`, `bento` or `cta` (below). |
| `headline` | The scene's title (all layouts). |
| `narration` | What the voice says. Its spoken length sets the scene's length. |
| `durationSec` | Length in seconds **only when the scene has no narration** (or with `--no-tts`); ignored otherwise. |
| `sfx` | `pop`, `chime` or `whoosh`, played at the cut into the scene. |
| `hud` | Small progress read-out in the corner: `frame-counter`, `stitch-line`, `tape-measure` or `beat-pulse`. |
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

## Model-Agnostic Capability Routing (Works with Any LLM / Agent)

Never hardcode instructions to a single AI vendor or model. Route automatically based on available **environment**, **multimodal perception**, and **execution loop**:
- **Environment Routing**: Check `shotflow doctor`. If `blender` is installed → **Mode 1D (`shotflow blender`)** is available for cinema-grade 3D & reusable `.glb` assets. If not → automatically use **Modes 1A / 1B / 1C**.
- **Multimodal Review Routing**:
  - *Native audio+video models* (e.g., Gemini 4, GPT-6.3 Astra): Inspect `draft.mp4` (and Track C reference videos) directly for motion smoothness, ghosting, pacing, and audio-visual sync.
  - *Image-only models*: Automatically fall back to `shotflow check --contact-sheet sheet.jpg --triplets triplets.jpg --cuts <t1,t2,...>` (`[t-0.15s | t+0.05s | t+0.25s]` triplets catch crossfade ghosting and jump cuts) plus `scripts/analyze_ref_video.py` for Track C.
- **Execution Loop Routing**:
  - *Autonomous long-running modes* (e.g., Persistent Mode, `/goal`): Run a bounded **Draft → QC (`*_qc.json` `actionableIssues`) → Fix** loop (max **3 rounds** before escalating) and only trigger `--final` once all errors are cleared.
  - *Interactive chat*: Always follow the **Preview-First gate** (deliver `index.html` / `preview.html` / `draft.mp4`, wait for explicit user approval, then render final).
- **Mandatory Caption & Compositing Craft Rules (All Modes)**:
  - **Shot-Level Split Captions (`shotCaptions`)**: Never keep one multi-sentence paragraph pinned across two or more distinct shots; split each beat into per-shot lines matching what is visibly on screen, and enforce CJK non-leading punctuation guards (`。，！？、`).
  - **Offscreen Double-Buffered Crossfade**: Multi-layer 2.5D renderers must flatten `prev` and `curr` shots onto separate offscreen canvases (`offA` / `offB`) before crossfading—never alpha-blend raw multi-layer stacks directly on top of each other (prevents ghosting halos).

## Pre-Flight Environment Setup & Staging (Modes 1A, 1B, 1C & Track C)

Whenever **Mode 1A**, **Mode 1B**, **Mode 1C**, or **Track C** requires local execution:
1. **Stage in a Connected User Folder**: Always create project folders and scripts inside a user-accessible connected folder (e.g., `~/Development/shotflow/<project>`), never only in an internal agent scratch directory, and always share clickable `file://` links to scripts and outputs (`final.mp4`, `sheet.jpg`).
2. **Pre-Flight Check**: Run `./scripts/setup.sh --check --mode <1a|1b|1c|ref>` (or `node bin/shotflow.mjs doctor`) first and confirm the `piper` line is `[OK]` with its voice. If it is not, run `./scripts/setup.sh --mode <1a|1b|1c>` (installs piper, downloads the `en_US-lessac-high` voice, and upgrades `edge-tts` so outdated WebSocket tokens do not trigger `NoAudioReceived` when a voice piper lacks is requested).
3. **Sandbox Fallback for Homebrew**: If `./scripts/setup.sh` cannot write to `/opt/homebrew` from a sandboxed agent shell, immediately give the user the exact 1-line Terminal command (`cd <repo_path> && ./scripts/setup.sh --mode <1a|1b|1c|ref>`) so they can run it in their own Terminal.
4. **Venv Isolation & One TTS Entry Point**: piper and `edge-tts` live in `~/.shotflow-venv`. In generated scripts, synthesize every narration clip with `node "$SHOTFLOW_CLI" tts "<text>" --out <file.mp3>` (see **Narration Voice Policy**); it already retries and falls back, so local rendering never aborts.
5. **Dynamic CLI & `NODE_PATH` Resolution**: Never assume `shotflow` is on global `PATH` or `playwright` is installed in the current working directory. In every generated render script:
   - Auto-locate `bin/shotflow.mjs` (`SHOTFLOW_CLI=$(find "$HOME" -maxdepth 4 -path "*/shotflow/bin/shotflow.mjs" 2>/dev/null | head -n1 || true)`) and its sibling `node_modules`.
   - Export `NODE_PATH="$(pwd)/node_modules:${SHOTFLOW_REPO:+$SHOTFLOW_REPO/node_modules:}$(npm root -g):${NODE_PATH:-}"`.
   - If `node -e 'require("playwright")'` still fails in a standalone folder, automatically run `npm install --no-save playwright && npx playwright install chromium`.
6. **Inline Image Staging (Mode 1A)**: When generating keyframe images inline in chat, explicitly tell the user they are displayed inline (not auto-saved to disk) and instruct them to download into `<project_dir>` (or `~/Desktop` / `~/Downloads`). On follow-up, automatically scan `~/Desktop` and `~/Downloads` for `p01.*`–`p[N].*` (`.png`, `.jpg`, `.jpeg`, `.webp`), copy them into `<project_dir>`, render `final.mp4`, and run `shotflow check`.

## Steps

### Step 0A. Repo / Spec / PRD Ingestion *(Track B Only)*

1. **Inspect Primary Sources**: Read the provided repo (`README.md`, main entrypoints, architecture/feature modules, CLI/UI code, docs, or screenshots) or PRD/spec document thoroughly. If a live product URL is provided, optionally run `node bin/shotflow.mjs capture <url> --out <dir>/assets` (or `record`) to grab real screenshots, recordings, palette, and typography.
2. **Extract Grounded Product Brief** *(strictly zero hallucination—every feature name, CLI command, API, metric, and UI label must come verbatim from the source; mark any missing/unverified spec or pricing detail as `[PENDING]` for user confirmation)*: Problem Hook, Hero Reveal Line, Top 3–5 Verified Features, Concrete Proof / Demo Beats, and Closing CTA.
3. **Keynote Narrative Arc (e.g., Apple WWDC Style)**: *Cold Open (Problem) → Hero Product Reveal → 3–4 Crisp Feature / Code / UI Beats → Summary Bento Grid → Clean Closing CTA*.

### Step 0B. Reference Video Analysis & Style DNA Extraction *(Track C Only)*

1. Run `python3 scripts/analyze_ref_video.py "<url-or-local-path>"` (pass `--start`/`--end` for a focus window; hard cap 100 frames / 2 fps).
2. Inspect the extracted frames alongside the time-synced transcript to extract **Style & Pacing DNA** (hook structure, shot cadence, framing/camera motion, palette, typography, audio energy).
3. Delete the printed temp `Work dir:` after extracting Style DNA, then apply the style/pacing to Step 1 and Step 2 without copying copyrighted content.

### 1. Script, Unified Visual Bible & Anchor Foundation

- **Storyboard Script & Pacing Check**: Exact timestamps, **one primary action/concept per shot**, and **speech pacing guardrail** (~2.5–3 words/sec English; ~3.5–4.5 chars/sec Mandarin; 0.5–1s buffer). For viral/social shorts, enforce a **0–2s high-impact visual hook**, 3 clear mid-video visual pivots, and a crisp branded freeze-frame ending.
- **Self-Referential Visual Thread ("One-Take" Continuity Motif)**: Design one unifying visual thread that persists or morphs across cuts (e.g., a live measuring ruler, progress HUD ticker, morphing geometric core, or continuous camera dolly) so segments feel cohesive rather than like isolated slides.
- **Fact Verification & `[PENDING]` Guardrail**: Whenever on-screen copy, charts, or narration cite statistics, historical dates, scientific facts, or product benchmarks, verify them via web search (or primary source repo/PRD) first and log sources in the Beat Table. Tag any unverified product claim or price as `[PENDING]`—never guess numbers.
- **Character Turnaround OR Brand & Design System Anchor**:
  - *Recurring characters (Track A)*: Front/back/side turnaround prompts (100–200+ words each) + **Fixed Appearance Anchor**.
  - *Product / repo / PRD presentations (Track B)*: **Brand & Design System Anchor** (palette, look preset `midnight`/`studio`/`editorial`/`blueprint`, typography, terminal/UI style).
- **Unified Visual Spec**: Compact control block for `video.json` (Mode 1B), `STYLE` tokens (Mode 1C), or Google Flow Agent Instructions (Modes 2–5).
- **Voice & Tone Synchronization (Required for All Modes)**: The voice is fixed by the **Narration Voice Policy** (piper high voice; another voice only when the user asks). Match the mood with the **pace** and the writing, never by swapping the voice—do not leave a brisk default read on a soft or emotional visual style:
  - *Warm / Healing / Watercolor / Lifestyle*: unhurried pace (`"pace": 0.88`–`0.92` in `video.json`, or `shotflow tts --pace 0.9`), short sentences, room between them.
  - *Keynote / Product / Technical*: steady pace (`1.0`–`1.04`).
  - *High-Energy / Hook-Driven Short*: brisk pace (`1.06`–`1.1`), punchy sentences.
  - Pace is the only delivery control (`shotflow tts` and `shotflow render` have no rate or pitch options). For narration that falls back to edge-tts (Chinese, Japanese, Korean), ShotFlow picks the voice (`zh-TW-HsiaoChenNeural`, `ja-JP-NanamiNeural`, `ko-KR-SunHiNeural`) and applies the same pace.

### 2. Storyboard, Prompts & Local Render Pipeline

Always prefix each prompt or file block with its exact designated filename.

- **Structured Long-Form Prompt Standard (100 to 200+ words)** *(Mode 1A and Modes 2–5 image/video prompts)*: `[Subject & Action]`, `[Shot & Camera Movement]`, `[Environment & Lighting]`, `[Style & Texture]` (**no on-screen text, titles, or subtitles**), and `[Dialogue / Voiceover & Delivery]` *(Modes 2–5 video prompts only)*.
- **Mode 1A (Local Pure FFmpeg — Audio-First Sync)**:
  1. Generate `p01.png`–`p[N].png` still keyframe prompts (prefer **>= 2 alternating A/B keyframes per beat** so Ken Burns cuts stay dynamic) + one narration text per keyframe (`a01.txt` … `a[N].txt`; `shotflow narrate` speaks them, add `--pace 0.9` for a slower read and `--voice` only when the user asked for a voice).
  2. Segment lengths are set by `render_ffmpeg.sh`, not by you: each `pNN` image is paired with the `aNN` clip of the same number and stays on screen for that clip's length + `0.5s` (rounded to two decimals, then to whole frames), with the voice starting on the segment's first frame; an image without a clip gets the default seconds given as the third argument. One beat can only have two keyframes if its narration is split into two clips. Write each keyframe's narration into `aNN.txt` and run `node "$SHOTFLOW_CLI" narrate <project_dir>`: it speaks every text into `aNN.mp3` (with `aNN.words.json`, every word's time) and writes `subtitles.srt`.
  3. `subtitles.srt` comes from `shotflow narrate` (or `shotflow subtitles <project_dir>` after replacing a clip): its cues are timed from the word times and offset by each segment's start, so do not write or estimate them by hand; edit the `aNN.txt` text and run `narrate` again instead. Keep important picture content out of the subtitle band (the pill sits about 21% above the bottom edge on portrait video) and inside the middle 75% of the width, because pan moves crop the sides. Set `SHOTFLOW_BRAND_TERMS="BrandName"` so brand names are highlighted, then render via `./scripts/render_ffmpeg.sh <project_dir> <aspect_ratio>`. The script already brings the mix to `-14 LUFS`; do not normalize again.
- **Mode 1B (ShotFlow Native Slide Engine)**:
  1. Initialize project: `node bin/shotflow.mjs init <dir> --format <product-launch|narrated-explainer|vertical-short> --look <midnight|studio|editorial|blueprint> --size <16:9|9:16|4:5|1:1> --lang <en|zh-TW>`.
  2. Populate `video.json` and `scenes.json` (every key the engine reads is listed in **Mode 1B Project Reference** below; do not read the engine source to find them). Put a `triggerWord` on each bullet/code line/card so elements appear when the voice reaches that word.
  3. **Interactive HTML Preview-First Gate**: Before rendering MP4, generate interactive HTML previews (`node bin/shotflow.mjs preview-look <dir>` and `node bin/shotflow.mjs storyboard <dir>`), share clickable `file://` links for user review, and **wait for explicit user confirmation before rendering `final.mp4`** (unless the user explicitly requested direct MP4 output).
  4. Render (after confirmation): `node bin/shotflow.mjs render <dir>` (or `--format gif` / `--format mov --transparent`) → outputs `out/final.mp4`, `out/subtitles.srt`, `out/cover.png` (and flags any DOM layout overflow warnings).
  4. **Mandatory QC Loop**: Run `node bin/shotflow.mjs check <dir>/out/final.mp4 --json --contact-sheet <dir>/out/sheet.jpg`, inspect any flagged black/freeze/loudness/overflow issues, fix `scenes.json`, and re-render until `passed: true`.
- **Mode 1C (Single-File Procedural Code Video — Canvas / SVG / Three.js + React 18 Player)**:
  1. **Select Code-Video Archetype & Style Kit**:
     - *Motion Graphics / Brand Intro*: HTML5 Canvas 2D + SVG vector paths + spring physics easing.
     - *Visual Explainer / Data Story*: Procedural charts, kinetic typography, progressive stroke/wash reveal, and diagram morphs.
     - *3D Scene / Product Showcase*: Self-contained **Three.js / WebGL** scene (procedural geometry, lighting, `BackSide` ink outlines, procedural bump/surface textures, and smooth camera paths—zero external `.glb`/texture URLs). Use the **10 curated 3D-native styles** in `engine/styles/scene3d.mjs` (`STYLES_3D`: `storybook-3d`, `clay-stopmotion`, `low-poly-3d`, `cyanotype-blueprint`, `sumi-e-ink`, `woodcut-3d`, `riso-3d`, `voxel-pixel`, `paper-craft`, `isometric-3d`) rather than 2D-only stroke kits.
     - *Hybrid WebGL 2.5D Plate Animation (HD Plates + Three.js Puppet Rig)*: When animating HD story plates in WebGL, separate the character (`fgMesh`) from a directionally inpainted rigid background (`bgMesh`) using **pixel-accurate silhouettes** (e.g., macOS `Vision` `VNGenerateForegroundInstanceMaskRequest` intersected with per-shot ROI masks + edge defringing + 2 px dilated background inpainting—never coarse ellipses that trap background pixels onto the character). Render `fgMesh` with `depthTest: false`, `depthWrite: false`, `renderOrder: 2`; isolate limb/paw weights from the face with a **head-exclusion mask** (`wPaw *= headExcl`) and keep `headTilt`/`breath` steady during waves; use restrained `smoothstep` gesture envelopes (never continuous high-frequency `sin()` rubber-wobble or opaque oval eye patches); cross-dissolve cuts via an offscreen `prevComposer` `RenderTarget`; and launch Playwright with `--enable-webgl`.
     - *Interactive / Character Simulation*: Particle physics, audio-reactive waveforms, or optional **2D Character Lip-Sync & Expression State Machine** (visemes + head/eye/gesture states synced to word timestamps).
     - *Built-In 2D Procedural Style Kits (`engine/styles/index.mjs`, all 35 styles implemented for 2D Canvas, inspired by Apache-2.0 `alexgreensh/anidoodle` & MIT `cth9191/animate`)*: Draw every mark in the authentic order an artist in that medium works (no lazy fades), using progressive `progress` (`0..1`) + continuous secondary micro-motion:
       - **Ink, Pencil & Wash (15)**: `crosshatch`, `sketchbook`, `pencil-watercolour`, `ink-line-wash`, `folk-tale-storybook`, `storybook`, `sumi-e`, `ballpoint`, `coloured-pencil`, `crayon`, `charcoal-erasure`, `chalkboard`, `stipple`, `single-line-engraving`, `scratchboard`.
       - **Print, Paper & Craft (9)**: `riso`, `woodcut-ukiyo-e`, `newsprint-halftone`, `cut-paper-collage`, `paper-craft`, `embroidery`, `vintage-scrapbook`, `cyanotype-blueprint`, `toy-brick`.
       - **Paint, Vector, Retro & 3D (11)**: `painted-oil`, `mid-century-gouache`, `broken-colour`, `dream-glaze`, `marker-comic`, `rubber-hose`, `flat-vector`, `math`, `pixel`, `isometric`, `low-poly-3d`.
     - **3-Layer Scene Density, Craft Primitives & Anti-Sparse Guardrail (Generic Standard)**:
       - **Minimum Scene Detail Budget**: Never build any beat out of bare geometric placeholders (`fillRect`/`strokeRect`/plain `arc`). Every Mode 1C beat must compose **>= 12 distinct visual elements** across **Background** (atmosphere, horizon, architectural backdrop, ambient light), **Midground** (articulated hero subject with sub-parts + supporting props), and **Foreground** (framing flora/objects, ground texture, cast shadows, drifting particles/steam/bokeh), plus **>= 2 independent continuous secondary micro-motions**.
       - **Organic Craft & Materiality Stack**: Use multi-pass translucent washes (`wetEdgeWash`), tapered diagonal shading (`layeredShadowHatch`), pressure-varied ink strokes with subtle frame boil (`variableInkPath`), faint `constructionArc` guides, and surface materiality (wood grain, masonry joints, glass specular streaks, fabric/paper grain) rather than flat unshaded fills.
       - **True Medium-Specific Style Switching**: When a Mode 1C Style Sidebar offers multiple styles, switching styles must alter **both** the color palette **and** the stroke/fill renderer (e.g., watercolor wet blooms vs. crosshatch pen lines vs. risograph halftone dots & offset misregistration vs. woodblock keyblock+grain vs. embroidery X-stitches vs. pixel grid)—never just swapping 4 hex colors on identical boxes.
       - **Pre-Preview Visual Audit**: Before handing `index.html` to the user for preview, inspect rendered keyframes across beats to verify the 12-element density floor and craft textures are visibly present.
  2. **Three Interactive Check-In Gates** *(pause briefly for user sign-off at each gate unless the user explicitly asks to skip straight to final render)*:
     - **Gate 1 — Story & Fact Check**: Present the numbered Beat Table (timestamps, visual action, narration, continuous visual thread, transitions, SFX cues) with verified facts/sources and any `[PENDING]` tags.
     - **Gate 2 — Look Check**: Render 2–4 static style-study frames (`look_01.png`–`look_04.png`, side-by-side with any user reference image) to lock palette, stroke texture, and typography before full coding.
     - **Gate 3 — Storyboard Keyframe Contact Sheet**: Render static keyframes for all beats (`storyboard_sheet.jpg`) to verify layout and pacing before motion coding.
  3. **React 18 Interactive Scrub-Bar Preview Player (`index.html`)**:
     - Always generate `index.html` as a **standalone React 18 Interactive Animation Player** (using React 18 UMD `react.production.min.js` + `react-dom.production.min.js` with `React.createElement`, no JSX transpiler needed) that drives the `<canvas>` directly via `window.renderAtTime(t)`—**never** wrapping a `<video>` element.
     - Required player controls: **Play / Pause** button (`Space`), **draggable timeline scrub bar** (`<input type="range" step="0.01">`), **live timecode** (`MM:SS.d / MM:SS.d`), **Beat `01`–`N` quick-jump pills** highlighting the active beat, **`M` key live Web Audio SFX preview mute/unmute** (playing key-tuned `AudioContext` chimes on beat transitions during browser preview), and **`S` key Safe-Zone overlay toggle**. Include a **categorized right-hand Style Sidebar** (`畫風選單 Styles`) with search filtering and swatch cards instead of a dropdown when multiple styles are available. For interactive web illustrations, use `engine/styles/organic.mjs` (`organicBlob`, `constructionArc`, `watercolorMultiWash`, `variableInkPath`, `drawRiggedCharacter`, demonstrated in `examples/interactive-character.html`).
     - **Headless Export Mode (`?render=1`)**: When opened with `?render=1` (used by Playwright in `render_mode1c.sh`), hide the React player chrome, size the `<canvas>` cleanly to `WIDTHxHEIGHT`, and keep `window.renderAtTime(t)` defined **before** React mounts so frame capture works deterministically even offline.
  4. **Preview-First Confirmation & Single-Script Packaging (`index.html` → Confirm → `render_mode1c.sh`)**:
     - Always write and share the interactive React 18 `index.html` preview player first (with `file://` link / local preview command) and **wait for explicit user confirmation before executing `render_mode1c.sh` to render `out/final.mp4`** (unless the user explicitly requests direct MP4 rendering).
     - Always deliver Mode 1C as a **single self-contained executable script (`render_mode1c.sh`)** that **embeds the complete `index.html` inside a quoted heredoc (`cat << 'EOF' > index.html`)** and writes `index.html` into the script's own directory (`SCRIPT_DIR`) before running TTS and Playwright. This guarantees zero `ERR_FILE_NOT_FOUND` failures even if the user downloads only the `.sh` file or their browser renames the download.
  4. **Dynamic `ffprobe` Zero-Overlap Audio-First Sync (Mandatory in `render_mode1c.sh`)**:
     - **Never hardcode fixed `adelay` offsets** (e.g., `0s / 6s / 12s`) or static beat end times when stitching TTS clips—spoken TTS lengths vary and fixed offsets cause overlapping voices and cutoffs.
     - Instead, after generating `audio/a01.mp3`–`a[N].mp3`, run an embedded Python/Node `ffprobe` pass inside `render_mode1c.sh` to measure the exact duration `dur_i` of every `.mp3`, compute sequential non-overlapping intervals (`start_i = cursor`, `audio_delay_i = cursor + 0.25s`, `end_i = cursor + 0.25s + dur_i + 0.75s`, `cursor = end_i`), **dynamically patch `TOTAL_DURATION` and each beat's `start`/`end` inside `index.html`**, and pass the exact computed `adelay` values into FFmpeg `amix` + `apad=whole_dur=$TOTAL_DURATION` + `loudnorm=I=-14:TP=-1.5:LRA=11`.
  5. **Motion Craft & Deterministic Engineering Rules (`index.html`)**:
     - **Anti-Slop Motion Craft Standards**:
       - **No Linear Interpolation**: Use spring physics or `easeOutExpo` / cubic-bezier curves for every motion—never raw linear ramps.
       - **Three-Property Entrances**: Every element enters with a composite **Fade (opacity) + Rise (translateY/X) + Scale (`0.94 → 1.0`)**—never a lonely opacity fade.
       - **Staggered Choreography**: Stagger sibling elements by **3–6 frames** (`0.05s–0.10s`) rather than popping simultaneously.
       - **Cinematic Atmosphere Stack**: Layer an animated gradient mesh / subtle camera drift + color grade + film grain + soft vignette—never flat dead solid backgrounds.
       - **Progressive Medium Reveal**: When using sketch, ink, chalkboard, or watercolor styles, animate progressive pencil-underdrawing → stroke/wash fill order rather than popping pre-drawn shapes.
     - **Pure Time-Function Rendering**: Expose `window.renderAtTime(t)` so every visual element, camera coordinate, and particle is a deterministic function of elapsed seconds `t`—never rely on wall-clock `Date.now()` or unthrottled `requestAnimationFrame` deltas.
     - **Deterministic Seeded RNG & Boil**: Never call `Math.random()`. Use a seeded `RNG(seed)` helper and subtle per-frame `boilIndex` wobble for organic hand-crafted motion that reproduces identically across runs and aspect ratios.
     - **Zero External Assets & Offline Key-Tuned Audio Export**: All shapes, textures, gradients, and procedural SFX (Web Audio API chimes/whooshes tuned to the BGM's musical key) live inside `index.html` (only user-supplied screenshots or BGM audio tracks may be referenced locally). Expose `window.exportSfxWav()` using `OfflineAudioContext` so headless rendering exports `audio/sfx_master.wav` and mixes procedural SFX with the TTS voiceover into `out/final.mp4`. Use sentence-level TTS/frame caching so editing one beat only re-renders affected frames.
  6. **Key-Timestamp Inspection & Multi-Aspect Safe-Area QC**:
     - Capture frames at **`0s`, `25%`, `50%`, `75%`, and `end - 1s`** (plus `16:9`, `9:16`, and `1:1` variants when multi-aspect export is requested).
     - Run programmatic text bounding-box & social UI safe-zone checks (preventing clipped headlines on `9:16` vertical Reels/TikTok overlays), normalize audio to **`-14 LUFS`**, and run `shotflow check <dir>/out/final.mp4 --json --contact-sheet <dir>/out/sheet.jpg` (with FFmpeg 4x3 contact-sheet fallback if CLI is unlinked) before final delivery.
- **Hybrid Local Code + Google Flow Compositing (Optional)**: When combining procedural overlays (Mode 1B/1C) with Veo/Flow clips (Modes 2–5), render the overlay with `--transparent` (`.mov` / alpha PNG sequence) and composite via FFmpeg overlay filter.
- **Mode 1D (Blender 3D — Audio-First Timeline + `bpy` Scene)**:
  1. **Timeline first.** Write the story as `beats.json` (`{ "title": "...", "beats": [{ "id": "01", "title": "...", "narration": "..." }] }`, narration in the user's language) and run `shotflow blender init <dir> --from-spec beats.json --size <aspect>`. It speaks the narration (**Narration Voice Policy**), generates music, and writes `timeline.json` (per beat: `startFrame`/`endFrame`, `narrationStartSec`/`narrationEndSec`, the `voice`, and `words` with the time of every spoken word), `scene_builder.py` and `preview.html`. Running `init` again after changing the narration rebuilds the timeline and audio and keeps your `scene_builder.py`.
  2. **Build the scene.** The scaffolded `scene_builder.py` draws one placeholder sphere per beat: it is a starting point, never a deliverable. Replace `build_beat_geometry()` with the objects and motion the story needs, and adjust `setup_camera_rig()` and `build_studio_stage()`. Time actions with `beat_frames(beat, frame_scale)`, `frame_at(seconds, scene)` and `word_time(beat, "word")` so things happen when the voice says them. Use `make_material()` for materials and `add_text()` for any text inside the scene (a product name, a number): it loads a font with Latin and CJK glyphs. **Do not draw the narration in the scene**: ShotFlow burns the captions in after the render and writes `out/subtitles.srt`. Keep the lower quarter of the frame free of important content, and keep titles inside the frame with margin.
  3. **Look before rendering video.** `shotflow blender render <dir> --stills 1,6,12` renders those moments (seconds into the video) as PNG into `out/stills/` in a few seconds each. Open them and fix framing, lighting, materials and text. Repeat until every beat reads clearly.
  4. **Draft.** `shotflow blender render <dir> --draft` renders the whole video with Eevee at half size and 12 fps, with audio and captions: `out/draft.mp4`, `out/draft_sheet.jpg`, `out/draft_triplets.jpg`, `out/draft_qc.json`. This is the preview for the Preview-First gate. Fix every `actionableIssues` entry and everything you see on the sheet (cut-off text, empty stretches, objects leaving the frame) before the final.
  5. **Final.** `shotflow blender render <dir> --final` renders with Cycles at full size. Choose quality to fit the time available: run `shotflow blender render <dir> --final --stills 2,8` first and read the seconds per frame from the log (the very first Cycles frame can take a few minutes while Blender prepares its kernels; judge from the second). Total time is about frames × seconds per frame. The defaults are 48 samples at 100%; `--samples 24`, or `--scale 67` (720p from 1080p) with `--samples 16`, cut the time several times over. Say in your delivery which settings you used.
  6. **QC.** `out/final_qc.json` must say `"passed": true`; open `out/final_sheet.jpg` and a few full-size frames and check the captions, titles and framing yourself, because the automatic check cannot see cut-off text.
- **Mode 2 (Google Flow — Text-to-Video)**: `v01`–`v[N]` direct video prompts.
- **Mode 3 (Google Flow — First Frame + Video)**: `p01`–`p[N]` + `v01`–`v[N]`.
- **Mode 4 (Google Flow — First & Last Frame + Video)**: `p01-1`/`p01-2`–`p[N]-1`/`p[N]-2` (cross-segment continuity) + `v01`–`v[N]`.
- **Mode 5 (Google Flow — Gemini Agent Batch)**: `storyboard_grid` + `Shot_01`–`Shot_[N]` + 5-step **Gemini Agent Command Pack** (Analyze & Lock [0 credits], Pilot `Shot_01`, Batch `Shot_02`–`Shot_[N]`, Targeted QC Fix `_V02`/`_V03`, 5-Collection Organization).

### 3. Packaging, Cover, Outro & BGM Setup (Mandatory for All Modes)

Always output **all four items below** even when generating a Mode 1A/1B/1C/3/4/5 prompt pack:
- **Catchy Title Ideas**: 3–5 engaging title suggestions in the target language.
- **Cover (`cover`)**: A 100+ word image prompt matching the visual bible with **clean negative space for post-production title overlay** and **strictly zero AI-generated text** *(or native `out/cover.png` in Mode 1B/1C)*.
- **Outro (`outro`)**: A 100+ word thematic closing-frame prompt with **clean negative space and zero AI-generated text**, plus 1–2 closing taglines/CTAs for post-production overlay.
- **BGM Prompt**: A complete music-generation prompt specifying exact total duration, genre, BPM, musical key, instrumentation, and emotional arc *(for Mode 1A/1B/1C, place the generated file at `bgm.mp3` / `assets/bgm.mp3` for automatic ducking)*, plus **Assembly / QC Summary**.
- **Generated `cover` / `outro` Image Rule**: When generating `cover` and `outro` images directly for the user, inspect `p01`–`p[N]` first so linework, facial proportions, and palette match identically, then run a follow-up edit pass (`image_references`) to place crisp, legible title/brand typography in the reserved negative space.

## Gotchas

- **Zero Hallucination, Fact Verification & `[PENDING]` Tags**: Never invent features, benchmarks, CLI flags (Track B), or unverified statistics/dates in explainers (Mode 1C)—verify first or mark `[PENDING]`.
- **Motion Craft & Deterministic Code Rules (Mode 1C)**: Never use linear interpolation, lonely opacity fades, `Math.random()`, wall-clock timers, or external asset URLs inside `index.html`. Always drive animation via `renderAtTime(t)` + seeded `RNG()` with 3-property entrances and staggered timing.
- **Single-Script Encapsulation (Mode 1C)**: Always package Mode 1C into a single executable `.sh` script that writes `index.html` via a quoted heredoc (`cat << 'EOF' > index.html`) inside `SCRIPT_DIR` so users never hit missing-file errors when downloading or renaming scripts.
- **No Hardcoded `adelay` Offsets (Zero-Overlap Audio-First Sync)**: Never hardcode fixed `adelay` timestamps or static beat durations when mixing TTS clips; always measure each `.mp3` via `ffprobe`, add `0.25s` lead-in + `0.75s` breathing buffer sequentially (hand-written Mode 1C scripts; the built-in renderers pad by themselves), and dynamically patch `TOTAL_DURATION` and `BEATS` timestamps in `index.html` before rendering.
- **Narration Voice (Modes 1A–1D)**: piper high voice by default, `edge-tts` only for a voice piper lacks, always through `shotflow render` / `shotflow tts` (see **Narration Voice Policy**). Check the render log: every scene should read `piper (en_US-lessac-high)` unless the user chose otherwise.
- **Dynamic CLI & `NODE_PATH` Resolution**: Never assume `shotflow` is on global `PATH` or `playwright` is in `./node_modules`; auto-discover `bin/shotflow.mjs`, export `NODE_PATH`, and auto-install `playwright` + `chromium` if absent in standalone project folders.
- **Audio-First Sync, Safe-Area & `-14 LUFS` Loudness (Modes 1A–1C)**: Let measured TTS duration set segment length so speech never clips; export `OfflineAudioContext` Web Audio SFX to WAV in Mode 1C so procedural chimes mix into `final.mp4`; verify text bounding boxes across `16:9`, `9:16`, and `1:1` social safe zones; normalize output loudness to `-14 LUFS`.
- **Reference Video Cleanup & Cap (Track C)**: Cap at 100 frames / 2 fps; delete temp working directories after extracting Style DNA.
- **Language Default**: Always confirm target language; default to **English**.
- **Model Confirmation**: Always prompt the user to confirm their target model(s) and include a clear recommendation before generating.
- **Zero-Text Rule (AI Diffusion Prompts)**: Forbid AI-rendered text in Mode 1A and Modes 2–5 image prompts *(Mode 1B & 1C render crisp typography natively via HTML/CSS/Canvas)*.
- **Credit & Confirmation Guardrail (Modes 2–5)**: Keep Google Flow Agent confirmation on **Always**; test `Shot_01` before batching. When presenting Mode 2–5 HTML showcases, never clip prompt boxes with `max-height` scrollbars, use `object-fit: contain` on `9:16` thumbnails, and burn `01`–`09` panel badges onto `storyboard_grid.jpg`.
- **Anti-Sparse Drawing Craft (Mode 1C)**: Never deliver bare geometric placeholders, empty flat walls, or PowerPoint-style floating label bubbles in `index.html`; compose multi-zone architectural backdrops (tiled backsplashes, sunlit windows, shelving, side counter props), metallic/radial lighting gradients, compact corner dial gauges instead of oversized center pills, and multi-pass shading/materiality (`wetEdgeWash`, `layeredShadowHatch`, `variableInkPath`) with true medium-specific rendering when switching styles. Use **Hybrid WebGL 2.5D** (not pure 2D Canvas) whenever the user wants cinematic anime/Pixar/storybook painted richness.
- **Interactive HTML Preview-First Gate (Modes 1B & 1C)**: Always deliver interactive HTML previews (`index.html` / `preview-look` + `storyboard.html`) first and wait for user confirmation before running Playwright + FFmpeg to render `final.mp4`, unless the user explicitly asks to skip preview.
- **Hybrid WebGL 2.5D Rigging & Masking**: Never use coarse elliptical cutouts for `fgMesh` (traps background pixels so the background moves with the character) or unmasked `wPaw` Gaussians (pulls the face during paw waves); always use pixel-accurate silhouettes, calibrate `uHead`/`uPaw` against a 10% UV grid so `headExcl` encloses 100% of the face/cheeks/ears, set `depthTest: false` + `renderOrder: 2` on `fgMesh`, and use restrained `smoothstep` gesture envelopes.
- **Local Setup & QC Loop (Modes 1A, 1B, 1C & Track C)**: Always run `./scripts/setup.sh --check` (or `shotflow doctor`) before local commands, and run `shotflow check` after rendering MP4s.
