#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:${HOME}/.shotflow-venv/bin:${PATH}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/Users/vince/Development/.playwright-browsers}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

mkdir -p audio frames out
STYLE_ID="${1:-storybook-3d}"
FPS=30
WIDTH=1080
HEIGHT=1920

SHOTFLOW_CLI=$(find "$HOME" -maxdepth 4 -path "*/shotflow/bin/shotflow.mjs" 2>/dev/null | head -n1 || true)
SHOTFLOW_REPO="${SHOTFLOW_CLI%/bin/shotflow.mjs}"
export NODE_PATH="$(pwd)/node_modules:${SHOTFLOW_REPO:+$SHOTFLOW_REPO/node_modules:}$(npm root -g):${NODE_PATH:-}"

if ! node -e 'require("playwright-core")' 2>/dev/null; then
  npm install --no-save playwright-core >/dev/null
  npx playwright install chromium >/dev/null
fi

tts_gen() {
  local out="$1"
  local text="$2"
  local v1="zh-TW-HsiaoChenNeural"
  local v2="zh-TW-YunJheNeural"
  local edge_bin="${HOME}/.shotflow-venv/bin/edge-tts"
  if [[ -x "$edge_bin" ]]; then
    "$edge_bin" --voice "$v1" --rate=-10% --pitch=-2Hz --text "$text" --write-media "$out" 2>/dev/null && return 0
    "$edge_bin" --voice "$v2" --rate=-8% --text "$text" --write-media "$out" 2>/dev/null && return 0
  fi
  if command -v say >/dev/null 2>&1; then
    local aiff="${out%.mp3}.aiff"
    say -v Meijia -o "$aiff" "$text"
    ffmpeg -y -v error -i "$aiff" -c:a libmp3lame -b:a 192k "$out"
    rm -f "$aiff"
    return 0
  fi
  echo "No TTS engine available" >&2
  return 1
}

tts_gen "audio/a01.mp3" "轉進台北安靜的巷弄，推開那扇帶著鐵窗花的老木門。"
tts_gen "audio/a02.mp3" "木頭桌邊，手搖磨豆機慢慢轉出深焙的堅果香氣。"
tts_gen "audio/a03.mp3" "細細的水柱畫著圓，把時間和焦躁一起沖淡。"
tts_gen "audio/a04.mp3" "磨石子地上，老貓在午後的陽光裡安靜打盹。"
tts_gen "audio/a05.mp3" "夜色亮起串燈，這座城市總有一盞燈為你留著。"

# Measure exact audio durations via ffprobe and patch index.html + build audio delays
python3 - << 'EOF'
import json, subprocess, re
from pathlib import Path

files = ["audio/a01.mp3", "audio/a02.mp3", "audio/a03.mp3", "audio/a04.mp3", "audio/a05.mp3"]
cursor = 0.0
delays = []
beats_meta = []
for i, f in enumerate(files):
    dur = float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", f],
        text=True
    ).strip())
    start = round(cursor, 3)
    delay_ms = round((cursor + 0.25) * 1000)
    end = round(cursor + 0.25 + dur + 0.75, 3)
    delays.append(delay_ms)
    beats_meta.append((start, end))
    cursor = end

total = round(cursor, 3)
Path("audio/sync.json").write_text(json.dumps({"total": total, "delays": delays, "beats": beats_meta}))

html_path = Path("index.html")
s = html_path.read_text()
s = re.sub(r"let TOTAL_DURATION = [\d.]+;", f"let TOTAL_DURATION = {total};", s)
for idx, (st, en) in enumerate(beats_meta):
    bid = f"{idx+1:02d}"
    s = re.sub(rf'(\{{ id: "{bid}", start:\s*)[\d.]+(,\s*end:\s*)[\d.]+', rf'\g<1>{st}\g<2>{en}', s)
html_path.write_text(s)
print(f"Synced {len(files)} beats -> total {total}s")
EOF

TOTAL_DUR=$(python3 -c 'import json; print(json.load(open("audio/sync.json"))["total"])')

# Render frames + export OfflineAudioContext SFX
node - << EOF
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--enable-webgl", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: ${WIDTH}, height: ${HEIGHT} }, deviceScaleFactor: 1 });
  await page.goto("file://" + path.resolve("index.html") + "?render=1&style=${STYLE_ID}", { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__hybridReady === true, { timeout: 20000 });
  const totalFrames = Math.ceil(${TOTAL_DUR} * ${FPS});
  for (let f = 0; f < totalFrames; f++) {
    const t = f / ${FPS};
    await page.evaluate((curT) => window.renderAtTime(curT), t);
    await page.screenshot({ path: \`frames/f_\${String(f).padStart(5, "0")}.jpg\`, type: "jpeg", quality: 92 });
  }
  const sfxB64 = await page.evaluate(() => window.exportSfxWav());
  fs.writeFileSync("audio/sfx_master.wav", Buffer.from(sfxB64, "base64"));
  await browser.close();
})();
EOF

# Mix TTS + SFX + normalize -14 LUFS
DELAYS_STR=$(python3 -c 'import json; d=json.load(open("audio/sync.json"))["delays"]; print(" ".join(str(x) for x in d))')
read -r D1 D2 D3 D4 D5 <<< "$DELAYS_STR"

ffmpeg -y -v error \
  -i audio/a01.mp3 -i audio/a02.mp3 -i audio/a03.mp3 -i audio/a04.mp3 -i audio/a05.mp3 -i audio/sfx_master.wav \
  -filter_complex "[0:a]adelay=${D1}|${D1}[a0];[1:a]adelay=${D2}|${D2}[a1];[2:a]adelay=${D3}|${D3}[a2];[3:a]adelay=${D4}|${D4}[a3];[4:a]adelay=${D5}|${D5}[a4];[5:a]volume=0.35[sfx];[a0][a1][a2][a3][a4][sfx]amix=inputs=6:duration=longest:normalize=0,apad=whole_dur=${TOTAL_DUR},loudnorm=I=-14:TP=-1.5:LRA=11[aout]" \
  -map "[aout]" -c:a aac -b:a 192k audio/master.m4a

ffmpeg -y -v error -framerate "$FPS" -i frames/f_%05d.jpg -i audio/master.m4a \
  -c:v libx264 -pix_fmt yuv420p -c:a copy -shortest out/final.mp4

if [[ -n "$SHOTFLOW_CLI" ]]; then
  node "$SHOTFLOW_CLI" check out/final.mp4 --json --contact-sheet out/sheet.jpg
fi
echo "Rendered: $SCRIPT_DIR/out/final.mp4"
