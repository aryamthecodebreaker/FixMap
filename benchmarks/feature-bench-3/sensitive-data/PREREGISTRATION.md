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

## Bars

_To be set from the development run and committed before the held-out run. Until then this
section is empty, and no held-out case has been evaluated._

## How it runs

Push `eval/sensitive-development` (any number of times) or `eval/sensitive-held-out` (once). The
workflow runs `node scripts/evaluate-sensitive.mjs --split <split>` and uploads
`results-<split>.json`. GitHub data is used for evaluation only; FixMap itself gains no network,
API or account behavior.
