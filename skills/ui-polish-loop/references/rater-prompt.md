# Rater prompt templates

Raters are the `ui-rater` agent (`subagent_type: "ui-polish-loop:ui-rater"` when installed as a plugin, `ui-rater` when the agent file is copied into `~/.claude/agents/`). The agent has only Read and Write, reads every input in one turn, writes its JSON to a file, and replies with one line. If the agent is not installed, use a general-purpose agent and paste the agent file's body above the task.

Raters are blind. Never include prior scores, prior findings, the round number, or the diff.

Give paths, not contents. Do not paste the rubric, the inventory, or JSON into the task message: every pasted copy costs output tokens in your context and input tokens in the rater's. The rater reads the files itself.

Keep the task message identical across the replicas of one flow apart from the output path, so the replicas share a prompt cache.

## Flow rater

One rater sees every screen of a flow and scores each screen and the consistency between them. This replaces separate per-screen and per-flow raters: the same images were being read twice, and seeing the whole flow does not break blindness.

```
Rate the <flow> flow of a web app against the rubric.

Rubric: .ui-polish/rubric.md

Screens, in flow order (purpose from the inventory):
1. <screen>: <one sentence purpose>. Viewport <desktop 1440x900 | mobile 390x844>.
   Images: <paths>
   Audit: <path to .audit.json or "none">  Axe: <path to .axe.json or "none">
2. ...

For each screen, inspect padding, margins, alignment, type scale, color roles, radii, hover and focus treatments, touch target size, copy clarity, and empty, loading, and error states if shown. The audit file lists measured off-scale values, small targets, and missing focus indicators: use it instead of estimating pixels.

Across screens, compare spacing scale, type scale, button and input styles, radii, color roles, icon size and weight, header and nav placement, empty and error state patterns, and copy tone. Anything that differs between two screens for no stated reason is a consistency finding.

Write this JSON to <output path>:
{
  "flow": "<flow>",
  "screens": [
    {
      "screen": "<name>",
      "scores": { "usability": 1-10, "consistency": 1-10, "beauty": 1-10 },
      "what_is_already_at_10": ["..."]
    }
  ],
  "flow_consistency": 1-10,
  "findings": [
    {
      "id": "short-slug",
      "severity": "blocker | major | minor | nit",
      "dimension": "usability | consistency | beauty",
      "screens": ["<name>", "..."],
      "location": "what element, where on the screen",
      "observed": "what is wrong, with measurements where possible",
      "expected": "what the rubric says it should be",
      "likely_root_cause": "a shared token, component, or a one-off override; name it if you can"
    }
  ]
}

A 10 means you found nothing on that screen for that dimension. If you give a 10 and list a finding against it, you are wrong about one of them.
```

## Global chrome rater

One per round. Same template, with one screenshot from each flow, `"flow": "global"`, and told to check only nav, footer, page headers, primary buttons, form controls, and toasts. Its `screens` array may be empty; `flow_consistency` is its score.

## Replicas

- Round one: three raters per flow, output files `<flow>.a.json`, `<flow>.b.json`, `<flow>.c.json` in `.ui-polish/round-N/ratings/`.
- Later rounds: three raters per flow with at least one changed screen (see `scripts/diff-rounds.sh`). Flows with no pixel change are not re-rated; `scripts/aggregate.sh --prev` carries their medians and open findings forward. Raters never see the carried scores, so this does not anchor anyone.
- The global chrome rater runs once per round.

## Aggregation

Run `scripts/aggregate.sh .ui-polish/round-N [--prev .ui-polish/round-(N-1)]`. It:

- takes the median of the replicas per screen per dimension, and per flow for consistency,
- carries forward medians and rater findings for flows that were not re-rated, marked as carried,
- folds axe violations and audit results in as measured findings,
- writes `scores.json` and `findings.json` into the round directory,
- prints one line per screen and one line per candidate finding, sorted by severity, with the number of raters that reported something on the same screen and dimension.

Read the printed summary, not the rating files. Keep a finding that two or more raters reported, or that one reported as blocker or major. Drop single-rater nits unless they name a root cause already in the list. Matching findings across raters is your call in triage: the script only groups them by screen and dimension.
