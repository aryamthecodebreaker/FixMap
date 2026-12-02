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
