#!/usr/bin/env bash
set -euo pipefail

# ShotFlow multi-agent skill installer
# Usage: ./scripts/install_agents.sh [--agents claude,codex,cursor,windsurf,gemini,all] [--link] [--dry-run] [--no-deps]
# Copy mode installs SKILL.md plus everything the CLI needs (bin/, engine/, scripts/, package files)
# and then runs `npm ci --omit=dev` in the destination unless --no-deps is given.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENTS="all"
USE_LINK=0
DRY_RUN=0
INSTALL_DEPS=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --agents)
      AGENTS="${2:-all}"
      shift 2
      ;;
    --link)
      USE_LINK=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --no-deps)
      INSTALL_DEPS=0
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--agents claude,codex,cursor,windsurf,gemini,all] [--link] [--dry-run] [--no-deps]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "$AGENTS" == "all" ]]; then
  AGENTS="claude,codex,cursor,windsurf,gemini"
fi

target_dir_for() {
  case "$1" in
    claude)   echo "${HOME}/.claude/skills/shotflow" ;;
    codex)    echo "${HOME}/.codex/skills/shotflow" ;;
    cursor)   echo "${HOME}/.cursor/skills/shotflow" ;;
    windsurf) echo "${HOME}/.codeium/windsurf/skills/shotflow" ;;
    gemini)   echo "${HOME}/.gemini/skills/shotflow" ;;
    *)
      echo "Unsupported agent: $1" >&2
      return 1
      ;;
  esac
}

IFS=',' read -ra AGENT_LIST <<< "$AGENTS"
for agent in "${AGENT_LIST[@]}"; do
  agent="$(echo "$agent" | xargs)"
  [[ -z "$agent" ]] && continue
  DEST="$(target_dir_for "$agent")"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] $agent -> $DEST ($([[ "$USE_LINK" -eq 1 ]] && echo 'symlink' || echo 'copy'))"
    continue
  fi

  mkdir -p "$(dirname "$DEST")"
  if [[ "$USE_LINK" -eq 1 ]]; then
    rm -rf "$DEST"
    ln -s "$REPO_DIR" "$DEST"
    echo "[linked] $agent -> $DEST"
  else
    mkdir -p "$DEST"
    cp "$REPO_DIR/SKILL.md" "$DEST/SKILL.md"
    # bin/ and the package files are required: SKILL.md drives everything through `node bin/shotflow.mjs`.
    for sub in bin scripts engine examples; do
      if [[ -d "$REPO_DIR/$sub" ]]; then
        rm -rf "$DEST/$sub"
        cp -R "$REPO_DIR/$sub" "$DEST/$sub"
      fi
    done
    for file in package.json package-lock.json LICENSE; do
      if [[ -f "$REPO_DIR/$file" ]]; then
        cp "$REPO_DIR/$file" "$DEST/$file"
      fi
    done
    if [[ "$INSTALL_DEPS" -eq 1 ]]; then
      if command -v npm >/dev/null 2>&1 && (cd "$DEST" && npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1); then
        echo "[deps] npm packages installed in $DEST"
      else
        echo "[deps] could not run 'npm ci' in $DEST; run it there before rendering (shotflow doctor will tell you)" >&2
      fi
    fi
    echo "[installed] $agent -> $DEST"
  fi
done
