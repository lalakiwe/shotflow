#!/usr/bin/env bash
set -euo pipefail
REAL_HOME="${HOME:-$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || echo "")}"
export PATH="/opt/homebrew/bin:/usr/local/bin:${SHOTFLOW_VENV_DIR:-$HOME/.shotflow-venv}/bin:$REAL_HOME/.shotflow-venv/bin:$PATH"

# ShotFlow Mode 1A Local Renderer (Pure FFmpeg)
# Combines keyframe images (p01.png..pNN.png), optional per-segment audio (a01.mp3..aNN.mp3),
# optional subtitles.srt, and optional bgm.{mp3,wav,m4a,aac} into final.mp4 with smooth
# Ken Burns motion (zoom in, zoom out, pan right, pan left in rotation; a picture much taller or wider than
# the frame is travelled along instead; SHOTFLOW_MOVES=in,hold,left sets the move picture by picture) and
# hard cuts between segments, or dissolves and a closing fade with SHOTFLOW_TRANSITION=dissolve.
# Images are scaled to fill the frame; anything outside the target aspect ratio is cropped or panned across.
#
# Usage:
#   ./scripts/render_ffmpeg.sh <project_dir> [aspect_ratio] [default_sec]
# Example:
#   ./scripts/render_ffmpeg.sh ./my_video 9:16 5

PROJECT_DIR="${1:-.}"
ASPECT="${2:-9:16}"
DEFAULT_SEC="${3:-5}"
FPS=30

if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "Error: ffmpeg and ffprobe are required. Run ./scripts/setup.sh --mode 1a first." >&2
  exit 1
fi

case "$ASPECT" in
  9:16)  WIDTH=1080; HEIGHT=1920 ;;
  16:9)  WIDTH=1920; HEIGHT=1080 ;;
  1:1)   WIDTH=1080; HEIGHT=1080 ;;
  4:5)   WIDTH=1080; HEIGHT=1350 ;;
  *)
    echo "Unsupported aspect ratio '$ASPECT'. Use 9:16, 16:9, 1:1, or 4:5." >&2
    exit 1
    ;;
esac

if [[ "${SHOTFLOW_RES:-}" == "360p" ]]; then
  case "$ASPECT" in
    9:16) WIDTH=360; HEIGHT=640 ;;
    16:9) WIDTH=640; HEIGHT=360 ;;
    1:1)  WIDTH=360; HEIGHT=360 ;;
    4:5)  WIDTH=360; HEIGHT=450 ;;
  esac
fi
RAW_W="${SHOTFLOW_WIDTH:-$WIDTH}"
RAW_H="${SHOTFLOW_HEIGHT:-$HEIGHT}"
WIDTH=$(( (RAW_W > 0 ? RAW_W : 1080) / 2 * 2 ))
HEIGHT=$(( (RAW_H > 0 ? RAW_H : 1920) / 2 * 2 ))
if (( WIDTH < 2 )); then WIDTH=2; fi
if (( HEIGHT < 2 )); then HEIGHT=2; fi

shopt -s nullglob
IMAGES=("$PROJECT_DIR"/p[0-9][0-9].png "$PROJECT_DIR"/p[0-9][0-9].jpg "$PROJECT_DIR"/p[0-9][0-9].jpeg "$PROJECT_DIR"/p[0-9][0-9].webp)
shopt -u nullglob

