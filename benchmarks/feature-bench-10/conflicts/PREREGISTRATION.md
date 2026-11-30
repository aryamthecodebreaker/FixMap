# Feature bench 10, agent conflicts: pre-registration

Agent conflict detection (`fixmap intent`, `fixmap conflicts`, MCP `fixmap_intent` and
`fixmap_conflicts`) compares the edit zones agents declare and reports edits that collide. This
bench checks, on real concurrent work, whether FixMap's verdict matches Git's: two pull requests
that were open at the same time and changed a common file either merge cleanly or conflict.

## Cases

`cases.json` is frozen by `scripts/build-conflict-cases.mjs` (rules 1-4 in its header, committed
before the case list): 160 pairs of merged pull requests from 44 repositories in 8 languages
(JavaScript 22, TypeScript 17, Python 20, Go 22, Java 17, Ruby 22, PHP 20, Rust 20), none from a
repository an earlier benchmark used. A pair is a development case when the first byte of
sha256("owner/name#A-B") mod 4 == 0: 37 development, 123 held out. **Held-out cases run once and
are published as measured.** No case is added, removed or edited after `cases.json` is committed.

## Ground truth

`git merge-tree --write-tree` of the two head commits: the pair conflicts when Git reports any
conflicted path.

## FixMap and the measure

`scripts/evaluate-conflicts.mjs`: each pull request becomes one change intent built from its diff
against the merge base. Each changed file is an edit zone narrowed to the base-side line ranges its
hunks touch (a pure insertion after line n is placed on line n+1; a file with more than 50 hunks
has its closest ranges merged). FixMap predicts a conflict when `detectChangeConflicts` reports an
edit-edit error. Because the zones come from the real hunks, this measures the conflict logic given
exact zones: an upper bound on what an agent declaring zones before editing would get.

Reported: true and false positives and negatives, precision, recall and accuracy, against the
shared-file baseline (a common file means a conflict, which predicts a conflict for every case).
A case is unavailable when a fetch, the merge base, or merge-tree fails.

## Bars

_To be set from the development cases and committed before the held-out run._

## How it runs

Push `eval/conflicts-development` (repeatable) and `eval/conflicts-held-out` (once).
