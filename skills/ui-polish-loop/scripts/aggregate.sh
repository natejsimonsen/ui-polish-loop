#!/usr/bin/env bash
# Aggregate one round of rater output into scores.json and findings.json, and
# print a compact summary for triage.
#
#   aggregate.sh .ui-polish/round-2 [--prev .ui-polish/round-1]
#
# Reads <round>/ratings/*.json (flow rater JSON, see references/rater-prompt.md)
# and every *.axe.json and *.audit.json under <round>. With --prev, screens and
# flows that have no rating this round keep their previous medians, marked
# "carried".
set -euo pipefail

ROUND="" PREV=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prev) PREV="$2"; shift 2 ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    -*) echo "unknown flag: $1" >&2; exit 2 ;;
    *) ROUND="$1"; shift ;;
  esac
done

if [[ -z "$ROUND" ]]; then echo "need a round directory" >&2; exit 2; fi
if [[ ! -d "$ROUND/ratings" ]]; then echo "no ratings directory: $ROUND/ratings" >&2; exit 2; fi

export AGG_ROUND="$ROUND" AGG_PREV="$PREV"

node - <<'NODE'
const fs = require('fs');
const path = require('path');
const e = process.env;

const median = xs => {
  const s = xs.filter(x => typeof x === 'number').sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p) : [p];
});

const readJson = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { console.error(`skipping ${file}: ${err.message}`); return null; }
};

const ratingFiles = fs.readdirSync(path.join(e.AGG_ROUND, 'ratings'))
  .filter(f => f.endsWith('.json'))
  .map(f => path.join(e.AGG_ROUND, 'ratings', f));
const ratings = ratingFiles
  .map(f => ({ file: path.basename(f), r: readJson(f) }))
  .filter(x => x.r);

// Scores: median per screen per dimension, and per flow for consistency.
const screenScores = {};
const flowScores = {};
for (const { r } of ratings) {
  const flow = r.flow ?? 'unknown';
  (flowScores[flow] ??= []).push(r.flow_consistency);
  for (const s of r.screens ?? []) {
    const key = `${flow}/${s.screen}`;
    const acc = (screenScores[key] ??= { usability: [], consistency: [], beauty: [] });
    for (const dim of Object.keys(acc)) acc[dim].push(s.scores?.[dim]);
  }
}

const scores = { screens: {}, flows: {} };
for (const [key, dims] of Object.entries(screenScores)) {
  scores.screens[key] = {
    usability: median(dims.usability),
    consistency: median(dims.consistency),
    beauty: median(dims.beauty),
    raters: dims.usability.length,
  };
}
for (const [flow, xs] of Object.entries(flowScores)) {
  scores.flows[flow] = { consistency: median(xs), raters: xs.length };
}

if (e.AGG_PREV) {
  const prev = readJson(path.join(e.AGG_PREV, 'scores.json')) ?? { screens: {}, flows: {} };
  const ratedFlows = new Set(Object.keys(flowScores));
  for (const [key, s] of Object.entries(prev.screens ?? {})) {
    if (!scores.screens[key] && !ratedFlows.has(key.split('/')[0])) scores.screens[key] = { ...s, carried: true };
  }
  for (const [flow, s] of Object.entries(prev.flows ?? {})) {
    if (!scores.flows[flow]) scores.flows[flow] = { ...s, carried: true };
  }
}

// Findings: every rater finding, plus measured findings from axe and audit files.
const findings = [];
for (const { file, r } of ratings) {
  for (const f of r.findings ?? []) {
    findings.push({ source: 'rater', rater: file, flow: r.flow, ...f });
  }
}

const SEV = { blocker: 0, major: 1, minor: 2, nit: 3 };
const AXE_SEV = { critical: 'blocker', serious: 'major', moderate: 'minor', minor: 'nit' };

