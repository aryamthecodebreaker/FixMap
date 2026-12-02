# Agent pilot: coding agents with and without FixMap (pre-registration)

A small pilot of the frozen four-arm study in `docs/AGENT_STUDY.md`, run before any of its results
exist, to measure whether FixMap helps real coding agents and to film what happens. Written and
committed 2 Dec 2026 before the first run. **Results are published as measured, whichever way they
go.** With 6 tasks per agent this is a pilot: it can show a direction, not prove one.

## Tasks (fixed before any run)

Six of the 12 frozen tasks in `benchmarks/agent-study/tasks.json`, picked mechanically: the first
six by SHA-256 of `fixmap-agent-pilot-1:<taskId>`. Each is a real public issue, at the exact commit
before its merged fix. The answer key is the file that fix changed (from `benchmarks/heldout`).

| Task | File the merged fix changed |
| --- | --- |
| heldout-vitejs-vite-10136 | `packages/vite/src/node/server/bundledDev.ts` |
| heldout-jestjs-jest-16174 | `packages/jest-mock/src/index.ts` |
| heldout-immerjs-immer-1045 | `src/types/types-external.ts` |
| heldout-socketio-socket-io-5462 | `packages/engine.io-client/lib/socket.ts` |
| heldout-sveltejs-svelte-18555 | `packages/svelte/src/internal/client/dom/blocks/boundary.js` |
| heldout-mochajs-mocha-4526 | `lib/reporters/xunit.js` |

## Agents and arms

Agents, each with one pinned model for every run: Claude Code 2.1.332 (`claude-sonnet-5-5`), Codex
CLI 0.163.0 (`gpt-6.1-terra`, its first listed model: the configured `gpt-6.2-sol` is not available on this ChatGPT account, found before any Codex run), opencode 2.4.2 (`opencode/deepseek-v4.1-flash-free`).

T3 Code (also installed) is a desktop app that runs the same model as opencode here and has no
command-line mode, so the opencode runs stand for it in these numbers; the film may show T3 Code's
own window on a task, labelled as a demonstration rather than a measured run.

Two arms per agent, identical except for FixMap:

- **baseline:** the agent gets the issue in `TASK.md` and the prompt below. FixMap is not installed.
- **fixmap:** the same, plus FixMap 0.9.24 on the PATH and one added instruction to run
  `fixmap plan` first and `fixmap verify` after editing.

Prompts (exact):

- baseline: `Fix the issue described in TASK.md in this repository. Find the cause and change the
  source code to fix it. Do not install dependencies, run the test suite or commit. Stop when the
  fix is in place.`
- fixmap: the baseline prompt, then `Before exploring, run: fixmap plan --issue-file TASK.md
  --format agent --no-cache --output fixmap-plan.json and start from the files it lists. After
  editing, run: fixmap verify --report fixmap-plan.json --working-tree --no-cache`

Every run starts from a fresh checkout outside the user's folders (no personal agent settings or
instructions load), may read, search and edit files, and is told to run only `fixmap` and
`git diff` / `git status` commands. Claude Code and opencode enforce that list; Codex runs commands
in its workspace-write sandbox, with no network, so it cannot install anything either. This machine has an older FixMap (0.9.15) installed
globally next to the agents; baseline runs are never told about it, and the Claude Code and opencode
baseline permissions block it. The fixmap arm puts 0.9.24 first on the PATH. Time limit: 20 minutes per run. Run order is fixed by hash. 3 agents x 2 arms
x 6 tasks = 36 runs. Failed and timed-out runs count, as misses.

## Measures

- **Primary: right file.** The run's final changes include the file the merged fix changed. Reported
  per agent and arm as a count out of 6.
- **Secondary:** tokens as each agent reports them (input, output, total), cost where reported, wall
  time, and number of turns or steps.

No statistical significance is claimed at this size. The site, README and film may state only these
measured counts and totals, with the sample size beside them (for example "in a 6-task pilot").
Whether the fix is correct beyond touching the right file is not judged here.

## Addendum, 2 Dec 2026 (after the first opencode session, before any rerun)

The first opencode session is set aside, not scored. Its first run (vite, baseline) looped for the
full 20 minutes and used 3.6 million tokens of opencode's free-model quota; the other 11 runs were
refused by the provider before the model produced a single token ("Free usage limit reached",
HTTP 429). A provider refusing to start is not an agent attempt, so those rows are kept, unscored, in
`aborted-opencode-session-1.jsonl` with their transcripts, and all 12 opencode runs are repeated
from scratch once the free quota resets. Nothing else changes: same tasks, prompts, model, limits
and measures. If the quota runs out again mid-session, that session is set aside the same way and
reported.
