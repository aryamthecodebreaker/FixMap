# Feature bench 3, API contracts: pre-registration

Judges **API contract checks**: given a real commit that changed an OpenAPI or protobuf contract,
does FixMap's contract comparison say whether it broke the API the same way an established,
independent checker does?

## Cases

`cases.json` is frozen by `scripts/build-contract-cases.mjs`, whose header states every rule:
GitHub code search for contract files, one file per repository, repositories with at least 200
stars that are not forks or archived, up to four recent single-parent commits per repository
that changed a self-contained file (OpenAPI 3 without external `$ref`; proto3 importing only
`google/protobuf/*`), at most 80 cases per kind.

A repository is a **development** repository when the first byte of `sha256(owner/name)` mod 4
is 0. Development cases may be run any number of times and may inform the bars below. **Held-out**
cases are run once, after the bars are committed, and the result is published as measured. No case
is added, removed or edited after `cases.json` is committed. A case whose content cannot be fetched
or that the checker cannot read is reported as `unavailable` and counts against no bar.

The frozen list holds 87 cases from 28 repositories: OpenAPI 14 development and 34 held out;
protobuf 0 development and 39 held out (the hash rule selected no protobuf repository for
development). The protobuf bar is therefore set from the OpenAPI development run, with no
protobuf-specific tuning, and that is stated with its result.

## Reference checkers

Run only inside `.github/workflows/heldout-eval.yml`, at pinned versions:

- OpenAPI: `oasdiff breaking before after --fail-on ERR` (exit 1 = breaking, 0 = compatible).
- Protobuf: `buf breaking after --against before` with the `FILE` rule set (exit 100 = breaking).

FixMap's verdict: `breaking` if any change from `compareContractInventories` is breaking,
`unknown` if none is breaking but some are unknown, otherwise `compatible`.

## Development run (2026-11-29)

`results-development.json`: 14 OpenAPI cases, none unavailable. FixMap agreed with oasdiff on 13.
Only one change was breaking per oasdiff, and FixMap called it breaking. The one disagreement
(mozilla/blurts-server a3fdfaca) is a definition difference, not tuned away: FixMap calls removing
a schema type or one of its required fields breaking even when no operation references it, while
oasdiff judges only what operations expose.

That run shows why agreement alone is no bar: answering "compatible" every time would also have
agreed on 13 of 14. The bars therefore measure breaking changes caught and false alarms.

## Bars

Committed before any held-out case is evaluated. On the held-out cases (OpenAPI and protobuf
together; each kind is also reported on its own):

1. **Breaking changes caught**: FixMap calls breaking at least 80% of the cases the checker calls
   breaking. This bar is only judged with at least 5 checker-breaking cases; with fewer the result
   is reported as inconclusive and the feature stays in preview.
2. **False alarms**: at most 15% of the cases the checker calls compatible are called breaking.
3. **Better than the trivial answer**: FixMap's agreement is strictly higher than answering
   "compatible" for every case.

All three met: API contract checks may leave preview. Otherwise they keep the preview label and
the result is published as measured. `scripts/evaluate-contracts.mjs` computes these verdicts.

## How it runs

Push `eval/contracts-development` (any number of times) or `eval/contracts-held-out` (once). The
workflow installs the checkers, runs `node scripts/evaluate-contracts.mjs --split <split>`, and
uploads `results-<split>.json`.

The checkers and GitHub data are used for evaluation only. FixMap itself gains no network, API or
account behavior.

## Held-out result (2026-11-29, run once on Linux, recorded as measured)

`results-held-out.json`: 73 cases, none unavailable. **Missed its bar; API contract checks stay
in preview.**

| | Cases | Checker breaking | Caught | False alarms | Agreement | Always "compatible" |
| --- | --- | --- | --- | --- | --- | --- |
| All | 73 | 28 | 18 (64%) | 6 of 45 (13%) | 74% | 62% |
| OpenAPI | 34 | 9 | 7 (78%) | 5 of 25 (20%) | 79% | 74% |
| Protobuf | 39 | 19 | 11 (58%) | 1 of 20 (5%) | 69% | 51% |

Bar 1 (catch at least 80%) missed; bars 2 and 3 met. What the misses were: six of the protobuf
misses are `go_package` file-option changes that buf's `FILE` rules count as breaking and FixMap
does not read, one is a `json_name` option change, and one a deleted import; the two OpenAPI misses
are a removed path and a removed success response. These 73 cases are development cases from now
on; any fix is judged on a new fresh set.
