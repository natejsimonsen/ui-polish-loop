---
name: ui-polish-loop
description: Iterative UI/UX polish loop. Headless screenshots of every screen, state, and flow, plus measured style and accessibility audits; blind raters score each flow's screens and their consistency against a user-defined rubric; Opus fixers address root causes; changed flows are re-rated by fresh raters until the rubric is met or the loop plateaus. Use when the user says "polish the UI", "rate the UX", "make the app look consistent", "UI audit loop", or /ui-polish-loop. Expensive. Never auto-trigger.
argument-hint: "[app-dir|url] [--scope flow,flow] [--max-rounds N] [--viewports desktop,mobile] [--budget N-agents]"
disable-model-invocation: true
metadata:
  author: Nate Simonsen
---

# UI Polish Loop

Screenshot everything, let blind raters score it, fix root causes, re-rate with fresh eyes. Stop on a pass or a plateau, never on hope.

Hard rules:

- Headless only. Never bring a browser or app window to the foreground.
- Raters never see prior scores, prior findings, or the diff. Fresh agent every round.
- Fixers fix root causes (a token, a shared component), never one screen at a time.
- Nothing is committed without asking.
- If a `delegation` skill is installed, load it before the first fan-out.
- Pass paths, not contents. Never paste the rubric, inventory, screenshots, or JSON into a subagent's task message: the subagent reads the files. Every pasted copy costs output tokens here and input tokens there.

## Arguments

Parse `$ARGUMENTS`:

- `app-dir` or `url`: what to drive. If omitted, infer from cwd and the `run` skill.
- `--scope a,b`: restrict to named flows. Default is everything in the inventory.
- `--max-rounds N`: default 4.
- `--viewports`: default `desktop,mobile`. Add `tablet` on request.
- `--budget N`: max subagent calls for the whole run. Default 60. Stop and report when hit.

## Phase 0: Define the target (blocking)

First keep the output folder out of the app's Git history. It will hold login cookies and screenshots:

```bash
mkdir -p .ui-polish && { [ -e .ui-polish/.gitignore ] || echo '*' > .ui-polish/.gitignore; }
```

Ask once, with AskUserQuestion, before any capture:

1. Design philosophy. Offer: minimal and clean; elegant and expressive; dense and utilitarian; playful. Ask for one or two reference apps.
2. Palette and density. Existing design system tokens, or free hand?
3. Which dimensions must reach 10: usability, consistency, beauty. Recommend usability and consistency required, beauty needs human sign-off.
4. Hard constraints: must keep brand colors, must keep layout, cannot touch X.

Write the answers into `.ui-polish/rubric.md` using `references/rubric-template.md`. Every rater and fixer reads this file. Without it, the scores are noise.

If the app has a spacing, type, and radius scale, also write it to `.ui-polish/tokens.json` (`{"spacing":[4,8,12],"type":[14,16,20],"radius":[4,8]}`, in px) so the capture audit can flag off-scale values.

## Phase 1: Inventory

Before any rating:

1. Boot the app headless. Use the `run` skill if a project skill exists. Record the URL, login steps, and any seed data command in `.ui-polish/setup.md`.
2. Enumerate routes and screens from the router, sitemap, or a headless crawl. Write `.ui-polish/inventory.md`: one line per screen, grouped into flows (signup, checkout, settings...).
3. For each screen, list the states to capture: default, empty, loading, error, long content, and any modal or drawer it opens.
4. Pick the design system, if one exists. Note where tokens live. Fixers must use them.

Show the inventory to the user. This is the finish line. Do not skip the review because the list is long.

## Phase 2: Capture

Use `scripts/capture.sh` (bash wrapper over headless `agent-browser`). It freezes time, disables animations, pins device scale factor, forces reduced motion, and never opens a window. Pass `--url` for one page or `--steps` with a JSON step file per flow. See `references/capture.md`.

Per screen and viewport, save to `.ui-polish/round-N/<flow>/<screen>-<state>-<viewport>.png`:

- Full page screenshot.
- One `states` sheet per group of interactive elements (nav links, buttons, form fields): a single image with default, hover, and focus crops of each element. Do not take a full screenshot per element per state.
- An axe report (`--axe`) and a style audit (`--audit --tokens .ui-polish/tokens.json`) alongside each screen. The audit measures off-scale spacing, type, and radius values, targets below the WCAG minimum, and elements with no visible keyboard focus. These are facts, not opinions: they go straight into triage, and raters use them instead of estimating pixels.
- A short video only when a transition needs human review. Raters cannot watch video; do not give it to them.

