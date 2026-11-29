# Feature bench 6, architecture drift, second fresh set: pre-registration

The first set (`../architecture/`) missed two of its five bars on its single held-out run: drift
precision 0.685 (bar 0.95) and TypeScript precision 0.532 (floor 0.85), with recall 0.975 and 92%
of cases exact. Most extra edges came from a path alias in a nested tsconfig the bench did not give
dependency-cruiser; three were a FixMap bug (imports read from mid-file search windows), fixed. The
bench was corrected before this set was collected: dependency-cruiser now runs from the root and
from every folder with its own tsconfig.json, and Python packages are discovered at any depth.

## Cases

`cases.json` is frozen by `scripts/build-architecture-cases.mjs --out
benchmarks/feature-bench-6/architecture-2/cases.json` (rules 1-5 in its header; rule 3 now
excludes every repository in any earlier benchmark file, including the first set). **Every case is
held out**: this set is run once and published as measured. No case is added, removed or edited
after this file and `cases.json` are committed.

## Reference graphs, measures and bars

The reference tools, scope and package-root rules, measures and bars are those of
`../architecture/PREREGISTRATION.md`, with the two corrections above. Judged on all scored cases
together:

1. Drift precision at least 0.95.
2. Drift recall at least 0.95.
3. At least 90% of cases exact.
4. No kind (Go, Python, TypeScript, JavaScript) below 0.85 drift precision or 0.85 drift recall,
   among kinds with at least 10 reference drift edges (a kind with fewer is reported, not judged).
5. At most 15% of cases unavailable.

All five met: architecture drift leaves preview. Otherwise it keeps the preview label.

## How it runs

Push `eval/architecture-2` once. The workflow runs
`node scripts/evaluate-architecture.mjs --set architecture-2 --split all`.
