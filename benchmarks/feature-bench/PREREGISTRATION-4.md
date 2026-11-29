# Real-world feature bench 4: pre-registration

Written and committed **before** the cases it uses are frozen and before it is run.

## Why

Feature bench 2 (0.9.16) recorded two near misses, each traced to a bug that is now fixed with a
test:

- **Verify and its narration**: 131 of 132; one sentence listing eight long paths ran past its
  800-character limit. Fixed in 0.9.16.
- **Historical plans**: 130 of 132; at an older commit, tied files were listed in git's bytewise
  order instead of a checkout's order, and Windows checkouts read CRLF text. Fixed in 0.9.16.

Those cases revealed the bugs, so they cannot prove the fixes. Both features are judged again here,
on cases neither has been measured on. Reviewer suggestions (a tie in bench 2) are not re-judged:
nothing has changed for them yet.

## Cases

Every case frozen in `benchmarks/polyglot-heldout-4/dataset.json` (see its README), unchanged. A
case whose pull request or history cannot be fetched is reported as `unavailable` and counts
against no bar.

## Bars

Unchanged from `PREREGISTRATION.md` and `PREREGISTRATION-2.md`, each feature judged on its own:

1. **Verify and its narration**: every available case passes.
2. **Historical plans**: identical top-five ranked files in every available case.

A feature that meets its bar leaves preview. A feature that misses keeps its label, and the result
is published as measured.

## How it runs

`node scripts/evaluate-features.mjs --bench feature-bench-4 --discard-checkouts` writes
`results-4.json`, once, on Linux (`.github/workflows/heldout-eval.yml`, branch `eval/feature-bench-4`).
The change-scope and reviewer measures are computed and recorded too, but judge nothing here.
