# Changelog

All notable changes to FixMap are documented here.

Accuracy figures inside a released entry are the numbers measured **at that release** and are
left as written. The current numbers live on the [evidence page](https://fixmap.aryam.me/evidence),
which is generated from the recorded results rather than transcribed by hand.

## 0.9.26 - 2026-12-02

**The final release. FixMap is no longer maintained.** It keeps working and stays open source under
the MIT license, but there will be no further updates or fixes.

### Why development stops

FixMap was built to tell AI coding tools which files to check first. A pilot with the rules written
down first gave Claude Code and Codex six real issues, with and without FixMap: Claude Code found the
right file in 6 of 6 without it and 5 of 6 with it, Codex in 5 of 6 either way, and both used more
tokens with FixMap. Today's agents already do that job well, and on file finding FixMap has been about
even with plain keyword search. Its other checks did pass on projects they had never seen (agent
merge conflicts, API breaks, cross-repository links, import drift), and they stay in the package as
they are. The data is in `benchmarks/agent-pilot` and on the evidence page.

### Fixed

- A path in a task that matches several files (a reporter's own `src/App.vue` in a repository with two
  template `App.vue` files) is treated as ambiguous: a smaller nudge, no "explicitly named" reason, no
  high confidence and no exemption from template penalties. In the pilot this mistake sent Claude Code
  to the wrong file. Held-out, external, adversarial and internal suites: hit rates unchanged.

### Changed

- The website makes no claim that FixMap makes AI agents faster, cheaper or more successful, shows the
  agent pilot, and says FixMap is no longer maintained.

## 0.9.25 - 2026-12-02

The website now leads with the tests FixMap passed on projects it had never seen, scanner logs of any realistic size can be attached to a plan, and every release is checked on Linux, macOS and Windows the way users install it.

### Added

- A release check (`release-check.yml`) runs after every release on Linux x64 and arm64, macOS and Windows: a fresh npm install (plan, workspace and verify on a two-repository fixture), the MCP server over stdio, the GitHub Action bundle at the tag, each standalone download against its published checksum, and the MCP Registry entry. It passed on all four platforms against 0.9.24.

### Changed

- The homepage opens with the strongest measured results (each from a test on unseen projects, with its bar written down before the run), lists every test that passed, and moves what is still being measured to the end. The Evidence page leads the same way and keeps every miss. A line shows the road to v0.10.0, computed from the feature list.
- `--evidence` accepts scanner logs up to 16 MiB (was 1 MiB); real Semgrep and CodeQL logs often exceed 1 MiB.
- When a plan has more evidence than it can hold (50 items), findings on changed files and higher-confidence findings come first, with one finding per rule per file before any repeat, so one noisy rule cannot crowd out the finding a change is about.

### Fixed

- The Evidence page rounded rates such as 99.5% up to "100%"; a rate short of 100% now never displays as 100%.

### Evidence

- Evidence import's real-world test (feature bench 12: merged pull requests that fixed a pinned-Semgrep finding) missed its bar: every finding converted correctly and was accounted for in all 31 held-out cases, but the plan listed the fixed findings in 27 of 31 (bar: every case). Evidence import stays in preview; the misses are written up in `benchmarks/feature-bench-12/evidence/RESULTS.md`.

## 0.9.24 - 2026-12-02

Multiple repositories leave preview after passing a fresh test on 89 unseen repositories, and the CLI, MCP server and GitHub Action are now checked to give the same answer for every feature the Action offers.

### Changed

- Multiple repositories (`fixmap workspace`, `fixmap verify --workspace`, MCP `fixmap_workspace` and the Action `workspace` input) leave preview. On a second fresh set of 89 JavaScript and TypeScript monorepos, run once against bars committed before any run, FixMap found 99.5% of the workspace links each repository's lockfile records (2,153 of 2,164), 94.0% of the declared links it reported were in the lockfile, and 87 of 89 repositories were scored (bars: 97%, 90%, 72). The first fresh set missed in 0.9.21 (86.4% against 90%), mostly on real imports that no manifest declares; since 0.9.22 those are labeled import-only and reported apart.

### Tests

- The cross-interface test now sets every GitHub Action feature input on one pull request (imported findings, supply chain, ask, change scope, product areas, change dossier, workspace, contracts, reviewers and architecture drift) and requires each Action section to state exactly what the CLI's answer for the same request says. The CLI and the MCP server must also give the same JSON and the same readable report for 11 features. A deliberate mismatch makes it fail.

### Fixed

- The standalone-download workflow waits for the GitHub release instead of racing the publish workflow.
- Help and README no longer call architecture drift (`history`), architecture rules (`policy`) or change dossiers previews; they left preview in 0.9.18, 0.9.19 and 0.9.22.
- Dated launch documents point at the current site, fixmap.aryam.me.

### Notes

- Evidence import stays in preview; its real-world test on Semgrep findings is being collected.

## 0.9.23 - 2026-12-02

Plans can now show findings from almost any code scanner (`--evidence` reads SARIF), MCP and the CLI now give the same supply-chain answers, and a critical dependency advisory is fixed.

### Added

- `fixmap plan --evidence` (and MCP `evidence`, Action `evidence`) accepts SARIF 2.1.0 logs as written by CodeQL, Semgrep, ESLint and most other scanners. Each result with a repository file becomes an evidence item on that file: error, warning and note map to high, medium and low confidence, rules tagged `security` or carrying a `security-severity` are security findings, and the rule, level and line are kept. Results with no file, or a path outside the checkout, are skipped. Nothing is fetched or run; the bundle digest covers the original SARIF bytes.

### Fixed

- MCP `fixmap_supply_chain` now accepts osv-scanner and CycloneDX reports, as the CLI already did; a new cross-interface test found the gap.
- The lockfile pins `cross-spawn` 7.1.0 for a critical command-injection advisory on Windows (GHSA-ghv9-86vm-4v8m). npm installs already resolved the fixed version; this updates the container image and development installs.

### Tests

- A parity test runs plan, verify, ask, change scope, contracts, supply chain, product areas and workspace through the CLI and the MCP server (and plan through the GitHub Action) on one repository and requires identical JSON.

### Notes

- Evidence import stays in preview until it passes a real-world test.

## 0.9.22 - 2026-11-30

Change dossiers leave preview, saved files from every release since 0.9.0 are proven readable, and cross-repository links now say whether a manifest declares them.

### Evidence

- Change dossiers: on 60 fresh merged pull requests, every dossier listed exactly the files its diff changed, validated, verified after signing, and rejected a one-field edit (60 of 60). An earlier run on 60 other pull requests scored 58 of 60 against GitHub's file list; in both misses git's own diff of the same commits agreed with the dossier, so the check now uses git's diff. Both runs are published.
- Compatibility: real saved files from 12 published releases (0.9.0 to 0.9.21, all 8 kinds from 0.9.8 on) are read by this release, and no field was dropped or changed type between releases.
- Multiple repositories: each link now says whether a manifest declares it or code only imports it. The retest on fresh projects moves to the next release; the feature stays in preview.

### Added

- `fixmap workspace` marks each cross-repository link `declared` (a manifest lists the package) or `import-only` (code imports it without declaring it), and the report counts each.
- The Evidence page shows dependency risk, agent conflicts and multiple repositories, in plainer words.

### Changed

- `fixmap dossier` and MCP `fixmap_dossier` are no longer previews.

## 0.9.21 - 2026-11-30

Agent coordination and dependency risk leave preview after passing tests on projects they had never seen, FixMap ships as a standalone executable, and the multiple-repositories test is published as a miss.

### Evidence

- Agent coordination: on 120 unseen pairs of pull requests that were open at the same time, FixMap flagged all 33 pairs Git conflicts on; 63.5% of its warnings were real conflicts (bar: 41%, 1.5 times the shared-file rule).
- Dependency risk: on 70 unseen Dependabot security fixes, FixMap surfaced the advisory the fix resolved and pointed at the changed manifest in 66 (94.3%; bar: 80%). The held-out set ran in four shards after the first attempt lost its runner before recording anything.
- Multiple repositories: on 81 unseen monorepos, FixMap found 99.2% of the workspace links the lockfile records, but only 86.4% of the links it reported were in the lockfile, short of the 90% bar. It stays in preview; most extra links come from imports the lockfile does not declare.

### Added

- Standalone `fixmap` executables for Linux (x64, arm64), macOS (arm64) and Windows (x64), attached to each GitHub release with SHA-256 checksums. No Node.js install needed.
- [How we test](docs/HOW-WE-TEST.md): the rules, practice, bars and one-time held-out run behind every preview label.

### Changed

- `fixmap intent`, `fixmap conflicts`, `fixmap supply-chain` and `fixmap plan --supply-chain` are no longer previews.

### Fixed

- `fixmap workspace` no longer crashes when one repository declares a package name in several manifests (test fixtures); it keeps the manifest closest to the root and reports the rest.
- A workspace repository with no scannable files is a warning instead of a failed run.

## 0.9.20 - 2026-11-30

All seven open issues fixed, dependency risk that reads real scanner reports, and engineering for most of the remaining preview features. No feature leaves preview in this release: their fresh held-out tests (dependency risk, cross-repository links, agent conflicts) were still running and will be published as measured.

### Fixed

- The GitHub Action no longer fails when a pull request title starts with a github.com URL (#722).
- `fixmap verify --report` reports a clear error for a plan file holding JSON that is not a report, instead of a stack trace (#723).
- The CLI no longer hangs on an open, silent stdin pipe; `--help` and `--version` never wait on it (#724).
- Non-ASCII changed paths are read correctly in `--diff` and `--working-tree` modes (#725).
- The scan cache no longer serves stale shallow history after `git fetch --unshallow` (#726).
- The Action's annotation-input guard rejects every spelling of true, not only lowercase (#727).
- Building the site no longer rewrites the tracked `next-env.d.ts` (#728).

### Added

- Dependency risk: `fixmap plan --supply-chain` and `fixmap supply-chain` read osv-scanner JSON and CycloneDX directly. Findings attach for packages the task names, advisories it cites, and dependency updates that name no package (such as Dependabot group updates) in the folder and ecosystem they name, fixable advisories first. Action input `supply-chain`.
- Cross-repository: `fixmap workspace` links repositories through the APIs and entities their Backstage `catalog-info.yaml` files declare; the links feed impact and Verify.
- Product areas survive renames: capability maps follow anchors Git renamed since the definition was committed, and capability diffs report renames and stale anchors.
- Migration planner: `fixmap change-scope --format migration-draft` drafts the steps; runtime gates are checked against supplied runtime evidence (`fixmap migrate --runtime`).
- Change dossiers: `fixmap dossier sign` and `verify` use `ssh-keygen -Y`; one dossier view in the CLI, MCP and the Action's `dossier` input.
- `fixmap alternatives --timings` compares measured test time; sandbox results record `durationMs`.
- `fixmap outcome calibrate --by week|month`.
- Action inputs `ask`, `evidence`, `supply-chain` and `dossier`.
- Agent conflicts: edits on adjacent lines now conflict, as in Git's merge.
- A test compares every field of each saved artifact between releases.

## 0.9.19 - 2026-11-30

### Evidence

- **Architecture rules (`.fixmap/policy.json` boundaries, enforced in Plan and Verify) leave preview.** Feature bench 7 (`benchmarks/feature-bench-7/`) takes real repositories whose import-linter configuration lists reviewed exceptions (`ignore_imports`), removes the exceptions so the imports they excuse become real violations, and compares FixMap with import-linter 2.16 checking direct imports. On the second fresh set, 120 repositories no earlier FixMap test used, run once: precision 0.997, recall 0.954, 89.1% of repositories exact; with the exceptions kept, both tools agreed exactly on 97.5% (bars: 0.95, 0.95, 85%, 90%). Recall cleared its bar narrowly, and 65 of its 108 misses come from one repository.
- The first held-out set (87 repositories) missed at 0.365 precision: 6,096 of its 6,743 extra violations came from one contract whose wildcard source (`evo_agents.hub.*`) also covered the forbidden module, which import-linter skips. Published as measured.

### Added

- `fixmap policy init --from-import-linter` writes boundary rules from a Python project's import-linter contracts (forbidden, layers with independent sibling groups, independence) in `.importlinter`, `setup.cfg` or `pyproject.toml`. Wildcards are expanded as import-linter does, a forbidden module that overlaps a source module is skipped for that source, and contract types, external packages and indirect-import checks it cannot translate are listed, never dropped silently.
- Boundary rules accept reviewed `allow` entries (`{ "from": [...], "to": [...], "reason": "..." }`); `ignore_imports` become allow entries, and `fixmap policy explain` lists them.
- Boundary rules accept `ignoreTypeOnlyImports`; Python imports under `if TYPE_CHECKING:` are recorded as type-only, matching import-linter's `exclude_type_checking_imports`.
- Policy patterns may start with `/` to anchor at the repository root, as in `.gitignore`.

### Fixed

Found by feature bench 7's development cases:

- Python standard-library imports (`import socket`) and third-party imports (`import docker`, `import boto3`) no longer resolve to same-named repository modules. An absolute import resolves only from an import root: the repository root, the importing script's folder, a folder without `__init__.py`, or a folder the code never imports through as a package (Django apps on `sys.path`).
- A Python package beats a same-named module (`snpdb/models/` over `snpdb/models.py`), and `.pyi` stubs stand in only without a real module.
- FixMap's own files under `.fixmap/` are read whole (up to 4 MB), so a large policy is no longer refused as incomplete.
- The publish workflow checks the exact MCP Registry version; the registry's search listing stops at 30 versions, which made v0.9.18's publish report a failure after it had succeeded.

## 0.9.18 - 2026-11-30

### Evidence

- **Architecture drift (`fixmap history --from <ref> --to <ref>`) leaves preview.** Feature bench 6 (`benchmarks/feature-bench-6/`) checks the import edges a commit added and removed against import graphs built by `go list`, grimp and dependency-cruiser on real commits. On the second fresh set, 180 commits from 66 repositories no earlier FixMap test used, run once: precision 0.968, recall 0.998, 97.8% of commits exact, every language above its 0.85 floor (bars: 0.95, 0.95, 90%). Go and JavaScript were exact throughout; Python 0.949 precision, TypeScript 0.980.
- The first held-out set missed (precision 0.685, TypeScript 0.532). Most of its extra edges were imports through an `@/` alias in a nested tsconfig the bench never gave dependency-cruiser, so FixMap was right there; the bench was corrected and a new set decided. Both sets and every development run are published.
- Known limit: imports written inside functions deep in a file over 64 kB are not read.

### Fixed

Found by feature bench 6, which checks FixMap's import graph against go list, grimp and dependency-cruiser on real commits:

- JavaScript and TypeScript imports of dotted module names resolve: `./app.module`, `./user.service`, `./vite.config` and vanilla-extract's `./theme.css` (for `theme.css.ts`). A dot in the last segment was read as a file extension, so Angular, NestJS and similar codebases lost internal edges.
- `./draw-window.jsx` resolves to `draw-window.tsx`, as TypeScript does, and a declaration-only module (`api.d.ts`) resolves as a last resort.
- Commented-out JavaScript and TypeScript imports (`//` and `/* */`) no longer create edges; strings, template literals and regex literals are skipped correctly.
- Python `from pkg import submodule` links the submodule only, not also `pkg/__init__.py`, unless an imported name is defined by the package itself. The extra edge inflated coupling and could invent cycles.
- Imports of files over 64 kB are read from the head of the file. They were read from search windows that start mid-file, sometimes inside a docstring, so example code such as `from fastapi import FastAPI` became an import.
- tsconfig.json and jsconfig.json are read as JSON with comments and trailing commas, as TypeScript does. A commented config lost every path alias, so `@/` and `#/` imports had no edges.
- When several copies of a Python package match an absolute import (`skills/docx/scripts/office` and `skills/xlsx/scripts/office`), only the copy nearest the importing file is linked, as Python loads it.

## 0.9.17 - 2026-11-29

### Evidence

- **Verify and its plain-English narration leave preview.** Feature bench 4 (`benchmarks/feature-bench/PREREGISTRATION-4.md`): 104 of 104 fresh fixes passed (bar: every case), on a new cohort, `polyglot-heldout-4`, built by the same rules as earlier cohorts.
- **Plans at an older commit (`fixmap plan --at <ref>`) leave preview.** Feature bench 5: 105 of 105 matched a checkout (bar: every case), on `polyglot-heldout-5`.
- Reviewer suggestions missed on feature bench 5 (58% vs 66% for the three busiest committers) and stay in preview.
- API contract checks, measured against oasdiff and buf on real commits that changed OpenAPI or protobuf files (`benchmarks/feature-bench-3/contracts*`): **API contract checks leave preview.** On the second fresh re-test, 160 commits from 49 repositories no earlier contract test used, FixMap caught 88% of breaking changes with 7% false alarms and 91% agreement (bars: 80%, 15%, above always-compatible at 65%). Protobuf: 97% caught, no false alarms. OpenAPI on its own: 72% caught, 14% false alarms. Two earlier fresh sets missed (64%, then 73%), and their misses drove the fixes below.
- Sensitive-data flows, measured on 116 real fixes that stopped logging or leaking secrets, hand-labeled blind (`benchmarks/feature-bench-3/sensitive-data`): on the held-out cases FixMap flagged 41% of the fixed files at 1.6% of each repository against 79% at 5.2% for a keyword search. Missed; stays in preview. A two-tier design is written up in `docs/design/sensitive-data-tiers.md`.

### Fixed

- Plans at an older commit skip the same folders a checkout does (committed `node_modules` under `.github/actions` outranked source).
- Protobuf contracts are read with a scope-aware parser: nested messages and enums, `oneof`, maps, `allow_alias`, `json_name`, the package and `go_package`; `csi.proto` no longer crashes the contract inventory, and a parser failure on one file is reported instead of thrown.
- OpenAPI contracts: success responses and request bodies are checked; required inputs of new operations and schemas are no longer false alarms; multi-line YAML flow collections that open on their own line, close at the parent's indent, or contain an apostrophe are read; a contract that cannot be read on either side is reported as unknown, not "no change".
- Sensitive-data flows only count when the secret visibly reaches the sink: log calls in every supported language, secret names by the head-noun rule (after ClueFinder and CodeQL), whole credential-carrying objects, short assignment chains, named logging wrappers and the same secret across an import.

## 0.9.16 - 2026-11-29

### Evidence

- Feature bench 2: the four features that missed their bars in 0.9.9 were judged again on 133 merged fixes they had never been measured on (`benchmarks/feature-bench/PREREGISTRATION-2.md`, run once on Linux, `results-2.json`). **Change scope met its bar** (it found 48% of the other files a fix changed, against 19% for listing the same folder) and leaves preview. Verify (131 of 132), plans at an older commit (130 of 132) and reviewer suggestions (68% against 68% for the busiest committers, a tie) missed and stay in preview. Every miss traced to a bug fixed below; those cases cannot also prove the fixes, so the three stay in preview until a new fresh set passes.
- Reviewer suggestions rank by evidence and widen from the changed file to its folder and then the repository; change scope uses files that changed together in Git history.

### Fixed

- Plans at an older commit list files in the same order as a checkout, so tied files no longer swap places, and Windows checkouts (CRLF) read the same text as the committed files.
- Verify keeps each narration sentence within its length limit when it lists long paths.
- `test:*` scripts are ranked by the task and the file each one runs instead of taken in `package.json` order; when none matches, FixMap says so instead of routing unrelated suites (#718).
- Verify no longer attaches a package-wide test command to config files such as `.dockerignore` as a high-confidence test for that file (#702).
- Tests stay with the source file they relate to; the website demo no longer names an auth test as the closest test for a billing file (#693).
- A `\t` escape in pasted code is no longer glued onto the next identifier (`tsupportsColor`) (#713).
- A missing `--semantic-model` folder gets a clear message instead of `ENOENT` (#717).
- The homepage and Evidence page derive every status and comparison word from the recorded data, and the web smoke test fails if prose and numbers disagree (#694).

### Improved

- `plan` in a folder that is not a Git repository says so and what that turns off (#715).
- The default text report hides empty sections, shortens each file's reasons, and lists files linked only by Git co-change under their own heading (#714).
- `fixmap --help` is a short page for plan, context, verify and setup; `fixmap help --all` has everything, and `fixmap features` lists preview features separately (#716).
- `fixmap graph --report plan.json` (and the MCP graph tool's `report` input) renders the graph stored in a saved plan, with its fingerprints, without rescanning (#703).

## 0.9.15 - 2026-11-25

### Evidence

- A larger fresh test of ranking against keyword search: `benchmarks/polyglot-heldout-3`, 105 merged fixes (15 per language in Python, Java, Go, Rust, Ruby, PHP and C#) from repositories no earlier FixMap test used. The candidates, the case list, and the bar (more Top-5 hits than BM25 over code, with paired McNemar p < 0.05) were committed before FixMap ran. **The bar was not met**: FixMap found a fixing file in its Top 5 for 73 of 105 cases and BM25 for 69 (p = 0.54); at Top 1 BM25 was slightly ahead, 44 to 40. All 105 cases ran without error. FixMap is about as good as keyword search on never-seen code in these languages, not significantly better, and the Evidence page now says so.
- Measured once on Linux: one repository's test fixtures have `*` and `?` in their paths, which Windows cannot check out, so a first Windows attempt stopped before any result was shown.

### Added

- `.github/workflows/heldout-eval.yml` runs a frozen benchmark suite once on Linux when a branch named `eval/<suite>` is pushed, and uploads the result.
- `scripts/build-cohort-candidates.mjs` builds never-used candidate lists from GitHub search metadata; `evaluate-baseline.mjs --discard-checkouts` deletes each checkout after scoring so large cohorts fit on disk.

### Fixed

- The release workflow waits up to 15 minutes for npm to serve a new version; 0.9.14's verification gave up after 5 minutes, which held back its GitHub release until a rerun.
- The cohort freeze script retries any failed GitHub query instead of only rate limits and server errors.

## 0.9.14 - 2026-11-25

### Added

- Rust: path dependencies are read from every form Cargo accepts: `[dependencies.<name>]` tables, dotted keys (`core.path = "../core"`), multi-line inline tables, and `[target.<cfg>.dependencies]` tables (FixMap selects no platform, so all are kept). Comments are only stripped outside strings.
- Rust: a crate's build script (`[package] build = "..."`, or `build.rs` unless `build = false`) and its path dependencies' manifests are linked from `Cargo.toml` in the impact graph.
- Rust: `include!`, `include_str!` and `include_bytes!` with a literal path link to that file. Paths built with `concat!(env!("OUT_DIR"), ...)` only exist after a build and stay unresolved.
- Ruby: `config.autoload_lib(ignore: ...)` and literal `autoload_paths`/`eager_load_paths` entries (`Rails.root.join(...)`, `"#{config.root}/..."`, `%W(...)`) add to the autoloaded files.
- Ruby: a Rails engine (`class Engine < Rails::Engine` under `lib/`) autoloads its own `app/`, with its Rails dependency read from the Gemfile or, for a `gemspec` Gemfile, the gemspec. A host app that pulls an engine in with `gem ..., path:` sees the engine's constants, and the two Gemfiles are linked.
- Ruby: the only `Rake::TestTask` with a custom name routes as `rake <name>`.

### Fixed

- The scanner now reads `.gemspec` files.

## 0.9.13 - 2026-11-25

### Added

- Go: files marked `//go:build ignore` (or `// +build ignore`) are treated as the standalone programs they are, such as code generators, and no longer receive import edges as members of their directory's package.
- Go: imports listed in a module's `vendor/modules.txt` resolve to the vendored package; unlisted imports do not.
- PHP: Composer path repositories match the way PHP's `glob()` does (`packages/acme-*`, `?`, `[...]`); `**` and brace sets fail closed.
- PHP: when there is no `test` script, the one script named like a test entry point that runs PHPUnit, Pest or ParaTest (following `@script` references) routes through `composer run-script`. Several candidates leave routing unset rather than guessing.
- PHP: the literal directories `Pest.php` binds with `->in(...)` are recorded and named in the test-routing reason.
- PHP: `__DIR__`, `dirname(__FILE__)` and `dirname(__DIR__[, n])` anchored includes resolve to the included file. Includes built from variables stay unresolved, because FixMap never runs repository code.

### Changed

- Go files with the `// Code generated ... DO NOT EDIT.` header are ranked down and no longer count as maintained implementation source, unless the task names the file; the reason tells an agent to edit the generator.

## 0.9.12 - 2026-11-25

### Added

- .NET: `.slnx` solution files are read like `.sln` (literal, repository-contained `<Project Path>` entries, including inside folders).
- .NET: the nearest `Directory.Build.props` and `Directory.Build.targets` apply to each project, following literal imports and the documented `GetPathOfFileAbove` parent chain (cycle-safe, depth-bounded). Their `<Using Include>`/`<Using Remove>` items and `ImplicitUsings` setting are evaluated in MSBuild order.
- .NET: `ImplicitUsings` enabled in a C# project expands to the SDK's default namespaces (Microsoft.NET.Sdk, .Web and .Worker).
- .NET: a `<Compile Include>` that pulls in a source file from outside the project directory makes that project own the file, for import edges and test routing. A file linked by several projects is left unowned rather than guessed.
- Container workflow: both self-hosted image targets are scanned on amd64 and arm64, a CycloneDX SBOM of each is kept with the run, and any fixable HIGH or CRITICAL vulnerability fails the build.

### Fixed

- The scanner now reads `.slnx`, `.props` and `.targets` files; before, their text was never sampled, so none of the above could be seen.
- The MCP container image shipped the whole build tree, including ESLint, esbuild and Next.js; the first scan found a CRITICAL Go standard-library flaw in the esbuild binary. It now contains only the CLI's production dependencies.
- Both container images apply Debian security updates at build time (the first scan found 6 fixable HIGH findings in the base) and no longer contain npm or corepack, which never run there.

## 0.9.11 - 2026-11-24

### Changed

- Python, Java, Go, Rust, Ruby, PHP and .NET support is no longer labelled preview. A fresh held-out set (`benchmarks/polyglot-heldout-2`: 28 merged fixes, 4 per language, from repositories FixMap was never tested on) was frozen and committed before FixMap ran, and passed all three pre-registered conditions: 28 of 28 ran without error; every language placed a fixing file in the Top-5 at least once (Python 4/4, Go 4/4, Java 3/4, Rust 3/4, PHP 3/4, .NET 3/4, Ruby 2/4); and FixMap's Top-5 rate, 22 of 28, was not below BM25 over code (19 of 28). The lead over BM25 is not statistically significant (paired McNemar exact, p = 0.45). The first held-out set (22 November) failed on Java and its cases are development cases now.
- The Evidence page's language section reads the new set.

### Added

- `modifiedFilesOnly` for frozen benchmark cohorts: a fix that only creates a source file is not eligible, since no ranker can find a file that does not exist at the base commit. Set for the new cohort before freezing.

## 0.9.10 - 2026-11-24

### Fixed

- `fixmap plan --at <ref>` (and `fixmap_plan` `at`, architecture snapshots) now read files exactly as a checkout of that commit would: files over 64 kB get the same head sample and distributed search windows instead of no content, Vue and Svelte files contribute only their script blocks, and binary detection, test detection and file classification use the checkout scan's rules. Historical plans also read Git history up to the requested commit, so co-change evidence is no longer missing. The real-world feature bench found historical plans matched a checkout in only 18 of 40 repositories. Re-check after the fix, on the same 40 repositories (labelled; the pre-registered result stays 18/40): 40/40 now give the identical top 5.
- Architecture snapshots cached by earlier versions are rebuilt (cache version 2).

### Added

- `benchmarks/java-heldout`: a fresh Java held-out cohort. A Java ranking change (issue titles weighted twice) helped development cases but scored 2 of 4 on this cohort with and without it, so it was not shipped. Unchanged Java finds 2 of 4 fixes in its top 5 on never-seen repositories.
- `scripts/evaluate-context.mjs` and `benchmarks/context-selection`: Context Pack excerpts contain a line the real fix changed in 28 of 35 cases at 4k tokens. Two alternative pickers measured worse or identical and were not shipped.

## 0.9.9 - 2026-11-24

### Added

- A real-world feature bench (`scripts/evaluate-features.mjs`): 40 of 40 real fixes from held-out repositories in eight languages, with pass bars committed before the run (`benchmarks/feature-bench/PREREGISTRATION.md`). Results:
  - Verify and its narration: 39/40 real fixes passed (missed its bar and stays a preview).
  - Change scope: recall 10% vs a same-folder baseline's 10% over 11 multi-file fixes (missed its bar and stays a preview).
  - Reviewer suggestions: the author was in the top 3 for 40% of 20 eligible fixes vs 60% for the busiest committers (missed its bar and stays a preview; 20 fixes by first-time contributors excluded).
  - Historical plans: 18/40 gave the identical top 5 (missed its bar and stays a preview).
- The website's Evidence page shows the seven-language held-out result and the feature bench.

### Improved

- The Evidence page and homepage now read every FixMap-vs-BM25 figure from the recorded results. The Evidence page had a hand-written paragraph saying FixMap found 5 of 9 at Top 5 (the recording says 8 of 9) and that Top 3 tied (FixMap 5 of 9, BM25 4 of 9); none of the differences is significant (p = 1.0). Spotted by an independent stress test.
- The homepage download counter re-checks npm every 5 minutes, says which day npm counted through, and adds the combined CLI + engine total with an explanation.

## 0.9.8 - 2026-11-24

### Added

- `fixmap validate` now checks every saved artifact, not only reports: dossiers, outcome records and stores, annotation and capability stores, policies, workspace configs and maps, agent intents, and evidence, supply-chain, runtime and test-history bundles. An artifact written by a newer FixMap is rejected with an upgrade message. Core: `checkArtifactCompatibility`, `supportedArtifactVersions`.
- Preview: `fixmap ask` flags report evidence that reads like instructions (instruction overrides, role markers, shell commands, remote links, false verification claims, forged citations), warns before quoting it, and defuses image and link markup. Model providers get an `AbortSignal`; a timeout falls back to the deterministic answer and a caller cancellation stops the call.

### Improved

- The self-hosted MCP container now includes git, so diffs and history work against a mounted checkout. Both container targets are built and runtime-tested on amd64 and arm64 in CI with no network and a read-only root filesystem.
- Real artifacts written by FixMap 0.9.0, 0.9.5 and 0.9.7 are kept as test fixtures and must stay readable.

### Fixed

- Saving outcomes or dossiers from several processes at once on Windows could fail with "must be regular, unlinked" or EPERM while another writer released the lock (1-9 of 480 simultaneous saves in a stress test); it now waits for the lock (0 of 1,440).
- A checkout FixMap could not read was scanned as empty ("0 context files") with no warning; it is now a `directory-unreadable` error, and unreadable subfolders are warnings.

## 0.9.7 - 2026-11-24

New additions are previews: they work and are tested, but their output and options may change before v0.10.0.

### Added

- Workspace configs accept a reviewed `aliases` list linking a consumer's declared package name to a differently named provider package; matching names never create links. `fixmap verify --workspace <config>` (MCP `fixmap_verify` `workspace`) names the other checkouts that consume a package the diff changed, citing the change and the consumer's manifest or import. The GitHub Action `workspace` input adds a "Cross-repository impact" section.
- `fixmap policy init` writes a starter `.fixmap/policy.json` from the module layout without overwriting; `fixmap policy check` reports each problem with a JSON pointer; `fixmap policy explain <rule-id>` shows what a rule checks and the files it covers.
- Policy contract rules now run in Plan and Verify (CLI, MCP, Action) against the diff's two states, read from Git objects. Reviewed `allowBreaking` entries downgrade a break to info; a comparison that cannot be built warns with `contract-baseline-unavailable`.
- `fixmap intent record|list|release|prune` and `fixmap conflicts` (MCP `fixmap_intent`, `fixmap_conflicts`) let agents sharing a checkout record expiring edit intents in `.fixmap/intents/` and check them for overlap; non-overlapping line ranges in one file are warnings.

### Improved

- Verify narration is covered by golden snapshots across CLI Markdown, JSON, MCP, and the Action, plus a quality check (`checkVerifyNarrative`). A clean diff is headed "What Changed" instead of "Why This Diff Needs Attention", policy statements use plain words, and files changed outside the plan are narrated.

### Fixed

- The GitHub Action blamed every failing Verify finding on an edit in a generated location; it now names the failing finding codes.
- Reading historical sources no longer crashes with an unhandled EPIPE when Git exits early.

## 0.9.6 - 2026-11-23

Every addition in this release is a preview: it works and is tested, but its output and options may change before v0.10.0.

### Added

- `fixmap plan --sensitive-data` and `fixmap verify --sensitive-data` (MCP `sensitiveData`) attach possible credential, token, personal-data, or payment source-to-sink flows that touch the report's files. Matched values are never printed, only locations and kinds. Verify adds an advisory when a change introduces a new flow.
- `fixmap plan --supply-chain <bundle.json>` (MCP `supplyChain`) attaches imported scanner or SBOM findings for packages declared in manifests among the report's files, with tool and database provenance.
- `fixmap alternatives` compares 2-20 alternative plans, or saved Plan reports, side by side on the same graph state without picking a winner. MCP: `fixmap_alternatives`.
- MCP `fixmap_capability` can now create, update, and remove product capabilities with the same validation and safe writes as the CLI.
- The GitHub Action accepts `contracts`, `reviewers`, `reviewers-history-authors`, and `architecture-drift` to add contract changes, suggested reviewers (never notified), and architecture drift to its pull request comment, and outputs `breaking-contract-count`.

## 0.9.5 - 2026-11-22

Every addition in this release is a preview: it works and is tested, but its output and options may change before v0.10.0.

### Added

- `fixmap plan --evidence <bundle.json>` (and MCP `fixmap_plan` `evidence`) attaches findings from other tools to the files in a plan. Bundles are data only and never executed; claims are labelled as unverified and unrelated items are counted rather than dropped silently.
- `fixmap contracts` and `fixmap contracts diff <from>..<to>` list OpenAPI, AsyncAPI, GraphQL, Protobuf, JSON Schema, and SQL migration contracts and classify changes between two exact Git refs as compatible, breaking, or unknown, without a checkout. YAML specs behave like JSON. MCP: `fixmap_contracts`.
- `fixmap history` now reports architecture drift between two refs (added and removed imports, cycles, policy violations, coupling growth) and decision disagreements where an accepted architecture decision record's explicit rule is broken. Snapshots are cached per commit. `fixmap plan --at <ref>` ranks against the repository as it was at a commit.
- `fixmap reviewers` suggests reviewers from CODEOWNERS, annotation owners, architecture policy, and history, with `.mailmap` support and `--no-history-authors`. Names are never written with `@`, so nobody is notified. MCP: `fixmap_reviewers`.
- `fixmap outcome` and `fixmap dossier` save prediction outcomes and change dossiers under `.fixmap/` with atomic writes, `--redact`, pruning, and calibration that never changes ranking weights. MCP: `fixmap_outcomes`, `fixmap_dossier`.
- The GitHub Action accepts `change-scope-touch`, `change-scope-add`, and `capability` to add change-scope and capability-map sections to its pull request comment.

## 0.9.4 - 2026-11-22

### Fixed

- Local semantic retrieval (`--semantic-model`) now embeds uncached files in batches of 16 and saves every finished batch. Before, a large repository's first run sent every file in one call, hit the 120-second budget on CPU, and saved nothing, so it never reached a warm cache.
- The publish workflow bypasses npm's local cache when it verifies a release. A cached "not found" from the pre-publish check made verification fail for up to five minutes after a successful publish.

### Evidence

- Language support was tested on 28 cases from repositories no earlier FixMap test used, against a pass bar published before measuring. FixMap placed a fixing file in the Top-5 for 50% of cases versus 39% for BM25 keyword search, with no errors, but Java scored 0 of 4, so language support stays labelled preview. Results and misses are in `benchmarks/polyglot-heldout`.
- The persistent incremental scan index is accepted: rescans of changed repositories are about 30% faster at 1,000 files and 52% faster at 10,000 files. Small repositories pay about 0.1 s for the exact-state cache check that makes unchanged reruns instant.
- `scripts/benchmark-semantic.mjs` measures structural, cold-cache, and warm-cache plan time with a local model you supply.

## 0.9.3 - 2026-11-22

### Added

- Custom language adapters are public. `createLanguageRegistry` is exported from `@aryam/fixmap-core`, and `buildFixMapAnalysis` / `buildFixMapReport` accept it as `languageRegistry`. An adapter supplies definitions, imports, import resolution, and test-file naming for its own extensions, and those facts drive ranking, grounding, impact, and test classification like the built-in languages.
- A throwing or malformed adapter is contained: the file is analyzed without custom facts and the report gets one bounded `language-adapter-failed` warning naming the adapter, path, and failure code, never the plugin's own error text. Import targets outside the scanned repository are dropped. Reports record the adapters used as validated `languageAdapters` provenance, and concurrent analyses with different registries stay independent. The CLI, MCP server, and Action never load language plugins from a repository.
- `FIXMAP_FEATURES`, the catalog behind `fixmap features`, is exported from Core so other tools read the same list.

### Website

- The homepage shows live npm download counts and GitHub stars, refreshed hourly and labelled as downloads rather than users. FixMap still sends no telemetry.
- A new Features page lists all 36 features with the command for each, marking the 11 previews.

### Roadmap

- Enterprise access rules and the Helm chart move to v0.11, because both need a hosted FixMap service.

## 0.9.2 - 2026-11-22

This release ships the work built toward v0.10.0 so far. Commands and options marked **preview** work and are tested, but their output and options may still change before v0.10.0. `fixmap --help`, `fixmap features`, and the MCP tool descriptions label them.

### Fixed

- Report validation names the exact `contextFiles[index].path` and quotes a rejected traversal or absolute path (#635).
- CLI help directs long task text to `--issue-file` or stdin, because Windows can reject very long command lines before FixMap starts (#636).
- The MCP server answers requests sent before initialization with JSON-RPC `-32002` and malformed JSON with `-32700` (#637).
- The website package can be started in production mode, and the smoke gate checks the built site (#638).
- Action documentation names the real `plan --explain` and `plan --compare` forms (#639).
- Earlier FixMap reports, context packs, and setup files no longer compete with repository files in ranking (#640).
- A routed test is attributed to the source file it imports before path proximity is considered (#641).
- `fixmap doctor` treats the `.cmd`, `.ps1`, and extensionless npm launchers in one directory as one installation on Windows (#642).
- Reports keep direct imports between primary files, so graph exports no longer drop those edges (#643).
- Context ranges no longer extend one line past the end of a file (#644).
- Ten further correctness fixes from an external audit, including UTF-16-safe diagnostic truncation, `sk-` secret redaction, SHA-256 Git object IDs, and explicit single-ref diffs no longer absorbing untracked files.
- A scan rooted inside a larger Git checkout reads only its own history.
- A raw NUL byte in one CLI source file made FixMap's own scanner treat it as binary.

### Added

- `fixmap annotate` (CLI, MCP, and Action) records reviewable notes on files, symbols, services, or contracts, with optional owner and expiry. Active notes appear in Plan reports.
- Architecture decision records and exported pull-request rationale in the repository appear in reports as authored decisions, with their status and supersession.
- Plan understands imports, definitions, and test layouts for Python, Java, Go, Rust, Ruby, PHP, and .NET alongside JavaScript and TypeScript. This language support is preview quality: testing on unseen repositories is still in progress.

### Preview

- `fixmap change-scope`, `fixmap capability` / `capabilities`, `fixmap workspace`, `fixmap ask`, `fixmap migrate`, `fixmap reverse-docs`, `fixmap history`, `fixmap supply-chain`, `fixmap runtime`, `fixmap sandbox`, `fixmap editor`, and `--semantic-model`, plus the matching MCP tools.

### Release engineering

- The publish workflow waits up to five minutes for npm and the MCP Registry to show a new version, instead of one minute.

## 0.9.1 - 2026-11-22

### Security

- The CLI and MCP server now depend on `@modelcontextprotocol/sdk` 1.32.0, which resolves the SDK advisories GHSA-6prh-2h8m-c8cw, GHSA-22jm-h49p-29qw, GHSA-46jr-4wx8-v453, GHSA-rvq5-wwqv-78pq, GHSA-6qxp-vccf-f47h, and GHSA-f897-62hf-6gxq.
- The lockfile resolves every open advisory in FixMap's dependency tree, including the MCP transport stack (hono, @hono/node-server, body-parser, ip-address, proxy-addr, fast-uri, zod) and the website toolchain (Next.js 16.4.6, sharp, Vite, Vitest, typescript-eslint). `npm audit` reports zero vulnerabilities, and every installed package has a verified npm registry signature.

### Improved

- Package metadata, the README, and the npm package page point to the canonical site at https://fixmap.aryam.me.

No ranking, report, or command behavior changes in this release.

## 0.9.0 - 2026-08-13

### Added

- Every plan now contains a separate Impact Graph built from direct imports, reverse dependents, routed tests, and repeated Git co-change relationships. Each relationship carries its evidence, confidence, and inspection order; generated and backup artifacts stay excluded.
- `fixmap context` builds a deterministic Markdown or JSON source pack from primary and impact files. It selects line ranges within an estimated source-token budget and records roles, reasons, confidence, truncation, and omissions.
- `fixmap graph` exports the Impact Graph as portable Mermaid or versioned JSON while preserving relationship direction and evidence.
- `fixmap watch --report plan.json --repo .` emits verification and recalculated impact only when the local working tree changes, with Markdown or JSON Lines output.
- `fixmap benchmark --repo . --last 50` backtests BM25-over-code, FixMap context, and FixMap with Impact Graph on identical historical parent-snapshot corpora. It reports all, path-mentioned, and unmentioned cohorts, Wilson intervals, raw cases, skip counts, and secondary-file recall without executing repository code or scoring generated twins as primary answers.
- `fixmap plan --format agent` emits a compact, stable handoff organized as EDIT CANDIDATE, INSPECT, TEST, RISK, AVOID, and UNCERTAINTY.
- A frozen four-arm agent-study protocol and validator are checked in for future controlled measurements. No agent-effectiveness or time-saved claim is made without completed, auditable runs.
- A 32-second motion-first agent comparison is available on the README and website in animated-preview and 1080p H.264/AAC formats, with original no-vocals music and no claim of measured agent efficiency.

### Improved

- Verify recalculates impact around the files actually changed and adds advisory findings for high-evidence related paths outside the original plan.
- Plan, Context, Graph, MCP, the GitHub Action, slash-command discovery, the live demo, package documentation, and the website expose the new evidence consistently.
- Git-history collection is bounded, cached, non-executing, and explicit about shallow, truncated, missing, or unreadable history. Import and test relationships continue to work when history is unavailable.

### Evidence and release engineering

- The original held-out benchmark and its honest BM25 comparison remain unchanged. The repository benchmark is a separate local backtest and does not rewrite frozen evidence.
- The release candidate must pass workspace typechecking, all automated tests, lint, dependency audits, production builds, metadata and generated-artifact checks, package and Action smoke tests, evaluation gates, the agent-study protocol check, scanner performance checks, and desktop/mobile browser verification before any release or deployment action.

## 0.8.9 - 2026-08-11

### Added

- `fixmap setup` installs a discoverable `/fixmap` command for Claude Code, Cursor, GitHub Copilot, and Agent Skills; invoking it without a task opens the complete feature catalog. `fixmap features` exposes the same catalog directly.
- `fixmap validate <report.json>` checks the versioned report contract, while `--fail-on warning` and the Action's `fail-on: warning` provide an opt-in strict Verify gate.
- Plan, Explain, MCP, and the Action expose a visible fresh-scan path with `--no-cache`/`noCache`, and cache hits now report age with bounded expiry and eviction.

### Fixed

- Ranking, grounding, file mentions, definition detection, import proximity, clustering, confidence, risk vocabulary, diff evidence, exact literals, Unicode text, inflections, typographic quotes, and generated/backup/configuration heuristics were corrected across the complete #500-#627 issue sweep.
- Repository mapping now handles nested package-manager lockfiles, conflicting roots, Windows and absolute exclusion paths, large ignore lists, tracked dirty cache states, BOM-less UTF-16 task files, oversized diffs, more source extensions, and language/test routing for C#, Java, PHP, Ruby, Go, Rust, Python, and JavaScript ecosystems.
- Explain, Compare, Verify, Validate, Doctor, remote repository acquisition, CLI parsing/output, MCP schemas, and copy-paste commands now fail clearly and preserve safe paths instead of silently accepting ambiguous or malformed state.
- GitHub Action comments, outputs, and job summaries stay within platform limits; API errors, pagination, permissions, credentials, Markdown, temporary clones, and generated bundle/metadata drift are handled defensively.

### Security and release engineering

- CI is least-privilege, timeout-bounded, non-duplicating, immutable-action pinned, full-tree audited, non-mutating, and configured for Node 20.11/22 plus Windows and macOS compatibility coverage.
- The publish workflow scopes write/OIDC permission to the release job and verifies the exact main commit, version metadata, npm packages, clean global install, MCP Registry entry, and GitHub Release before succeeding.

### Website and documentation

- The website uses a restrained editorial product system with clearer navigation, evidence, metadata, copy feedback, visibility-safe motion, and an honest interactive demo instead of synthetic marketing presentation.
- README and the npm package documentation now contain the full FixMap feature catalog, `/fixmap` setup, exclusion syntax, cache/report compatibility, Action controls, and public evidence boundaries.

### Evidence

- The release ledger maps all 126 open GitHub issues in #500-#627 (excluding already-closed #542 and #599) plus every item in the attached 30-finding review to a resolution and verification source.
- External, held-out, adversarial, BM25/lexical/path baselines, context-size proxy, scan-performance, rendered examples, package smoke tests, and the 1,000-file scan gate were regenerated and checked. The held-out evidence continues to state plainly where BM25 leads FixMap.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.9
fixmap doctor
fixmap setup
fixmap features
```

The release is complete only when the exact main commit is tagged `v0.8.9`, npm and MCP Registry serve 0.8.9, the GitHub release and Action tag resolve to that commit, production serves the matching website, and every public smoke check passes.

## 0.8.8 - 2026-08-08

### Added

- Exact git-state repository scan caching now accelerates repeated Plan, Explain, Compare, Verify, MCP, and Action runs. Non-git and untracked-file states stay uncached, `cache-hit` makes reuse visible, and `--no-cache` forces a fresh scan (#495).
- JSON plans now carry `reportVersion: 1` with a documented additive-compatibility policy, and every report consumer shares the same structural validator (#468, #488).
- The website now follows the system colour scheme, includes a persistent light/dark toggle and accessible focus colour, and gives every route its own canonical and Open Graph metadata (#485-#487, #491-#492).

### Fixed

- Scanner diagnostics now distinguish oversized, non-text, and unreadable source; identify skipped submodules and resolved empty diffs; preserve paths in Markdown; use consistent decimal kB units; handle odd UTF-16BE manifests; and report friendly non-repository, unborn-repository, and missing-Git failures (#452-#453, #464, #469-#473, #481, #489-#490).
- Explain receives diff content in every interface, Verify rejects plans from a different repository and avoids duplicate generated-artifact findings, and generated counterparts rank below their maintained source and no longer become the next action (#451, #454, #465, #493).
- CLI validation now rejects plan-only `--report`, unresolved comparisons, empty evaluation inputs, and accidental leading-`@` file reads while preserving literal task text; the Action reserves its Markdown truncation fence, validates reports consistently, canonicalizes supported GitHub URL forms, bounds comment pagination, and separates explicit issue inputs from event-derived context (#455, #457-#460, #462-#463, #468, #482, #496).
- Checklist-only issues retain their task text, exclusions explain the matching files they removed, deployment ranking no longer treats bare HTTP status numbers as infrastructure terms, Go/Python/type-declaration tests are recognized, and new unplanned risk areas use an explicit warning severity without an unreachable informational branch (#456, #466-#467, #471, #476).

### Website and documentation

- The live four-stage walkthrough now writes and reuses one `plan.json`, quotes the complete task, and uses valid button-group semantics. Its agent transcript and the product illustration are generated from the real FixMap report engine rather than hand-written output (#463, #478-#480, #483, #492).
- The homepage and evidence page read the checked-in adversarial record, CI checks rendered assets for drift, the PowerShell first-run project contains rankable source, and the README is a focused 153-line entry point that routes detailed material to maintained docs (#475, #480, #484, #494).

### Evidence

- Added 23 self-evaluation cases covering the first half of the v0.8.8 issue set, and release CI rejects empty evaluation files before calculating rates (#461, #474).
- The release verification matrix for all 46 issues is published in `docs/releases/v0.8.8-issue-verification.md`.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.8
fixmap doctor
fixmap plan --issue https://github.com/chalk/chalk/issues/624
```

The npm core and CLI packages, MCP Registry entry, GitHub tag/release, Action tag, README, changelog, recorded evidence, and production website must all resolve to 0.8.8 before the release is considered complete.

## 0.8.7 - 2026-08-02

### Fixed

- A pretty-printed vendored dependency bundle could rank first at high confidence. It escaped content-based bundle detection — 96 characters per line against a 400-character threshold, and one bundler marker against a threshold of two — and it escaped generated-duplicate filtering, which by design only drops a generated path that has a maintained source twin. A vendored dependency has none, so it fell through both. Detection now accepts a single marker when the path is itself conventional generated output, such as a `compiled/` segment (#446).

### Evidence

- Added a pretty-printed vendored-bundle case to the adversarial suite, which was previously all minified fixtures. The suite is 9/9 with a false-confidence rate of 0.0.
- Chalk's `source/vendor/supports-color/index.js` still ranks first for a colour-detection task. It is a vendored path whose content genuinely is the only implementation of the behavior, and it is the counterexample any path-based rule has to keep passing.
- Held-out remains 7/12 Top-1, 8/12 Top-3, 9/12 Top-5; external remains 11/16, 16/16, 16/16.

### Note on the gap after 0.8.6

The fix above was merged to `main` before this release, and for a short window the published changelog described it as shipped while npm still served 0.8.6 without it. That is the #274 defect with its polarity reversed: the site advertising a fix the released artifact lacks, rather than an accuracy figure it no longer achieves. The website changelog no longer has an unreleased state — every entry on it is a version you can install.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.7
fixmap doctor
fixmap chalk/chalk#624
```

The npm packages, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.7 before the release is considered complete.

## 0.8.6 - 2026-08-02

### Fixed

- Stylesheets that repeat product symptom words are deprioritized for non-UI implementation tasks, so presentation copy does not outrank the code that owns the behavior. CSS/layout tasks remain unpenalized, and JSON continues through the existing configuration classification (#347).
- An explicitly named generated artifact remains visible when a task is genuinely about that artifact, but a maintained-source twin caps its confidence at medium and adds a reason naming the generated/source relationship. The mention boost no longer turns build output into an unexplained high-confidence edit target (#362, #371).

### Evidence

- Added regression fixtures for both failure modes and their valid counterexamples: a genuine CSS task still ranks its stylesheet, and a task about a stale generated artifact still sees that artifact.
- All 419 workspace tests, typechecking, lint, production builds, production security audit, Action bundle parity, smoke tests, and scanner benchmark pass.
- Held-out remains 7/12 Top-1, 8/12 Top-3, 9/12 Top-5; external remains 11/16, 16/16, 16/16; adversarial remains 8/8 with a false-confidence rate of 0.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.6
fixmap doctor
fixmap plan --issue https://github.com/chalk/chalk/issues/624
```

The npm packages, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.6 before the release is considered complete.

## 0.8.5 - 2026-08-02

### Fixed

- The README, package guide, and website now lead with a proper global installation followed by the short `fixmap plan ...` command. CLI and MCP examples use the installed binary instead of repeating a long npm invocation.
- The one-off npx path now states that npm may prefer an existing project-local binary. Doctor's exact-request detector is described accurately: it works when Doctor 0.8.4 or newer starts, while an older binary that wins first cannot contain newer diagnostic code. The printed running version is authoritative (#437).

### Evidence

- Reproduced the remaining boundary from a child project containing FixMap 0.8.3: an exact 0.8.4 npm request started the project-local 0.8.3 binary and that older Doctor reported only what its old code knew.
- Verified the isolated-prefix/direct-shim procedure independently, and verified the installed-command website with web typechecking, lint, and a production build before release validation.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.5
fixmap doctor
fixmap plan --issue https://github.com/chalk/chalk/issues/624
```

The npm packages, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.5 before the release is considered complete.

## 0.8.4 - 2026-08-02

### Fixed

- `fixmap doctor` now detects when npm requested an exact FixMap version but executed a different local or ancestor installation. It reports both versions and exits non-zero instead of calling the shadowed process healthy (#437).
- The reproducible installation path now uses an isolated npm prefix and invokes that prefix's shim directly. The previous npm exec recommendation could itself be redirected to an older ancestor installation on Windows.

### Evidence

- Reproduced the failure against the published v0.8.3 package with a real 0.8.1 ancestor install before changing source.
- Added regression coverage for mismatched, matching, and non-exact npm package requests. All 417 workspace tests, typechecking, lint, production builds, the production security audit, Action bundle parity, smoke tests, held-out/external/adversarial gates, and the scanner benchmark pass.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.4
fixmap doctor
fixmap --version
```

The npm packages, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.4 before the release is considered complete.

## 0.8.3 - 2026-08-02

### Fixed

- `fixmap_compare` over MCP now rejects a truncated `{ "contextFiles": [] }` object instead of returning a successful unchanged comparison. Complete FixMap reports that legitimately contain zero matches remain valid, and optional rank, score, and confidence fields are type-checked when present (#398).

### Evidence

- Reproduced the failure with a real stdio MCP client against the published `@aryam/fixmap@0.8.2` package before changing source.
- The MCP regression suite, all 414 workspace tests, typechecking, lint, production builds, Action bundle parity, smoke tests, held-out/external/adversarial gates, scanner benchmark, and production audit pass. Ranking inputs and recorded hit rates are unchanged.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.3
fixmap doctor
fixmap --version
```

The package, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.3 before the release is considered complete.

## 0.8.2 - 2026-08-02

Closes the audit sweep filed against v0.8.1.

### Fixed

- Windows paths work throughout. `--exclude`, `.fixmapignore` and the Action input normalize `\` to `/`, so a pattern pasted out of Explorer matches instead of silently matching nothing. A symlink or junction beside its target ranks once, as the real file, rather than filling two identically scored rows.
- Manifests saved with a byte order mark or as UTF-16 parse. `Set-Content -Encoding utf8` writes a BOM and `JSON.parse` rejects one, so every script in the file was skipped — surfacing downstream as `no-test-route` rather than as an encoding problem.
- The URLs people actually paste are accepted: a `?query`, a `#fragment`, a `www.` or `api.` host, the `git@github.com:` SSH form, and `file://`. Nothing that changes which resource is fetched moved — other hosts, credentials and ports are still refused.
- An unresolvable `--diff` exits non-zero even when issue text is available. Exiting 0 told every script checking `$?` that the named diff had been applied, and `changedFiles: []` reads the same whether a diff was empty or never resolved.
- `.vue`, `.svelte`, `.java`, `.php`, `.rb`, `.cs`, `.mts` and `.cts` rank. They were scanned but never marked as source, so a Vue app or a Maven tree returned zero context files.
- Test routing finds `test:unit` and `test:ci`, routes a nested Go module with `-C` so the printed command runs, addresses a yarn workspace by name rather than with Yarn 1's removed `--cwd`, and separates test commands from lint and typecheck so validation cannot crowd out the command that runs the tests.
- The Action stops splitting `exclude` inside brace groups, refuses a credentialed issue URL instead of ranking the token as prose, size-guards the pull request comment before GitHub rejects it, and matches comment authors case-insensitively.
- Stemming keeps the letters that make a word: `pass`, `class`, `process`, `status` and `analysis` stay intact, and `passed`/`pass` converge on one stem.

### Added

- `content-unread`, `tracked-paths-absent`, `duplicate-real-path`, `generated-paths-dominant` and `no-related-tests` diagnostics. Each names a situation the report previously left silent — most importantly a source file whose contents were never read but which still ranked on its path, the shape of the miss behind #274.
- `fixmap_explain` accepts `base`, `head`, `workingTree` and `includeUntracked`, so an agent can explain a ranking from the working-tree plan it just ran. `fixmap_doctor` sets `isError` when the install is unhealthy.
- `/robots.txt` on the site, and a Compare stage on the product page.

### Evidence

- **Hit rates are unchanged.** Held-out 7/12 Top-1, 8/12 Top-3, 9/12 Top-5; development regression 11/16, 16/16, 16/16; adversarial 8/8 with a false-confidence rate of 0.0. Every ranking-affecting change was measured against the held-out suite before and after, one at a time rather than as a batch.
- **Confidence became more conservative and better calibrated.** On held-out, the `high` band went from 6 cases to 3, and from 3/6 correct to 2/3. That follows from `scanComplete` now meaning "every candidate was actually read" rather than "the file limit was not reached": a repository with files past the sample ceiling no longer earns a high label it cannot support. `high` is now more accurate than `medium` on held-out, which is the ordering the label is supposed to have.
- **The held-out composition changed in the v0.8.1 follow-up, not here.** `sindresorhus/got` was rotated into the regression suite once its blob permalink had informed a ranking fix, and a replacement was drawn by the documented rule. So 8/12 Top-3 is not comparable with the 9/12 published before v0.8.1 — different repositories, not a regression.
- **Two proposed ranking fixes were measured and rejected.** A tie-break on definition evidence (#282) dropped held-out Top-1 from 7/12 to 6/12 and did not fix the case it was filed about; reverted, and the issue closed with the numbers. Removing `.css`/`.json` from the source set (#347) measured as an exact no-op on both suites, so nothing shipped and the issue stays open pending a benchmark case that can score it.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.2
fixmap doctor
fixmap --version
```

The package, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.2 before the release is considered complete.

## 0.8.1 - 2026-08-01

### Fixed

- Closed the v0.8.0 dogfood backlog across CLI validation, working-tree verification, explain path normalization, comparison output, exclusions, ranking confidence, risk evidence, JSON rank fields, test routing, and Action comment selection.

### Added

- Case-insensitive formats, command-specific help, actionable output-path errors, canonical GitHub URL validation, and clean remote/working-tree conflict errors.
- Browser-safe compare/exclusion exports and a live Compare/limit/exclude demo surface.
- MCP parity tools `fixmap_compare` and `fixmap_doctor`, plus working-tree and limit controls.
- GitHub Action inputs for `limit`, `exclude`, `working-tree`, and `include-untracked`; JSON comments now preserve JSON.
- Release gates that verify npm `latest`, canonical homepage metadata, exact internal versions, and a fresh global installation before publishing the GitHub release.

### Installation

```bash
npm install --global @aryam/fixmap@0.8.1
fixmap doctor
fixmap --version
```

The package, MCP Registry entry, GitHub tag/release, Action tag, and production site must all resolve to 0.8.1 before the release is considered complete.

## 0.8.0 - 2026-08-01

Closes all 22 open reports from a dogfooding sweep of v0.7.4.

### Added

- Go and Rust repositories now get a test command. Both toolchains have exactly one, so it can be routed rather than guessed at; a `cargo test` in a workspace is scoped to the crate holding the ranked file, for the same reason package scripts already are. Python is deliberately not routed — pytest, tox, unittest and nox are all plausible for a repository carrying a `pyproject.toml`, and FixMap cannot read which one it configures, so it names a runner in the diagnostic instead of claiming a command it cannot verify (#153, #134).
- `fixmap doctor` reports the running version, the resolved path, any conflicting global install, and the Node version, exiting non-zero on a shadow. This was the first thing that went wrong in the original dogfooding session: a stale global made `npx @aryam/fixmap@0.7.3` run 0.3.1, so `verify` appeared not to exist in a release that shipped it (#148, following #103).
- `plan --compare previous.json` prints what changed between two plans — files that entered or left, rank, score and confidence deltas, and whether task grounding changed. This makes FixMap's own feedback loop measurable in one command: add an identifier, watch the definition site rise (#154).
- `--exclude` and `.fixmapignore` leave named paths out of ranking. FixMap's penalties know about conventions like `examples/`; they cannot know that a particular repository keeps a marketing site whose copy deliberately contains every symptom word the product documents. `--explain` reports an excluded file as excluded, naming the pattern that matched (#145).
- `--limit` caps how many context files are reported, on the CLI and over MCP. The useful signal is usually the top one to three; the rest burns agent context (#149).
- `--working-tree` maps staged and unstaged tracked changes against HEAD, with `--include-untracked` as a separate opt-in. Reaching this through `--diff HEAD` worked but swept in untracked files, which on an agent-driven checkout means scratch metadata ranking beside the edit (#147).
- Progress phases on stderr for remote clones and scans, when stderr is a TTY or `FIXMAP_PROGRESS=1`. A cold clone sat silent for up to ninety seconds and read as hung (#150).
- `fixmap_explain` over MCP, so an agent with no shell can ask why a file is missing instead of re-inventing the ranking (#144).
- Pull request URLs are accepted as task input. GitHub serves a pull request's title and body from the same endpoint an issue uses, and "map what this PR is about" is a more common starting point than an issue link. Compare, tree, discussion and file URLs stay rejected: they carry no task text to rank against (#146).
- The GitHub Action gains `mode: verify` with `report-path`, closing the plan-edit-verify loop for workflows that never touch the CLI or MCP (#151).

### Fixed

- Confidence is scarce again. It came from an absolute score threshold, so a real Zod task labeled all eight results high while the leader was nineteen points clear — teaching an agent that the eighth guess is as safe to edit as the first. High now requires leading, tying the lead within two points, or carrying definition-site evidence; and a leader that merely out-talks a definition site below it is capped at medium, because that competitor has the stronger kind of evidence (#143, addressing #140).
- Language detection reads the root manifest instead of asking whether any scanned file ends in `.py`. clap-rs/clap is Rust and keeps one helper script under `.github/`, and was told to go inspect `pyproject.toml` (#152).
- Diagnostics no longer echo unbounded user text. A pasted blob travelled verbatim into JSON reports, CI logs, and pull request comments — an observed message was 30,155 characters — and a mistyped `--diff` did the same twice over, because git echoes the failing command inside its own error message (#136, #139).
- The file-mention pattern no longer backtracks quadratically. Its body run contains `.`, so it competed with the `\.` that follows: on an unbroken run with no extension the engine matched everything, failed, and retried one character shorter from every start position. 30,000 characters took 2.4 seconds, on a code path the Action feeds issue text from public pull requests. 120,000 characters now cost 297 ms. Found while fixing the diagnostic above; not separately reported.
- `verify` honors `--output`. It was documented, accepted, and silently ignored: output went to stdout and no file was created (#141).
- Duplicate `--repo`, `--format`, `--diff`, `--base`, `--head`, `--output`, `--report` and `--explain` flags now fail instead of silently keeping the last value. Only `--issue` did. Silent last-wins is worst for `--repo`, which then scans a different tree than the one named first, and `--format`, which hands a consumer a contract it did not ask for (#142).
- The verify hint no longer prints `--diff <base>...HEAD` inside a copy-paste command. v0.7.4 stopped inventing `main...HEAD` and replaced it with a placeholder that looks runnable and is not; the command is now runnable as printed, with the part the user must supply on its own line outside it (#137).
- MCP `fixmap_verify` accepts its report inline or as a file path, mirroring CLI `--report`. Requiring the object form rejected agents that had used the CLI first without naming a shape that would work, and forced the model to re-embed an entire plan in the tool call (#138).
- `verify --format json` carries scan diagnostics, so both commands hand an agent the same `{code, severity, message, paths?}` entry shape and consuming either no longer requires branching on output shape (#133).
- An empty diff explains itself instead of printing two `- None found` sections that read like a display bug (#135).
- The README and the `fixmap_plan` tool description both said a high-confidence top result is right "about three quarters of the time". The measured figure in the table directly below it is 9/15 — 60%. Three quarters is the medium band. Found while re-checking the calibration numbers.

### Evidence

- All three accuracy suites are unchanged: internal 62.5/87.5, development regression 67/100/100, held-out 58.3/75/75. The adversarial suite remains 8/8 with a false-confidence rate of 0.0.
- Top-1 calibration is unchanged as well (high 9/15, medium 6/8, low 2/4), because the confidence rules almost never disturb a genuine leader. That also means the suites cannot see that change: they score only the top-ranked file, and the fix is about the other seven rows. The evidence for it is measured behavior on the repositories in the reports — Zod and dayjs both go from 8/8 labeled high to 1/8, with the correct file keeping high in each.
- Verified against the named repositories rather than fixtures alone: clap-rs/clap and spf13/cobra for test routing, Zod and dayjs for confidence, and a live pull request URL for the adapter change.

## 0.7.4 - 2026-07-31

### Fixed

- Definition sites now outweigh vocabulary-dense consumers, regex quantifiers contribute searchable repeated tokens, and example/demo/presentation surfaces receive a meaningful task-aware penalty (#102, #105, #128).
- URL scheme and host text no longer becomes ranking evidence; unsupported standalone GitHub PR, discussion, compare, tree, and file URLs fail clearly; issue URLs are checked against local or remote repository identity (#109, #112, #113).
- Short trailing-e words no longer collapse into three-letter noise stems, and generic improve-the-codebase wording is classified as vague and returns no edit list (#106, #108).
- Homogeneous repositories keep task vocabulary when boilerplate filtering would otherwise remove every query term (#119).
- Empty, vague, low-confidence, clustered, remote, and saved plans now receive accurate next-step guidance. Verify hints preserve explicit repository/diff context and never invent `main...HEAD`; empty diffs without task text fail clearly (#104, #110, #111, #121, #127).
- `--explain` distinguishes score ties outside the top-N limit from files that actually scored below the reporting floor (#116).
- Tracked generated release artifacts such as `packages/action/dist/index.mjs` produce a rebuild warning instead of a discarded-edit error (#107).
- The GitHub Action fetches canonical issue URLs before ranking, rejects cross-repository issue input, and accepts format values case-insensitively while rejecting invalid values (#123, #124).
- MCP trims whitespace-only inputs and rejects them as missing task signals (#125).
- Issue-only risk notes use low severity and prospective wording; full severity is reserved for diff evidence (#126).
- Reports with code context but no supported test runner emit an explicit `no-test-route` diagnostic, including Python guidance (#114).
- The web demo now describes the measured `sendMail` ranking rather than implying the transport file wins (#129).

### Added

- `--issue-file <path>`, `--issue -` stdin, and `--issue @path` support large/private task text without Windows command-line limits; duplicate `--issue` flags now fail instead of silently using the last value (#115, #117, #118).
- MCP now exposes `fixmap_verify`, closing the plan-edit-verify loop for MCP-only agents (#120).
- The README documents the npm/npx stale-global-shim failure mode and the unambiguous `npm exec --package ... -- fixmap` invocation (#103).

### Evidence

- Refreshed all recorded evaluation outputs after the ranking changes. The untouched held-out suite remains 9/12 Top-3 (75%) and is now 7/12 Top-1 (58%); the development regression suite improves to 10/15 Top-1 (67%) while remaining 15/15 Top-3/5. The adversarial suite remains 8/8 with zero false-confidence cases.

## 0.7.3 - 2026-07-26

### Added

- `fixmap verify --report <file> --diff <spec>` closes the loop after an edit. It compares a saved plan against the diff that followed and reports five things: edits in generated or retired locations that the next build discards, files the change needed that the plan never ranked, an untouched leading file, source moving with no test moving, and risk areas the plan never flagged. Both inputs are things the user already has, so nothing is executed and no repository code runs. Only a discarded edit exits non-zero — that one is wrong regardless of the task, while everything else is advisory, because a plan can be wrong and a change can still be right. Available as `verifyPlan` from the core package and with `--format json`.

### Fixed

- Test routes list only the tests each command can actually run. `findRelatedTests` ran once and its result was assigned to every route, so a report claimed `npm --prefix packages/core run test` would exercise `packages/action/test/runner.test.ts`, which that command never reaches. On this repository all three routes carried an identical eight files spanning three packages. Related files are now scoped to the route's package directory; a repository-root script keeps everything.

## 0.7.2 - 2026-07-26

### Added

- `plan --explain <path>` answers the question a ranked list cannot: why a file you expected is missing. It separates the cases that actually differ — ranked, scored below the cutoff, deliberately excluded as a test or lockfile or generated output whose source was ranked instead, or never scanned. A scan that hit its file limit says so rather than implying the path does not exist. Available as `explainFile` from the core package and as `--format json`.
- Every published hit rate now carries a 95% Wilson confidence interval. At twelve cases one result flipping moves Top-3 by eight points, so the point estimates read far more precisely than the evidence supports: held-out Top-3 is 75% with an interval of 47–91%. The README says so rather than quoting two significant figures.
- Both evaluations report a misleading-top-result rate: how often a wrong file ranks first while the right one sits lower in the window. Held-out is 1/12; the regression suite is 6/15, which its 100% Top-3 had been hiding. This is what an agent actually pays for, since it opens the first file.

### Fixed

- Committed minified bundles no longer compete with the source a task is about. Repositories ship pre-bundled third-party dependencies — Next.js keeps them under `src/compiled/` — and because they have no first-party counterpart the generated-duplicate rule keeps them, while their minified text contains the exact symbol names being searched for. A 30 KB single-line bundle ranked at high confidence, one point behind the real implementation, and even earned the definition-site boost. Files averaging 400+ characters per line are now deprioritized. The check reads content rather than paths, so readable vendored source of any length is untouched and chalk's `source/vendor/supports-color/index.js` still ranks first.

- Vague-task detection no longer misses a wordy request. It gated on five task tokens or fewer, so "clean this up and make the general performance better overall" was classified as descriptive purely for being longer than "improve DX". Vagueness is now judged by how little survives removing generic-improvement vocabulary, which also keeps a concrete request that merely asks for an improvement out of the bucket. The adversarial suite found this and now asserts the label strictly.
- A truncated scan says what it did not read. Hitting the file cap reported only that scanning stopped; it now names the busiest unread directories — "3,000 paths went unread, mostly under web/ (3,000)" — so a reader can judge whether the omission touched the code their task is about. Git checkouts get the exact remainder; a plain directory walk has no complete list to report from and keeps the shorter message.

### Added

- Confidence is now calibrated rather than asserted. Both evaluation suites record the top-ranked file's confidence label, and the summary reports how often each label was correct. Across all 27 cases a top result labeled high confidence is the right fixing file 11/15 of the time, medium 5/8, and low 1/4. The ordering holds, so the label carries information — but high means roughly three in four, not certainty, and the counts are published because bands this small cannot support a precise percentage.
- Added an adversarial suite measuring the opposite failure to accuracy: fabricated identifiers, real identifiers from the wrong repository, vague requests, absent feature surfaces, runtime-only symptoms, and generic-term floods, run against real pinned repositories. False-confidence rate is 0.0 across 8 cases. Unit tests cannot replace this — FixMap's own fixtures contain the fabricated identifiers, so a suite pointed at this repository would resolve them and pass while the behavior was broken. `npm run evaluate:adversarial:gate`.
- The `fixmap_plan` MCP tool description and the README now tell an agent how much to trust the output: check the analysis block, verify identifiers resolved, widen the search when grounding is weak, and never edit a file only because it ranked highly.
- Published example reports for the three ways FixMap declines to answer — fabricated identifiers, a vague request, and terms that match nothing — so the examples directory no longer shows only successful routings. Regenerate with `npm run render:examples`.

- Added a held-out evaluation suite: 12 MIT-licensed repositories selected by the same frozen rule as the regression suite, but chosen **after** the v0.7.1 ranker was finished and never tuned against. It measures 67% Top-1 and 75% Top-3/5, against 60% / 100% / 100% on the regression suite. Top-1 does not degrade on unseen repositories; the Top-3 gap is what fitting bought on the tuned set. Run it with `npm run evaluate:heldout`.
- `scripts/evaluate-external.mjs` accepts `--suite external|heldout`, so both suites share one harness and one recorded-result format.

### Changed

- The README now reports held-out and regression figures side by side and states plainly that the 75% is the number to plan around. The previously advertised 100% Top-3 was measured on the cases that guided development and was never a generalization estimate.
- The benchmark card no longer headlines a "98.6% fewer tokens" context proxy or a "14.97 minutes saved" comparison. Both compared against assumed baselines rather than measurements — no agent reads an entire repository, and no with/without-agent experiment was run — so a reader had no way to tell the honest numbers on the card from the invented ones. Byte-based context proxies remain recorded and labeled in `docs/BENCHMARKS.md`.
- `benchmarks/external/` is documented as a regression suite rather than an accuracy claim.

## 0.7.1 - 2026-07-26

### Fixed

- Scanning a git checkout no longer discards first-party source that happens to sit in a conventionally generated directory. `git ls-files --exclude-standard` already applies `.gitignore`, so re-applying a hardcoded directory blocklist on top only removed files the author had deliberately committed. Asked to route `handle chalk color detection on windows terminals`, FixMap missed `source/vendor/supports-color/index.js` — chalk's only implementation of that behavior — and reported no diagnostic explaining the omission. It now ranks first. Directory walks outside a git checkout have no `.gitignore` to consult and still skip those directories.
- A term is treated as repository-wide boilerplate only when at least 85% of files carry it, rather than half. The old cutoff mistook subject matter for boilerplate: chalk names "color" in 55% of its files, so a color-detection task had its only search term suppressed and returned nothing.
- Generated output is excluded from ranking when the source it was built from is present, because the next build overwrites any edit made there. A committed bundle no longer crowds out the module it was produced from. Vendored code with no maintained counterpart stays rankable, and naming a build artifact explicitly still surfaces it.
- Backup directories and tool-left duplicate filenames are deprioritized, so an agent is not routed into a retired copy. A `.bak`, `conflicted copy`, or `quarantine/` snapshot no longer outranks the file still in use.

### Added

- An empty report now explains itself instead of printing "Diagnostics: None found". FixMap distinguishes task text that produced no searchable term from terms that matched no file, and names the terms it searched for.
- Added repository-grounded identifier analysis to reports. Exact, partial, unresolved, and unverified identifiers are distinguished before ranking confidence is assigned.
- Added regressions for paraphrased camelCase identifiers and identifiers beyond the 64 KB text-sampling boundary, preventing grounding from suppressing useful component words or claiming absence from incomplete evidence.
- Expanded the frozen external benchmark from 6 to 15 pinned repositories and added a reproducible scan/runtime/context-size benchmark plus an exact SVG result card.

### Changed

- Improved the freshly measured 15-repository baseline from 40% / 67% / 67% to 60% / 100% / 100% Top-1/3/5. The baseline was run against the same frozen cases rather than read from the previously stale results file.
- Confidence is capped when identifier grounding is incomplete, task text is vague, the repository scan is incomplete, or the ranking is too flat to justify certainty.
- Ranking now recognizes member references, type-focused tasks, HTTP/2-to-`h2` naming, explicit nested paths and repeated literals while filtering unchecked issue-template options.
- The efficiency benchmark labels byte-derived token figures as estimates and the manual-triage comparison as an assumption, not a controlled agent experiment.
- Re-recorded `benchmarks/external/results.json` with all 15 exact Top-5 rankings.

## 0.7.0 - 2026-07-22

### Added

- Added bounded, explainable definition-site ranking for distinctive task identifiers and exact code or literal fragments, including truncated literals from issue excerpts.
- Added focused regressions for exact literal extraction, generic-identifier noise, and definition-site ranking.

### Changed

- Improved the frozen six-repository evaluation from 50% / 83% / 83% top-1/3/5 to 67% / 100% / 100%. The unchanged Zod #5944 case now ranks its fixing `regexes.ts` file first.

## 0.6.2 - 2026-07-22

### Security

- Updated Next.js to 16.2.11 and pinned patched Sharp/libvips and `fast-uri` releases, clearing all high-severity production audit findings.
- Added a production audit gate that fails CI on high or critical advisories. The remaining two moderate findings come from the MCP SDK's unused HTTP static-file adapter; FixMap exposes only the SDK's stdio transport and does not import or run that adapter.

## 0.6.1 - 2026-07-22

### Fixed

- Shortened the MCP Registry description to its 100-character limit so the official registry publication can complete.
- Added a repository CI check and release preflight validation for MCP server metadata, preventing registry-only constraints from failing after npm packages have already published.

## 0.6.0 - 2026-07-22

### Added

- CLI and MCP users can paste a canonical public GitHub issue URL as the issue input. FixMap anonymously fetches its title and body and infers the matching repository when no repository is supplied.
- A `remote-issue-fetched` diagnostic records the exact issue source and whether its body was truncated before ranking.

### Security

- Issue URL inputs accept only credential-free canonical HTTPS URLs on `github.com`; queries, fragments, encoded separators, and mismatched explicit repository URLs are rejected.
- Issue content is fetched only from the fixed `api.github.com` endpoint without redirects or credentials, with a 15-second timeout, a bounded API response, a 20,000-character body cap, stable rate-limit errors, and explicit pull-request rejection.

### Changed

- The README, npm package page, MCP tool description, growth kit, and production quick start now lead with the single-input public issue workflow.

## 0.5.1 - 2026-07-18

### Added

- Root GitHub Action metadata enables the shorter `uses: aryamthecodebreaker/FixMap@v0.5.1` install path and makes the repository eligible for a Marketplace listing.

### Fixed

- File mentions now bridge JavaScript build paths to their TypeScript source equivalents, so a task naming `core/Ky.js` can rank `source/core/Ky.ts` as explicit context.
- Import-graph proximity can no longer boost a neighbor above the higher-scoring seed that supplied the evidence.
- Example/demo files and TypeScript declaration files are deprioritized for runtime implementation tasks, while tasks that explicitly target them keep the normal ranking behavior.
- Evaluation failures now print hit rates as real percentages instead of decimal fractions followed by a percent sign.

### Changed

- The frozen six-repository evaluation now measures 50% top-1, 83% top-3, and 83% top-5, up from 33% / 33% / 67% on v0.5.0. Zod #5944 remains the documented miss.
- Exact per-case external rankings are now checked in, and scheduled/release runs fail if live output drifts from that reviewed artifact.
- Package and MCP descriptions now lead with deterministic local-first analysis and public GitHub URL support.
- Release publishing now gates on the external evaluation and builds the GitHub release body from the matching changelog section.

## 0.5.0 - 2026-07-18

### Added

- One-command public GitHub repository analysis in the CLI and MCP server: pass a canonical `https://github.com/owner/repository` URL as the repository input and FixMap will scan an anonymous depth-one temporary checkout (#54).
- An informational `remote-repo-fetched` diagnostic records the canonical source URL, default branch, and fetched commit so remote reports remain reproducible.

### Security

- Remote inputs accept only credential-free HTTPS URLs on `github.com`. Git credential and askpass helpers, inherited Git configuration and tokens, hooks, submodules, symlinks, and LFS smudging are disabled for the temporary checkout.
- Temporary checkouts are removed on success, clone failure, or analysis failure. Cleanup failure is a hard error rather than a successful report with source left on disk.

### Changed

- Remote URL mode is explicitly issue-only; diff analysis continues to require a local checkout with the requested refs.
- Published package metadata now includes homepage, issue tracker, and discovery keywords.
- Release publishing now validates the selected tag and every version field, verifies npm and MCP Registry artifacts before creating the public GitHub release, and includes the MIT license in both npm packages.
- Public copy describes FixMap output as an explainable report rather than claiming checks were executed as a review receipt.

## 0.4.1 - 2026-07-16

### Added

- Official MCP Registry metadata and OIDC publication, allowing MCP directories to discover `io.github.aryamthecodebreaker/fixmap`.

## 0.4.0 - 2026-07-15

### Added

- Static JavaScript/TypeScript import-graph proximity: files one or two import edges from a high-confidence context file are boosted with inspectable reasons such as `imported by ranked file <path>` (#12).
- Gated-test visibility: changed test files always appear in the test route's related files, and env-gated suites (`describe.skipIf(...)`) emit a `gated-test-skipped` diagnostic naming the enabling environment variable (#33).
- A pnpm + Turborepo workspace example proving nearest-package script routing, guarded by a report-drift smoke check in CI (#14).
- A deterministic scanner performance benchmark with published baselines in `docs/BENCHMARKS.md`; CI asserts scan correctness only, never wall-clock timing (#15).
- A reproducible cross-repository ranking evaluation: six real fixed issues in permissively licensed repositories pinned to exact commits, honest top-1/3/5 hit rates, and a weekly workflow (#13).
- A reproducible animated CLI demo at the top of the README, rendered from live CLI output on the checked-in example (#17), plus a desktop screenshot of the live site (#39).
- Marketplace branding metadata for the GitHub Action (#16).

### Fixed

- Files explicitly named in the task text now rank into context files, including test files, with an `explicitly named in the task` reason; JavaScript/TypeScript reserved words no longer count as content matches (#22).
- Diff risk severity is grounded in the files actually changed: risk areas matched only by ranked context report low severity with explicit wording instead of a false high-severity claim (#35).
- The GitHub Action stays green when comment permissions are read-only, as on forked pull requests: it warns, keeps the report in the step summary and outputs, and only fails on unexpected errors (#16).

### Changed

- README versioned prose is now version-neutral with changelog pointers, and the Action example pins the latest release tag (#34).

## 0.3.1 - 2026-07-13

### Fixed

- A nonexistent `--repo` path now fails with a clear error and nonzero exit instead of an empty success report; the MCP tool returns an error result for the same case (#21).
- Repository scans respect `.gitignore` in git repositories via `git ls-files`, so ignored build output such as `.vercel/` no longer outranks source files; `.vercel` and `.netlify` are also hard-ignored in non-git scans (#23).
- Common stop words ("not", "does") and stem fragments ("doe") no longer count as content matches, deployment-related tasks now rank root configuration files such as `vercel.json` and `package.json`, and lockfiles are excluded from context ranking (#22).
- An unresolvable diff ref with no `--issue` fallback now exits nonzero in the CLI and returns an error from the MCP tool instead of an empty success report (#25).
- Working-tree diff specs such as `--diff HEAD` now include untracked files in `changedFiles`, so brand-new files rank as changed context; commit-to-commit diffs are unchanged (#26).

## 0.3.0 - 2026-07-13

### Added

- MCP server mode: `fixmap mcp` runs a Model Context Protocol server over stdio, exposing the `fixmap_plan` tool to Claude Code, Cursor, Windsurf, and other MCP clients.
- `buildFixMapReport` in `@aryam/fixmap-core`: one call from task input to a complete report, now shared by the CLI, the GitHub Action, and the MCP server.

## 0.2.1 - 2026-07-10

- Publish the CLI and core packages under the verified npm account scope, `@aryam`.
- Correct install commands and package links without changing v0.2 engine behavior.

## 0.2.0 - 2026-07-10

### Added

- File-kind-aware ranking with confidence levels.
- Workspace-aware npm, pnpm, Yarn, and Bun test routing.
- Visible diagnostics for invalid git diffs, invalid package manifests, and scan limits.
- Machine-readable GitHub Action outputs.
- Checked-in ranking evaluation cases and CI gate.
- Interactive product demo and social preview image.
- Scoped npm package manifests for one-command CLI usage.

### Changed

- Reduced documentation and configuration noise for code-focused tasks.
- Limited large repository scans and expanded ignored generated directories.
- Upgraded the web app to stable patched Next.js and React releases.
- Replaced the broken Next.js lint command with ESLint.

## 0.1.0 - 2026-07-09

- First public deterministic CLI and GitHub Action MVP.
