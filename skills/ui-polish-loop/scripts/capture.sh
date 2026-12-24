#!/usr/bin/env bash
# Headless Playwright capture. Never opens a visible window.
#
# One page:
#   capture.sh --url http://localhost:3000/login --out shots/login-desktop.png
#
# A flow (JSON step file, see references/capture.md):
#   capture.sh --steps flows/signup.json --out-dir shots/round-1/signup
#
# Flags:
#   --viewport desktop|mobile|tablet|WxH   (default desktop = 1440x900)
#   --scheme light|dark                    (default light)
#   --scale N                              (device scale factor, default 2)
#   --auth state.json                      (Playwright storageState for logged-in runs)
#   --video                                (record .webm of the flow into --out-dir)
#   --axe                                  (write <name>.axe.json if @axe-core/playwright is installed)
#   --audit                                (write <name>.audit.json: off-scale values, small targets, missing focus indicators)
#   --tokens tokens.json                   (scale for --audit: {"spacing":[4,8],"type":[14,16],"radius":[4,8]}, px)
#   --freeze-time ISO                      (default 2026-01-15T10:00:00Z)
#   --no-full-page                         (viewport only)
#
# This file reads the flags; capture.mjs drives the browser.
set -euo pipefail

URL="" STEPS="" OUT="" OUT_DIR="" VIEWPORT="desktop" SCHEME="light" SCALE=2
AUTH="" VIDEO=0 AXE=0 AUDIT=0 TOKENS="" FREEZE="2026-01-15T10:00:00Z" FULL=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --steps) STEPS="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    --viewport) VIEWPORT="$2"; shift 2 ;;
    --scheme) SCHEME="$2"; shift 2 ;;
    --scale) SCALE="$2"; shift 2 ;;
    --auth) AUTH="$2"; shift 2 ;;
    --video) VIDEO=1; shift ;;
    --axe) AXE=1; shift ;;
    --audit) AUDIT=1; shift ;;
    --tokens) TOKENS="$2"; shift 2 ;;
    --freeze-time) FREEZE="$2"; shift 2 ;;
    --no-full-page) FULL=0; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "unknown flag: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$URL" && -z "$STEPS" ]]; then echo "need --url or --steps" >&2; exit 2; fi
if [[ -n "$URL" && -z "$OUT" ]]; then echo "--url needs --out" >&2; exit 2; fi
if [[ -n "$STEPS" && -z "$OUT_DIR" ]]; then echo "--steps needs --out-dir" >&2; exit 2; fi

case "$VIEWPORT" in
  desktop) W=1440; H=900 ;;
  tablet)  W=834;  H=1194 ;;
  mobile)  W=390;  H=844 ;;
  *x*)     W="${VIEWPORT%x*}"; H="${VIEWPORT#*x}" ;;
  *) echo "bad --viewport: $VIEWPORT" >&2; exit 2 ;;
esac

# Find a playwright install: local node_modules, then global.
resolve_pw() {
  if node -e "require.resolve('playwright')" 2>/dev/null; then echo ""; return; fi
  local g; g="$(npm root -g 2>/dev/null || true)"
  if [[ -n "$g" && -d "$g/playwright" ]]; then echo "$g"; return; fi
  echo "playwright not found. run: npm i -D playwright && npx playwright install chromium" >&2
  exit 3
}
EXTRA_NODE_PATH="$(resolve_pw)"
export NODE_PATH="${EXTRA_NODE_PATH}${NODE_PATH:+:$NODE_PATH}"

[[ -n "$OUT" ]] && mkdir -p "$(dirname "$OUT")"
[[ -n "$OUT_DIR" ]] && mkdir -p "$OUT_DIR"

export CAP_URL="$URL" CAP_STEPS="$STEPS" CAP_OUT="$OUT" CAP_OUT_DIR="$OUT_DIR"
export CAP_W="$W" CAP_H="$H" CAP_SCHEME="$SCHEME" CAP_SCALE="$SCALE" CAP_AUTH="$AUTH"
export CAP_VIDEO="$VIDEO" CAP_AXE="$AXE" CAP_FREEZE="$FREEZE" CAP_FULL="$FULL"
export CAP_AUDIT="$AUDIT" CAP_TOKENS="$TOKENS"

exec node "$(dirname "$0")/capture.mjs"
