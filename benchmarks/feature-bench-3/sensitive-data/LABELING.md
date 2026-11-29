# Sensitive-data cases: labeling rubric

Committed before any label is written and before any held-out case is evaluated.

## Why labels

Title matching froze 116 cases, but some are not about sensitive data at all ("leaking future
tokens" in a model, cancellation tokens, a UI scrollbar fix). A crude keyword baseline scores on
those by accident. A rule over each fix's diff was tried and rejected: it missed clear leak fixes
whose removed log line never names the secret, and kept lookalikes. So each case is labeled by
reading it.

## Who labels, and what they see

A separate agent labels all 116 cases from the pull request's title, description and diff only
(GitHub API). It never sees FixMap's output, the baseline's output, or any `results-*.json` file.
Its labels go to `labels.json` in one commit; no label is changed after that commit.

## Rubric

**genuine**: the fix stops (or tests that it stops) secret or personal data from reaching one of the
sinks FixMap reports, in the code that ran before the fix:
- logging, console, debug or audit output, error messages written to logs, trace/telemetry
  attributes;
- an outbound network call that sends it somewhere it should not go;
- a storage write (file, database, local storage) that keeps it in clear text;
- an analytics or tracking event.
Secret or personal data means passwords, API keys, tokens and other credentials, private keys,
session cookies, and personal data such as email, phone, government IDs, payment cards.

**not genuine**: everything else, including
- masking a value in a user interface or an interactive prompt, with no sink above;
- the word "token" or "secret" used for something that is not a credential (model tokens,
  cancellation tokens, a "secrets" product page);
- refactors, features, UI fixes, or tests unrelated to keeping data out of a sink.

**unclear**: the PR does not show enough to decide. Unclear cases count against no bar.

Each label records one sentence of evidence quoted or paraphrased from the PR.

## How labels are used

The bars in `PREREGISTRATION.md` are judged on `genuine` cases only. The development runs already
recorded are re-scored on genuine development cases, and the held-out run, when it is made, is
scored on genuine held-out cases.