if [[ ${#IMAGES[@]} -eq 0 ]]; then
  echo "No keyframe images found in '$PROJECT_DIR' matching p01.png (or .jpg/.webp)." >&2
  exit 1
fi

# Sort images naturally
SORTED_IMAGES=()
while IFS= read -r line; do
  SORTED_IMAGES+=("$line")
done < <(printf '%s\n' "${IMAGES[@]}" | sort)
IMAGES=("${SORTED_IMAGES[@]}")

WORK_DIR="$PROJECT_DIR/.shotflow_tmp"
trap 'rm -rf "$WORK_DIR"' EXIT
rm -rf "$WORK_DIR"
mkdir -p "$WORK_DIR"

CONCAT_LIST="$WORK_DIR/concat.txt"
: > "$CONCAT_LIST"

get_duration() {
  ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$1"
}

echo "Rendering ${#IMAGES[@]} segments at ${WIDTH}x${HEIGHT} (${FPS}fps)..."

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Compiles a Swift helper once and reuses it: the binary is cached under
# ${SHOTFLOW_CACHE_DIR:-~/.shotflow-cache}/bin, keyed by the source file's hash.
# Prints the binary path, or nothing when it cannot be built.
swift_cached_bin() {
  local src="$1"
  local name hash cache_dir bin tmp
  name="$(basename "${src%.swift}")"
  hash="$(shasum -a 256 "$src" 2>/dev/null | cut -c1-16)"
  cache_dir="${SHOTFLOW_CACHE_DIR:-$REAL_HOME/.shotflow-cache}/bin"
  bin="$cache_dir/${name}-${hash}"
  if [[ -n "$hash" && -x "$bin" ]]; then
    printf '%s' "$bin"
    return 0
  fi
  command -v swiftc >/dev/null 2>&1 || return 0
  if [[ -z "$hash" ]] || ! mkdir -p "$cache_dir" 2>/dev/null; then
    bin="$WORK_DIR/$name" # cache unavailable: build into the work dir for this run only
  fi
  tmp="${bin}.tmp.$$"
  if swiftc -O "$src" -o "$tmp" >&2 && mv "$tmp" "$bin"; then
    # Drop binaries built from older versions of this source so the cache does not grow.
    find "$(dirname "$bin")" -maxdepth 1 -type f -name "${name}-*" ! -name "$(basename "$bin")" -delete 2>/dev/null || true
    printf '%s' "$bin"
  else
    rm -f "$tmp"
  fi
}

KB_BIN=""
if [[ "$(uname -s)" == "Darwin" ]] && [[ -f "$SCRIPT_DIR/render_kenburns.swift" ]]; then
  KB_BIN="$(swift_cached_bin "$SCRIPT_DIR/render_kenburns.swift")"
fi

# Shared encode settings (keep in sync with engine/encode.mjs): limited-range BT.709 yuv420p,
# converted exactly once per segment and tagged, closed 2-second GOP.
COLOR_VF="scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709"
GOP=$((FPS * 2))
X264_ARGS=(-c:v libx264 -preset medium -crf 18 -profile:v high -pix_fmt yuv420p -g "$GOP" -keyint_min "$GOP" -sc_threshold 0
  -x264-params rc-lookahead=20
  -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709)
AUDIO_RATE=48000
# MP4 edit lists use the movie timescale (default 1/1000 s); a multiple of the frame rate keeps clip lengths exact.
TIMESCALE_ARGS=(-movie_timescale $((FPS * 1000)))

# Segment clips are video-only. Every segment's audio is placed on one master track at the
# exact frame-derived start of its segment, so audio cannot drift at cuts.
exec 3>&1 # lets helper processes inside pipelines write notes to this script's stdout
idx=0
cum_frames=0
audio_count=0
AUDIO_INPUTS=()
AUDIO_FILTERS=""
AUDIO_LABELS=""
# Transitions: hard cuts by default. SHOTFLOW_TRANSITION=dissolve blends each still into the next over
# SHOTFLOW_DISSOLVE_SEC (default 0.5 s) starting at the cut, and fades the last frames to black; the video
# keeps its length and every narration clip its place, because each still is simply rendered a little longer.
TRANSITION="${SHOTFLOW_TRANSITION:-cut}"
DISSOLVE_SEC="${SHOTFLOW_DISSOLVE_SEC:-0.5}"
if [[ "$TRANSITION" != "cut" && "$TRANSITION" != "dissolve" ]]; then
  echo "Error: SHOTFLOW_TRANSITION must be cut or dissolve (got '$TRANSITION')." >&2
  exit 1
fi
DISSOLVE_FRAMES=0
if [[ "$TRANSITION" == "dissolve" ]]; then
  DISSOLVE_FRAMES="$(awk -v d="$DISSOLVE_SEC" -v f="$FPS" 'BEGIN { n = int(d * f + 0.5); if (n < 2) n = 2; printf "%d", n }')"
fi
SEG_CLIPS=()
SEG_FRAMES=()
IMAGE_COUNT="${#IMAGES[@]}"

# The move of each picture: by default they rotate (zoom in, zoom out, pan right, pan left).
# SHOTFLOW_MOVES=in,hold,left sets them picture by picture; "auto" or a missing entry keeps the rotation.
MOVE_NAMES="auto, in, out, right, left, up, down, hold"
MOVES=()
if [[ -n "${SHOTFLOW_MOVES:-}" ]]; then
  IFS=',' read -r -a MOVES <<< "${SHOTFLOW_MOVES// /}"
  for i in "${!MOVES[@]}"; do
    case "${MOVES[$i]}" in
      auto|in|out|right|left|up|down|hold|"") ;;
      *) echo "Error: SHOTFLOW_MOVES: unknown move '${MOVES[$i]}' for picture $((i + 1)). Moves: ${MOVE_NAMES}." >&2; exit 1 ;;
    esac
  done
  echo "  moves: $(printf '%s' "${SHOTFLOW_MOVES// /}" | sed 's/,/, /g')"
fi

for img in "${IMAGES[@]}"; do
  idx=$((idx + 1))
  base="$(basename "${img%.*}")" # e.g., p01
  num="${base#p}"                 # e.g., 01
  clip="$WORK_DIR/seg_${num}.mp4"

  # Check for matching segment audio (a01.mp3 / a01.wav / a01.m4a)
  audio=""
  for ext in mp3 wav m4a aac; do
    if [[ -f "$PROJECT_DIR/a${num}.${ext}" ]]; then
      audio="$PROJECT_DIR/a${num}.${ext}"
      break
    fi
  done

  if [[ -n "$audio" ]]; then
    raw_dur="$(get_duration "$audio")"
    dur="$(awk -v d="$raw_dur" 'BEGIN { printf "%.2f", d + 0.5 }')"
  else
    dur="$DEFAULT_SEC"
  fi

  # Whole frames per segment (rounded, at least one); the segment length is derived from them.
  frames="$(awk -v d="$dur" -v f="$FPS" 'BEGIN { n = int(d * f + 0.5); if (n < 1) n = 1; printf "%d", n }')"
  seg_dur="$(awk -v n="$frames" -v f="$FPS" 'BEGIN { printf "%.6f", n / f }')"

  if [[ -n "$audio" ]]; then
    start_samples="$(awk -v n="$cum_frames" -v f="$FPS" -v r="$AUDIO_RATE" 'BEGIN { printf "%d", n / f * r + 0.5 }')"
    AUDIO_INPUTS+=(-i "$audio")
    AUDIO_FILTERS+="[${audio_count}:a]aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${start_samples}S:all=1[t${audio_count}];"
    AUDIO_LABELS+="[t${audio_count}]"
    audio_count=$((audio_count + 1))
  fi
  cum_frames=$((cum_frames + frames))
  SEG_CLIPS+=("$clip")
  SEG_FRAMES+=("$frames")
  # With dissolves every still but the last is rendered DISSOLVE_FRAMES longer: the extra frames are what
  # the next still fades in over.
  render_frames="$frames"
  if (( DISSOLVE_FRAMES > 0 && idx < IMAGE_COUNT )); then
    render_frames=$((frames + DISSOLVE_FRAMES))
  fi
  render_dur="$(awk -v n="$render_frames" -v f="$FPS" 'BEGIN { printf "%.6f", n / f }')"

  move="${MOVES[$((idx - 1))]:-auto}"
  if [[ -n "$KB_BIN" ]]; then
    # Motion rotates through zoom in, zoom out, pan right, pan left.
    px0="0"; px1="0"; py0="0"; py1="0"
    case $(( (idx - 1) % 4 )) in
      0) z0="1.0";  z1="1.18" ;;
      1) z0="1.18"; z1="1.0" ;;
      2) z0="1.12"; z1="1.16"; px0="-1"; px1="1" ;;
      3) z0="1.16"; z1="1.12"; px0="1";  px1="-1" ;;
    esac
    # A picture much taller (or wider) than the frame would lose most of itself to the crop: travel along it
    # instead (down or up, right or left, alternating), so the whole picture is seen during the segment.
    sweep="$(sips -g pixelWidth -g pixelHeight "$img" 2>/dev/null | awk -v w="$WIDTH" -v h="$HEIGHT" '
      /pixelWidth/ { iw = $2 } /pixelHeight/ { ih = $2 }
      END { if (iw > 0 && ih > 0) { r = (iw / ih) / (w / h); if (r < 0.6) print "y"; else if (r > 1.0 / 0.6) print "x" } }')"
    if [[ "$sweep" == "y" ]]; then
      z0="1.02"; z1="1.06"; px0="0"; px1="0"
      if (( idx % 2 == 1 )); then py0="-1"; py1="1"; else py0="1"; py1="-1"; fi
    elif [[ "$sweep" == "x" ]]; then
      z0="1.02"; z1="1.06"
      if (( idx % 2 == 1 )); then px0="-1"; px1="1"; else px0="1"; px1="-1"; fi
    fi
    # A move chosen for this picture replaces the rotation and the travel.
    case "$move" in
      in)    z0="1.0";  z1="1.18"; px0="0"; px1="0"; py0="0"; py1="0" ;;
      out)   z0="1.18"; z1="1.0";  px0="0"; px1="0"; py0="0"; py1="0" ;;
      right) z0="1.12"; z1="1.16"; px0="-1"; px1="1"; py0="0"; py1="0" ;;
      left)  z0="1.16"; z1="1.12"; px0="1"; px1="-1"; py0="0"; py1="0" ;;
      down)  z0="1.12"; z1="1.16"; px0="0"; px1="0"; py0="-1"; py1="1" ;;
      up)    z0="1.16"; z1="1.12"; px0="0"; px1="0"; py0="1"; py1="-1" ;;
      hold)  z0="1.0";  z1="1.0";  px0="0"; px1="0"; py0="0"; py1="0" ;;
    esac
    # The helper reports heavy aspect crops on stderr (fd 3 is this script's stdout); no extra probe process needed.
    SHOTFLOW_CROP_NOTE="$ASPECT" "$KB_BIN" "$img" "$WIDTH" "$HEIGHT" "$FPS" "$render_dur" "$z0" "$z1" "$px0" "$px1" "$py0" "$py1" 2>&3 | \
      ffmpeg -y -v error -f rawvideo -pix_fmt bgra -s "${WIDTH}x${HEIGHT}" -r "$FPS" -i - \
        -frames:v "$render_frames" -vf "$COLOR_VF" "${X264_ARGS[@]}" "${TIMESCALE_ARGS[@]}" -r "$FPS" -an \
        "$clip"
  else
    # Tell the user when a still will lose a lot of picture to the aspect-fill crop.
    img_dims="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x "$img" 2>/dev/null | head -n 1 || true)"
    if [[ "$img_dims" =~ ^([0-9]+)x([0-9]+)$ ]]; then
      crop_pct="$(awk -v iw="${BASH_REMATCH[1]}" -v ih="${BASH_REMATCH[2]}" -v ow="$WIDTH" -v oh="$HEIGHT" 'BEGIN { a = iw / ih; b = ow / oh; r = (a > b) ? b / a : a / b; printf "%d", (1 - r) * 100 + 0.5 }')"
      if (( crop_pct >= 20 )); then
        echo "  Note: $(basename "$img") is ${img_dims}; about ${crop_pct}% of it falls outside the ${ASPECT} frame (pan segments sweep across it, zoom segments crop to the center)."
      fi
    fi
    # Fallback: Supersample 4x before zoompan when Swift/CoreGraphics is unavailable
    UP_W=$((WIDTH * 4))
    UP_H=$((HEIGHT * 4))
    if [[ "$move" == "auto" || -z "$move" ]]; then
      case $(( idx % 4 )) in 1) move="in" ;; 2) move="out" ;; 3) move="right" ;; *) move="left" ;; esac
    fi
    zp_tail="d=${frames}:s=${UP_W}x${UP_H}:fps=${FPS}"
    case "$move" in
      in)    zp="zoompan=z='1.0+0.18*(on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':${zp_tail}" ;;
      out)   zp="zoompan=z='1.18-0.18*(on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':${zp_tail}" ;;
      right) zp="zoompan=z='1.10+0.08*(on/${frames})':x='(iw-iw/zoom)*(on/${frames})':y='ih/2-(ih/zoom/2)':${zp_tail}" ;;
      left)  zp="zoompan=z='1.10+0.08*(on/${frames})':x='(iw-iw/zoom)*(1-on/${frames})':y='ih/2-(ih/zoom/2)':${zp_tail}" ;;
      down)  zp="zoompan=z='1.10+0.08*(on/${frames})':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*(on/${frames})':${zp_tail}" ;;
      up)    zp="zoompan=z='1.10+0.08*(on/${frames})':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*(1-on/${frames})':${zp_tail}" ;;
      hold)  zp="zoompan=z='1.0':x='0':y='0':${zp_tail}" ;;
    esac

    vf="scale=${UP_W}:${UP_H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${UP_W}:${UP_H},${zp},scale=${WIDTH}:${HEIGHT}:flags=lanczos,${COLOR_VF}"
    ffmpeg -y -v error -i "$img" \
      -frames:v "$frames" -vf "$vf" "${X264_ARGS[@]}" "${TIMESCALE_ARGS[@]}" -r "$FPS" -an \
      "$clip"
  fi

  abs_clip="$(cd "$(dirname "$clip")" && pwd)/$(basename "$clip")"
  printf "file '%s'\n" "$(printf '%s' "$abs_clip" | sed "s/'/'\\\\''/g")" >> "$CONCAT_LIST"
  echo "  -> Built seg_${num}.mp4 (${seg_dur}s, ${frames} frames)"
