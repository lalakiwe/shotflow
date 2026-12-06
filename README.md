# ShotFlow

An AI short-video script, storyboard prompt, reference-video analyzer, and **standalone local MP4 rendering engine** (`SKILL.md` + native Node.js CLI) for producing Reels, Shorts, TikTok, and 16:9 Apple WWDC-style product keynote videos—supporting **100% local zero-watermark MP4 rendering (Modes 1A–1C)** and **[Google Flow](https://flow.google.com/) / Gemini Agent (Modes 2–5)**.

## Features

- **Three Automatic Input Tracks (Combinable)**:
  - **Track A — Creative Idea / Brief**: Turn a short concept into a full video script, turnaround sheets, and render prompts.
  - **Track B — Repo / Product Spec / PRD**: Reads your actual codebase, `README.md`, or PRD to extract verified features, real CLI/UI flows, a **Brand & Design System Anchor**, and an Apple WWDC-style keynote arc—with zero hallucinated specs.
  - **Track C — Reference Video Style & Pacing Analysis**: `scripts/analyze_ref_video.py` extracts auto-scaled timestamped frames (hard cap 100 frames / 2 fps) and captions from a local video (`.mp4`/`.mov`) or URL (YouTube, TikTok, Vimeo, Loom, X via `yt-dlp`) to capture editing cadence, framing, and hook structure.
- **Seven Generation Modes (Local + Cloud)**:
  - **Mode 1A (Local Pure FFmpeg)**: Still keyframes + 4x-supersampled anti-jitter Ken Burns zoom/pan (`scripts/render_ffmpeg.sh`) + `edge-tts` / macOS `say` + proportional CoreGraphics subtitle overlay (`scripts/render_subtitles.swift`, with `SHOTFLOW_BRAND_TERMS` brand highlighting) → `final.mp4`.
  - **Mode 1B (ShotFlow Native Motion-Graphics Engine)**: Standalone Node.js engine (`bin/shotflow.mjs` + `engine/`) with word-synced TTS, HTML5/CSS/SVG WWDC & explainer layouts (`hero`, `feature`, `code`, `bento`, `cta`), website brand capture (`capture`), DOM overflow detection, FFmpeg muxing + BGM ducking, and automated QC (`check` + 4x3 contact sheet).
  - **Mode 1C (Single-File Procedural Code Video & Hybrid WebGL 2.5D — Canvas / SVG / Three.js + React 18 Player)**: Self-contained executable `render_mode1c.sh` encapsulating `index.html` via heredoc with a **React 18 Interactive Scrub-Bar Preview Player** (Play/Pause, draggable timeline scrub bar, Beat pills, `S` Safe-Zone toggle, `M` SFX mute, and `?render=1` headless export mode), 35 procedural 2D styles (`engine/styles/index.mjs`) + 10 curated 3D styles (`engine/styles/scene3d.mjs`), **Hybrid WebGL 2.5D Plate Animation** (HD story plates + macOS `Vision` pixel-accurate FG/BG cutout & directional inpainting + Three.js 2.5D depth displacement + UV-calibrated `headExcl` limb rigging + `UnrealBloomPass`), deterministic `window.renderAtTime(t)` + seeded `RNG()`, `ffprobe` zero-overlap audio-first sync, resilient `tts_gen()` wrapper, `OfflineAudioContext` `window.exportSfxWav()` tonal SFX export, `-14 LUFS` loudness normalization, and 9:16/16:9/1:1 safe-area QC. Always delivers an interactive `index.html` preview first before rendering `out/final.mp4`.
  - **Modes 2–4 (Google Flow)**: Text-to-Video (`v01`), First Frame + Video (`p01` + `v01`), First & Last Frame + Video (`p01-1`/`p01-2` + `v01`), all using whole-second integer durations.
  - **Mode 5 (Google Flow Gemini Agent Batch)**: 3x3 storyboard grid + **Unified Visual Spec** (Agent Instructions) + 5-step **Gemini Agent Command Pack**.

## Quick Start (Local Modes 1A, 1B, 1C & Track C)

```bash
# 1. Check and install local dependencies (ffmpeg, upgraded edge-tts, yt-dlp, node, playwright-core)
chmod +x scripts/setup.sh scripts/render_ffmpeg.sh scripts/analyze_ref_video.py bin/shotflow.mjs
./scripts/setup.sh --check
./scripts/setup.sh --mode all

# 2. Verify the native engine
node bin/shotflow.mjs doctor
node bin/shotflow.mjs music --style lofi --duration 20 --out bgm.wav
node bin/shotflow.mjs beats bgm.wav --count 5 --out beats.json
node bin/shotflow.mjs vary --variants 3 --out variations.json

# 3. Scaffold, render, and QC a Mode 1B product launch video
node bin/shotflow.mjs init ./my-launch --format product-launch --look midnight --size 16:9 --lang en
node bin/shotflow.mjs capture https://example.com --out ./my-launch/assets
node bin/shotflow.mjs render ./my-launch
node bin/shotflow.mjs check ./my-launch/out/final.mp4 --contact-sheet ./my-launch/out/sheet.jpg

# 4. Run a Mode 1C self-contained procedural 3D / Canvas script
chmod +x render_mode1c.sh && ./render_mode1c.sh
```

### Reference Video Analysis (Track C)

```bash
python3 scripts/analyze_ref_video.py "https://www.youtube.com/watch?v=..." --start 0:15 --end 1:00
python3 scripts/analyze_ref_video.py /path/to/reference.mp4 --max-frames 30
```

### Pure FFmpeg Slideshow / Ken Burns Render (Mode 1A)

```bash
SHOTFLOW_BRAND_TERMS="YourBrand" ./scripts/render_ffmpeg.sh ./my_video_project 9:16 5
```

## Sample Usage

### English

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
- Voiceover: English (edge-tts)
- Workflow: Deliver the interactive index.html preview and motion strips first; wait for my confirmation before running render_mode1c.sh to export out/final.mp4.
```

**Track A — Procedural 3D Explainer Video (Mode 1C):**

```text
Use shotflow (Mode 1C) to build a 5-beat 9:16 3D blueprint explainer video in English using Three.js, spring physics, audio-first edge-tts sync, and -14 LUFS QC.
```

**Track A — Creative Idea with Local Pure FFmpeg (Mode 1A):**

```text
Use shotflow to create a 5-segment bedtime fable video about a lantern-carrying owl.
- Aspect Ratio: 9:16
- Visual Style: Warm storybook watercolor illustration
- Generation Mode: 1A (Local Pure FFmpeg)
- Language: English
```

**Track A — Google Flow Gemini Agent Batch (Mode 5):**

```text
Use shotflow to plan a 9-segment healing brand animation about a Shiba Inu strolling through a quiet Japanese town.
- Aspect Ratio: 9:16
- Visual Style: Japanese hand-painted watercolor anime, soft pencil lines, warm low-saturation colors
- Generation Mode: 5 (Google Flow Gemini Agent Batch)
- Language: English
```

---

### 繁體中文 (Traditional Chinese)

**Track B + C｜讀取 Repo 並參考現有影片節奏製作產品發表會影片（Mode 1B 原生引擎）：**

```text
請使用 shotflow 閱讀 ./my-product 的程式碼，並參考這支影片（/path/to/ref.mp4 或 YouTube 連結，0:00–0:45）的節奏與動態字卡風格，以 Mode 1B 原生引擎製作一支 16:9 Apple WWDC 風格的繁體中文（台灣中文旁白）產品發表會影片，完成後執行自動品管。
```

**Track A｜電影感 Hybrid WebGL 2.5D 動畫短片（Mode 1C — 高畫質圖版＋Three.js 2.5D 關節木偶，對齊 `nightmarket_braised_pork_1c` / `taipei_oldhouse_cafe_story_1c`）：**

```text
請使用 shotflow skill 幫我規劃並製作一支 5 段式品牌短片《夜市的滷肉飯》：
- 影片比例：9:16 直式
- 主角設定：戴著鼠尾草綠領巾的赤柴 Haru（保持全片造型一致）
- 視覺風格：日系手繪水彩動畫電影風格、柔和鉛筆線條、溫暖低飽和色彩（圖版內不要任何文字）
- 生成模式：Mode 1C，使用 Hybrid WebGL 2.5D 圖層動畫（先生成 10 鏡高畫質圖版，再用像素級前景/背景去背、Three.js 2.5D 深度運鏡、與臉部隔離的關節揮爪動作）
- 語言與配音：繁體中文（台灣中文旁白，使用 edge-tts zh-TW-HsiaoChenNeural）
- 流程要求：先產出互動式 index.html 預覽與動態檢查條給我確認，我同意後再執行 render_mode1c.sh 輸出 MP4。
```

**Track A｜單檔 Three.js / Canvas 程序化 3D 動畫（Mode 1C）：**

```text
請使用 shotflow (Mode 1C) 規劃並產出一支 5 段式 9:16 工程藍圖風格的 Three.js 3D 解說動畫，包含彈簧物理動態、ffprobe 零重疊語音同步與 -14 LUFS 品管。
```

**Track A｜簡單創意想法＋純 FFmpeg 本地直出（Mode 1A）：**

```text
請使用 shotflow 製作一支 5 段式的「台北老屋咖啡館」故事短片。
- 影片比例：9:16 直式
- 視覺風格：溫暖手繪插畫風格、柔光膠片質感
- 生成模式：1A（本地純 FFmpeg 圖片運鏡 + TTS 配音 + 字幕直出）
- 語言：繁體中文（台灣中文旁白）
```

**Track A｜Google Flow Gemini Agent 九宮格批次工作流（Mode 5）：**

```text
請使用 shotflow 規劃一支 9 段式的日系療癒品牌形象動畫《慢一點，也沒關係》，主角是戴著鼠尾草綠領巾的赤柴 Haru。
- 影片比例：9:16 直式
- 視覺風格：日系手繪水彩動畫電影風格、柔和鉛筆線條、溫暖低飽和色彩
- 生成模式：5（Google Flow Gemini Agent 批次工作流）
- 語言：繁體中文（台灣中文旁白）
```

## Repository Structure

```text
shotflow/
├── package.json
├── README.md
├── SKILL.md
├── bin/
│   └── shotflow.mjs             # Native CLI: init | capture | render | check | doctor
├── engine/
│   ├── presets.mjs              # Formats (product-launch, narrated-explainer, vertical-short), looks & safe zones
│   ├── tts.mjs                  # edge-tts WordBoundary timing + macOS say fallback + SRT builder
│   ├── capture.mjs              # Playwright website screenshot & brand palette extractor
│   ├── renderer.mjs             # Headless Chromium frame renderer + DOM overflow check + FFmpeg muxing
│   ├── check.mjs                # Automated QC (black/freeze frames, loudness, 4x3 contact sheet)
│   └── styles/
│       ├── index.mjs            # 35 procedural 2D Canvas style recipes
│       └── scene3d.mjs          # 10 curated 3D-native Three.js style profiles (STYLES_3D)
├── taipei_oldhouse_cafe_story_1c/ # Hybrid WebGL 2.5D showcase (Pixar-style old-house cafe cat)
├── nightmarket_braised_pork_1c/   # Hybrid WebGL 2.5D showcase (Japanese watercolor Shiba Haru)
├── scripts/
│   ├── setup.sh                 # Cross-platform dependency checker & installer (auto-upgrades edge-tts)
│   ├── analyze_ref_video.py     # Track C reference video frame + caption analyzer
│   ├── render_ffmpeg.sh         # Mode 1A pure-FFmpeg 4x-supersampled Ken Burns renderer
│   └── render_subtitles.swift   # macOS CoreGraphics proportional subtitle & brand-highlight renderer
└── test/
    └── smoke.test.mjs           # Node.js built-in test suite
```
