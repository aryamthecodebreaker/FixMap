# Agent pilot: coding agents with and without FixMap, results

Rules: `PREREGISTRATION.md`, committed before the first run. Six real issues (vite, jest, immer,
socket.io, svelte, mocha), each at the commit before its merged fix; the measure is whether the
agent changed the file that fix changed. Every run is in `runs.jsonl`, with its transcript and diff
in `transcripts/`.

## Result: no help from FixMap on these tasks

| Agent (model) | Arm | Right file | Tokens | Cost | Time | Turns |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code (Sonnet 5.5) | without FixMap | **6/6** | 1.40M | $0.79 | 4.0 min | 39 |
| Claude Code (Sonnet 5.5) | with FixMap | 5/6 | 2.04M | $0.77 | 6.7 min | 56 |
| Codex (gpt-6.1-terra) | without FixMap | 5/6 | 1.77M | not reported | 15.2 min | 6 |
| Codex (gpt-6.1-terra) | with FixMap | 5/6 | 2.48M | not reported | 16.8 min | 6 |

- Both agents already found the right file almost every time on their own. FixMap did not raise
  that, and both used more tokens and time with it (running `fixmap plan` and `fixmap verify` adds
  turns). Claude Code's cost was about the same because the extra tokens were mostly cached input.
- **FixMap caused Claude Code's one miss.** The vite issue mentions the reporter's own `src/App.vue`;
  FixMap matched it to two template `App.vue` files in the vite repository, called the match
  "explicitly named" with high confidence, and Claude Code followed it to the wrong file. Fixed in
  0.9.26: a path in the task that matches several files is now treated as ambiguous.
- Codex missed vite in both arms, changing nothing.
- These are six tasks in famous repositories with issues that mostly name the code involved: easy for
  today's agents, which leaves little room to help. A test on harder tasks, and on the kinds of change
  FixMap's other features are built for, is next.

## opencode

The first opencode session (free model `deepseek-v4.1-flash-free`) is not scored: one run looped for
20 minutes and used the free quota, and the other 11 were refused by the provider before the model
answered. Its rows are kept in `aborted-opencode-session-1.jsonl`. All 12 opencode runs are repeated
when the quota allows, and added here.

T3 Code runs the same model as opencode and has no command-line mode, so it is not measured
separately.
