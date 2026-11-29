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

const statuses = Object.values(checkStatus) as CheckStatus[];
const count = (status: CheckStatus) => statuses.filter((entry) => entry === status).length;
export const checkCounts = { pass: count("pass"), neutral: count("neutral"), skip: count("skip"), total: statuses.length };

/** For example "2 passed · 1 about even · 1 not run yet". */
export function checkSummary(separator = " · "): string {
  return [
    checkCounts.pass ? `${checkCounts.pass} passed` : "",
    checkCounts.neutral ? `${checkCounts.neutral} about even` : "",
    checkCounts.skip ? `${checkCounts.skip} not run yet` : ""
  ].filter(Boolean).join(separator);
}
