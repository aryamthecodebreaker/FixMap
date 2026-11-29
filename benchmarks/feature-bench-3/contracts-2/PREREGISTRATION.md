# Feature bench 3, API contracts, re-test: pre-registration

The first contract set (`../contracts/`) missed its bar on its held-out run (64% of breaking
changes caught). Its misses were then worked on: multi-line YAML flow collections, contracts that
could not be read, a scope-aware protobuf reader (nested types, `oneof`, maps, `go_package`,
`json_name`) and OpenAPI success responses. Those 87 cases are development cases now, so the fixes
are judged here, on repositories no contract test has used.

## Cases

`cases.json`: 160 cases (80 OpenAPI, 80 protobuf) from 49 repositories, frozen by
`scripts/build-contract-cases.mjs --wide --exclude ../contracts/cases.json` (rules 1-7 in its
header). No repository overlaps the first set. **Every case is held out**: this set has no
development split, is run once, and is published as measured. No case is added, removed or
edited after this file and `cases.json` are committed.

## Reference checkers and verdicts

Unchanged from `../contracts/PREREGISTRATION.md`: `oasdiff breaking --fail-on ERR` (v1.10.23) and
`buf breaking` with the `FILE` rules (v1.47.2), run only inside the Linux workflow. FixMap's
verdict is `breaking` if any change is breaking, `unknown` if none is breaking but some are unknown
or a contract could not be read, otherwise `compatible`.

## Bars

The same three bars, on all 160 cases together (each kind also reported):

1. FixMap calls breaking at least 80% of the cases the checker calls breaking (judged only with at
   least 5 such cases; otherwise inconclusive).
2. At most 15% of the cases the checker calls compatible are called breaking.
3. FixMap's agreement is strictly higher than answering "compatible" for every case.

All three met: API contract checks leave preview. Otherwise they keep the preview label.

## How it runs

Push `eval/contracts-2` once. The workflow runs
`node scripts/evaluate-contracts.mjs --set contracts-2 --split all` and uploads `results-all.json`.

## Result (2026-11-29, run once on Linux, recorded as measured)

`results-all.json`: 160 cases, 7 unavailable. **Missed its bar; API contract checks stay in preview.**

| | Scored | Checker breaking | Caught | False alarms | Agreement | Always "compatible" |
| --- | --- | --- | --- | --- | --- | --- |
| All | 153 | 30 | 22 (73%) | 9% | 83% | 80% |
| OpenAPI | 73 | 14 | 8 (57%) | 19% | 67% | 81% |
| Protobuf | 80 | 16 | 14 (88%) | 0% | 98% | 80% |

Bar 1 (catch at least 80%) missed; bars 2 and 3 met overall. Protobuf on its own met all three bars;
OpenAPI missed all three. Up from 64% caught on the first set. These 160 cases are development cases
from now on.