done

TOTAL_SEC="$(awk -v n="$cum_frames" -v f="$FPS" 'BEGIN { printf "%.6f", n / f }')"
# -t for the final mux: 20 microseconds of slack so six-decimal rounding never trims the last frame
# (and the audio does not run measurably past the picture)
MUX_T="$(awk -v n="$cum_frames" -v f="$FPS" 'BEGIN { printf "%.6f", n / f + 0.00002 }')"
MERGED="$WORK_DIR/merged.mp4"
if (( DISSOLVE_FRAMES == 0 || IMAGE_COUNT < 2 )); then
  ffmpeg -y -v error -f concat -safe 0 -i "$CONCAT_LIST" -c copy "${TIMESCALE_ARGS[@]}" "$MERGED"
else
  # Each dissolve starts at the original cut (the end of the earlier still's own frames) and lasts
  # DISSOLVE_FRAMES; the closing fade takes the last DISSOLVE_FRAMES of the video.
  XF_INPUTS=(); XF_GRAPH=""; prev="[0:v]"; acc=0
  for i in "${!SEG_CLIPS[@]}"; do XF_INPUTS+=(-i "${SEG_CLIPS[$i]}"); done
  d_sec="$(awk -v n="$DISSOLVE_FRAMES" -v f="$FPS" 'BEGIN { printf "%.6f", n / f }')"
  for (( i = 1; i < IMAGE_COUNT; i++ )); do
    acc=$((acc + SEG_FRAMES[i - 1]))
    off="$(awk -v n="$acc" -v f="$FPS" 'BEGIN { printf "%.6f", n / f }')"
    XF_GRAPH+="${prev}[${i}:v]xfade=transition=fade:duration=${d_sec}:offset=${off}[x${i}];"
    prev="[x${i}]"
  done
  end_st="$(awk -v n="$cum_frames" -v d="$DISSOLVE_FRAMES" -v f="$FPS" 'BEGIN { printf "%.6f", (n - d) / f }')"
  XF_GRAPH+="${prev}fade=t=out:st=${end_st}:d=${d_sec},${COLOR_VF}[vout]"
  ffmpeg -y -v error "${XF_INPUTS[@]}" -filter_complex "$XF_GRAPH" -map "[vout]" -frames:v "$cum_frames" \
    "${X264_ARGS[@]}" "${TIMESCALE_ARGS[@]}" -r "$FPS" -an "$MERGED"
