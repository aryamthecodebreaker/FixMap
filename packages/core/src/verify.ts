// The second half of the job. `plan` answers "where should I start"; `verify` answers
// "did I finish safely" by comparing the plan against the diff that followed it.
//
// Every check compares two things FixMap already has — a recorded report and a real git
// diff — so nothing here executes repository code, installs anything, or calls a model.
// Findings are evidence about the gap between plan and change, not a correctness verdict:
// a plan can be wrong, a change can be right, and only a human or agent reading both can
// say which. The output says what differs and leaves that judgement alone.

import { isBackupPath, isGeneratedPath, moduleStem } from "./paths.js";
import { buildImpactMap } from "./impact.js";
import { buildRiskNotes, pathsForRiskArea } from "./report.js";
import type { FixMapReport, ImpactMap, RepoMap, VerifyFinding, VerifyNarrativeStatement, VerifyResult } from "./types.js";
import { markdownCode } from "./markdown.js";
import { architecturePolicyFromRepo, evaluateArchitecturePolicy } from "./architecture.js";
import type { ArchitecturePolicyFinding, ArchitecturePolicyResult } from "./architecture.js";
import { reportPaths } from "./report-evidence.js";
import { buildReportSensitiveData, renderSensitiveDataMarkdown, sensitiveDataVerifyFinding } from "./report-sensitive-data.js";
import { buildWorkspaceVerifyNarrative, type WorkspaceMap } from "./workspace.js";
import type { ContractComparison } from "./contracts.js";

