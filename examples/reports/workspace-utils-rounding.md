# FixMap Report

FixMap found 1 context file, 1 impact file, and generated 2 test routes.

## Context Files

- `packages/utils/src/currency.ts` (high confidence, score 37): path matches task terms: currency; content matches task terms: round, cent (+4 more)

## Impact Graph

- `packages/utils/test/currency.test.ts` (high confidence, impact 13): this file imports packages/utils/src/currency.ts; routed test for packages/utils/src/currency.ts via pnpm --dir packages/utils run test

Inspection order: `packages/utils/src/currency.ts` → `packages/utils/test/currency.test.ts`.
History evidence: 1 eligible commit.

Reasons are shortened to the leading two. `--format json` lists every reason; `--explain <path>` explains one file.

## Test Routes

- `pnpm --dir packages/utils run test`: nearest package (packages/utils) script named test. Related: `packages/utils/test/currency.test.ts`.
- `pnpm run test`: repository root script named test. Related: `packages/utils/test/currency.test.ts`.

## Analysis

- Task grounding: **anchored**
- Repository scan: **complete**
- Ranking shape: **separated**
- Next action: Inspect packages/utils/src/currency.ts and its routed tests before editing.