fi

# One audio master, exactly as long as the picture
MASTER="$WORK_DIR/audio_master.wav"
if (( audio_count == 0 )); then
  ffmpeg -y -v error -f lavfi -i "anullsrc=r=${AUDIO_RATE}:cl=stereo" -t "$TOTAL_SEC" -c:a pcm_s16le "$MASTER"
else
  if (( audio_count == 1 )); then
    MIX="${AUDIO_LABELS}anull"
  else
    MIX="${AUDIO_LABELS}amix=inputs=${audio_count}:duration=longest:dropout_transition=0:normalize=0"
  fi
  ffmpeg -y -v error "${AUDIO_INPUTS[@]}" \
    -filter_complex "${AUDIO_FILTERS}${MIX},apad=whole_dur=${TOTAL_SEC},atrim=0:${TOTAL_SEC}[out]" \
    -map "[out]" -ar "$AUDIO_RATE" -ac 2 -c:a pcm_s16le "$MASTER"
fi
AUDIO_SRC="$MASTER"
HAS_SOUND=0
if (( audio_count > 0 )); then HAS_SOUND=1; fi

# Optional BGM mixing: the bed sits at 18% under the voiceover and comes up 2.5x in pauses
# (same sidechain ducking graph as engine/audio.mjs bgmDuckGraph).
BGM=""
for ext in mp3 wav m4a aac; do
  if [[ -f "$PROJECT_DIR/bgm.${ext}" ]]; then
    BGM="$PROJECT_DIR/bgm.${ext}"
    break
  fi
