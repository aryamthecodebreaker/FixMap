# Sensitive-data flows in two tiers: design

Status: design, not built. Follows feature bench 3 (`benchmarks/feature-bench-3/sensitive-data`).

## What was measured

On 39 judged, hand-labeled held-out cases (real fixes that stopped logging or leaking secrets):

| Detector | Fixed file flagged | Median share of the repository flagged |
| --- | --- | --- |
| Keyword baseline (secret word + the word `log`) | 31 (79%) | 5.2% |
| FixMap 0.9.17 argument-level rules | 16 (41%) | 1.6% |

The argument-level rules are precise (a third of the baseline's noise) but miss half of the fresh
leaks; the baseline reaches far more of them. Neither alone is what a reviewer needs.

## Design

Report each flow with a tier instead of dropping the weaker ones:

- **likely**: the secret visibly reaches a sink call: a sensitive identifier, a formatted secret
  literal, a whole credential-carrying object, or a name assigned from one, in a log, network,
  storage or analytics call's arguments; or pushed into a named logging wrapper; or pulled across an
  import under the same name. (The 0.9.17 rules.)
- **possible**: the file holds secret vocabulary and a sink call, with no visible movement. (The
  reach of the baseline, using FixMap's own vocabulary and sink patterns.)

Plan and Verify list `likely` flows first and say how many `possible` ones there are; JSON keeps
both with the tier. Nothing is hidden, and the strong evidence is not diluted by the weak.

## How it should be judged (to pre-register before any run)

A new labeled fresh set (the 116 bench 3 cases are all development cases now), labeled blind under
`LABELING.md`. Proposed bars, each judged alone:

1. **Reach**: fixed files flagged at either tier at least as often as the keyword baseline.
2. **Precision of `likely`**: on cases where a `likely` flow points at a fixed file, that file is a
   genuine leak site in at least 70% of them (labels decide).
3. **Noise of `likely`**: median share of the repository flagged `likely` at most half the
   baseline's share.

Bar 1 keeps the reach the users need; bars 2 and 3 make the precise tier worth reading first.