Also capture a dark-mode variant when the app supports one.

Keep naming identical across rounds so pixel diffs line up.

## Phase 3: Rate

Raters are the `ui-rater` agent shipped with this plugin (`subagent_type: "ui-polish-loop:ui-rater"`, or `"ui-rater"` when the skill was copied in without the plugin): blind, Read and Write only, Opus at medium effort. It reads all its inputs in one turn, writes its JSON to a file, and replies with one line. Use the templates in `references/rater-prompt.md`.

**Flow raters.** One agent per flow. Inputs: every screenshot and states sheet of the flow in order, each screen's purpose from the inventory, its axe and audit files, and the rubric. It scores each screen for usability, consistency, and beauty, scores the flow's cross-screen consistency, and writes findings with location, severity, and a suggested root cause. One agent covers what used to take a per-screen rater and a per-flow rater, so each image is read once.

**Global chrome rater.** One per round, with one screenshot from every flow, checking nav, footer, page headers, primary buttons, form controls, and toasts.

Round one: three flow raters per flow, then take the median. Later rounds: three raters per flow that `scripts/diff-rounds.sh` reports as changed, none for unchanged flows. Their medians carry forward; the raters never see them, so nothing anchors.

Raters write to `.ui-polish/round-N/ratings/<flow>.<a|b|c>.json`. Then run `scripts/aggregate.sh .ui-polish/round-N [--prev .ui-polish/round-(N-1)]`, which writes `scores.json` and `findings.json` and prints a compact summary. With `--prev`, flows that were not re-rated keep their scores and their open findings, marked `carried`. Read the summary, not the rating files.

## Phase 4: Triage

You do this, not a subagent, working from the `aggregate.sh` summary:

1. Dedupe findings by location and description. Measured findings (axe, audit) need no rater agreement.
2. Group by root cause. Forty "padding off by 4px" findings are one token. Say which token.
3. Drop findings that contradict the rubric or a hard constraint.
4. Rank by severity, then by how many screens each fix touches.

After round one only: show the user the ranked list and the median scores before any fixing. Let them cut items. Subjective items (color, copy, layout changes) always need a yes here.

## Phase 5: Fix

Opus fixers, using `references/fixer-prompt.md`. One fixer per root cause group. Each gets: the rubric, the findings in its group, the screenshots, the design system token locations, and an explicit list of files it owns. No two fixers share a file. If they must, run them in sequence or in worktrees and merge yourself.

After all fixers return, run the project's lint, typecheck, and tests. Fix or revert anything red before moving on.

## Phase 6: Verify and loop

1. Re-capture everything with the same names.
2. Run `scripts/diff-rounds.sh .ui-polish/round-(N-1) .ui-polish/round-N`. Any change on a screen no fixer touched is a regression. Revert or fix before rating.
3. Rate the changed flows again with fresh raters (Phase 3), and run `aggregate.sh` with `--prev`.
4. Record medians per dimension per screen in `.ui-polish/scores.md`.

Stop when any of these is true:

- Every required dimension has a median of 10 on every screen in scope, and the user has signed off on beauty if it was not required.
- Medians have not improved for two consecutive rounds. Report the plateau and the remaining findings. Let the user decide.
- `--max-rounds` or `--budget` reached.
- Three or more raters return conflicting findings on the same element in two rounds. That means the rubric is ambiguous. Ask the user to refine it, then continue.

## Reporting

Each round, one short message: median per dimension, number of findings fixed, number remaining, what changed, budget used. Final message: before and after screenshots for the biggest changes, remaining findings, and the diff summary. Ask before committing.

## Anti-patterns

- Telling raters the previous score. They will anchor.
- Telling fixers "get to 10". They will game. Give them the findings.
- Rating isolated chunks only. Inconsistency lives between screens.
- Re-rating screens whose pixels did not change. It costs a rater and adds only noise.
- Asking raters to measure pixels the audit already measured.
- Fixing one screen's padding. Find the shared cause.
- Running the loop on a window the user can see.
