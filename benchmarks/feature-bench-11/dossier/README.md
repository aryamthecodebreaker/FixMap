# Feature bench 11: change dossier on real pull requests

Rules, checks and bar are in the header of `scripts/evaluate-dossier.mjs`, committed before each run.

- Run 1 (cases 1-60): 58 of 60 passed; **missed** the all-pass bar. Validation, signing, verification
  and tamper rejection held on all 60. Both misses were the changed-file list, and in both git's own
  diff of the same commits agrees with the dossier: GitHub's pull-request file list compares with the
  original fork point, not the merge commit's parent. `results-run-1.json`.
- Run 2 (fresh cases 61-120): checks the file list against git's diff of the same commits.

  Result: 60 of 60 passed (files match git's diff, validate, verify, tamper rejected; GitHub's list
  also matched all 60). Met the bar; the change dossier leaves preview. `results-run-2.json`.
