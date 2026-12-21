#!/usr/bin/env bash
# List what changed between two rounds of screenshots, so only changed flows
# are re-rated.
#
#   diff-rounds.sh .ui-polish/round-1 .ui-polish/round-2 [--threshold 0.05]
#
# Compares every PNG under the previous round with the file of the same
# relative path in the current one. Byte-identical files are unchanged without
# running odiff. Otherwise odiff decides, writing <name>.diff.png next to the
# current file. Without odiff, a byte difference counts as a change.
#
# Prints three sections: changed files, new or missing files, and the flows
# (first directory under the round) that need re-rating.
set -euo pipefail

PREV="" CUR="" THRESHOLD="0.05"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --threshold) THRESHOLD="$2"; shift 2 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    -*) echo "unknown flag: $1" >&2; exit 2 ;;
    *) if [[ -z "$PREV" ]]; then PREV="$1"; else CUR="$1"; fi; shift ;;
  esac
done
if [[ -z "$PREV" || -z "$CUR" ]]; then echo "need a previous and a current round directory" >&2; exit 2; fi

ODIFF=()
if command -v odiff >/dev/null 2>&1; then ODIFF=(odiff)
elif npx --no-install odiff --help >/dev/null 2>&1; then ODIFF=(npx --no-install odiff)
else echo "odiff not found; comparing bytes only" >&2
fi

list_pngs() { (cd "$1" && find . -name '*.png' ! -name '*.diff.png' | sed 's|^\./||' | sort); }

changed=() added=() missing=()
while IFS= read -r rel; do
  [[ -z "$rel" ]] && continue
  if [[ ! -f "$PREV/$rel" ]]; then added+=("$rel"); continue; fi
  if cmp -s "$PREV/$rel" "$CUR/$rel"; then continue; fi
  if [[ ${#ODIFF[@]} -gt 0 ]]; then
    rc=0
    "${ODIFF[@]}" "$PREV/$rel" "$CUR/$rel" "$CUR/${rel%.png}.diff.png" --threshold "$THRESHOLD" >/dev/null 2>&1 || rc=$?
    [[ $rc -eq 0 ]] && continue
  fi
  changed+=("$rel")
done < <(list_pngs "$CUR")

while IFS= read -r rel; do
  [[ -n "$rel" && ! -f "$CUR/$rel" ]] && missing+=("$rel")
done < <(list_pngs "$PREV")

echo "# changed"
for f in ${changed[@]+"${changed[@]}"}; do echo "$f"; done
echo "# new or missing"
for f in ${added[@]+"${added[@]}"}; do echo "new $f"; done
for f in ${missing[@]+"${missing[@]}"}; do echo "missing $f"; done
echo "# flows to re-rate"
for f in ${changed[@]+"${changed[@]}"} ${added[@]+"${added[@]}"} ${missing[@]+"${missing[@]}"}; do echo "${f%%/*}"; done | sort -u
