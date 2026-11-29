# Polyglot held-out cohort 5

A fresh set of real fixes no FixMap test has used. Its first use is feature bench 5
(`../feature-bench/PREREGISTRATION-5.md`): historical plans and reviewer suggestions.

## Order of operations

1. `node scripts/build-cohort-candidates.mjs --suite polyglot-heldout-5 --per-language 30 --pages 3 --record`
   wrote `repositories.json` from GitHub search metadata only. It reads the first 300 search results
   per language instead of 100, because cohorts 1-4 nearly used up the first 100 for Python and Java.
   30 candidates per language.
2. This README, `repositories.json` and `../feature-bench/PREREGISTRATION-5.md` are committed
   before any case is frozen.
3. `node scripts/freeze-polyglot-cohort.mjs --suite polyglot-heldout-5 --record` freezes the cases
   from GitHub metadata only. FixMap is not run. `dataset.json` is committed.
4. Feature bench 5 runs once on Linux (`eval/feature-bench-5`).

Frozen 2026-11-29: 105 cases, 15 per language.

## Candidate and case rules

As `polyglot-heldout-3` and `-4`, except the search depth above: skipping archived repositories,
forks, list-style repositories and every repository any earlier FixMap cohort listed or used; per
repository the first qualifying merged pull request that closes an issue; 15 repositories per
language, walked in order, shortfalls recorded.
