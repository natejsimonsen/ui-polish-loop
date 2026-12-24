#!/usr/bin/env bash
# Aggregate one round of rater output into scores.json and findings.json, and
# print a compact summary for triage.
#
#   aggregate.sh .ui-polish/round-2 [--prev .ui-polish/round-1]
#
# Reads <round>/ratings/*.json (flow rater JSON, see references/rater-prompt.md)
# and every *.axe.json and *.audit.json under <round>. With --prev, screens and
# flows that have no rating this round keep their previous medians and rater
# findings, marked "carried". The work is in aggregate.mjs.
set -euo pipefail

ROUND="" PREV=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prev) PREV="$2"; shift 2 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) echo "unknown flag: $1" >&2; exit 2 ;;
    *) ROUND="$1"; shift ;;
  esac
done

if [[ -z "$ROUND" ]]; then echo "need a round directory" >&2; exit 2; fi
if [[ ! -d "$ROUND/ratings" ]]; then echo "no ratings directory: $ROUND/ratings" >&2; exit 2; fi

exec node "$(dirname "$0")/aggregate.mjs" "$ROUND" "$PREV"
