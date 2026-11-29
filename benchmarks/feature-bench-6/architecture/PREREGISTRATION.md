# Feature bench 6, architecture drift: pre-registration

Architecture drift (`fixmap history --from <ref> --to <ref>`) reports the import edges a range of
commits added and removed. This bench checks that report against independent tools that build
the same import graph their own way, on real commits that changed a repository's internal imports.

## Cases

`cases.json` is frozen by `scripts/build-architecture-cases.mjs` (rules 1-5 in its header,
committed before the case list): up to 45 commits per kind (Go, Python, TypeScript, JavaScript),
at most 3 per repository, on repositories no earlier FixMap benchmark used. A repository is a
development repository when the first byte of sha256(owner/name) mod 4 == 0; its cases may inform
the bars and the fixes. **Every other case is held out: run once, published as measured.** No case
is added, removed or edited after `cases.json` is committed.

## Reference graphs

Pinned, run only in the Linux workflow (`.github/workflows/heldout-eval.yml`):

- Go: `go list -e -json ./...` for each go.mod (linux, darwin, windows, js/wasm and wasip1/wasm unioned; Imports,
  TestImports and XTestImports), at package-folder level, since a Go import names a package.
- Python: grimp 3.19 over the top-level packages that hold an `__init__.py` (root or `src/`), file
  level, `TYPE_CHECKING` imports included.
- TypeScript and JavaScript: dependency-cruiser 18.7.2 with TypeScript 5.9.3, file level, type-only
  imports included, the root `tsconfig.json` when present.

An edge counts only when both ends are units the reference analysed at that commit, so files the
reference cannot see (and committed generated output) are left out on both sides. For Go and
TypeScript/JavaScript an edge is scored only when both ends sit under the same nearest `go.mod` or
`package.json` folder: without installing anything, dependency-cruiser cannot resolve an import of a
sibling workspace package and `go list` resolves a sibling module from the module proxy, so
cross-root edges are reported as a count but not scored. The reference
drift is the reference graph at the commit minus the graph at its parent, and the other way round.
FixMap's drift is computed the same way from the two snapshots in its history report.

## Measures

Over all scored cases together (each kind also reported):

- drift precision: FixMap's added and removed edges that the reference also reports;
- drift recall: the reference's added and removed edges that FixMap also reports;
- exact cases: cases where FixMap's drift equals the reference drift.

Graph precision and recall at the commit itself are reported as diagnostics, not bars. A case is
unavailable when a reference tool or FixMap fails at either commit; unavailable cases are listed
and do not count.

## Bars

Set after the development runs below and committed before the held-out run. Judged on all
held-out scored cases together:

1. Drift precision at least 0.95.
2. Drift recall at least 0.95.
3. At least 90% of cases exact.
4. No kind (Go, Python, TypeScript, JavaScript) below 0.85 drift precision or 0.85 drift recall,
   among kinds with at least 10 reference drift edges (a kind with fewer is reported, not judged).
5. At most 15% of held-out cases unavailable.

All five met: architecture drift leaves preview. Otherwise it keeps the preview label, and the
missed cases become development cases for the next fresh set.

## Development runs (informed the fixes and the bars; they cannot count)

The first development run (43 cases) found four FixMap bugs, each fixed with a test before the
bars were set:

- Python `from pkg import submodule` also linked `pkg/__init__.py` (grimp links only the
  submodule), inflating coupling and inventing cycles.
- A dot in the last segment of a JavaScript specifier (`./vite.config`, `./app.module`,
  `./theme.css` for `theme.css.ts`) was read as a file extension, so no extension was tried.
- `./draw-window.jsx` did not map to `draw-window.tsx`, and declaration-only modules
  (`api.d.ts`) did not resolve.
- Commented-out JavaScript imports created edges.

It also fixed the bench itself (the CLI build in the workflow, the dependency-cruiser entry path,
cleanup, wasm build targets in the Go reference). `results-development.json` is the last
development run: 43 of 43 scored, drift precision 1.0 and recall 1.0 (154 edges), 43 of 43 exact;
full-graph precision 0.999 and recall 1.0. The remaining full-graph differences are package
self-references (`import axios from "axios"` inside axios) that dependency-cruiser cannot resolve
without installing, and one `.d.ts` beside a `.js` file.

## How it runs

Push `eval/architecture-development` (repeatable) and `eval/architecture-held-out` (once). The
workflow runs `node scripts/evaluate-architecture.mjs --split development|held-out`.

## Held-out result (2026-11-29, run once on Linux, recorded as measured)

`results-held-out.json`: 137 cases, 125 scored, 12 unavailable (8.8%). **Bars 1 and 4 missed;
architecture drift keeps the preview label.**

| | Scored | Drift edges (reference) | Precision | Recall | Exact cases |
| --- | --- | --- | --- | --- | --- |
| All | 125 | 285 | 0.685 | 0.975 | 115 (92%) |
| Go | 32 | 4 | 1.000 | 1.000 | 32 |
| Python | 29 | 86 | 0.885 | 0.988 | 24 |
| TypeScript | 36 | 139 | 0.532 | 0.957 | 31 |
| JavaScript | 28 | 56 | 1.000 | 1.000 | 28 |

Bar 1 (precision 0.95) missed at 0.685; bar 2 (recall) met; bar 3 (90% exact) met; bar 4 missed
(TypeScript precision 0.532; Go has fewer than 10 reference edges and is reported, not judged);
bar 5 (at most 15% unavailable) met.

What the misses were, found after the run and not used to change this result:

- 114 of the 128 extra edges come from one repository (sansan0/TrendRadar) whose `editor/` app
  imports through an `@/` path alias declared in `editor/tsconfig.json`. The repository has no root
  tsconfig, and the bench gave dependency-cruiser only the root one, so the reference could not
  resolve those imports; FixMap's edges are the real ones. This is a limit of the bench.
- 3 Python extra edges (fastapi/fastapi) were a real FixMap bug: for a file over 64 kB, imports were
  read from search windows that start mid-file, here inside a docstring, so example code such as
  `from fastapi import FastAPI` became an edge. Imports now come from the head sample, which starts
  at the first byte.
- 9 of the 12 unavailable cases are Python repositories whose packages sit deeper than the root or
  `src/` (for example `packages/markitdown/src/markitdown`), which the bench's package discovery did
  not look for; 3 are a JavaScript repository whose root tsconfig lists no files.

These cases become development cases. The bench is corrected (nearest tsconfig per package for
dependency-cruiser, deeper Python package discovery) and a new set of repositories no case has used
decides: `../architecture-2/`.
