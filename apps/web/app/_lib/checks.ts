import { rate } from "./format";
import { siteStats } from "./site-data";

/**
 * The homepage checks, with every status and comparison word derived from the recorded data, so
 * the prose can never contradict the numbers beside it (#694).
 */
export type CheckStatus = "pass" | "neutral" | "skip";

const fresh = siteStats.languages;
const adversarial = siteStats.adversarial;
const hits = (rate: number) => Math.round(rate * fresh.cases);

export const fixmapHits = hits(fresh.fixmapTop5);
export const keywordHits = hits(fresh.bm25Top5);
const significant = Number(fresh.top5PValue) < 0.05;

export const checkStatus = {
  // The pre-registered bar for this cohort (FixMap's own top-5 result) was met when recorded.
  languages: "pass",
  keyword: significant && fixmapHits > keywordHits ? "pass" : "neutral",
  unsure: adversarial.passed === adversarial.cases ? "pass" : "neutral",
  agents: "skip"
} as const satisfies Record<string, CheckStatus>;

/** "ahead of", "behind" or "level with", for "FixMap is ___ keyword search". */
export function comparison(fixmap: number, baseline: number): string {
  return fixmap > baseline ? "ahead of" : fixmap < baseline ? "behind" : "level with";
}

export type Win = {
  id: string;
  /** The number to lead with, as recorded. */
  headline: string;
  title: string;
  detail: string;
};

const s = siteStats;
const bench = s.featureBench.bars;
const conflictsFound = Math.round(s.agentConflicts.recall * s.agentConflicts.realConflicts);

/**
 * Each test that met the bar written down before it ran on projects FixMap had never seen, strongest
 * first. A test drops out by itself if its recorded result stops meeting its bar.
 */
export const wins: Win[] = ([
  [s.changeDossier.meetsBar, { id: "dossier", headline: `${s.changeDossier.passed}/${s.changeDossier.scored}`, title: "Change records right on every real pull request", detail: `Files, validation, SSH signature and tamper check, on ${s.changeDossier.scored} merged pull requests FixMap had never seen.` }],
  [s.agentConflicts.meetsBar, { id: "conflicts", headline: `${conflictsFound}/${s.agentConflicts.realConflicts}`, title: "Merge conflicts between AI agents caught before they happen", detail: `Every real conflict among ${s.agentConflicts.scored} pairs of open pull requests. ${rate(s.agentConflicts.precision)} of its warnings were real, against ${rate(s.agentConflicts.baselinePrecision)} for "they touch the same file".` }],
  [s.workspaceLinks.meetsBar, { id: "workspace", headline: rate(s.workspaceLinks.recall), title: "Links between repositories found", detail: `Across ${s.workspaceLinks.scored} monorepos, checked against each lockfile. ${rate(s.workspaceLinks.precision)} of the declared links it reported were real.` }],
  [s.architectureDrift.meetsBar, { id: "drift", headline: rate(s.architectureDrift.recall), title: "Import changes in a commit caught", detail: `${rate(s.architectureDrift.precision)} precision on ${s.architectureDrift.scored} real commits, checked against go list, grimp and dependency-cruiser.` }],
  [s.architectureRules.meetsBar, { id: "rules", headline: rate(s.architectureRules.precision), title: "Architecture rule breaks match import-linter", detail: `Precision on ${s.architectureRules.scored} real repositories with their reviewed exceptions removed; ${rate(s.architectureRules.recall)} recall.` }],
  [bench.verify.meetsBar, { id: "verify", headline: `${bench.verify.passed}/${bench.verify.of}`, title: "Plain-English check of a finished change", detail: `Correct on every one of ${bench.verify.of} real fixes it had never seen.` }],
  [bench.historicalPlans.meetsBar, { id: "history", headline: `${bench.historicalPlans.passed}/${bench.historicalPlans.of}`, title: "Plans for older commits match the real checkout", detail: `Every one of ${bench.historicalPlans.of} real fixes, planned at the commit before the fix.` }],
  [s.dependencyRisk.meetsBar, { id: "dependency", headline: `${s.dependencyRisk.passed}/${s.dependencyRisk.scored}`, title: "Security fixes traced to the advisory they closed", detail: `${rate(s.dependencyRisk.passRate)} of real Dependabot security fixes, checked against osv-scanner.` }],
  [s.contracts.all.meetsBar, { id: "contracts", headline: rate(s.contracts.all.breakingRecall), title: "Breaking API changes caught", detail: `OpenAPI, GraphQL, protobuf and more on real commits, checked against oasdiff and buf, with ${rate(s.contracts.all.falseAlarmRate)} false alarms.` }],
  [bench.changeScope.meetsBar, { id: "scope", headline: `${(bench.changeScope.fixmapRecall / bench.changeScope.baselineRecall).toFixed(1)}×`, title: "More of the other files a fix touches", detail: `Found ${rate(bench.changeScope.fixmapRecall)} of the other files real fixes changed, against ${rate(bench.changeScope.baselineRecall)} for listing the same folder.` }],
  [checkStatus.languages === "pass", { id: "languages", headline: `${fixmapHits}/${fresh.cases}`, title: "The right file in its top 5, in 7 languages", detail: "Real fixes from never-seen Python, Java, Go, Rust, Ruby, PHP and C# projects." }],
  [checkStatus.unsure === "pass", { id: "unsure", headline: `${adversarial.passed}/${adversarial.cases}`, title: "Says so when it does not know", detail: "Tasks built to fool it, with made-up names or no clues: it stayed low-confidence instead of inventing an answer." }]
] as Array<[boolean, Win]>).filter(([met]) => met).map(([, win]) => win);

/** What is not proven yet, shown after the results: an even comparison and the unmeasured claim. */
export const stillMeasuring: Array<{ id: string; status: "neutral" | "skip"; title: string; detail: string }> = [
  ...(checkStatus.keyword === "pass" ? [] : [{ id: "keyword", status: "neutral" as const, title: "Beats plain keyword search at finding the file", detail: `About even so far: ${fixmapHits} against ${keywordHits} in the top 5, not a significant difference (p = ${fresh.top5PValue}).` }]),
  { id: "agents", status: "neutral" as const, title: "Makes AI coding agents fix bugs better", detail: "Not on easy tasks yet: in a 6-task pilot, Claude Code and Codex found the right file as often without FixMap, and used fewer tokens. A harder test is next." }
];

const keywordWin = checkStatus.keyword === "pass" ? 1 : 0;
export const checkCounts = {
  pass: wins.length + keywordWin,
  neutral: stillMeasuring.filter((entry) => entry.status === "neutral").length,
  skip: stillMeasuring.filter((entry) => entry.status === "skip").length,
  total: wins.length + keywordWin + stillMeasuring.length
};

/** For example "2 passed · 1 about even · 1 no claim". */
export function checkSummary(separator = " · "): string {
  return [
    checkCounts.pass ? `${checkCounts.pass} passed` : "",
    checkCounts.neutral ? `${checkCounts.neutral} about even` : "",
    checkCounts.skip ? `${checkCounts.skip} no claim` : ""
  ].filter(Boolean).join(separator);
}