done
if [[ -n "$BGM" ]]; then
  echo "Mixing background music ($(basename "$BGM"))..."
  WITH_BGM="$WORK_DIR/audio_with_bgm.wav"
  # Fit the bed to the video inside the filter graph (same rules as engine/audio.mjs bedFitChain): repeat it
  # when it is shorter (never for a last piece under a second), pad, cut to length, fade out over the last 0.5 s.
  BED_SEC="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$BGM")"
  BED_FIT="$(awk -v b="$BED_SEC" -v t="$TOTAL_SEC" -v r="$AUDIO_RATE" 'BEGIN {
    chain = ""
    if (b > 0 && b < t) { plays = int(t / b); if (t - plays * b >= 1.0) plays++; if (plays > 1) chain = sprintf("aloop=loop=%d:size=%d,", plays - 1, int(b * r)) }
    fade = 0.5; if (fade > t / 2) fade = t / 2
    printf "%sapad=whole_dur=%s,atrim=0:%s,afade=t=out:st=%.6f:d=%.6f", chain, t, t, t - fade, fade
  }')"
  ffmpeg -y -v error -i "$MASTER" -i "$BGM" \
    -filter_complex "[1:a]aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,${BED_FIT},volume=0.45[bed];[0:a]asplit=2[vox][keyraw];[keyraw]apad=pad_dur=2[key];[bed][key]sidechaincompress=threshold=0.03:ratio=5:attack=15:release=350[duck];[vox][duck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]" \
    -map "[aout]" -t "$TOTAL_SEC" -ar "$AUDIO_RATE" -ac 2 -c:a pcm_s16le "$WITH_BGM"
  AUDIO_SRC="$WITH_BGM"
  HAS_SOUND=1
