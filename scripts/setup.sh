#!/usr/bin/env bash
set -euo pipefail
REAL_HOME="${HOME:-$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || echo "")}"
VENV_DIR="${SHOTFLOW_VENV_DIR:-$HOME/.shotflow-venv}"
[[ ! -d "$VENV_DIR" && -d "$REAL_HOME/.shotflow-venv" ]] && VENV_DIR="$REAL_HOME/.shotflow-venv"
# Local narration voice (used with --offline, by name, and as the fallback): the piper "high" model
# (see engine/tts.mjs PIPER_DEFAULT_VOICES). The default voice is edge-tts, installed below as well.
PIPER_VOICE="en_US-lessac-high"
PIPER_DIR="${SHOTFLOW_PIPER_DIR:-$HOME/.shotflow-cache/piper}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$VENV_DIR/bin:$REAL_HOME/.shotflow-venv/bin:$PATH"

# ShotFlow Local Render & Reference-Video Setup Script
# Installs and verifies local dependencies for:
#   - Mode 1A / 5A (FFmpeg + Python piper / edge-tts)
#   - Mode 1B / 1C / 5B (FFmpeg + Node.js / Playwright / optional Remotion)
#   - Track C / ref (FFmpeg + yt-dlp + Python 3 for reference video analysis)
#
# Usage:
#   ./scripts/setup.sh --check
#   ./scripts/setup.sh --mode 1a
#   ./scripts/setup.sh --mode 1b [--with-remotion]
#   ./scripts/setup.sh --mode 1c
#   ./scripts/setup.sh --mode ref
#   ./scripts/setup.sh --mode all

MODE="all"
CHECK_ONLY=false
WITH_REMOTION=false

usage() {
  cat <<'EOF'
ShotFlow Local Setup Script

Usage:
  ./scripts/setup.sh [options]

Options:
  --mode <1a|1b|1c|ref|all> Target workflow mode (default: all; 5a/5b aliases also supported)
                              1a  = FFmpeg + piper TTS (Images + Ken Burns + TTS + SRT -> MP4)
                              1b  = FFmpeg + Node.js + Playwright/Remotion (Native slide engine -> MP4)
                              1c  = FFmpeg + piper TTS + Node.js + Playwright (Single-file Canvas/Three.js -> MP4)
                              ref = FFmpeg + yt-dlp + Python 3 (Reference video analysis, Track C)
                              all = Install dependencies for 1a, 1b, 1c, and ref
  --with-remotion           Also scaffold/verify Remotion CLI support for Mode 1B
  --check                   Check current environment without installing anything
  -h, --help                Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="${2:-}"
      shift 2
      ;;
    --with-remotion)
      WITH_REMOTION=true
      shift
      ;;
    --check)
      CHECK_ONLY=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

case "$MODE" in
  5a) MODE="1a" ;;
  5b) MODE="1b" ;;
esac

if [[ "$MODE" != "1a" && "$MODE" != "1b" && "$MODE" != "1c" && "$MODE" != "ref" && "$MODE" != "all" ]]; then
  echo "Invalid --mode: '$MODE'. Expected: 1a, 1b, 1c, ref, or all." >&2
  exit 1
fi

OS="$(uname -s)"
has_cmd() { command -v "$1" >/dev/null 2>&1; }

print_status() {
  local label="$1"
  local ok="$2"
  local detail="$3"
  if [[ "$ok" == "true" ]]; then
    printf "  [OK]   %-14s %s\n" "$label" "$detail"
  else
    printf "  [MISS] %-14s %s\n" "$label" "$detail"
  fi
}

