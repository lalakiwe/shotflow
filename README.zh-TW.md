# ShotFlow（繁體中文說明）

> **語言切換**：[English](README.md) | **繁體中文 (Traditional Chinese)**

這是一套結合 AI 短片腳本規劃、結構化分鏡提示詞、參考影片節奏分析與 **獨立本地 MP4 渲染引擎**（`SKILL.md` + 原生 Node.js CLI）的完整工作流，適用於 Reels、Shorts、TikTok 與 16:9 Apple WWDC 風格產品發表影片，支援 **100% 本地無浮水印 MP4 直出（Modes 1A–1C）** 與 **[Google Flow](https://flow.google.com/) / Gemini Agent（Modes 2–5）**。

## 核心特色

- **三大自動偵測輸入軌（可自由組合）**：
  - **Track A — 創意想法／簡報**：將簡單靈感轉成完整分鏡腳本、角色三視圖定錨與渲染提示詞。
  - **Track B — Repo／產品規格／PRD**：直接讀取程式碼、`README.md` 或 PRD，萃取出真實 CLI/UI 流程與 **品牌設計系統定錨（Brand & Design System Anchor）**，產出 Apple WWDC 風格發表會腳本（零幻覺捏造）。
  - **Track C — 參考影片風格與節奏分析**：`scripts/analyze_ref_video.py` 自動擷取時間對齊影格（上限 100 幀 / 2 fps）與字幕，分析剪輯節奏、運鏡與開場鉤子（支援本地 `.mp4`/`.mov` 或 YouTube/TikTok/Vimeo/Loom 連結）。
- **七種生成模式（本地渲染 + 雲端生片）**：
  - **Mode 1A（本地純 FFmpeg）**：靜態關鍵影格 + 4 倍超取樣防抖 Ken Burns 運鏡（`scripts/render_ffmpeg.sh`）+ `edge-tts`／macOS `say` + CoreGraphics 比例字幕疊加（`scripts/render_subtitles.swift`，支援 `SHOTFLOW_BRAND_TERMS` 品牌高亮）→ `final.mp4`。
  - **Mode 1B（ShotFlow 原生動態圖像引擎）**：獨立 Node.js 引擎（`bin/shotflow.mjs` + `engine/`），支援逐字觸發 TTS、HTML5/CSS/SVG WWDC 與解說版型（`hero`、`feature`、`code`、`bento`、`cta`）、網站品牌擷取（`capture`）、DOM 溢位檢查、FFmpeg 混音與背景音樂自動 Ducking、以及自動化品管（`check` + 4×3 總覽圖）。
  - **Mode 1C（單檔程序化動畫 & Hybrid WebGL 2.5D — Canvas / SVG / Three.js + React 18 播放器）**：單一可執行 `render_mode1c.sh` 內嵌完整 `index.html`（heredoc），提供 **React 18 互動式時間軸預覽播放器**（播放／暫停 `Space`、拖曳時間軸、段落快跳、安全框 `S`、音效靜音 `M` 與 `?render=1` 無頭輸出模式）、35 種 2D 手繪質感配方（`engine/styles/index.mjs`）＋ 10 種 3D 原生畫風（`engine/styles/scene3d.mjs`），並支援 **Hybrid WebGL 2.5D 圖層動畫**（高畫質故事圖版 + macOS `Vision` 像素級前景／背景分離與方向修補 + Three.js 2.5D 深度位移 + UV 校準 `headExcl` 臉部隔離關節揮爪 + `UnrealBloomPass` + `ffprobe` 零重疊語音同步與 `-14 LUFS` 響度標準化）。一律先交付互動式 `index.html` 預覽，待確認後再輸出 `out/final.mp4`。
  - **Modes 2–4（Google Flow）**：純文字生片（`v01`）、首幀圖生片（`p01` + `v01`）、首尾幀轉場生片（`p01-1`/`p01-2` + `v01`），統一使用整數秒數。
  - **Mode 5（Google Flow Gemini Agent 批次工作流）**：3×3 分鏡九宮格 + **統一視覺規範（Agent Instructions）** + 5 步驟 **Gemini Agent 指令包**。

## 快速開始（本地 Modes 1A、1B、1C 與 Track C）

```bash
# 1. 檢查並安裝本地相依套件（ffmpeg、新版 edge-tts、yt-dlp、node、playwright-core）
git clone https://github.com/lalakiwe/shotflow.git
cd shotflow
chmod +x scripts/setup.sh scripts/render_ffmpeg.sh scripts/analyze_ref_video.py bin/shotflow.mjs
./scripts/setup.sh --check
./scripts/setup.sh --mode all

# 2. 驗證原生引擎與音效/節拍工具
node bin/shotflow.mjs doctor
node bin/shotflow.mjs music --style lofi --duration 20 --out bgm.wav
node bin/shotflow.mjs beats bgm.wav --count 5 --out beats.json
node bin/shotflow.mjs vary --variants 3 --out variations.json

# 3. 建立、渲染並品管 Mode 1B 產品發表影片
node bin/shotflow.mjs init ./my-launch --format product-launch --look midnight --size 16:9 --lang zh-TW
node bin/shotflow.mjs capture https://example.com --out ./my-launch/assets
node bin/shotflow.mjs render ./my-launch
node bin/shotflow.mjs check ./my-launch/out/final.mp4 --contact-sheet ./my-launch/out/sheet.jpg

# 4. 直接渲染內建 Hybrid WebGL 2.5D 示範專案（例如《夜市的滷肉飯》）
cd nightmarket_braised_pork_1c && chmod +x render_mode1c.sh && ./render_mode1c.sh
```

## Prompt 範例（怎麼叫 AI 幫你產生影片）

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

**Track B + C｜讀取 Repo 並參考現有影片節奏製作產品發表會影片（Mode 1B 原生引擎）：**

```text
請使用 shotflow 閱讀 ./my-product 的程式碼，並參考這支影片（/path/to/ref.mp4 或 YouTube 連結，0:00–0:45）的節奏與動態字卡風格，以 Mode 1B 原生引擎製作一支 16:9 Apple WWDC 風格的繁體中文（台灣中文旁白）產品發表會影片，完成後執行自動品管。
```

**Track A｜皮克斯風格老屋咖啡館 Hybrid WebGL 2.5D 短片（Mode 1C — 對齊 `taipei_oldhouse_cafe_story_1c`）：**

```text
請使用 shotflow (Mode 1C, Hybrid WebGL 2.5D) 製作一支 5 段式 9:16 療癒短片《台北老屋咖啡館》：
- 主角設定：穿著綠色咖啡師圍裙、戴紅項圈與小銅鈴的圓潤橘貓阿橘（全片造型一致）
- 視覺風格：皮克斯 3D 動畫電影質感、午後暖陽、淺景深（圖版內不要任何文字）
- 流程要求：10 鏡高畫質圖版（01A/01B–05A/05B）、Apple Vision 像素級去背、Three.js 2.5D 深度運鏡與揮爪不帶動臉部、先交付 index.html 預覽確認後再輸出 MP4。
```

**Track B｜自動擷取產品官網與程式碼製作 SaaS 發表會影片（Mode 1B `capture` + `render`）：**

```text
請使用 shotflow (Mode 1B) 閱讀 ./my-saas 的程式碼，並從 https://myapp.example.com 擷取實際畫面截圖與品牌色票，製作一支 6 段式 16:9 Studio 潔淨風格的繁體中文產品發表會影片（含動態程式碼字卡、逐字同步旁白與 BGM 自動避讓），完成後執行 shotflow check 品管。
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

## 專案結構

```text
shotflow/
├── package.json
├── README.md                    # 英文預設說明文件
├── README.zh-TW.md              # 繁體中文說明文件
├── SKILL.md                     # AI Agent 執行規範與品質閘門
├── bin/
│   └── shotflow.mjs             # 原生 CLI：init | capture | render | check | doctor
├── engine/
│   ├── presets.mjs              # 影片格式、視覺預設與安全框
│   ├── tts.mjs                  # edge-tts 逐字時間軸 + macOS say 備援 + SRT
│   ├── capture.mjs              # Playwright 網站截圖與品牌色票擷取
│   ├── renderer.mjs             # 無頭 Chromium 影格渲染 + DOM 溢位檢查 + FFmpeg 混音
│   ├── check.mjs                # 自動品管（黑屏/凍結幀、-14 LUFS、4×3 總覽圖）
│   └── styles/
│       ├── index.mjs            # 35 種 2D Canvas 手繪風格配方
│       └── scene3d.mjs          # 10 種 3D 原生 Three.js 風格設定（STYLES_3D）
├── taipei_oldhouse_cafe_story_1c/ # Hybrid WebGL 2.5D 範例（皮克斯風格老屋咖啡館橘貓）
├── nightmarket_braised_pork_1c/   # Hybrid WebGL 2.5D 範例（日系手繪水彩赤柴 Haru）
├── scripts/
│   ├── setup.sh                 # 跨平台相依套件檢查與安裝
│   ├── analyze_ref_video.py     # Track C 參考影片影格與字幕分析
│   ├── render_ffmpeg.sh         # Mode 1A 純 FFmpeg 4 倍超取樣運鏡渲染器
│   └── render_subtitles.swift   # macOS CoreGraphics 比例字幕與品牌詞高亮
└── test/
    └── smoke.test.mjs           # Node.js 內建測試套件
```