fi

# Loudness: measure first, then apply one fixed gain to reach -14 LUFS (same as engine/audio.mjs
# loudnessFilter). When that gain would push peaks past -1.5 dBTP a look-ahead limiter catches them.
# A second loudnorm pass is not used: it silently switches to a dynamic mode that rides the gain and
# drops up to 100 ms of audio near the end. Pure digital silence is left alone.
AUDIO_FILTER="anull"
if (( HAS_SOUND == 1 )); then
  LN_JSON="$(ffmpeg -hide_banner -nostats -i "$AUDIO_SRC" -af "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')"
  ln_get() { printf '%s\n' "$LN_JSON" | sed -n "s/.*\"$1\" *: *\"\([^\"]*\)\".*/\1/p" | head -n 1; }
  M_I="$(ln_get input_i)"; M_TP="$(ln_get input_tp)"
  if [[ -n "$M_I" && "$M_I" != "-inf" && -n "$M_TP" ]] && awk -v i="$M_I" 'BEGIN { exit !(i > -70) }'; then
    GAIN_DB="$(awk -v i="$M_I" 'BEGIN { printf "%.2f", -14 - i }')"
    AUDIO_FILTER="volume=${GAIN_DB}dB"
    if awk -v tp="$M_TP" -v g="$GAIN_DB" 'BEGIN { exit !(tp + g > -1.5) }'; then
      # limit at -2.5 dBFS (1 dB under the true-peak target); the limiter delays by its 5 ms look-ahead minus one sample
      AUDIO_FILTER="${AUDIO_FILTER},aresample=48000,apad=pad_dur=0.005,alimiter=limit=0.7499:attack=5:release=50:level=false,atrim=start_sample=239,asetpts=PTS-STARTPTS"
    fi
  fi