check_env() {
  local missing=0
  echo "=== ShotFlow Environment Check ($OS) ==="

  if has_cmd ffmpeg && has_cmd ffprobe; then
    print_status "ffmpeg" "true" "$(ffmpeg -version | head -n 1)"
  else
    print_status "ffmpeg" "false" "Required for Mode 1A, 1B, 1C & Reference Video Analysis"
    missing=1
  fi

  if [[ "$MODE" == "1a" || "$MODE" == "1b" || "$MODE" == "1c" || "$MODE" == "ref" || "$MODE" == "all" ]]; then
    if has_cmd python3; then
      print_status "python3" "true" "$(python3 --version)"
    else
      print_status "python3" "false" "Required for narration (piper, edge-tts) & Track C (analyze_ref_video.py)"
      missing=1
    fi
  fi

  if [[ "$MODE" == "1a" || "$MODE" == "1b" || "$MODE" == "1c" || "$MODE" == "all" ]]; then
    # Narration: edge-tts (online) is the default voice; piper with its high-quality voice is the local one.
    local piper_bin=""
    if [[ -x "$VENV_DIR/bin/piper" ]]; then piper_bin="$VENV_DIR/bin/piper"; elif has_cmd piper; then piper_bin="$(command -v piper)"; fi
    local have_tts=0
    if [[ -n "$piper_bin" && -f "$PIPER_DIR/$PIPER_VOICE.onnx" && -f "$PIPER_DIR/$PIPER_VOICE.onnx.json" ]]; then
      print_status "piper" "true" "$piper_bin (voice $PIPER_VOICE)"
      have_tts=1
    elif [[ -n "$piper_bin" ]]; then
      print_status "piper" "false" "Voice $PIPER_VOICE missing in $PIPER_DIR (./scripts/setup.sh --mode $MODE downloads it)"
    else
      print_status "piper" "false" "Default narration voice not installed (./scripts/setup.sh --mode $MODE)"
    fi
    if [[ -x "$VENV_DIR/bin/edge-tts" ]]; then
      print_status "edge-tts" "true" "$VENV_DIR/bin/edge-tts (default narration voice, online)"
      have_tts=1
    elif has_cmd edge-tts; then
      print_status "edge-tts" "true" "$(command -v edge-tts) (default narration voice, online)"
      have_tts=1
    else
      print_status "edge-tts" "false" "Missing: the default narration voice (online); without it narration falls back to piper"
    fi
    if (( have_tts == 0 )); then
      if [[ "$OS" == "Darwin" ]] && has_cmd say; then
        echo "       Narration will fall back to the macOS 'say' voice until piper is installed."
      else
        echo "       No TTS engine: run ./scripts/setup.sh --mode $MODE or render with --no-tts"
        missing=1
      fi
    fi
  fi

  if [[ "$MODE" == "ref" || "$MODE" == "all" ]]; then
    if has_cmd yt-dlp; then
      print_status "yt-dlp" "true" "$(yt-dlp --version)"
    else
      # Optional: only reference-video URLs need it; local files work without it
      print_status "yt-dlp" "false" "Optional: only needed to analyze remote video URLs (YouTube/TikTok/etc.)"
    fi
  fi

  if [[ "$MODE" == "1b" || "$MODE" == "1c" || "$MODE" == "all" ]]; then
    if has_cmd node && has_cmd npm; then
      print_status "node / npm" "true" "node $(node -v), npm $(npm -v)"
    else
      print_status "node / npm" "false" "Required for Modes 1B/1C (HTML/Canvas/Three.js or Remotion)"
      missing=1
    fi

    if has_cmd npx; then
      print_status "npx" "true" "$(command -v npx)"
    else
      print_status "npx" "false" "Required to run Playwright / Remotion CLI"
      missing=1
    fi

    local repo_root
    repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
    if [[ -d "$repo_root/node_modules/playwright-core" ]]; then
      print_status "playwright" "true" "playwright-core installed"
    else
      print_status "playwright" "false" "Run 'npm install' in $repo_root (or ./scripts/setup.sh --mode 1b)"
      missing=1
    fi
    local chrome_found=""
    for c in "${SHOTFLOW_CHROME:-}" "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "/Applications/Chromium.app/Contents/MacOS/Chromium" \
             "$(command -v google-chrome 2>/dev/null || true)" "$(command -v chromium 2>/dev/null || true)" "$(command -v chromium-browser 2>/dev/null || true)"; do
      if [[ -n "$c" && -x "$c" ]]; then chrome_found="$c"; break; fi
    done
    if [[ -n "$chrome_found" ]]; then
      print_status "chrome" "true" "$chrome_found"
    else
      print_status "chrome" "false" "Install Chrome/Chromium or set SHOTFLOW_CHROME (needed to render frames)"
      missing=1
    fi
  fi

  return "$missing"
}

if [[ "$CHECK_ONLY" == "true" ]]; then
  if check_env; then
    echo "All required dependencies are ready (run 'node bin/shotflow.mjs doctor' for a full report)."
    exit 0
  else
    echo "Required dependencies are missing. Run: ./scripts/setup.sh --mode $MODE"
    exit 1
  fi
fi

install_pkg() {
  local brew_pkg="$1"
  local apt_pkg="$2"

  if [[ "$OS" == "Darwin" ]]; then
    if ! has_cmd brew; then
      echo "Homebrew is not installed. Install it from https://brew.sh and re-run this script." >&2
      exit 1
    fi
    brew install "$brew_pkg"
  elif [[ "$OS" == "Linux" ]]; then
    if has_cmd apt-get; then
      if [[ "$(id -u)" -eq 0 ]]; then
        apt-get update && apt-get install -y "$apt_pkg"
      else
        sudo apt-get update && sudo apt-get install -y "$apt_pkg"
      fi
    else
      echo "Unsupported Linux package manager. Please install '$apt_pkg' manually." >&2
      exit 1
    fi
  else
    echo "Unsupported OS: $OS. Please install '$brew_pkg' manually." >&2
    exit 1
  fi
}