export function verifyPlan(
  report: FixMapReport,
  repo: RepoMap,
  options: {
    /** Attach lexical sensitive-data flows and add an advisory finding for flows the diff introduced. */
    sensitiveData?: boolean;
    /** Add cross-repository narration when this checkout is `repository` in a loaded workspace map. */
    workspace?: { map: WorkspaceMap; repository: string };
    /** Contract changes between the diff's two states, checked against policy contract rules. */
    contractComparison?: ContractComparison;
    /** Why a needed contract comparison could not be built; surfaced as a warning instead of silently passing. */
    contractBaselineError?: string;
  } = {}
): VerifyResult {
  const changed = repo.changedFiles;
  const findings: VerifyFinding[] = [];
  const fileByPath = new Map(repo.files.map((file) => [file.path, file]));
  const plannedPaths = report.contextFiles.map((file) => file.path);

  const missingPlanned = plannedPaths.filter((path) => !fileByPath.has(path));
  const changedMissingPlanned = missingPlanned.filter((path) => changed.includes(path));
  const unexplainedMissingPlanned = missingPlanned.filter((path) => !changed.includes(path));

  if (plannedPaths.length > 0 && unexplainedMissingPlanned.length === plannedPaths.length) {
    const mismatch: VerifyFinding = {
      code: "plan-repository-mismatch",
      severity: "error",
      paths: plannedPaths.slice(0, 8),
      message:
        `Verification was not attempted: none of the ${plannedPaths.length} planned files exist in ${repo.root}. ` +
        "This plan appears to be for a different repository or revision; check --repo or regenerate the plan against this checkout."
    };
    return {
      summary: `None of the ${plannedPaths.length} planned files exist in ${repo.root}; the plan and repository do not match.`,
      changedFiles: changed,
      findings: [mismatch],
      diagnostics: repo.diagnostics
    };
  }

  if (unexplainedMissingPlanned.length > 0) {
    findings.push({
      code: "plan-partially-stale",
      severity: "warning",
      paths: unexplainedMissingPlanned.slice(0, 8),
      message:
        `${unexplainedMissingPlanned.length} of ${plannedPaths.length} planned paths no longer exist and are not explained by this diff. ` +
        "The plan may predate a rebase or rename; regenerate it before relying on the missing entries."
    });
  }
  if (changedMissingPlanned.length > 0) {
    findings.push({
      code: "planned-file-deleted",
      severity: "info",
      paths: changedMissingPlanned.slice(0, 8),
      message:
        `${changedMissingPlanned.length === 1 ? "A planned file was" : `${changedMissingPlanned.length} planned files were`} removed by this diff. ` +
        "The deletion accounts for the missing path, so verification continued."
    });
  }

  if (changed.length === 0) {
    return {
      summary: "No changes to verify: the diff resolved to zero files.",
      changedFiles: [],
      findings,
      diagnostics: repo.diagnostics
    };
  }

  const planned = new Set(plannedPaths);
  const isTest = (path: string) => fileByPath.get(path)?.isTest === true;

  // 1. Edits somewhere the next build discards. This is the only finding that is
  //    wrong regardless of what the task was.
  const maintainedStems = new Set(
    repo.files
      .filter((file) => file.isSource && !isGeneratedPath(file.path) && !isBackupPath(file.path))
      .map((file) => moduleStem(file.path))
  );
  const tracked = new Set(repo.trackedFiles ?? []);
  const discardedEdits = changed.filter((path) =>
    isBackupPath(path) ||
    (isGeneratedPath(path) && maintainedStems.has(moduleStem(path)) && !tracked.has(path))
  );
  if (discardedEdits.length > 0) {
    findings.push({
      code: "edit-in-generated-location",
      severity: "error",
      paths: discardedEdits,
      message:
        `${discardedEdits.length === 1 ? "A file was" : `${discardedEdits.length} files were`} edited in a generated or retired location. ` +
        "A build regenerates these, so the change will be lost. Edit the source they are produced from."
    });
  }

  const trackedGeneratedEdits = changed.filter((path) =>
    isGeneratedPath(path) && maintainedStems.has(moduleStem(path)) && tracked.has(path)
  );
  if (trackedGeneratedEdits.length > 0) {
    findings.push({
      code: "tracked-generated-edit",
      severity: "warning",
      paths: trackedGeneratedEdits,
      message:
        `${trackedGeneratedEdits.length === 1 ? "A committed generated artifact was" : `${trackedGeneratedEdits.length} committed generated artifacts were`} edited. ` +
        "Confirm the maintained source changed too and the artifact was rebuilt; tracked release artifacts are not treated as discarded edits."
    });
  }

  // 2. Files the change needed that the map never offered. This is the honest measure
  //    of whether the plan was complete, and it is the finding worth acting on.
  const unmapped = changed.filter((path) =>
    !planned.has(path) &&
    !isTest(path) &&
    !discardedEdits.includes(path) &&
    !trackedGeneratedEdits.includes(path) &&
    fileByPath.get(path)?.isSource === true
  );
  if (unmapped.length > 0) {
    findings.push({
      code: "unmapped-change",
      severity: "warning",
      paths: unmapped,
      message:
        `${unmapped.length === 1 ? "One file" : `${unmapped.length} files`} changed that the plan did not rank. ` +
        `Either the task grew beyond the original description, or the ranking missed ${unmapped.length === 1 ? "it" : "them"}; worth checking which.`
    });
  }

  const unscanned = changed.filter((path) => !fileByPath.has(path) && !planned.has(path));
  if (unscanned.length > 0) {
    findings.push({
      code: "unscanned-change",
      severity: "warning",
      paths: unscanned,
      message:
        `${unscanned.length === 1 ? "One changed path was" : `${unscanned.length} changed paths were`} outside the scanned file set. ` +
        "FixMap cannot judge whether the plan covered these changes; inspect scan-limit, sparse-checkout, binary, deletion, and exclusion diagnostics."
    });
  }

  // 3. The plan's best guess going untouched is worth surfacing, not condemning. It
  //    happens legitimately when a file is read for context and needs no edit.
  const leading = report.contextFiles[0];
  if (leading && !changed.includes(leading.path)) {
    findings.push({
      code: "leading-file-untouched",
      severity: leading.confidence === "high" ? "warning" : "info",
      paths: [leading.path],
      message:
        `The highest-ranked file was not changed (${leading.confidence} confidence). ` +
        "That is expected if it was only read for context, and worth a second look if it was not opened at all."
    });
  }

  // 4. Source moved without any test moving. Test routes name what would exercise it.
  const changedSource = changed.filter((path) =>
    !isTest(path) &&
    !trackedGeneratedEdits.includes(path) &&
    !discardedEdits.includes(path) &&
    fileByPath.get(path)?.kind === "code"
  );
  const changedTests = changed.filter(isTest);
  if (changedSource.length > 0 && changedTests.length === 0) {
    const suggested = [...new Set(report.testRoutes.flatMap((route) => route.relatedFiles))].filter(isTest);
    // Findings are consumed as anchored records. When a route has only a command (or its
    // relatedFiles are implementation context), anchor the warning to the changed source
    // instead of emitting the unusable `paths: []` shape.
    const anchors = suggested.length > 0 ? suggested : changedSource;
    findings.push({
      code: "no-test-changed",
      severity: "warning",
      paths: anchors,
      message:
        suggested.length > 0
          ? `Code changed but no test did. The plan routed ${suggested.length === 1 ? "this test" : "these tests"} as most related.`
          : report.testRoutes.length > 0
            ? `Code changed but no test did. Run the routed ${report.testRoutes.length === 1 ? "command" : "commands"}: ${report.testRoutes.map((route) => route.command).join(", ")}.`
            : "Code changed but no test did, and the plan found no related test to point at."
    });
  }

  // 5. Recompute relationships from what actually changed. This is deliberately an
  // informational inspection prompt, not a claim that every dependent must be edited.
  const impact = buildImpactMap(repo, changed, report.testRoutes);
  const highImpactOutsidePlan = impact.files.filter((entry) =>
    entry.confidence === "high" && !planned.has(entry.path) && !changed.includes(entry.path) && !isTest(entry.path)
  );
  if (highImpactOutsidePlan.length > 0) {
    findings.push({
      code: "impact-file-unreviewed",
      severity: "info",
      paths: highImpactOutsidePlan.slice(0, 8).map((entry) => entry.path),
      message:
        `${highImpactOutsidePlan.length === 1 ? "One high-evidence impact file is" : `${highImpactOutsidePlan.length} high-evidence impact files are`} ` +
        "outside both the original plan and this diff. They are not required edits, but inspect the recorded import/history evidence before finishing."
    });
  }

  // 6. Risk the plan never mentioned, because the change reached further than the map did.
  const plannedAreas = new Set(report.risks.map((risk) => risk.area));
  const newRisks = buildRiskNotes(changed, changed).filter((risk) => !plannedAreas.has(risk.area));
  for (const risk of newRisks) {
    findings.push({
      code: "new-risk-area",
      severity: "warning",
      paths: pathsForRiskArea(risk.area, changed),
      message: `The change touches ${risk.area}, which the original plan did not flag: ${risk.reason}.`
    });
  }

  let policy: ArchitecturePolicyResult | undefined;
  try {
    const architecturePolicy = architecturePolicyFromRepo(repo);
    if (architecturePolicy) {
      policy = evaluateArchitecturePolicy(architecturePolicy, {
        repo,
        focusPaths: changed,
        ...(options.contractComparison ? { contractComparison: options.contractComparison } : {})
      });
      findings.push(...policy.findings.map(policyVerifyFinding));
    }
  } catch (error) {
    findings.push({
      code: "architecture-policy-invalid",
      severity: "error",
      paths: [".fixmap/policy.json"],
      message: `.fixmap/policy.json was not applied: ${error instanceof Error ? error.message : String(error)}`
    });
  }

  if (options.contractBaselineError) findings.push({
    code: "contract-baseline-unavailable",
    severity: "warning",
    paths: [".fixmap/policy.json"],
    message: `Policy contract rules were not checked: ${options.contractBaselineError}`
  });

  // 7. Opt-in and advisory: possible sensitive-data flows the diff added. Lexical evidence only.
  const sensitiveData = options.sensitiveData
    ? buildReportSensitiveData(
      repo,
      new Set([...reportPaths(report), ...changed, ...impact.files.map((file) => file.path)]),
      { compareWithDiff: true }
    )
    : undefined;
  const sensitiveFinding = sensitiveData ? sensitiveDataVerifyFinding(sensitiveData) : undefined;
  if (sensitiveFinding) findings.push(sensitiveFinding);

  return {
    summary: buildVerifySummary(changed.length, findings),
    changedFiles: changed,
    findings,
    diagnostics: repo.diagnostics,
    impact,
    narrative: buildVerifyNarrative(report, changed, changedSource, changedTests, impact, newRisks, policy,
      options.workspace ? buildWorkspaceVerifyNarrative(options.workspace.map, options.workspace.repository, changed) : [], unmapped),
    ...(sensitiveData ? { sensitiveData } : {})
  };
}

