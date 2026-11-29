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

## Bars

_To be set from the development run and committed before the held-out run. Until then this
section is empty, and no held-out case has been evaluated._

## How it runs

Push `eval/contracts-development` (any number of times) or `eval/contracts-held-out` (once). The
workflow installs the checkers, runs `node scripts/evaluate-contracts.mjs --split <split>`, and
uploads `results-<split>.json`.

The checkers and GitHub data are used for evaluation only. FixMap itself gains no network, API or
account behavior.