echo "=== Installing ShotFlow dependencies (mode: $MODE) ==="

# 1. FFmpeg (required for 1A, 1B, 1C, and ref)
if ! has_cmd ffmpeg || ! has_cmd ffprobe; then
  echo "-> Installing ffmpeg..."
  install_pkg "ffmpeg" "ffmpeg"
else
  echo "-> ffmpeg already installed."
fi

# 2. Narration (Modes 1A, 1B, 1C): edge-tts (the default narration voice, online) and piper + its
#    high-quality English voice (the local voice: --offline, by name, fallback) in an isolated venv.
if [[ "$MODE" == "1a" || "$MODE" == "1b" || "$MODE" == "1c" || "$MODE" == "all" ]]; then
  if ! has_cmd python3; then
    echo "-> Installing python3..."
    install_pkg "python" "python3 python3-venv"
  fi
  if [[ ! -x "$VENV_DIR/bin/pip" ]]; then
    echo "-> Creating isolated virtualenv at $VENV_DIR..."
    python3 -m venv "$VENV_DIR"
    "$VENV_DIR/bin/pip" install --upgrade pip >/dev/null
  fi
  if [[ ! -x "$VENV_DIR/bin/piper" ]]; then
    echo "-> Installing piper (offline neural TTS)..."
    "$VENV_DIR/bin/pip" install -q --upgrade piper-tts
  else
    echo "-> piper already installed."
  fi
  if [[ ! -f "$PIPER_DIR/$PIPER_VOICE.onnx" || ! -f "$PIPER_DIR/$PIPER_VOICE.onnx.json" ]]; then
    echo "-> Downloading the piper voice $PIPER_VOICE (about 110 MB, from Hugging Face) to $PIPER_DIR..."
    mkdir -p "$PIPER_DIR"
    "$VENV_DIR/bin/python" -m piper.download_voices "$PIPER_VOICE" --download-dir "$PIPER_DIR"
  else
    echo "-> piper voice $PIPER_VOICE already installed."
  fi
  if [[ ! -x "$VENV_DIR/bin/edge-tts" ]] && ! has_cmd edge-tts; then
    echo "-> Installing edge-tts (the default narration voice, online)..."
    "$VENV_DIR/bin/pip" install -q --upgrade edge-tts
  elif [[ -x "$VENV_DIR/bin/edge-tts" ]]; then
    echo "-> Upgrading edge-tts in $VENV_DIR to prevent NoAudioReceived..."
    "$VENV_DIR/bin/pip" install -q --upgrade edge-tts || true
  else
    echo "-> edge-tts already installed."
  fi
fi

# 3. Track C (ref): yt-dlp for remote reference videos
if [[ "$MODE" == "ref" || "$MODE" == "all" ]]; then
  if ! has_cmd python3; then
    echo "-> Installing python3..."
    install_pkg "python" "python3"
  fi
  if ! has_cmd yt-dlp; then
    echo "-> Installing yt-dlp..."
    install_pkg "yt-dlp" "yt-dlp"
  else
    echo "-> yt-dlp already installed ($(yt-dlp --version))."
  fi
fi

# 4. Modes 1B & 1C: Node.js / npm + ShotFlow Native Engine deps (playwright-core)
if [[ "$MODE" == "1b" || "$MODE" == "1c" || "$MODE" == "all" ]]; then
  if ! has_cmd node || ! has_cmd npm; then
    echo "-> Installing Node.js..."
    install_pkg "node" "nodejs npm"
  else
    echo "-> Node.js already installed ($(node -v))."
  fi

  REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  if [[ -f "$REPO_ROOT/package.json" ]]; then
    echo "-> Installing ShotFlow Native Engine npm dependencies (playwright-core)..."
    (cd "$REPO_ROOT" && npm install --no-audit --no-fund)
    echo "-> Installing Playwright's ffmpeg build (used by 'shotflow record' video capture)..."
    (cd "$REPO_ROOT" && npx --no-install playwright-core install ffmpeg) || echo "   (skipped: 'shotflow record' will be unavailable until 'npx playwright-core install ffmpeg' succeeds)"
  fi

  if [[ "$WITH_REMOTION" == "true" ]]; then
    echo "-> Checking Remotion availability..."
    npx --yes remotion --version || true
  fi
fi

echo ""
check_env || true
echo ""
echo "Setup complete! Narration uses the piper voice $PIPER_VOICE by default ('node bin/shotflow.mjs voices' lists voices)."
