# ShotFlow（繁體中文說明）

> **語言切換**：[English](README.md) | **繁體中文 (Traditional Chinese)**

這是一套結合 AI 短片腳本規劃、結構化分鏡提示詞、參考影片節奏分析與 **獨立本地 MP4 渲染引擎**（`SKILL.md` + 原生 Node.js CLI）的完整工作流，適用於 Reels、Shorts、TikTok 與 16:9 Apple WWDC 風格產品發表影片，支援 **100% 本地無浮水印 MP4 直出（Modes 1A–1D）** 與 **[Google Flow](https://flow.google.com/) / Gemini Agent（Modes 2–5）**。

## 核心特色

- **三大自動偵測輸入軌（可自由組合）**：
  - **Track A — 創意想法／簡報**：將簡單靈感轉成完整分鏡腳本、角色三視圖定錨與渲染提示詞。
  - **Track B — Repo／產品規格／PRD**：直接讀取程式碼、`README.md` 或 PRD，萃取出真實 CLI/UI 流程與 **品牌設計系統定錨（Brand & Design System Anchor）**，產出 Apple WWDC 風格發表會腳本（零幻覺捏造）。
  - **Track C — 參考影片風格與節奏分析**：`scripts/analyze_ref_video.py` 自動擷取時間對齊影格（上限 100 幀 / 2 fps）與字幕，分析剪輯節奏、運鏡與開場鉤子（支援本地 `.mp4`/`.mov` 或 YouTube/TikTok/Vimeo/Loom 連結）。
- **八種生成模式（本地渲染 + 雲端生片）**：
  - **Mode 1A（本地純 FFmpeg）**：靜態關鍵影格 + 4 倍超取樣防抖 Ken Burns 運鏡（`scripts/render_ffmpeg.sh`）+ `shotflow tts` 旁白（預設 edge-tts 神經語音，需連網；`--offline` 時改用本機 piper high voice）+ CoreGraphics 比例字幕疊加（`scripts/render_subtitles.swift`，支援 `SHOTFLOW_BRAND_TERMS` 品牌高亮）→ `final.mp4`。
  - **Mode 1B（ShotFlow 原生動態圖像引擎）**：獨立 Node.js 引擎（`bin/shotflow.mjs` + `engine/`），支援依旁白時間觸發的進場動畫（以語音服務回傳的逐詞時間對齊；字幕整行顯示，不是逐字變色）、HTML5/CSS/SVG WWDC 與解說版型（`hero`、`feature`、`code`、`bento`、`cta`）、網站品牌擷取（`capture`）、DOM 溢位檢查、FFmpeg 混音與背景音樂自動 Ducking、以及自動化品管（`check` + 4×3 總覽圖）。
  - **Mode 1C（單檔程序化動畫 & Hybrid WebGL 2.5D — Canvas / SVG / Three.js + React 18 播放器）**：單一可執行 `render_mode1c.sh` 內嵌完整 `index.html`（heredoc），提供 **React 18 互動式時間軸預覽播放器**（播放／暫停 `Space`、拖曳時間軸、段落快跳、安全框 `S`、音效靜音 `M` 與 `?render=1` 無頭輸出模式）、35 種 2D 手繪質感配方（`engine/styles/index.mjs`）＋ 10 種 3D 原生畫風（`engine/styles/scene3d.mjs`），並支援 **Hybrid WebGL 2.5D 圖層動畫**（高畫質故事圖版 + macOS `Vision` 像素級前景／背景分離與方向修補 + Three.js 2.5D 深度位移 + UV 校準 `headExcl` 臉部隔離關節揮爪 + `UnrealBloomPass` + `ffprobe` 零重疊語音同步，並以 `shotflow master` 做 `-14 LUFS` 響度母帶（單一量測增益，不會忽大忽小））。一律先交付互動式 `index.html` 預覽，待確認後再輸出 `out/final.mp4`。
  - **Mode 1D（`shotflow blender` — 無頭 Blender `bpy` 程序化 3D 電影級渲染）**：兩階段管線（`engine/blender.mjs`），適合電影級 3D 燈光、幾何與可重複使用的資產：
    - `shotflow blender init <dir> [--from-spec <beats.json>] [--size 9:16|16:9|1:1|4:5] [--fps 30] [--title <title>] [--voice <voice>] [--pace 1.0] [--music <style>] [--no-tts]`：免安裝 Blender 即可建立專案，輸出確定性音訊先行 `timeline.json`（鎖定 `startFrame`/`endFrame`、`audio/narration_master.wav`、`audio/bgm.wav`）、可編輯 `scene_builder.py`（`bpy`）與 `preview.html`。
    - `shotflow blender render <dir> [--draft|--final] [--stills <秒,...>] [--samples <n>] [--scale <10-100>] [--no-captions] [--export-glb]`：自動燒入旁白字幕並輸出 `out/subtitles.srt`；`--stills` 只輸出單張畫面供檢視；`--samples` 可用畫質換時間；`--scale` 會輸出比專案畫面尺寸小的影片，並以 `[warn]` 提示；實際使用的設定記錄在結果的 `renderSettings`。`--draft` 以快速 50% 解析度 12fps Eevee 預演並產出 `out/draft_qc.json`、`out/sheet.jpg` 與轉場三連圖（`out/draft_triplets.jpg`）供檢視迭代；`--final` 以 100% Cycles 搭配降噪渲染，支援 GPU/CPU 自動回退（macOS `METAL`、Linux/Windows `CUDA`/`OPTIX`，無可用 GPU 時自動退回 `CPU`）、`-14 LUFS` 混音輸出，並可選 `--export-glb` 匯出 `out/scene.glb`。
  - **Mode 2（Google Flow — 純文字生片）**：直接由文字描述生成影片片段（`v01`），統一使用整數秒數。
  - **Mode 3（Google Flow — 首幀圖生片）**：由定錨首幀圖片生成動態影片（`p01` + `v01`），統一使用整數秒數。
  - **Mode 4（Google Flow — 首尾幀轉場生片）**：鎖定首尾兩張關鍵幀控制轉場（`p01-1`/`p01-2` + `v01`），統一使用整數秒數。
  - **Mode 5（Google Flow Gemini Agent 批次工作流）**：3×3 分鏡九宮格 + **統一視覺規範（Agent Instructions）** + 5 步驟 **Gemini Agent 指令包**。

## 快速開始（本地 Modes 1A、1B、1C、1D 與 Track C）

> **Windows 支援**：**Mode 1B、1C、1D**、視差（搭配 `--mask-dir`）與核心 CLI 指令皆可在原生 Windows 執行（安裝 Node 20+、FFmpeg 與 Chrome/Edge 後執行 `npm install` 與 `npx playwright-core install ffmpeg`）。**Mode 1A**（`scripts/render_ffmpeg.sh`）、`scripts/setup.sh` 與 `scripts/install_agents.sh` 需使用 **WSL2** 或 **Git Bash**。

```bash
# 1. 檢查並安裝本地相依套件（ffmpeg、piper 與 en_US-lessac-high 語音、edge-tts、yt-dlp、node、playwright-core）
git clone https://github.com/lalakiwe/shotflow.git
cd shotflow
chmod +x scripts/setup.sh scripts/render_ffmpeg.sh scripts/analyze_ref_video.py bin/shotflow.mjs
./scripts/setup.sh --check
./scripts/setup.sh --mode all

# 2. 驗證原生引擎與音效/節拍工具
node bin/shotflow.mjs doctor
node bin/shotflow.mjs music --style lofi --duration 20 --out bgm.wav
node bin/shotflow.mjs beats bgm.wav --count 5 --out audio_beats.json   # 音訊節拍時間（用於規劃剪輯點）
node bin/shotflow.mjs vary --variants 3 --out variations.json

# 3. 建立、渲染並品管 Mode 1B 產品發表影片
node bin/shotflow.mjs init ./my-launch --format product-launch --look midnight --size 16:9 --lang zh-TW
node bin/shotflow.mjs capture https://example.com --out ./my-launch/assets
node bin/shotflow.mjs render ./my-launch
node bin/shotflow.mjs check ./my-launch/out/final.mp4 --contact-sheet ./my-launch/out/sheet.jpg

# 4. 通用化 2.5D 分層視差動畫（自動去背分層 + 背景補洞 + 60fps 渲染）
node bin/shotflow.mjs layers ./plates --out ./my-parallax --size 9:16 --camera dolly-in --particles dust --fps 60
node bin/shotflow.mjs parallax ./my-parallax

# 5. 建立、預演品管並最終渲染 Mode 1D Blender（bpy）3D 場景
node bin/shotflow.mjs blender init ./my-3d --from-spec examples/story.json --size 9:16 --fps 30 --title "產品發表 3D 展示"
node bin/shotflow.mjs blender render ./my-3d --draft
node bin/shotflow.mjs blender render ./my-3d --final --export-glb
```

## Prompt 範例（怎麼叫 AI 幫你產生影片）

**Track A｜通用 2.5D 分層視差動畫（`shotflow layers` + `shotflow parallax`）：**

```text
請使用 shotflow 的通用分層管線將 ./plates 裡的靜態圖檔拆解為透明前景與補洞背景圖層，檢查回疊誤差（verify.json）後，以 60fps dolly-in 運鏡與微塵粒子輸出 parallax.mp4。
```

**Track B + C｜讀取 Repo 並參考現有影片節奏製作產品發表會影片（Mode 1B 原生引擎）：**

```text
請使用 shotflow 閱讀 ./my-product 的程式碼，並參考這支影片（/path/to/ref.mp4 或 YouTube 連結，0:00–0:45）的節奏與動態字卡風格，以 Mode 1B 原生引擎製作一支 16:9 Apple WWDC 風格的繁體中文（台灣中文旁白）產品發表會影片，完成後執行自動品管。
```

**Track B｜自動擷取產品官網與程式碼製作 SaaS 發表會影片（Mode 1B `capture` + `render`）：**

```text
請使用 shotflow (Mode 1B) 閱讀 ./my-saas 的程式碼，並從 https://myapp.example.com 擷取實際畫面截圖與品牌色票，製作一支 6 段式 16:9 Studio 潔淨風格的繁體中文產品發表會影片（含動態程式碼字卡、與旁白同步的字卡與 BGM 自動避讓），完成後執行 shotflow check 品管。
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

**Track A｜純 2D Canvas 手繪風格知識短片（Mode 1C，4:5 社群貼文，可切換多畫風）：**

```text
請使用 shotflow (Mode 1C, 2D Canvas) 製作一支 4 段式 4:5 Instagram 解說短片《為什麼 92°C 手沖咖啡更甘甜》：
- 視覺風格：日系水彩鉛筆（pencil-watercolour），右側選單可即時切換孔版印刷（riso）、淡彩鋼筆（ink-line-wash）與繪本粉彩
- 品質要求：每段至少 12 個層次元素、漸進式鉛筆打底到水彩暈染、含安全框檢查
- 語言：繁體中文（台灣中文旁白）
```

**Track C｜拆解參考短影音節奏並套用到全新主題（Mode 1B / 1C）：**

```text
請使用 shotflow Track C 分析這支 30 秒短影音（https://www.youtube.com/watch?v=example，0:00–0:30）的開場鉤子與剪輯節奏，並將同樣的節奏結構套用到 ./keycraft 機械鍵盤專案，產出一支 9:16 直式 Mode 1B（midnight 深色主題、繁體中文旁白）新品短片。
```

**Track A｜Google Flow Gemini Agent 九宮格批次工作流（Mode 5）：**

```text
請使用 shotflow 規劃一支 9 段式的日系療癒品牌形象動畫《慢一點，也沒關係》，主角是戴著鼠尾草綠領巾的赤柴 Haru。
- 影片比例：9:16 直式
- 視覺風格：日系手繪水彩動畫電影風格、柔和鉛筆線條、溫暖低飽和色彩
- 生成模式：5（Google Flow Gemini Agent 批次工作流）
- 語言：繁體中文（台灣中文旁白）
```

## Mode 1B 專案檔（`video.json` 與 `scenes.json`）

`shotflow init` 會寫出這兩個檔案；改完之後執行 `shotflow render`。

**`video.json`**（一個物件）：`title`（片名）、`look`（外觀：`midnight` | `studio` | `editorial` | `blueprint`）、`size`（比例：`16:9` | `9:16` | `4:5` | `1:1`）、`fps`（預設 30）、`voice`（旁白聲音，預設依語言選 edge-tts 的神經語音；沒有指定聲音就不要改）、`pace`（語速，預設 1.0，數字越小越慢）、`captions`（燒進畫面的字幕：`"subtle"` 小、`"bold"` 中、`"large"` 大；不寫就沒有字幕）、`bgm`（背景音樂檔路徑；不寫則使用 `assets/bgm.*`）、`bgmVolume`（音樂音量，預設 0.16）、`googleFonts`（線上字型名稱）。

**`scenes.json`**（場景清單，依序播放）。每個場景可用的欄位：

| 欄位 | 說明 |
|---|---|
| `id` | 場景名稱，不可重複（英數字、`_`、`-`）；不寫則為 `scene_NN`。 |
| `layout` | 版面：`hero`、`feature`、`code`、`bento` 或 `cta`（見下表）。 |
| `headline` | 場景標題（所有版面都有）。 |
| `narration` | 旁白文字。唸完需要多久，場景就多長。 |
| `durationSec` | 場景秒數，**只在沒有旁白時**（或使用 `--no-tts`）才有作用。 |
| `sfx` | 切入場景時的音效：`pop`、`chime` 或 `whoosh`。 |
| `hud` | 右上角的小讀數，沒有需要就不要加。`scene-counter` 顯示目前是第幾個場景（「2 / 5」），任何主題都適用。其餘四種顯示的是製作過程的讀數，只適合「影片是怎麼做出來的」這類主題：`frame-counter`（FRAME 0123 / 0400）、`stitch-line`（42 stitches）、`tape-measure`（1.2s / 4.0s）、`beat-pulse`（LIVE BEAT）。 |
| `transition` | 場景結尾的轉場：`diagonal`、`iris`，其他值為由左到右擦除。不寫就是直接切換。 |
| `visualGag` | `diagonal-tilt` 讓畫面傾斜；其他值保留未用。 |
| `icon` | 標題上方的 [Lucide](https://lucide.dev/icons) 圖示名稱（`hero`、`cta`）。 |
| `formula` | LaTeX 公式，以 KaTeX 畫在標題下方（`hero`、`feature`）。 |
| `sketch` | `true` 會加上 Rough.js 手繪線條。 |

各版面另外可用的欄位：

| 版面 | 欄位 |
|---|---|
| `hero` | `badge`（標題上方的小標籤）、`subheadline`（副標題）。 |
| `feature` | `bullets`：字串清單，或 `{ "text", "icon", "triggerWord" }`；`imagePath`：條列旁邊的圖片（相對於專案資料夾的路徑，從場景第一格就顯示）。 |
| `code` | `windowTitle`（視窗標題）；`codeLines`：`{ "text", "triggerWord" }` 清單（行首空白會保留）。 |
| `bento` | `cards`：`{ "title", "body", "icon", "triggerWord" }` 清單（最多放得下六張）。 |
| `cta` | `subheadline`、`ctaPill`（按鈕文字）。 |

`triggerWord` 是**旁白裡會唸到的一個詞**：旁白唸到它時，該項目才出現。沒有寫的話，項目會依序平均出現。渲染時若遇到不認得的欄位、不存在的音效或圖示、找不到的圖片，或旁白沒有唸到的 `triggerWord`，會印出 `[warn]`；交付前請先修正。

## 專案結構

```text
shotflow/
├── package.json
├── README.md                    # 英文預設說明文件
├── README.zh-TW.md              # 繁體中文說明文件
├── SKILL.md                     # AI Agent 執行規範與品質閘門
├── bin/
│   └── shotflow.mjs             # 原生 CLI（執行 `node bin/shotflow.mjs --help` 查看所有指令）
├── engine/
│   ├── presets.mjs              # 影片格式、視覺預設與安全框
│   ├── tts.mjs                  # 旁白：預設 edge-tts 神經語音（連網），--offline 或連不上時用本機 piper high voice，最後才是 macOS say；字幕 + SRT
│   ├── capture.mjs              # Playwright 網站截圖與品牌色票擷取
│   ├── renderer.mjs             # 無頭 Chromium 影格渲染 + DOM 溢位檢查 + FFmpeg 混音
│   ├── layers.mjs               # 通用 2.5D RGBA 分層去背、方向性補洞、回疊品管與 60fps 視差渲染
│   ├── blender.mjs              # Mode 1D 無頭 Blender（bpy）專案產生器、Eevee/Cycles GPU-CPU 回退渲染與 GLB 匯出
│   ├── check.mjs                # 自動品管（黑屏/凍結幀、-14 LUFS、4×3 總覽圖）
│   └── styles/
│       ├── index.mjs            # 35 種 2D Canvas 手繪風格配方
│       └── scene3d.mjs          # 10 種 3D 原生 Three.js 風格設定（STYLES_3D）
├── scripts/
│   ├── setup.sh                 # 跨平台相依套件檢查與安裝
│   ├── segment_plates.swift     # 通用 macOS Vision 前景實例去背工具（--split-instances）
│   ├── analyze_ref_video.py     # Track C 參考影片影格與字幕分析
│   ├── render_ffmpeg.sh         # Mode 1A 純 FFmpeg 4 倍超取樣運鏡渲染器
│   └── render_subtitles.swift   # macOS CoreGraphics 比例字幕與品牌詞高亮
└── test/
    └── *.test.mjs               # Node.js 內建測試套件（npm test；含以 ffprobe/FFmpeg 驗證的短片渲染測試）
```
