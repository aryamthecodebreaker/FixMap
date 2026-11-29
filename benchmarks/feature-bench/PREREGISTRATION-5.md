# Real-world feature bench 5: pre-registration

Written and committed **before** the cases it uses are frozen and before it is run.

## Why

- **Historical plans** missed bench 4 by one case (103 of 104). The miss was a real bug, fixed in
  0.9.17 with a test: an older commit read `node_modules` folders committed under `.github/actions`
  that a checkout skips. Bench 2's misses (tie order, Windows line endings) were fixed in 0.9.16.
- **Reviewer suggestions** tied in bench 2 (0.68 vs 0.68) and, in bench 4 where they were recorded
  for reference only, scored 0.667 against 0.608. That reference result cannot count, so they are
  judged here on cases they have never been measured on. Nothing in the reviewer code has changed
  since bench 4.

## Cases

Every case frozen in `benchmarks/polyglot-heldout-5/dataset.json` (see its README), unchanged. A
case whose pull request or history cannot be fetched is reported as `unavailable` and counts
against no bar.

## Bars

Unchanged from `PREREGISTRATION.md` and `PREREGISTRATION-2.md`, each feature judged on its own:

1. **Historical plans**: identical top-five ranked files in every available case.
2. **Reviewer suggestions**: FixMap's top-three hit rate on pull request authors is strictly higher
   than the three-most-frequent-committers baseline's, excluding cases where no author appears in the
   400-commit history.

A feature that meets its bar leaves preview. A feature that misses keeps its label, and the result
is published as measured. Verify and change scope are recorded too, but judge nothing here.

## How it runs

`node scripts/evaluate-features.mjs --bench feature-bench-5 --discard-checkouts` writes
`results-5.json`, once, on Linux (`.github/workflows/heldout-eval.yml`, branch `eval/feature-bench-5`).

## Result (2026-11-29, run once on Linux, recorded as measured)

`results-5.json`: 105 cases, none unavailable.

| Feature | Result | Bar | |
| --- | --- | --- | --- |
| Historical plans | 105 / 105 | every case | **met: leaves preview** |
| Reviewer suggestions | 0.581 vs 0.661 over 62 cases (43 excluded) | strictly above busiest committers | missed |

Reviewer suggestions did worse than the baseline on fresh cases; bench 4's reference lead (0.667 vs
0.608) did not hold. They stay in preview. Recorded for reference: Verify 105/105, change scope
0.449 vs 0.183.
