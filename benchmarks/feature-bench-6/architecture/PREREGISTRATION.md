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

_To be set from the development cases and committed before the held-out run._

## How it runs

Push `eval/architecture-development` (repeatable) and `eval/architecture-held-out` (once). The
workflow runs `node scripts/evaluate-architecture.mjs --split development|held-out`.