function policyVerifyFinding(finding: ArchitecturePolicyFinding): VerifyFinding {
  return {
    code: finding.code === "boundary-violation"
      ? "architecture-boundary-violation"
      : finding.code === "required-test-missing"
        ? "architecture-required-test"
        : finding.code === "review-required"
          ? "architecture-review-required"
          : finding.code === "breaking-contract-allowed"
            ? "architecture-breaking-contract-allowed"
            : "architecture-breaking-contract",
    severity: finding.severity,
    paths: finding.paths,
    message: finding.message
  };
}

const POLICY_PHRASES: Record<ArchitecturePolicyFinding["code"], string> = {
  "boundary-violation": "is broken",
  "required-test-missing": "wants a changed test",
  "review-required": "asks for review",
  "breaking-contract": "forbids this breaking contract change",
  "breaking-contract-allowed": "allows this breaking contract change"
};

function buildVerifyNarrative(
  report: FixMapReport,
  changed: readonly string[],
  changedSource: readonly string[],
  changedTests: readonly string[],
  impact: ImpactMap,
  newRisks: readonly { area: string; reason: string; severity: "low" | "medium" | "high" }[],
  policy?: ArchitecturePolicyResult,
  crossRepository: readonly VerifyNarrativeStatement[] = [],
  unmapped: readonly string[] = []
): VerifyNarrativeStatement[] {
  const narrative: VerifyNarrativeStatement[] = [];
  if (changed.length > 0) narrative.push({
    classification: "observation",
    text: `${changed.length} file${changed.length === 1 ? "" : "s"} changed: ${listPathsWithin(changed, 120)}.`,
    evidence: changed.map((path) => ({ kind: "changed-file", path, detail: "Present in the resolved verification diff." }))
  });
  // Other checkouts that consume what changed come right after the change itself: the 16-statement cap must not drop them.
  narrative.push(...crossRepository);
  if (unmapped.length > 0) narrative.push({
    classification: "observation",
    text: `The plan did not rank ${listPathsWithin(unmapped, 120)}, but the diff changes ${unmapped.length === 1 ? "it" : "them"}.`,
    evidence: unmapped.map((path) => ({ kind: "changed-file", path, detail: "Changed source file absent from the saved plan." }))
  });
  for (const finding of policy?.findings ?? []) {
    narrative.push({
      classification: "observation",
      text: `Architecture rule ${finding.ruleId} ${POLICY_PHRASES[finding.code]}: ${finding.message}`,
      evidence: finding.evidence.map((entry) => ({
        kind: "architecture-policy",
        ...(entry.path ? { path: entry.path } : {}),
        ...(entry.relatedPath ? { relatedPath: entry.relatedPath } : {}),
        detail: `${finding.ruleId}: ${entry.kind}: ${entry.detail}`,
        sourceFingerprint: policy!.policyFingerprint
      }))
    });
  }
  for (const file of impact.files.slice(0, 8)) {
    const relationship = file.evidence[0];
    if (!relationship) continue;
    narrative.push({
      classification: relationship.kind === "co-change" ? "inference" : "observation",
      text: `${file.path} is in the recalculated impact graph because ${relationship.reason}.`,
      evidence: [{
        kind: "impact-relationship",
        path: relationship.seed,
        relatedPath: file.path,
        detail: `${relationship.kind}: ${relationship.reason}`
      }]
    });
  }
  if (changedSource.length > 0 && changedTests.length === 0 && report.testRoutes.length > 0) {
    narrative.push({
      classification: "observation",
      text: `Source changed without a changed test; FixMap had routed ${report.testRoutes.map((route) => route.command).join(", ")}.`,
      evidence: report.testRoutes.map((route) => ({
        kind: "test-route",
        ...(route.relatedFiles[0] ? { path: route.relatedFiles[0] } : {}),
        detail: `${route.command}: ${route.reason}`
      }))
    });
  }
  for (const risk of newRisks) narrative.push({
    classification: "inference",
    text: `The diff may introduce ${risk.area} risk: ${risk.reason}.`,
    evidence: [{ kind: "risk-rule", detail: `${risk.severity} ${risk.area}: ${risk.reason}` }]
  });
  for (const assessment of report.annotations?.entries ?? []) {
    const scope = assessment.annotation.scope;
    const path = scope.kind === "file" || scope.kind === "symbol" || scope.kind === "contract" ? scope.path : undefined;
    if (path && !changed.includes(path)) continue;
    narrative.push({
      classification: "observation",
      text: `Repository annotation ${assessment.annotation.id} is ${assessment.status}: ${assessment.annotation.note}`,
      evidence: [{
        kind: "annotation",
        ...(path ? { path } : {}),
        detail: assessment.message,
        sourceFingerprint: report.annotations!.sourceFingerprint
      }]
    });
  }
  for (const decision of report.decisions ?? []) {
    const targetPaths = decision.targets.flatMap((target) =>
      target.kind === "file" ? [target.path] : target.kind === "symbol" && target.path ? [target.path] : []
    );
    if (targetPaths.length > 0 && !targetPaths.some((path) => changed.includes(path))) continue;
    narrative.push({
      classification: "observation",
      text: `${decision.source ? `Local PR attribution (remote source unverified): ${decision.source.url}. ` : ""}${decision.path} records ${/^[aeiou]/.test(decision.status) ? "an" : "a"} ${decision.status} decision${decision.authoredStatus ? ` (authored status: ${JSON.stringify(decision.authoredStatus)})` : ""} relevant to this diff: ${decisionSummary(decision.decision)}`,
      evidence: [{
        kind: "decision-record",
        path: decision.path,
        detail: decision.title,
        sourceFingerprint: decision.sourceFingerprint
      }]
    });
  }
  return narrative.slice(0, 16);
}

