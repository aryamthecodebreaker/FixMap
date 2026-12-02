# Feature bench 9, multiple repositories, set 2: results

Run on Linux in GitHub Actions on 2 Dec 2026 with FixMap 0.9.23 plus the bench tooling on
`feat/v0.9.24` (commit `aec083b`), against the bars in `PREREGISTRATION.md`, committed with
`cases.json` before either run. No FixMap change was made between the development run and the
held-out run.

## Held out (run once): passed

| Bar | Needed | Measured |
| --- | --- | --- |
| Repositories scored | at least 72 of 89 | 87 |
| Recall over all lockfile links | 0.97 | 0.995 (2,153 of 2,164) |
| Precision over declared links | 0.90 | 0.940 (137 extra) |

70 of 87 repositories (80.5%) matched the lockfile exactly. 291 import-only links were reported
separately and not scored. Two repositories were unavailable: their lockfiles list workspace
packages whose folders do not exist at the pinned commit, and `fixmap workspace` refuses a
configured path that does not exist.

Most extra links come from one repository (`mui/material-ui`, 67): its docs package declares
internal packages that the lockfile does not record as links. Other extra links seen while reading
the development run were declared too, as peer dependencies (which pnpm lockfiles leave out) or
in template manifests inside a package folder.

## Development (22 repositories)

21 scored, precision 0.954, recall 0.990, 15 exact. It met every bar, so no fix was made before
the held-out run.

Files: `results-development.json`, `results-held-out.json`.
