# Hard agent test: does FixMap help coding agents solve tasks they usually fail? (pre-registration)

Written and committed on 2 Dec 2026, before any candidate was collected or any run made. This is the
deciding test for FixMap's core claim. The first agent pilot (`../agent-pilot`) gave Claude Code six
easy tasks in famous repositories; it found the right file in all six without FixMap, so it could not
show whether FixMap helps. This test uses tasks agents fail. **Its result is published as measured,
whichever way it goes, and decides FixMap's direction:** if FixMap does not raise the solved rate,
its file-finding claim has failed on the test built to show it.

## Tasks

Merged pull requests that:

1. are in a public JavaScript or TypeScript repository created after 1 July 2026 (after the pinned
   models' training data, so no agent can recall the code or the fix);
2. close a linked issue whose text names none of the files the pull request changed;
3. change at least 2 non-test source files;
4. add or change tests that fail at the merge commit's first parent and pass at the merge commit,
   while the rest of the test suite passes at both (checked in GitHub Actions with `npm ci` and the
   repository's own test command, network off after install).

At most one task per repository. Collected by `scripts/build-agent-hard-cases.mjs` in GitHub Actions
(branch `eval/agent-hard-collect`); the candidate list is frozen and committed before calibration.

## Calibration (selecting hard tasks)

Claude Code (`claude-sonnet-5-5`) without FixMap runs once on every candidate, with the prompt and
limits below. That sorts candidates, in the frozen order of the candidate list, into two groups of up
to 15 tasks each: **hard** (the calibration run does not solve it, scored as below) and **normal**
(it does). Both groups get the main runs. Calibration runs are published but not part of the result.

## Main runs

On the kept tasks, fresh runs for both arms: 3 runs per task per arm, for Claude Code
(`claude-sonnet-5-5`) and Codex (`gpt-6.1-terra`). Both arms start from new runs, so neither inherits
the calibration's selection. Run order alternates arms per task.

- **baseline:** prompt `Fix the issue described in TASK.md in this repository. Find the cause and
  change the source code to fix it. Do not commit. Stop when the fix is in place.`
- **fixmap:** the same, plus `Before exploring, run: fixmap plan --issue-file TASK.md --format agent
  --no-cache --output fixmap-plan.json and use what it lists. After editing, run: fixmap verify
  --report fixmap-plan.json --working-tree --no-cache`, with FixMap (the latest release) on the PATH.

Both arms may read, search and edit files and run `git diff`/`git status` (and `fixmap` in the fixmap
arm). They may not install dependencies or run the test suite: scoring runs the tests, not the agent.
Every run starts from a fresh checkout outside the user's folders, 30 minutes per run.

## Scoring (in GitHub Actions)

Each run's diff is applied to the task's base commit. The run **solves** the task when the pull
request's new or changed tests pass and the tests that passed at base still pass. A run that times
out, crashes, changes nothing, or whose diff does not apply, does not solve it.

## Result and decision rule (fixed now, per group)

- **Primary:** solved rate per arm, pooled over agents, tasks and runs, with the per-agent rates.
- **Paired comparison:** per task and agent, FixMap-arm solves minus baseline solves (out of 3);
  reported with a sign test over tasks and a 95% bootstrap interval for the rate difference.
- **Hard tasks:** FixMap passes only if its pooled solved rate is higher than the baseline's.
- **Normal tasks:** FixMap passes if its pooled solved rate is higher, or if it is the same or higher
  while using fewer median tokens or less median time per run than the baseline.
- **Decision:** a group FixMap does not pass is a failure of FixMap there, and the site, README and
  changelog say so. If it fails both groups, FixMap gives coding agents no measured help, and that is
  the published conclusion. A passed group is published with its difference, interval and sample size,
  and nothing larger is claimed.
- Also reported: tokens, cost where reported, time, and whether the run changed every file the real
  fix changed.
