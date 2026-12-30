# ui-polish-loop

A Claude Code skill that keeps improving how your web app looks and works. It screenshots every screen, has
AI raters score them, fixes what they found, and goes again.

![The loop screenshots, rates and fixes your app until the goals are met or it stops improving](docs/loop.excalidraw.svg)

- **Your goals decide.** You answer a few design questions, and the answers become the rubric (the scoring guide).
- **It measures too**: spacing, target sizes, focus indicators and accessibility, in a browser you never see.
- **Raters are blind.** They never see earlier scores or what changed. Each round uses fresh ones, and only for
  the flows (such as signup or checkout) that changed.
- **Fixers go for the root cause**, such as a shared button, never one screen at a time.
- **It stops** when the rubric is met, the scores stop improving, or the budget runs out.

**It is expensive**: every rater is an Opus subagent, and a run uses tens of them. It never runs on its own; you
start it with `/ui-polish-loop`.

## Install

As a plugin, in a Claude Code session:

```
/plugin install ui-polish-loop --marketplace natejsimonsen/ui-polish-loop
```

Answer `y` to add the marketplace, then pick the user scope.

Or from a shell, in one line:

```
claude plugin marketplace add natejsimonsen/ui-polish-loop && claude plugin install ui-polish-loop@ui-polish-loop
```

Or as a plain skill, with its rater agent:

```
git clone https://github.com/natejsimonsen/ui-polish-loop /tmp/ui-polish-loop
cp -R /tmp/ui-polish-loop/skills/ui-polish-loop ~/.claude/skills/
mkdir -p ~/.claude/agents && cp /tmp/ui-polish-loop/agents/ui-rater.md ~/.claude/agents/
```

The capture script needs [agent-browser](https://agent-browser.dev), and Node:

```
brew install agent-browser   # or: npm i -g agent-browser
agent-browser install        # downloads Chrome; skip it when Google Chrome is installed
npm i -D odiff-bin           # in the app you are polishing
```

`odiff-bin` is optional: without it, round-to-round diffs compare bytes.

## Use

```
/ui-polish-loop [app-dir|url] [--scope flow,flow] [--max-rounds N] [--viewports desktop,mobile] [--budget N]
```

1. It asks about your design goals and writes `.ui-polish/rubric.md`.
2. It lists every screen and state and shows you the list.
3. It captures, rates, and shows you the ranked findings before fixing.
4. It loops until done and asks before committing anything.

All output goes in `.ui-polish/` in your project. The skill makes Git ignore that folder, because it can hold a saved
login.

## Run from a checkout

```
claude --plugin-dir /path/to/ui-polish-loop
```

## Layout

- `skills/ui-polish-loop/SKILL.md`: the loop. `references/` has the prompts, the rubric template and the capture guide.
- `skills/ui-polish-loop/scripts/`: `capture.sh` takes and measures screenshots, `diff-rounds.sh` finds what changed,
  `aggregate.sh` merges the ratings. The `.mjs` files do the work behind the `.sh` commands of the same name.
- `agents/ui-rater.md`: the blind rater.
- `tests/`: run them with `node --test tests/*.test.mjs`.

## Source

This repo is a read-only mirror of `skills/ui-polish-loop` in my private monorepo, updated on every change there.
Issues and pull requests are welcome here; I apply them upstream and they come back through the mirror.

## License

MIT
