# Feature bench 8, dependency risk, set 2: pre-registration

Same feature, ground truth and measure as set 1 (`../dependency-risk/PREREGISTRATION.md`), on a new
set of repositories. Set 1 was abandoned before any held-out run because 36 of its 40 development
cases were plain version bumps with no advisory to score.

## Cases

`cases.json` is frozen by `scripts/build-dependency-cases.mjs` (rules 1-5 in its header, committed
before the case list, now requiring the pull request to cite a GitHub advisory with `"GHSA-"`):
218 merged Dependabot security pull requests that changed only dependency manifests and lockfiles,
one per repository, none from a repository any earlier benchmark used (set 1 included). By language:
JavaScript 30, TypeScript 30, Python 23, Go 30, Java 30, Ruby 15, PHP 30, Rust 30. Development: 56,
held out: 162. **Held-out cases run once and are published as measured.** No case is added, removed
or edited after `cases.json` is committed.

## Ground truth

osv-scanner v2.7.1 (pinned, Linux workflow only) scans the base commit and the merge commit. An
advisory group (ids osv-scanner joins as aliases) reported at the base and gone at the merge commit
was resolved by the pull request. A case with no resolved advisory is **unscorable** and listed as
such; it is neither a pass nor a failure.

## FixMap and the measure

FixMap plans at the base commit with the pull request title as the task and the base osv-scanner
report as `--supply-chain`. A scored case **passes** when the plan's supply-chain findings include a
resolved advisory (by any id of its group) whose manifest paths include a file the pull request
changed. Also reported: surfaced (the advisory appears at all) and located (it points at a changed
file). A case is unavailable when a checkout, osv-scanner or FixMap fails.

## Bars

Set from the development runs (final: 20 of 22 scored cases passed, 90.9%) and committed before the
held-out run. The held-out run **passes** when all three hold:

1. At least 30 held-out cases are scored. With fewer, the result is reported as inconclusive.
2. At least 80% of scored held-out cases pass (the resolved advisory is surfaced and located on a
   file the pull request changed). The bar sits below the development rate to allow for sampling
   error on about 60 cases.
3. At most 10% of held-out cases are unavailable.

Also reported, without a bar: surfaced rate, located rate, and pass rate by language.

Known limit, from the development failures: a Dependabot group update ("bump the composer group with
2 updates") names no package, so in a repository with more than 50 open advisories in that
ecosystem the advisory it fixed can fall past the 50-finding listing limit (ranked 86th of 94 and
73rd of 75 in the two development failures).

## How it runs

Push `eval/dependency-development` (repeatable) and `eval/dependency-held-out` (once). The workflow
runs `node scripts/evaluate-dependency.mjs --split development|held-out` (default set
`dependency-risk-2`).

## Development runs (before any held-out run)

1. First run: 21 scored, 17 passed (81%); 31 unscorable; 4 unavailable. The 4 failures were all
   Dependabot group updates ("bump the cargo group with 7 updates"), which name no package, so no
   finding attached. Fix: a dependency-update or security task that names no package attaches the
   findings in the directory it names, or anywhere.
2. Second run: 19 of 21 passed (90.5%). The 2 failures hit the 50-finding cap because other
   ecosystems' advisories came first. Fix: a group named after an ecosystem ("the composer group",
   "the cargo group", as Dependabot names groups by default) limits the scope to that ecosystem.
3. Evaluator change, made before the held-out run: osv-scanner exit 128 ("No package sources
   found") means there is nothing to scan, so such a case is unscorable, not unavailable. Three
   development cases moved from unavailable to unscorable; no pass or failure changed.
4. Collection caveat found after freezing: the case builder treated a call that hit GitHub's
   hourly API limit as a missing repository after about a minute of retries, so a candidate checked
   while the shared quota was exhausted could have been skipped. The workspace collector ran at the
   same time and exhausted the quota at least once (11:59 UTC, after this set was frozen at 10:46
   UTC); whether it did so earlier is not known. A skip depends only on timing, never on FixMap's
   behavior, so it cannot favor FixMap, but the set may hold fewer cases than the rules allow. The
   case list stays as frozen. The builders now wait for the quota to reset instead
   (`scripts/lib/gh-api.mjs`).
5. Third run: 20 of 22 scored cases passed (90.9%); 33 unscorable; 1 unavailable (osv-scanner could
   not resolve a Maven SNAPSHOT parent). The 2 failures still filled the 50-finding limit with
   advisories in the named ecosystem. Fix: an update can resolve only an advisory that has a fixed
   version, so within the task's scope those are listed first (severity order kept within each).
6. Fourth run: unchanged, 20 of 22 (90.9%); the same 2 failures. The evaluator now records, for a
   failed case only, where the resolved advisories sit in the imported bundle. This is diagnosis
   and changes no score.
7. Fifth run (with diagnosis): unchanged, 20 of 22. Both failures are group updates whose resolved
   advisory is in the bundle with a fixed version but ranks 86th of 94 and 73rd of 75, below other
   fixable advisories of higher severity. The title gives no way to single it out, so tuning stops
   here; this is recorded as a known limit under Bars. `results-development.json` is this run.

## Held-out run 1 lost (30 Nov 2026)

GitHub Actions run 46422950177 (`eval/dependency-held-out`) stopped after 65 minutes inside the
evaluation step, before the results file was written or uploaded; its steps report no conclusion,
so the runner was lost rather than the evaluator failing. No held-out outcome was seen. The
held-out set is rerun once, unchanged, in 0.9.21, with the evaluator writing results as it goes so
a lost runner cannot lose them again.

Rerun safeguards (0.9.21, before the rerun): the held-out set runs in 4 shards on separate runners
(`--shard k/4`, every case exactly once), and on Linux osv-scanner runs under a 10 GB address-space
cap so a heavy resolution fails one case instead of the runner. Cases, measure and bars are
unchanged.

## Held-out result (rerun once, 4 shards, 30 Nov 2026): passed

162 cases: 70 scored, 88 unscorable (no advisory the pull request resolved), 4 unavailable (2.5%;
three Maven resolutions osv-scanner could not complete, one Go module error). 66 of 70 scored cases
passed (94.3%; bar 80%); surfaced 95.7%, located 94.3%. Every bar is met.
`results-held-out.json` combines the four shard files. Of the 4 failures, 3 surfaced nothing for
the advisory (ranked 10th, 16th and 24th in bundles of 60 to 235 findings, for packages the plan
did not reach) and 1 is the known group-update limit (ranked 71st of 85).