fi
AUDIO_ARGS=(-af "$AUDIO_FILTER" -c:a aac -b:a 192k -ar 44100 -ac 2)
TAG_VF="setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709"

mux_copy() {
  ffmpeg -y -v error -i "$MERGED" -i "$AUDIO_SRC" -map 0:v -map 1:a \
    -c:v copy "${AUDIO_ARGS[@]}" -t "$MUX_T" "${TIMESCALE_ARGS[@]}" -movflags +faststart "$FINAL_OUT"
}

# Optional SRT subtitle burn-in (libass -> macOS Swift PNG overlay -> soft mov_text fallback).
# The picture is already limited-range BT.709, so no branch converts the range again.
FINAL_OUT="$PROJECT_DIR/final.mp4"
if [[ -f "$PROJECT_DIR/subtitles.srt" ]]; then
  MERGED_ABS="$(cd "$(dirname "$MERGED")" && pwd)/$(basename "$MERGED")"
  AUDIO_ABS="$(cd "$(dirname "$AUDIO_SRC")" && pwd)/$(basename "$AUDIO_SRC")"
  if ffmpeg -filters 2>/dev/null | grep -qE "\bsubtitles\b"; then
    echo "Burning in subtitles (subtitles.srt)..."
    (
      cd "$PROJECT_DIR"
      ffmpeg -y -v error -i "$MERGED_ABS" -i "$AUDIO_ABS" -map 0:v -map 1:a \
        -vf "subtitles=subtitles.srt:force_style='FontSize=14,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=1.5,MarginV=70',${TAG_VF}" \
        "${X264_ARGS[@]}" "${AUDIO_ARGS[@]}" -t "$MUX_T" "${TIMESCALE_ARGS[@]}" -movflags +faststart \
        "final.mp4"
    )
  elif [[ "$(uname -s)" == "Darwin" ]] && [[ -f "$SCRIPT_DIR/render_subtitles.swift" ]] && SUB_BIN="$(swift_cached_bin "$SCRIPT_DIR/render_subtitles.swift")" && [[ -n "$SUB_BIN" ]]; then
    # Text is 5% of the frame's short side in PingFang TC (CJK) or Helvetica Neue. To change it:
    #   SHOTFLOW_SUB_FONT_SIZE=<pixels>   SHOTFLOW_SUB_FONT=<font name, e.g. PingFangTC-Semibold>
    echo "Burning in proportional subtitles via CoreGraphics overlay..."
    SUB_DIR="$WORK_DIR/subs"
    MANIFEST_JSON="$("$SUB_BIN" "$PROJECT_DIR/subtitles.srt" "$SUB_DIR" "$WIDTH" "$HEIGHT")"
    # All cues become ONE overlay stream: a concat list of the cue PNGs with transparent gaps between
    # them. (One FFmpeg input per cue runs out of file descriptors at a few dozen cues.)
    BLANK_PNG="$SUB_DIR/blank.png"
    SUB_LIST="$SUB_DIR/overlay.txt"
    mkdir -p "$SUB_DIR"
    ffmpeg -y -v error -f lavfi -i "color=c=black@0.0:s=${WIDTH}x${HEIGHT},format=rgba" -frames:v 1 "$BLANK_PNG"
    CUE_COUNT="$(BLANK_PNG="$BLANK_PNG" SUB_LIST="$SUB_LIST" TOTAL_SEC="$TOTAL_SEC" python3 -c '