for (const file of walk(e.AGG_ROUND)) {
  const rel = path.relative(e.AGG_ROUND, file);
  if (file.endsWith('.axe.json')) {
    for (const v of readJson(file) ?? []) {
      findings.push({
        source: 'axe', file: rel, id: v.id, severity: AXE_SEV[v.impact] ?? 'minor', dimension: 'usability',
        observed: `${v.help} (${v.count ?? v.nodes?.length ?? '?'} nodes)`,
        location: (v.targets ?? []).join(', '),
      });
    }
  } else if (file.endsWith('.audit.json')) {
    const a = readJson(file) ?? {};
    for (const o of a.off_scale ?? []) {
      findings.push({
        source: 'audit', file: rel, id: `off-scale-${o.property}-${o.value}`, severity: 'minor', dimension: 'consistency',
        observed: `${o.property} ${o.value} is not on the scale (${o.count} elements)`, location: o.samples.join(', '),
      });
    }
    for (const t of a.small_targets ?? []) {
      findings.push({
        source: 'audit', file: rel, id: 'small-target', severity: 'major', dimension: 'usability',
        observed: `target ${t.width}x${t.height}px, minimum ${a.min_target}px`, location: t.selector,
      });
    }
    for (const t of a.no_focus_indicator ?? []) {
      findings.push({
        source: 'audit', file: rel, id: 'no-focus-indicator', severity: 'major', dimension: 'usability',
        observed: 'keyboard focus changes no outline, shadow, border, or background', location: t,
      });
    }
  }
}

// The same axe or audit result shows up in every screenshot of a screen: merge
// identical ones and list the files instead.
const merged = new Map();
for (const f of findings) {
  if (f.source === 'rater') { merged.set(Symbol(), f); continue; }
  const key = `${f.source}|${f.id}|${f.location}|${f.observed}`;
  const seen = merged.get(key);
  if (seen) seen.files.push(f.file);
  else merged.set(key, { ...f, files: [f.file] });
}
findings.length = 0;
for (const f of merged.values()) {
  if (f.files) { f.file = f.files.length > 1 ? `${f.files[0]} (+${f.files.length - 1} more)` : f.files[0]; }
  findings.push(f);
}

// How many distinct raters said something about the same screen and dimension:
// a cheap signal for triage, not a dedupe.
const support = {};
for (const f of findings.filter(f => f.source === 'rater')) {
  for (const s of f.screens ?? ['?']) (support[`${f.flow}/${s}/${f.dimension}`] ??= new Set()).add(f.rater);
}
for (const f of findings) {
  if (f.source !== 'rater') { f.support = 'measured'; continue; }
  f.support = Math.max(...(f.screens ?? ['?']).map(s => support[`${f.flow}/${s}/${f.dimension}`].size));
}

findings.sort((a, b) => (SEV[a.severity] ?? 9) - (SEV[b.severity] ?? 9) || String(a.dimension).localeCompare(String(b.dimension)));

fs.writeFileSync(path.join(e.AGG_ROUND, 'scores.json'), JSON.stringify(scores, null, 2));
fs.writeFileSync(path.join(e.AGG_ROUND, 'findings.json'), JSON.stringify(findings, null, 2));

const fmt = x => (x === null || x === undefined ? '-' : String(x));
console.log('# scores (median: usability consistency beauty, raters)');
for (const [key, s] of Object.entries(scores.screens).sort()) {
  console.log(`${key}\t${fmt(s.usability)} ${fmt(s.consistency)} ${fmt(s.beauty)}\t${s.raters}${s.carried ? ' carried' : ''}`);
}
for (const [flow, s] of Object.entries(scores.flows).sort()) {
  console.log(`${flow} (flow consistency)\t${fmt(s.consistency)}\t${s.raters}${s.carried ? ' carried' : ''}`);
}
console.log('\n# findings (index severity dimension support where: observed | root cause)');
findings.forEach((f, i) => {
  const where = f.source === 'rater' ? `${f.flow}/${(f.screens ?? []).join('+')} ${f.location ?? ''}` : `${f.file} ${f.location ?? ''}`;
  const cause = f.likely_root_cause ? ` | ${f.likely_root_cause}` : '';
  console.log(`${i}\t${f.severity}\t${f.dimension}\t${f.support}\t${where.trim()}: ${f.observed ?? ''}${cause}`);
});
NODE
