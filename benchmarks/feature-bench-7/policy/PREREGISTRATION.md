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

Set after the development runs below and committed before the held-out run. Judged on all
held-out scored cases together:

1. Drop mode: violation precision at least 0.95.
2. Drop mode: violation recall at least 0.95.
3. Drop mode: at least 85% of cases exact.
4. Keep mode: at least 90% of cases exact (FixMap honours the same exceptions import-linter does).
5. At most 15% of cases unavailable.

All five met: architecture rules leave preview. Otherwise they keep the preview label, and the
missed cases become development cases for a new fresh set.

## Development runs (informed the fixes and the bars; they cannot count)

Seven development runs on the 33 development cases found these FixMap gaps, each fixed with a test
before the bars were set:

- Python standard-library imports (`import socket`) and third-party imports (`import docker`)
  were linked to same-named repository modules nested inside packages.
- A package and a same-named module (`snpdb/models/` and `snpdb/models.py`): both were linked;
  Python imports the package.
- import-linter wildcards (`*`, `**`) in contracts and `ignore_imports` were read literally.
- A forbidden module that contains the source module (forbid `plugin` for `plugin.builtin`) is
  skipped by import-linter; FixMap flagged it.
- `exclude_type_checking_imports`: imports under `if TYPE_CHECKING:` are now marked type-only,
  and boundary rules can skip them.
- Generated patterns matched at any depth (`tools.py` matched `core/detections/tools.py`); policy
  patterns can now be anchored with a leading `/`, and generated ones are.
- A generated `.fixmap/policy.json` over 64 kB was refused; FixMap's own files are now read whole.

They also fixed the bench: the reference carries `exclude_type_checking_imports`, reads
lint-imports output on a wide terminal and fails on any unreadable line, finds root packages inside
folders named `build`, and scores only files grimp analyses (the scope rule above).
`results-development.json` is the last development run: 33 of 33 scored; drop mode precision 0.994
and recall 0.997 (354 violations), 31 of 33 exact; keep mode 33 of 33 exact.

## How it runs

Push `eval/policy-development` (repeatable) and `eval/policy-held-out` (once). The workflow runs
`node scripts/evaluate-policy.mjs --split development|held-out`.

## Held-out result (2026-11-30, run once on Linux, recorded as measured)

`results-held-out.json`: 87 cases, 82 scored, 5 unavailable (5.7%). **Bars 1, 3 and 4 missed;
architecture rules keep the preview label.**

| Mode | Violations (reference) | Precision | Recall | Exact cases |
| --- | --- | --- | --- | --- |
| Drop | 3,966 | 0.365 | 0.978 | 66 of 82 (80.5%) |
| Keep | 159 | 0.023 | 0.969 | 70 of 82 (85.4%) |

Bar 1 (drop precision 0.95) missed; bar 2 (drop recall 0.95) met; bar 3 (85% exact, drop) missed;
bar 4 (90% exact, keep) missed; bar 5 (at most 15% unavailable) met.

What the misses were, found after the run and not used to change this result:

- 6,096 of the 6,743 extra violations come from one repository (maycuatroi1/evo-agents) whose
  contract forbids `evo_agents.hub.server` to `evo_agents.hub.*`. import-linter expands the
  wildcard to concrete modules and skips `evo_agents.hub.server` itself as a source; FixMap turned
  the wildcard into a glob that also covered `hub/server/`, so every import inside it was flagged.
  rjmurillo/ai-agents has the same shape on the forbidden side (`scripts.*`).
- Unavailable: two checkouts would not take the scratch commit of `.fixmap/policy.json`, one
  translation exceeded the policy's 500-rule bound, and import-linter itself failed on two
  repositories (a missing optional dependency; grimp's own repository shadowing grimp).

These cases become development cases. A new set of repositories no case has used decides:
`../policy-2/`.
