# Feature bench 3, API contracts, second re-test: pre-registration

The re-test (`../contracts-2/`) missed its bar (73% of breaking changes caught; protobuf alone met
every bar, OpenAPI did not). Its misses and false alarms were then worked on, as development
cases: required inputs of new operations and schemas are compatible, request bodies are checked,
and two more YAML flow forms are read. Rescored on all 240 recorded cases (also development cases)
FixMap caught 51 of 59 breaking changes with 6 false alarms out of 181. Those numbers cannot count;
this set decides.

## Cases

`cases.json`: 160 cases (80 OpenAPI, 80 protobuf) from 49 repositories, frozen by `scripts/build-contract-cases.mjs --more-names --exclude ../contracts/cases.json
--exclude ../contracts-2/cases.json` (rules 1-8 in its header). No repository overlaps either earlier
set. **Every case is held out**: this set is run once and published as measured. No case is added,
removed or edited after this file and `cases.json` are committed.

## Reference checkers, verdicts and bars

Unchanged from `../contracts-2/PREREGISTRATION.md`: oasdiff v1.10.23 and buf v1.47.2 in the Linux
workflow only; the same FixMap verdict rule; the same three bars on all cases together (each kind
also reported):

1. FixMap calls breaking at least 80% of the cases the checker calls breaking (judged only with at
   least 5 such cases; otherwise inconclusive).
2. At most 15% of the cases the checker calls compatible are called breaking.
3. FixMap's agreement is strictly higher than answering "compatible" for every case.

All three met: API contract checks leave preview. Otherwise they keep the preview label.

## How it runs

Push `eval/contracts-3` once. The workflow runs
`node scripts/evaluate-contracts.mjs --set contracts-3 --split all`.

## Result (2026-11-29, run once on Linux, recorded as measured)

`results-all.json`: 160 cases, 11 unavailable. **All three bars met; API contract checks leave
preview.**

| | Scored | Checker breaking | Caught | False alarms | Agreement | Always "compatible" |
| --- | --- | --- | --- | --- | --- | --- |
| All | 149 | 52 | 46 (88%) | 7% | 91% | 65% |
| OpenAPI | 69 | 18 | 13 (72%) | 14% | 83% | 74% |
| Protobuf | 80 | 34 | 33 (97%) | 0% | 99% | 58% |

The bars are judged on all cases together, as pre-registered. Reported plainly: OpenAPI on its own
would miss bar 1 (72% caught); protobuf on its own meets every bar by a wide margin.
