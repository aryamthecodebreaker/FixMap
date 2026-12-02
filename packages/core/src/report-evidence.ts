import { collectEvidence, type CollectedEvidenceItem, type EvidenceProvider, type EvidenceProviderDiagnostic } from "./evidence.js";
import type { FixMapReport, RepoMap } from "./types.js";

/** Evidence from explicitly supplied providers, limited to the files this report is about. */
export type ReportEvidence = {
  evidenceVersion: 1;
  collectedAt: string;
  sources: Array<{ provider: string; version: string; documentSha256?: string }>;
  items: CollectedEvidenceItem[];
  /** Collected items not attached because none of their subjects is a file in this report. */
  omittedItems: number;
  diagnostics: EvidenceProviderDiagnostic[];
};

export type ReportEvidenceSource = {
  provider: EvidenceProvider;
  /** SHA-256 of the exact bundle bytes, when the provider came from a serialized bundle. */
  documentSha256?: string;
};

export const MAX_REPORT_EVIDENCE_ITEMS = 50;

/**
 * Collects evidence with no network or code-execution grants and keeps the items whose
 * file or symbol subjects are among the report's ranked, impact, or changed paths. The
 * rest are counted, not silently dropped.
 */
export async function attachReportEvidence(
  report: FixMapReport,
  repo: RepoMap,
  sources: readonly ReportEvidenceSource[],
  context: { issueText: string; now?: string }
): Promise<ReportEvidence> {
  const collected = await collectEvidence(
    sources.map((source) => source.provider),
    { repo, issueText: context.issueText, diffText: repo.diffText ?? "" },
    { allowNetwork: false, allowCodeExecution: false, ...(context.now ? { now: context.now } : {}) }
  );
  const paths = reportPaths(report);
  const relevant = collected.items.filter((item) => item.subjects.some((subject) =>
    (subject.kind === "file" || subject.kind === "symbol" || subject.kind === "contract") &&
    "path" in subject && typeof subject.path === "string" && paths.has(subject.path)
  ));
  const items = prioritizeEvidence(relevant, new Set(report.changedFiles)).slice(0, MAX_REPORT_EVIDENCE_ITEMS);
  return {
    evidenceVersion: 1,
    collectedAt: collected.collectedAt,
    sources: sources.map((source) => ({
      provider: source.provider.id,
      version: source.provider.version,
      ...(source.documentSha256 ? { documentSha256: source.documentSha256 } : {})
    })),
    items,
    omittedItems: collected.items.length - items.length,
    diagnostics: collected.diagnostics
  };
}

const CONFIDENCE_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

const subjectPath = (item: CollectedEvidenceItem): string => {
  for (const subject of item.subjects) if ("path" in subject && typeof subject.path === "string") return subject.path;
  return "";
};

/**
 * The order evidence is attached in when a report can hold only some of it: items on changed files
 * first, then by confidence, and one item of each kind (rule) per file before any repeat, so 600
 * findings from one noisy rule cannot crowd out the one finding a change actually concerns. Ties
 * keep the provider's order. Nothing is dropped here; the caller caps and counts the rest.
 */
export function prioritizeEvidence(items: readonly CollectedEvidenceItem[], changed: ReadonlySet<string>): CollectedEvidenceItem[] {
  const ordered = items.map((item, index) => ({ item, index })).sort((a, b) =>
    Number(!changed.has(subjectPath(a.item))) - Number(!changed.has(subjectPath(b.item))) ||
    (CONFIDENCE_RANK[a.item.confidence] ?? 3) - (CONFIDENCE_RANK[b.item.confidence] ?? 3) ||
    a.index - b.index);
  const seen = new Set<string>();
  const firsts: CollectedEvidenceItem[] = [];
  const repeats: CollectedEvidenceItem[] = [];
  for (const { item } of ordered) {
    const rule = typeof item.metadata?.ruleId === "string" ? item.metadata.ruleId : item.kind;
    const key = `${rule}\u0000${subjectPath(item)}`;
    (seen.has(key) ? repeats : firsts).push(item);
    seen.add(key);
  }
  return [...firsts, ...repeats];
}

/** The paths a report is about: ranked context files, impact files, and changed files. */
export function reportPaths(report: Pick<FixMapReport, "contextFiles" | "impact" | "changedFiles">): Set<string> {
  return new Set<string>([
    ...report.contextFiles.map((file) => file.path),
    ...(report.impact?.files ?? []).map((file) => file.path),
    ...report.changedFiles
  ]);
}
