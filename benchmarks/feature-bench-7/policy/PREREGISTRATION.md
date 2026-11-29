# Feature bench 7, architecture rules: pre-registration

Architecture rules (`.fixmap/policy.json` boundaries, enforced in Plan and Verify, written for
Python projects by `fixmap policy init --from-import-linter`) say which parts of a codebase may
not import which. This bench checks the violations FixMap reports against import-linter itself, on
real repositories that already state their architecture for import-linter.

Real repositories usually pass their own rules, so a plain run would find nothing to compare. These
repositories list reviewed exceptions (`ignore_imports`). With the exceptions removed, the imports
they excuse are real violations the authors already know about.

## Cases

`cases.json` is frozen by `scripts/build-policy-cases.mjs` (rules 1-5 in its header, committed
before the case list): 120 repositories with a root import-linter configuration in which a
forbidden, layers or independence contract has `ignore_imports`, each pinned at one commit, none
used by an earlier FixMap benchmark. A repository is a development repository when the first byte
of sha256(owner/name) mod 4 == 0; its cases may inform the bars and the fixes. **Every other case
is held out: run once, published as measured.** No case is added, removed or edited after
`cases.json` is committed.

## Reference and FixMap

- Reference: import-linter 2.16 (pinned, Linux workflow only) runs every forbidden, layers and
  independence contract restated as forbidden contracts with `allow_indirect_imports = True`,
  because FixMap boundaries check direct imports (`scripts/policy-reference/lint.py`). Modules
  that do not exist at the commit, and external packages, are dropped.
- FixMap: `fixmap policy init --from-import-linter` on the same configuration file, then the
  boundary violations in FixMap's architecture snapshot at that commit.
- A violation is an importing file and an imported file.
- Scope: a violation is scored only when both files are ones import-linter can see, i.e. every
  folder from the root package down to the file holds an `__init__.py`. grimp skips a folder
  without one even inside a package (Python still imports it as an implicit namespace package),
  so FixMap violations outside that scope are reported as a count and not scored.

Two modes per case: **drop** (ignore_imports removed from the configuration before either tool
reads it; the main measure) and **keep** (the configuration as committed; both tools should honour
the same exceptions).

## Measures

Over all scored cases together, in each mode: violation precision (FixMap's violations the
reference also reports), violation recall (the reference's violations FixMap also reports), and
exact cases. A case is unavailable when import-linter or FixMap fails on it; unavailable cases are
listed and do not count.

## Bars

_To be set from the development cases and committed before the held-out run._

## How it runs

Push `eval/policy-development` (repeatable) and `eval/policy-held-out` (once). The workflow runs
`node scripts/evaluate-policy.mjs --split development|held-out`.