const DECISION_SUMMARY_CHARS = 280;

/**
 * Narration points at a decision record; it does not reproduce it. Real records run to
 * thousands of characters, which made single statements exceed the narrative bound. The first
 * sentence, capped, is quoted; the cited path holds the rest.
 */
function decisionSummary(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(flat)?.[1] ?? flat;
  if (sentence.length <= DECISION_SUMMARY_CHARS) return sentence.length < flat.length ? `${sentence} The record has more.` : sentence;
  const cut = sentence.slice(0, DECISION_SUMMARY_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${(space > DECISION_SUMMARY_CHARS / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, "")}… The record has more.`;
}

function buildVerifySummary(changedCount: number, findings: VerifyFinding[]): string {
  const files = `${changedCount} changed ${changedCount === 1 ? "file" : "files"}`;
  if (findings.length === 0) {
    return `FixMap verified ${files} against the plan and found nothing to flag.`;
  }
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.filter((finding) => finding.severity === "warning").length;
  const counts = [
    errors > 0 ? `${errors} ${errors === 1 ? "error" : "errors"}` : "",
    warnings > 0 ? `${warnings} ${warnings === 1 ? "warning" : "warnings"}` : ""
  ].filter(Boolean);
  const tail = counts.length > 0 ? counts.join(" and ") : `${findings.length} note${findings.length === 1 ? "" : "s"}`;
  return `FixMap verified ${files} against the plan and raised ${tail}.`;
}

export function renderVerifyMarkdown(result: VerifyResult): string {
  // Nothing changed, so there is nothing to have findings *about*. Printing two empty
  // sections is technically accurate and reads like a display bug — the honest rendering
  // says why the sections are absent and what would make them appear.
  if (result.changedFiles.length === 0) {
    return [
      "# FixMap Verification",
      "",
      result.summary,
      "",
      "Nothing was compared against the plan. Run verify with a diff that contains the edit, " +
      "such as `--diff HEAD~1...HEAD`.",
      ""
    ].join("\n");
  }

  const lines = ["# FixMap Verification", "", result.summary, "", "## Findings", ""];
  if (result.findings.length === 0) {
    lines.push("- None found");
  } else {
    for (const finding of result.findings) {
      lines.push(`- **${finding.severity}** ${finding.message}`);
      for (const path of finding.paths.slice(0, 8)) {
        lines.push(`  - ${markdownCode(path)}`);
      }
    }
  }
  if (result.narrative && result.narrative.length > 0) {
    // A clean diff has nothing needing attention; the heading must not claim otherwise.
    lines.push("", result.findings.length > 0 ? "## Why This Diff Needs Attention" : "## What Changed", "");
    for (const statement of result.narrative) {
      lines.push(`- **${statement.classification}** ${statement.text}`);
    }
  }
  lines.push("", "## Changed Files", "");
  lines.push(...(result.changedFiles.length > 0 ? result.changedFiles.map((path) => `- ${markdownCode(path)}`) : ["- None found"]));
  if (result.impact) {
    lines.push("", "## Recalculated Impact", "");
    lines.push(...(result.impact.files.length > 0
      ? result.impact.files.map((file) =>
          `- ${markdownCode(file.path)} (${file.confidence} confidence): ${file.evidence.map((entry) => entry.reason).join("; ")}`
        )
      : ["- None found"]));
  }
  if (result.sensitiveData) lines.push(...renderSensitiveDataMarkdown(result.sensitiveData));
  return `${lines.join("\n")}\n`;
}

const NARRATIVE_LIMIT = 16;
const STATEMENT_LIMIT = 800;

/**
 * Lists up to eight paths, stopping early so the statement stays inside STATEMENT_LIMIT; long
 * paths (deep Java packages) made eight of them alone exceed it. `reserve` is the room the rest
 * of the sentence needs.
 */
function listPathsWithin(paths: readonly string[], reserve: number): string {
  const budget = STATEMENT_LIMIT - reserve;
  const shown: string[] = [];
  let length = 0;
  for (const path of paths.slice(0, 8)) {
    const added = (shown.length === 0 ? 0 : 2) + path.length;
    if (shown.length > 0 && length + added > budget) break;
    shown.push(path);
    length += added;
  }
  const rest = paths.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}

/**
 * Deterministic quality gate for Verify narration: every statement is classified, bounded, unique,
 * and cites at least one piece of non-empty evidence. Returns the problems; an empty list passes.
 */
export function checkVerifyNarrative(narrative: readonly VerifyNarrativeStatement[]): string[] {
  const problems: string[] = [];
  if (narrative.length > NARRATIVE_LIMIT) problems.push(`narrative has ${narrative.length} statements; the bound is ${NARRATIVE_LIMIT}.`);
  const seen = new Set<string>();
  narrative.forEach((statement, index) => {
    const where = `statement ${index + 1}`;
    if (statement.classification !== "observation" && statement.classification !== "inference") problems.push(`${where} has classification ${String(statement.classification)}.`);
    const text = statement.text.trim();
    if (!text) problems.push(`${where} is empty.`);
    if (text.length > STATEMENT_LIMIT) problems.push(`${where} is ${text.length} characters; the bound is ${STATEMENT_LIMIT}.`);
    if (!/[.!?]$/.test(text)) problems.push(`${where} does not end as a sentence.`);
    if (seen.has(text)) problems.push(`${where} repeats an earlier statement.`);
    seen.add(text);
    if (statement.evidence.length === 0) problems.push(`${where} cites no evidence.`);
    statement.evidence.forEach((evidence, position) => {
      if (!evidence.detail.trim()) problems.push(`${where} evidence ${position + 1} has no detail.`);
    });
  });
  return problems;
}