import json, os, sys
cues = sorted(json.load(sys.stdin), key=lambda c: float(c["start"]))
total = float(os.environ["TOTAL_SEC"])
blank = os.path.abspath(os.environ["BLANK_PNG"])
quote = lambda p: "file \x27" + os.path.abspath(p).replace("\x27", "\x27\\\x27\x27") + "\x27"
lines, cursor, used = [], 0.0, 0
for cue in cues:
    start = max(cursor, float(cue["start"]))
    end = min(total, float(cue["end"]))
    if end - start < 0.001:
        continue
    if start - cursor >= 0.001:
        lines += [quote(blank), "duration %.6f" % (start - cursor)]
    lines += [quote(cue["file"]), "duration %.6f" % (end - start)]
    cursor, used = end, used + 1
if total - cursor >= 0.001:
    lines += [quote(blank), "duration %.6f" % (total - cursor)]
lines.append(quote(blank))  # the concat demuxer needs a last entry to honor the previous duration
open(os.environ["SUB_LIST"], "w").write("\n".join(lines) + "\n")
print(used)
' <<< "$MANIFEST_JSON")"

    if [[ "${CUE_COUNT:-0}" -gt 0 ]]; then
      # The RGBA overlay is converted to the picture's range and matrix before blending.
      ffmpeg -y -v error -i "$MERGED_ABS" -f concat -safe 0 -i "$SUB_LIST" -i "$AUDIO_ABS" \
        -filter_complex "[1:v]scale=out_range=tv:out_color_matrix=bt709,format=yuva420p[subs];[0:v][subs]overlay=0:0:format=yuv420:eof_action=pass[burned];[burned]format=yuv420p,${TAG_VF}[vfinal]" \
        -map "[vfinal]" -map "2:a" \
        "${X264_ARGS[@]}" "${AUDIO_ARGS[@]}" -t "$MUX_T" \
        "${TIMESCALE_ARGS[@]}" -movflags +faststart \
        "$FINAL_OUT"
    else
      mux_copy
    fi
  else
    echo "FFmpeg 'subtitles' filter (libass) not built in; embedding subtitles.srt as soft mov_text track..."
    ffmpeg -y -v error -i "$MERGED_ABS" -i "$AUDIO_ABS" -i "$PROJECT_DIR/subtitles.srt" \
      -map 0:v -map 1:a -map 2:s \
      -c:v copy "${AUDIO_ARGS[@]}" \
      -c:s mov_text -metadata:s:s:0 language=eng -t "$MUX_T" "${TIMESCALE_ARGS[@]}" -movflags +faststart \
      "$FINAL_OUT"
  fi
else
  mux_copy
fi

echo "Done! Output saved to: $FINAL_OUT"
