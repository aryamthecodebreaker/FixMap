# How we test FixMap

FixMap makes claims about real code: which files a fix touches, which repositories depend on each
other, which edits will collide. Unit tests show the code does what we wrote. They don't show that
what we wrote is right on projects we have never seen. So every feature also gets a real-world test,
run the same way each time.

## The process

1. **Write the rules first.** Before any project is collected, a script states exactly how cases
   are chosen (for example: merged Dependabot security fixes from repositories with 50+ stars, one
   per repository) and how a case is scored. The script is committed and public.
2. **Collect and freeze.** The script picks real public projects and pull requests. The list is
   committed before FixMap runs on any of it, and nothing is added or removed afterwards.
3. **Split once.** A fixed hash of each repository's name puts about a quarter of the cases in a
   practice set and the rest in a held-out set. Projects used by any earlier test are excluded.
4. **Practice.** FixMap runs on the practice set as often as needed. Its failures guide fixes, and
   every fix and its reason is written into the test's public record.
5. **Set the bars.** Pass bars (for example "at least 80% of cases pass") are written down and
   committed after practice and before the held-out run.
6. **Run the held-out set once.** The result is published as measured. If it misses a bar, the
   feature stays in preview, we diagnose why, and the next attempt uses a fresh set of projects.
   A held-out set is never re-tuned and re-run.

A feature leaves preview only after passing its held-out test, working the same way in the CLI, the
MCP server and the GitHub Action, and being documented.

## Where the answers come from

Each test compares FixMap with an independent source of truth, never with FixMap itself:

| Feature | Compared with |
| --- | --- |
| Context ranking | the files a real merged fix changed, against plain keyword search |
| Dependency risk | osv-scanner run before and after a real security fix |
| Agent conflicts | Git's own merge of two pull requests that were open at the same time |
| Multiple repositories | the links a package manager records in its lockfile |
| Architecture drift and rules | go list, grimp, dependency-cruiser and import-linter |
| API contract checks | oasdiff and buf |

## What we publish

Every test lives under [`benchmarks/`](../benchmarks/): the rules, the frozen case list, the
practice results, the bars, and the held-out result, including misses. The
[evidence page](https://fixmap.aryam.me/evidence) summarizes them. Recent examples:

- Agent conflicts (0.9.20): on 120 unseen pull-request pairs, FixMap flagged all 33 that Git
  conflicts on; 63.5% of its warnings were real conflicts. Passed.
- Dependency risk (0.9.21): on 70 unseen security fixes, FixMap surfaced the advisory the fix
  resolved and pointed at the changed manifest in 94.3%. Passed.
- Multiple repositories (0.9.21): on 81 unseen monorepos, FixMap found 99.2% of the lockfile's
  links, but only 86.4% of the links it reported were in the lockfile, short of the 90% bar.
  Missed; the feature stays in preview.
- Context ranking (0.9.15): on 105 fresh fixes, FixMap and keyword search were statistically even.

## What these tests don't show

They don't show that a coding agent finishes more tasks, uses fewer tokens, or introduces fewer
regressions with FixMap. That needs a study with real agents on real tasks, planned for after
v0.10.0 ([AGENT_STUDY.md](AGENT_STUDY.md)).
