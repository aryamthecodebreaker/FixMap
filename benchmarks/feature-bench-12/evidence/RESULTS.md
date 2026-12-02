# Feature bench 12, evidence import on real Semgrep findings: results

Rules and bar: the header of `scripts/evaluate-evidence.mjs`, committed before any case was
collected. Bar: every scored case passes all three checks (converts, attaches, accounts).

## Held out (31 cases, run once on 2 Dec 2026): missed

| Check | Passed |
| --- | --- |
| Converts every SARIF result into the right evidence item | 31 / 31 |
| Accounts for every finding (attached plus counted as omitted) | 31 / 31 |
| Attaches every finding the pull request fixed to its plan | 27 / 31 |
| **All three (the bar)** | **27 / 31** |

The four misses, for the next version (not re-scored on this set):

- Two pull requests fixed findings in files the plan did not cover, a built bundle
  (`docs/assets/index-*.js`) and a test file, while the plan still had room (42 and 21 of 50 items).
- Two had far more findings on changed files than a plan holds (660 and 220; the plan keeps 50), and
  the fixed finding was not among the 50 even with changed files and one finding per rule per file
  first. Grouping repeated findings of one rule in one file is the likely fix; the pre-registered
  accounting check counts items one by one, so that change needs a fresh set.

Evidence import stays in preview.

## Development (32 cases)

- Run 1 (`results-development-run-1.json`): 30 of 31 scored passed. It found two bugs: a 1.2 MiB
  Semgrep log was refused (limit then 1 MiB), and a pull request with 620 findings lost its fixed
  findings behind 50 repeats of one rule.
- Both fixed (16 MiB input; changed files, confidence, and one finding per rule per file first).
- Run 2 (`results-development.json`): 32 of 32 passed. The held-out run used that code.

Reported, not barred: a plan from the pull request title alone attached a fixed finding in 17 of 31
held-out cases (12 of 32 development).
