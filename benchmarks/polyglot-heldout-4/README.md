# Polyglot held-out cohort 4

A fresh set of real fixes no FixMap test has used, built by the same rules as
`polyglot-heldout-3`. Its first use is feature bench 4 (`../feature-bench/PREREGISTRATION-4.md`),
which re-judges the two features whose 0.9.16 misses were traced to bugs and fixed.

## Order of operations

1. `node scripts/build-cohort-candidates.mjs --suite polyglot-heldout-4 --per-language 30 --record`
   wrote `repositories.json` from GitHub search metadata only (candidates: Python 22, Java 27,
   Go 30, Rust 30, Ruby 30, PHP 30, C# 30; the Python and Java search pools are nearly used up by
   earlier cohorts).
2. This README, `repositories.json` and `../feature-bench/PREREGISTRATION-4.md` are committed
   before any case is frozen.
3. `node scripts/freeze-polyglot-cohort.mjs --suite polyglot-heldout-4 --record` freezes the cases
   from GitHub metadata only. FixMap is not run. `dataset.json` is committed.
4. Feature bench 4 runs once on Linux (`eval/feature-bench-4`).

Frozen 2026-11-29: 104 cases, 15 per language except Java (14; the Java candidate list ran out one
short, recorded and not filled by loosening the rules).

## Candidate and case rules

Identical to `polyglot-heldout-3` (see its README): repository search per language by stars,
skipping archived repositories, forks, list-style repositories and every repository any earlier
FixMap cohort listed or used; per repository the first qualifying merged pull request that closes
an issue; 15 repositories per language, walked in order, shortfalls recorded.
