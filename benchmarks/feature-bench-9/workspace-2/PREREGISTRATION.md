# Feature bench 9, multiple repositories, set 2 (retest): pre-registration

Set 1 (`../workspace`) missed its precision bar on held-out cases (0.864 against 0.90; recall
0.992). Most extra links were real imports between workspace packages that the lockfile does not
record. Since 0.9.22, `fixmap workspace` labels each link `declared` (a manifest dependency) or
`import-only` (an import with no manifest entry). This retest scores the declared links against
the lockfile, which records only declared links, on a fresh set of repositories.

## Cases

`cases.json` is frozen by `scripts/build-workspace-cases.mjs` (same rules as set 1, plus pnpm 11+
multi-document lockfiles are read), collected 2 Dec 2026 before any run on this set: 111
JavaScript and TypeScript repositories with 500+ stars (lowest 3,226) whose root lockfile lists 3 to
32 workspace packages with at least one link (81 pnpm, 30 npm), 2,678 links in all. None is a
repository used by set 1 or any earlier benchmark (1,152 excluded). The search ran out at 1,771
repositories visited, short of the 120 aimed for. Split by a hash of the repository name:
development 22, held out 89 (2,259 links). **Held-out cases run once and are published as
measured.** No case is added, removed or edited after this file and `cases.json` are committed.

## Ground truth and measure

As set 1 (`scripts/evaluate-workspace.mjs`, `scripts/lib/lockfile-links.mjs`), with one change
fixed here before any run: FixMap's links are its consumer-to-provider dependencies with basis
`declared` (`--measure declared`, the default for every set after the first). Import-only links are
counted and reported separately, not scored. Reported: links found, extra links, missed links,
precision, recall, share of repositories matched exactly, and the import-only count.

## Bars (fixed now, before the development run; the same as set 1)

The held-out run **passes** when all three hold:

1. At least 72 of the 89 held-out repositories are scored (at most about 19% unavailable).
2. Recall of 0.97 or more over all lockfile links.
3. Precision of 0.90 or more over the declared links FixMap reports.

The development run (`eval/workspace-2-development`, repeatable) may lead to FixMap fixes before
the held-out run; it does not change these bars.

## How it runs

Push `eval/workspace-2-development` (repeatable) and `eval/workspace-2-held-out` (once).
