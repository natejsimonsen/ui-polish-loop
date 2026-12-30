# Capture reference

`scripts/capture.sh` is the only approved way to take screenshots in this loop. It is always headless.

## Setup, once per machine

```bash
brew install agent-browser   # or: npm i -g agent-browser
agent-browser install        # downloads Chrome; skip it when Google Chrome is installed
```

`agent-browser doctor` says what is missing. Video also needs `ffmpeg`.

Logged-in flows: save auth state once, headless, then reuse it. The file holds a live session, so make sure Git ignores the folder first:

```bash
mkdir -p .ui-polish && { [ -e .ui-polish/.gitignore ] || echo '*' > .ui-polish/.gitignore; }
S="--session ui-polish-login"
agent-browser $S open http://localhost:3000/login
agent-browser $S fill '[name=email]' test@example.com
agent-browser $S fill '[name=password]' pass
agent-browser $S click 'button[type=submit]'
agent-browser $S wait --url '**/dashboard'
agent-browser $S state save .ui-polish/auth.json
agent-browser $S close
```

That is for test accounts: other programs can read a password typed as a command argument. For a real one, use `agent-browser auth save <name> --password-stdin`, then `auth login <name>`. A Playwright `storageState` file also works as `--auth`.

Each run starts its own browser and closes it, also when a step fails.

## One page

```bash
scripts/capture.sh --url http://localhost:3000/settings \
  --out .ui-polish/round-1/settings/settings-default-desktop.png \
  --viewport desktop --auth .ui-polish/auth.json --axe --audit --tokens .ui-polish/tokens.json
```

Run it again with `--viewport mobile` and `--scheme dark` as needed. Keep the file name pattern `<screen>-<state>-<viewport>.png` so rounds diff cleanly.

## A flow

Step file, one JSON array:

```json
[
  { "action": "goto",  "url": "http://localhost:3000/signup" },
  { "action": "shot",  "name": "signup-empty" },
  { "action": "focus", "selector": "[name=email]" },
  { "action": "shot",  "name": "signup-email-focus" },
  { "action": "fill",  "selector": "[name=email]", "value": "not-an-email" },
  { "action": "click", "selector": "button[type=submit]" },
  { "action": "wait",  "selector": "[role=alert]" },
  { "action": "shot",  "name": "signup-validation-error" },
  { "action": "states", "selector": "form button, form a", "name": "signup-controls-states", "max": 8 }
]
```

Selectors are CSS. Actions: `goto`, `click`, `fill`, `select`, `hover`, `focus`, `press` (key), `scroll` (dy), `wait` (selector or ms), `shot` (name), `states` (selector, name, max).

`states` crops up to `max` (default 8) elements matching the selector in their default, hover, and keyboard-focus states, with 8px around each so focus rings show, and lays them out as one image: one row per element, one column per state. Use it instead of a `hover` or `focus` step plus a full `shot` for each element. One sheet is one image for a rater to read, not three per element.

```bash
scripts/capture.sh --steps .ui-polish/flows/signup.json \
  --out-dir .ui-polish/round-1/signup --viewport mobile --video --axe
```

`shot` and `states` names get `-<WxH>-<scheme>` appended. `--video` writes a `.webm` into the out dir for human transition review; raters cannot read video.

## Axe and audit output

`--axe` writes `<name>.axe.json`: one entry per violated rule with `id`, `impact`, `help`, `count`, and up to five target selectors. The full axe report is mostly HTML snippets that no rater needs.

`--audit` writes `<name>.audit.json` after the screenshot:

- `off_scale`: spacing (margin, padding, gap), font size, and radius values not in `--tokens`, with a count and up to three sample selectors. Skipped without `--tokens`.
- `values`: the twelve most used values per group, so raters can see the de facto scale even without tokens.
- `small_targets`: interactive elements smaller than 24px, or 44px on viewports under 768px wide. Links inside running text are exempt.
- `no_focus_indicator`: elements that look the same focused by Tab as unfocused. The audit tabs through up to 40 elements, then restores focus and scroll. A page that opens something on focus will show it during the audit, never in the screenshot, which is taken first.

`tokens.json` is px values per group: `{"spacing":[4,8,12,16,24,32],"type":[12,14,16,20,24],"radius":[4,8,12]}`. Radii of 999px and up count as pills and are never off-scale.

## What the script forces

- Headless, no exceptions.
- `Date` frozen at `--freeze-time` so timestamps and relative dates match across rounds. Timers still run.
- `Math.random` seeded, so randomized content is the same every round.
- All CSS animations and transitions set to zero duration, caret hidden.
- `prefers-reduced-motion: reduce`, locale `en-US`, timezone UTC.
- On `mobile` and `tablet`: a touch screen without hover, so hover styles stay off.
- Waits up to 10 seconds for network idle and web fonts before each shot.

## Pixel diff between rounds

```bash
scripts/diff-rounds.sh .ui-polish/round-1 .ui-polish/round-2
```

It compares every PNG by relative path, skips byte-identical files, and runs odiff on the rest (`npm i -D odiff-bin`; without it a byte difference counts as a change). It writes `<name>.diff.png` next to each changed file and prints the changed files, new or missing files, and the flows to re-rate. Any change on a screen no fixer touched is a regression.

## Seed data

Empty, loading, and long-content states need data. Write a seed command into `.ui-polish/setup.md` and run it before every round. For loading states, add a `wait` step with a short `ms` right after `goto`, or slow the response down in the app's dev server. Do not screenshot a spinner that depends on network speed and call it reproducible.
