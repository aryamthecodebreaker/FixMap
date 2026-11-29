import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { rankContextFiles, scanRepo, scanRepoAtRef } from "../packages/core/dist/index.js";
import { wilsonInterval } from "./lib/wilson.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const cases = JSON.parse(await readFile(join(repoRoot, "benchmarks", "cases.json"), "utf8"));
// Reject the empty array before computing rates: 0 / 0 is NaN, and every
// threshold comparison with NaN is false, which would turn the gate into a pass.
if (!Array.isArray(cases) || cases.length === 0) {
  throw new Error(
    `benchmarks/cases.json must contain at least one case; found ${Array.isArray(cases) ? 0 : typeof cases}.`
  );
}
// The 23 FixMap issue cases were all filed on 2026-08-06 against this main commit. Ranking them
// against today's checkout made the gate move with every edit to FixMap's own text (0.9.16: top-1
// 0.391 -> 0.304 with the ranker unchanged), so they are scored at the code their reporters saw.
// The eight legacy cases have no issue date and stay on the current checkout. CI clones full
// history (fetch-depth: 0), so the commit is available.
const ISSUE_SNAPSHOT = "8ecf5f1f31ecb7ab7fce231d8fdb5993b5814ff5";
// Do not let the ranker read its answer sheet. Every task is stored verbatim in
// this file, so including it would reward benchmark leakage rather than ranking.
const withoutAnswers = (repo) => ({ ...repo, files: repo.files.filter((file) => file.path !== "benchmarks/cases.json") });
const currentRepo = withoutAnswers(await scanRepo({ repoRoot }));
const issueRepo = withoutAnswers((await scanRepoAtRef({ repoRoot, ref: ISSUE_SNAPSHOT })).repo);
const results = cases.map((benchmark) => {
  const ranked = rankContextFiles(benchmark.issue ? issueRepo : currentRepo, { issueText: benchmark.task }, 5);
  const paths = ranked.map((file) => file.path);
  return {
    issue: benchmark.issue ?? null,
    task: benchmark.task,
    expected: benchmark.expected,
    top5Paths: paths,
    top1Hit: benchmark.expected.includes(paths[0]),
    top3Hit: benchmark.expected.some((expected) => paths.slice(0, 3).includes(expected)),
    top5Hit: benchmark.expected.some((expected) => paths.includes(expected))
  };
});

function scoreCohort(cohort, floors) {
  if (cohort.length === 0) {
    throw new Error("Every evaluation cohort must contain at least one case.");
  }
  const score = (key) => {
    const hits = cohort.filter((result) => result[key]).length;
    return {
      hits,
      of: cohort.length,
      rate: Number((hits / cohort.length).toFixed(3)),
      interval95: wilsonInterval(hits, cohort.length)
    };
  };
  return {
    cases: cohort.length,
    top1: score("top1Hit"),
    top3: score("top3Hit"),
    top5: score("top5Hit"),
    floors
  };
}

const legacyFloors = { top1: 0.625, top3: 0.875, top5: 0.875 };
// These 23 title-only, path-unmentioned cases are a distinct single-repository
// regression cohort. Their v0.8.7 measurement was much harder than the original
// eight cases, so report and gate them separately instead of pooling the rates.
// Re-measured at ISSUE_SNAPSHOT in 0.9.16: the released 0.9.15 ranker and 0.9.16 score the same
// 9/23, 17/23, 20/23, case for case. The floors are those counts, so losing any case fails.
// (The earlier floors, 0.34/0.75/0.86, were set against the moving checkout.)
const fixMapIssueFloors = { top1: 0.39, top3: 0.739, top5: 0.869 };
const baseline = scoreCohort(results.filter((result) => result.issue === null), legacyFloors);
const fixMapIssues = scoreCohort(results.filter((result) => result.issue !== null), fixMapIssueFloors);
const summary = {
  cases: results.length,
  cohorts: { baseline, fixMapIssues },
  results
};

process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
const failedCohorts = Object.entries(summary.cohorts).filter(([, cohort]) =>
  cohort.top1.hits / cohort.top1.of < cohort.floors.top1 ||
  cohort.top3.hits / cohort.top3.of < cohort.floors.top3 ||
  cohort.top5.hits / cohort.top5.of < cohort.floors.top5
);
if (failedCohorts.length > 0) {
  process.stderr.write(
    `FixMap evaluation failed: ${failedCohorts.map(([name, cohort]) =>
      `${name} top-1=${cohort.top1.rate}, top-3=${cohort.top3.rate}, top-5=${cohort.top5.rate}`
    ).join("; ")}.\n`
  );
  process.exit(1);
}
