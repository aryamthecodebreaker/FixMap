# Feature bench 7, architecture rules, second fresh set: pre-registration

The first set (`../policy/`) missed three of its five bars on its single held-out run: drop-mode
precision 0.365 (bar 0.95), 80.5% exact (bar 85%) and keep-mode 85.4% exact (bar 90%), with
recall 0.978. 6,096 of the 6,743 extra violations came from one repository whose wildcard source
module (`evo_agents.hub.*`) also covered the forbidden module; import-linter expands wildcards and
skips a forbidden module that contains the source. FixMap now does the same. Every case of the
first set is now a development case.

## Cases

`cases.json` is frozen by `scripts/build-policy-cases.mjs --out
benchmarks/feature-bench-7/policy-2/cases.json` (rules 1-5 in its header; rule 3 excludes every
repository in any earlier benchmark file, including the first set): 120 repositories, none used
before. **Every case is held out**: this set is run once and published as measured. No case is
added, removed or edited after this file and `cases.json` are committed.

## Reference, measures and bars

The reference (import-linter 2.16, direct imports only), the scope rule, both modes, the measures
and the bars are those of `../policy/PREREGISTRATION.md`. Judged on all scored cases together:

1. Drop mode: violation precision at least 0.95.
2. Drop mode: violation recall at least 0.95.
3. Drop mode: at least 85% of cases exact.
4. Keep mode: at least 90% of cases exact.
5. At most 15% of cases unavailable.

All five met: architecture rules leave preview. Otherwise they keep the preview label.

## How it runs

Push `eval/policy-2` once. The workflow runs
`node scripts/evaluate-policy.mjs --set policy-2 --split all`.

## Result (2026-11-30, run once on Linux, recorded as measured)

`results-all.json`: 120 cases, 119 scored, 1 unavailable (import-linter refused a root package that
is a module, not a package). **All five bars met; architecture rules leave preview.**

| Mode | Violations (reference) | Precision | Recall | Exact cases |
| --- | --- | --- | --- | --- |
| Drop | 2,363 | 0.997 | 0.954 | 106 of 119 (89.1%) |
| Keep | 145 | 0.951 | 0.945 | 116 of 119 (97.5%) |

Recall cleared its bar narrowly. 65 of the 108 missed violations come from one repository
(OmniNode-ai/omnibase_core), and 17 more from one other (JeppeKlitgaard/ezhpcy); they become
development cases for later work.
