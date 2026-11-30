# Feature bench 8, dependency risk: pre-registration

Dependency risk (`fixmap plan --supply-chain <report>`, `fixmap supply-chain --input <report>`)
attaches a scanner's vulnerability findings to a plan, pointing at the manifests and lockfiles that
declare the vulnerable package. FixMap runs no scanner; it reads the scanner's report
(osv-scanner JSON, a CycloneDX BOM, or a FixMap bundle). This bench checks, on real dependency
fixes, that a plan made for the fix surfaces the advisory the fix resolved and points at a file the
fix changed.

## Cases

`cases.json` is frozen by `scripts/build-dependency-cases.mjs` (rules 1-5 in its header, committed
before the case list): 165 merged Dependabot pull requests that changed only dependency manifests
and lockfiles, one per repository, none from a repository an earlier FixMap benchmark used. A
repository is a development repository when the first byte of sha256(owner/name) mod 4 == 0; its
cases may inform the bars and the fixes. **Every other case is held out: run once, published as
measured.** No case is added, removed or edited after `cases.json` is committed.

## Ground truth

osv-scanner v2.7.1 (pinned, Linux workflow only) scans the base commit and the merge commit. An
advisory group (ids osv-scanner joins as aliases) reported at the base and gone at the merge commit
was resolved by the pull request. A case with no resolved advisory is **unscorable** and listed as
such; it is neither a pass nor a failure.

## FixMap and the measure

FixMap plans at the base commit with the pull request title as the task and the base report as
`--supply-chain`. A scored case **passes** when the plan's supply-chain findings include a resolved
advisory (by any id of its group) whose manifest paths include a file the pull request changed.
Also reported: surfaced (the advisory appears at all) and located (it points at a changed file).
A case is unavailable when a checkout, osv-scanner or FixMap fails.

## Bars

_To be set from the development cases and committed before the held-out run._

## How it runs

Push `eval/dependency-development` (repeatable) and `eval/dependency-held-out` (once). The workflow
runs `node scripts/evaluate-dependency.mjs --split development|held-out`.

## Set abandoned before any held-out run (2026-11-30)

The first development run (`results-development.json`) left 36 of 40 development cases unscorable:
osv-scanner found no advisory resolved by the pull request, because almost all Dependabot pull
requests are plain version bumps, not security fixes. One case scored and three were unavailable
(osv-scanner v2.7.1 renamed `--output` to `--output-file`). A set this sparse cannot judge the
feature, so it is abandoned. **None of its held-out cases was run.** The case rules now require the
pull request to cite a GitHub advisory (`"GHSA-"`, as Dependabot security updates do), and a new set
of repositories this set did not use decides: `../dependency-risk-2/`.
