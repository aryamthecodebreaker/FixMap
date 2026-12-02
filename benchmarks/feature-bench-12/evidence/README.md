# Feature bench 12: evidence import on real scanner output

Rules, checks and bar are in the header of `scripts/evaluate-evidence.mjs`, committed before any
case was collected or run.

- Cases: `cases.json`, built in CI by `scripts/build-evidence-cases.mjs` (branch
  `eval/evidence-collect`). Merged public pull requests that mention Semgrep, where pinned Semgrep
  1.185.0 with semgrep/semgrep-rules@a5ad1714 flags a changed file at the merge commit's first
  parent and that rule-and-file finding is gone at the merge commit. Split by hash: half
  development, half held-out.
- The scanner runs only in the GitHub workflow. No scanner output is committed: results record rule
  ids, paths and line numbers only.

## How the case set was built (2 Dec 2026)

The first collection (run 46831399283) hit the workflow's 5-hour limit after visiting 1,239 pull
requests and accepting 63; that version of the collector wrote `cases.json` only at the end, so the
file was lost. The 63 accepted pull requests are named in the run's log and listed in
`accepted-run-46831399283.txt`. `cases.json` is rebuilt from that list (branch
`eval/evidence-rebuild`): each pull request is checked again under the same rule with the same
pinned scanner, and only those that still qualify are kept. This happens before any evaluation run,
and the split is still assigned by hash. 120 cases was a target, not a requirement; the set is not
topped up. The collector now saves after every accepted case and stops at a deadline.
