# Feature bench 9, multiple repositories: pre-registration

`fixmap workspace` maps several checkouts together and finds which repository consumes which
package from another. This bench checks those links against the package manager's own record of
them: in a JavaScript monorepo, the lockfile says exactly which workspace package links to which.
Each workspace package folder is treated as one repository, so the monorepo stands in for a set of
separate checkouts with a known answer.

## Cases

`cases.json` is frozen by `scripts/build-workspace-cases.mjs` (rules 1-4 in its header, second
version, committed before any case was collected): 120 JavaScript and TypeScript repositories with
500+ stars whose root lockfile lists 3 to 32 workspace packages with at least one link (80 pnpm,
40 npm), 2,568 links in all, none from a repository an earlier benchmark used. Development: 34
repositories; held out: 86. **Held-out cases run once and are published as measured.** No case is
added, removed or edited after `cases.json` is committed.

## Ground truth and measure

`scripts/evaluate-workspace.mjs`: the lockfile's workspace links (pnpm importers with `link:`
versions, npm lockfile v3 `"link": true` entries; `scripts/lib/lockfile-links.mjs`), across all
dependency kinds it records. FixMap runs `fixmap workspace` with one repository per workspace folder
and its consumer-to-provider dependencies are compared with those links. Reported: links found
(true positives), extra links (false positives), missed links (false negatives), precision, recall,
and the share of repositories matched exactly. A case is unavailable when the checkout or FixMap
fails.

## Bars

_To be set from the development cases and committed before the held-out run._

## How it runs

Push `eval/workspace-development` (repeatable) and `eval/workspace-held-out` (once).

## Development runs (before any held-out run)

1. First run: 29 scored, 5 unavailable. All 852 lockfile links found (recall 1.0), 44 extra links
   (precision 0.951), 14 of 29 repositories exact. The 5 unavailable cases were two FixMap bugs,
   fixed before any held-out run: a repository declaring one package name in several manifests
   (test fixtures) crashed the map with a duplicate graph identity, and a workspace folder with no
   scannable files failed the whole run instead of producing a warning.
