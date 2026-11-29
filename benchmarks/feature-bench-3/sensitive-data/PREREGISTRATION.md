# Feature bench 3, sensitive data: pre-registration

Judges **sensitive-data flow** evidence: at the commit just before a real fix that stopped
logging, leaking or exposing a secret or personal data, does FixMap's evidence point at a file the
fix changed, without flagging most of the repository?

## Cases

`cases.json` is frozen by `scripts/build-sensitive-cases.mjs`, whose header states every rule:
merged public pull requests found by title-only searches, titles that name both an action (log,
print, leak, expose, redact, mask, sanitize, scrub) and a kind of data (password, token, secret,
credential, API key, email, PII, SSN, card number), repositories with at least 200 stars that are
not forks or archived, at most two per repository, 1-5 changed source files and at most 400 changed
lines, at most 120 cases.

The split works as in the contracts bench: a repository whose `sha256(owner/name)` first byte mod 4
is 0 is a **development** repository (any number of runs, may inform the bars); every other case is
**held out** and run once after the bars are committed. A case is `unavailable` when its repository
cannot be fetched or none of its changed files is a code file FixMap reads; unavailable cases count
against no bar.

The frozen list holds 116 cases from 103 repositories: 41 development and 75 held out. Title
matching is mechanical, so a few cases are not about leaking data at all (for example "logging
in" meaning signing in). They stay in the list unedited; such noise can only count against FixMap.

## Measures

- **Hit**: a file the fix changed is an endpoint of any source-to-sink relationship FixMap reports
  at the parent commit.
- **Share**: flagged files divided by code files at the parent commit (how much of the repository
  FixMap points at). Reported as the median over cases.
- **Baseline**: every code file whose text mentions a credential, token or personal-data word and
  also the word `log`, with the same hit and share measures.

## Development runs (2026-11-29)

39 of 41 development cases available each time.

| Run | Detector | Fixed file flagged | Median share of repository flagged |
| --- | --- | --- | --- |
| 1 (`results-development-1.json`) | 0.9.16 rules | 20 (51%) | 7.2% |
| 2 (`results-development-2.json`) | log calls in every supported language, secret names inside identifiers | 23 (59%) | 18.1% |
| 3 (`results-development-3.json`) | as 2, without bare `print(` and `fmt.Print` | 23 (59%) | 15.3% |
| Baseline | secret word + the word `log` | 24 (62%) | 5.6% |

Every run is behind the baseline on both measures. Most of the remaining share comes from
import-crossing relationships (a file that names a secret linked to any imported file that logs),
which a lexical detector cannot narrow. Tuning stopped after run 3.

## Bars

Committed before any held-out case is evaluated:

1. FixMap's hit rate is at least the baseline's.
2. FixMap's median share is at most the baseline's.

Both met: sensitive-data flow may leave preview. Otherwise it keeps the preview label.

**The held-out run is deliberately not made yet.** The development runs show the lexical detector
misses both bars, so running the 75 held-out cases now would spend them to confirm a known result.
They stay frozen and unevaluated for a structural detector (values followed from where they are
defined into log calls), which is the remaining work for this feature.

## How it runs

Push `eval/sensitive-development` (any number of times) or `eval/sensitive-held-out` (once). The
workflow runs `node scripts/evaluate-sensitive.mjs --split <split>` and uploads
`results-<split>.json`. GitHub data is used for evaluation only; FixMap itself gains no network,
API or account behavior.
