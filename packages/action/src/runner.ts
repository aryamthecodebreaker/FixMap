import { randomUUID } from "node:crypto";
import { buildWorkspaceSection, resolveWorkspaceInput } from "./workspace-section.js";
import { readEvidenceInputs, readSupplyChainInput, resolveJobFile } from "./evidence-inputs.js";
import { runAnnotationAction } from "./annotations.js";
import { appendFileSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  answerFixMapQuestion,
  buildFixMapReport,
  renderFixMapAnswerMarkdown,
  renderJsonReport,
  renderMarkdownReport,
  renderVerifyMarkdown,
  compareArchitectureRefs,
  contractBaselineOrError,
  loadWorkspaceConfig,
  compareCapabilityRefs,
  compareContractRefs,
  scanRepo,
  stripByteOrderMark,
  validateFixMapReport,
  verifyPlan,
  type FixMapReport,
  type VerifyResult
} from "@aryam/fixmap-core";
import {
  buildPullRequestIssueText,
  createGitHubClient,
  isPermissionDeniedError,
  type PullRequestEvent
} from "./github.js";
import {
  buildScopeSections,
  hasScopeSections,
  parseCapabilityInput,
  parseDossierInput,
  splitPathListInput,
  type ScopeSectionRequest
} from "./scope-sections.js";
import {
  buildReviewSections,
  hasReviewSections,
  type ReviewSectionRequest,
  type ReviewSections
} from "./review-sections.js";
import {
  fetchActionIssue,
  parseActionIssueSource,
  type ActionIssueSource,
  type ActionIssue
} from "./issue-source.js";

const STEP_SUMMARY_LIMIT_BYTES = 1024 * 1024;
const TRUNCATION_FOOTER =
  "\n\n> FixMap report truncated to fit GitHub's 1 MiB step-summary limit. Run FixMap locally with `--output` to retain a complete report.\n";
const ACTION_OUTPUT_REPORT_LIMIT_BYTES = 900 * 1024;
const OUTPUT_TRUNCATION_FOOTER =
  "\n\n[FixMap report truncated to fit the GitHub Actions output limit. Run FixMap locally with --output for a complete report.]\n";

export type ActionDependencies = {
  appendFile?: (path: string, contents: string) => void;
  buildReport?: typeof buildFixMapReport;
  createClient?: typeof createGitHubClient;
  cwd?: () => string;
  readFile?: (path: string) => string;
  fileSize?: (path: string) => number;
  stdout?: (text: string) => void;
  uuid?: () => string;
  fetchIssue?: (source: ActionIssueSource) => Promise<ActionIssue>;
  scanRepo?: typeof scanRepo;
  compareCapabilityRefs?: typeof compareCapabilityRefs;
  compareContractRefs?: typeof compareContractRefs;
  compareArchitectureRefs?: typeof compareArchitectureRefs;
  loadWorkspace?: typeof loadWorkspaceConfig;
  now?: () => string;
};

const SCOPE_INPUTS = ["change-scope-touch", "change-scope-add", "capability", "dossier", "workspace", "supply-chain", "evidence", "ask"] as const;

/**
 * Boolean preview inputs default to "false" (and reviewers-history-authors to "true") in
 * action.yml, so GitHub always sets them; only values that change behavior count as "used".
 */
function readReviewSectionRequest(env: NodeJS.ProcessEnv): ReviewSectionRequest & { used: string[] } {
  const historyAuthors = readInput("reviewers-history-authors", env);
  const request: ReviewSectionRequest = {
    contracts: parseBooleanInput("contracts", readInput("contracts", env)),
    reviewers: parseBooleanInput("reviewers", readInput("reviewers", env)),
    reviewersHistoryAuthors: historyAuthors === undefined || parseBooleanInput("reviewers-history-authors", historyAuthors),
    architectureDrift: parseBooleanInput("architecture-drift", readInput("architecture-drift", env))
  };
  const used = [
    request.contracts ? "contracts" : "",
    request.reviewers ? "reviewers" : "",
    request.reviewersHistoryAuthors ? "" : "reviewers-history-authors",
    request.architectureDrift ? "architecture-drift" : ""
  ].filter(Boolean);
  return { ...request, used };
}

export async function runAction(
  env: NodeJS.ProcessEnv = process.env,
  dependencies: ActionDependencies = {}
): Promise<void> {
  const appendFile = dependencies.appendFile ?? ((path, contents) => appendFileSync(path, contents));
  const readFile = dependencies.readFile ?? ((path) => readFileSync(path, "utf8"));
  const stdout = dependencies.stdout ?? ((text) => process.stdout.write(text));
  if (readInput("mode", env)?.toLowerCase() === "annotate") {
    const incompatible = ["issue", "diff", "base", "head", "limit", "exclude", "report-path", "comment-author", ...SCOPE_INPUTS].filter((name) => readInput(name, env));
    incompatible.push(...readReviewSectionRequest(env).used);
    for (const name of ["working-tree", "include-untracked", "no-cache"]) {
      if (parseBooleanInput(name, readInput(name, env))) incompatible.push(name);
    }
    if (parseFailOn(readInput("fail-on", env)) !== "error") incompatible.push("fail-on");
    if (incompatible.length) throw new Error(`annotate mode does not accept analysis inputs: ${incompatible.join(", ")}.`);
    const request = readInput("annotation-request", env);
    if (!request) throw new Error("annotate mode requires annotation-request.");
    const allowWrite = parseBooleanInput("allow-annotation-write", readInput("allow-annotation-write", env));
    const output = await runAnnotationAction(request, (dependencies.cwd ?? process.cwd)(), allowWrite);
    if (Buffer.byteLength(output, "utf8") > ACTION_OUTPUT_REPORT_LIMIT_BYTES) throw new Error("Annotation listing exceeds the Action output limit; read the local store directly.");
    stdout(output);
    if (env.GITHUB_STEP_SUMMARY) appendBoundedStepSummary(env.GITHUB_STEP_SUMMARY, withJsonDetails("# FixMap annotations\n\nLocal checkout operation only; no commit, push, or GitHub comment was made.", output), dependencies, appendFile, stdout);
    if (env.GITHUB_OUTPUT) {
      const delimiter = `fixmap_${(dependencies.uuid ?? randomUUID)().replace(/-/g, "")}`;
      appendFile(env.GITHUB_OUTPUT, `report<<${delimiter}\n${output}\n${delimiter}\n`);
    }
    return;
  }
  // Every spelling parseBooleanInput accepts as true (True, YES, 1, ...) and any unparseable value
  // gets the specific message; only an explicit false is harmless outside annotate mode (#727).
  const annotationWrite = readInput("allow-annotation-write", env);
  if (readInput("annotation-request", env) || (annotationWrite && !/^(?:false|0|no)$/i.test(annotationWrite))) {
    throw new Error("Annotation inputs require mode: annotate.");
  }
  const event = readEvent(env.GITHUB_EVENT_PATH, readFile);
  // Only an explicit issue input may name a URL to fetch; text taken from the pull request
  // title and body is always prose, whatever it starts with (#722).
  const issueInput = readInput("issue", env);
  const rawIssue = issueInput || buildPullRequestIssueText(event);
  const diffSpec = readInput("diff", env);
  const workingTree = parseBooleanInput("working-tree", readInput("working-tree", env));
  const includeUntracked = parseBooleanInput("include-untracked", readInput("include-untracked", env));
  const noCache = parseBooleanInput("no-cache", readInput("no-cache", env));
  const baseRef = readInput("base", env) || (!workingTree && env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : undefined);
  const headRef = readInput("head", env) || (!workingTree && env.GITHUB_HEAD_REF ? "HEAD" : undefined);
  const format = parseFormat(readInput("format", env));
  const mode = parseMode(readInput("mode", env));
  const failOn = parseFailOn(readInput("fail-on", env));
  const exclude = splitExcludeInput(readInput("exclude", env) ?? "");
  const limit = parseLimit(readInput("limit", env));
  if (includeUntracked && !workingTree) throw new Error("include-untracked requires working-tree.");
  if (workingTree && (diffSpec || baseRef || headRef)) throw new Error("Use either working-tree or diff/base/head, not both.");
  if (diffSpec && (baseRef || headRef)) throw new Error("Use either diff or base/head, not both.");
  const reviewRequest = readReviewSectionRequest(env);
  if (!reviewRequest.reviewersHistoryAuthors && !reviewRequest.reviewers) {
    throw new Error("reviewers-history-authors: false requires reviewers: true.");
  }
  // Base-vs-head sections compare exact commits, so they run only on pull requests with both refs.
  const diffRefs = event?.pull_request?.number && baseRef && headRef ? { baseRef, headRef } : undefined;

  // Verify closes the plan-edit-verify loop for workflows that never touch the CLI or MCP:
  // a first job saves the plan as an artifact, a later run on `synchronize` checks the
  // pushed commits against it.
  if (mode === "verify") {
    // These were parsed and then silently ignored, so a workflow could set limit or exclude
    // in verify mode and reasonably believe they applied.
    const planOnly = [
      readInput("limit", env) ? "limit" : "",
      readInput("exclude", env) ? "exclude" : "",
      readInput("issue", env) ? "issue" : "",
      ...SCOPE_INPUTS.filter((name) => readInput(name, env)),
      ...reviewRequest.used.filter((name) => name !== "contracts")
    ].filter(Boolean);
    if (planOnly.length > 0) {
      throw new Error(
        `FixMap verify mode does not use plan-only input${planOnly.length === 1 ? "" : "s"}: ${planOnly.join(", ")}. ` +
        "Remove them, or set mode: plan."
      );
    }
    return runVerifyMode({ env, dependencies, readFile, appendFile, stdout, format, failOn, diffSpec, baseRef, headRef, workingTree, includeUntracked, noCache, contracts: reviewRequest.contracts, diffRefs });
  }
  if (failOn === "warning") throw new Error("fail-on: warning is a verify-mode input; remove it or set mode: verify.");

  const issueSource = issueInput ? parseActionIssueSource(issueInput) : undefined;
  if (issueSource && env.GITHUB_REPOSITORY &&
    env.GITHUB_REPOSITORY.toLowerCase() !== `${issueSource.owner}/${issueSource.repository}`.toLowerCase()) {
    throw new Error(
      `Issue ${issueSource.displayUrl} belongs to ${issueSource.owner}/${issueSource.repository}, ` +
      `but this Action is scanning ${env.GITHUB_REPOSITORY}.`
    );
  }
  const fetchedIssue = issueSource
    ? await (dependencies.fetchIssue ?? fetchActionIssue)(issueSource)
    : undefined;
  const issue = fetchedIssue
    ? [fetchedIssue.title, fetchedIssue.body].filter(Boolean).join("\n\n")
    : rawIssue;

  // Parse before any scan so a malformed capability id fails fast as a workflow error.
  const scopeRequest: ScopeSectionRequest = {
    touch: splitPathListInput(readInput("change-scope-touch", env)),
    add: splitPathListInput(readInput("change-scope-add", env)),
    capability: parseCapabilityInput(readInput("capability", env)),
    dossier: parseDossierInput(readInput("dossier", env))
  };

  if (!issue && !diffSpec && !baseRef && !workingTree) {
    throw new Error("FixMap needs a pull_request event, an issue input, or a diff/base input to build a useful report.");
  }

  const repoRoot = (dependencies.cwd ?? process.cwd)();
  // Imported findings, read before the scan so a bad or misplaced file fails as a workflow error.
  const jobRoot = env.GITHUB_WORKSPACE || repoRoot;
  const supplyChainInput = readInput("supply-chain", env);
  const supplyChain = supplyChainInput
    ? readSupplyChainInput(resolveJobFile("supply-chain", supplyChainInput, repoRoot, jobRoot), repoRoot)
    : undefined;
  const evidenceSources = await readEvidenceInputs(
    splitPathListInput(readInput("evidence", env)).map((path) => resolveJobFile("evidence", path, repoRoot, jobRoot))
  );
  const report = await (dependencies.buildReport ?? buildFixMapReport)({
    repoRoot,
    issueText: issue,
    diffSpec,
    baseRef,
    headRef,
    workingTree,
    includeUntracked,
    useCache: !noCache,
    limit,
    exclude,
    ...(evidenceSources.length > 0 ? { evidenceSources } : {}),
    ...(supplyChain ? { supplyChain } : {})
  });
  if (issueSource) {
    report.diagnostics.unshift({
      code: issueSource.isPullRequest ? "remote-pull-fetched" : "remote-issue-fetched",
      severity: "info",
      message:
        `Fetched ${issueSource.displayUrl} anonymously and used its title${fetchedIssue?.body ? " and body" : ""} as task context` +
        (fetchedIssue?.truncated ? "; the body was truncated to 20,000 characters, so later text did not inform the ranking." : ".")
    });
  }
  const now = (dependencies.now ?? (() => new Date().toISOString()))();
  const scopeSections = hasScopeSections(scopeRequest)
    ? await buildScopeSections(scopeRequest, {
        repoRoot,
        useCache: !noCache,
        asOf: now,
        ...(diffRefs ? { diffRefs } : {}),
        ...(dependencies.scanRepo ? { scanRepo: dependencies.scanRepo } : {}),
        ...(dependencies.compareCapabilityRefs ? { compareCapabilityRefs: dependencies.compareCapabilityRefs } : {})
      })
    : undefined;
  // Resolve before scanning so a path outside the job workspace fails as a workflow error.
  const workspaceConfig = resolveWorkspaceInput(readInput("workspace", env), repoRoot, env.GITHUB_WORKSPACE || repoRoot);
  const workspaceSection = workspaceConfig
    ? await buildWorkspaceSection(workspaceConfig, {
        repoRoot,
        useCache: !noCache,
        changedPaths: report.changedFiles,
        ...(dependencies.loadWorkspace ? { loadWorkspace: dependencies.loadWorkspace } : {})
      })
    : undefined;
  const reviewSections = hasReviewSections(reviewRequest)
    ? await buildReviewSections(reviewRequest, {
        repoRoot,
        useCache: !noCache,
        now,
        changedPaths: report.changedFiles.length > 0 ? report.changedFiles : report.contextFiles.map((file) => file.path),
        ...(diffRefs ? { diffRefs } : {}),
        ...reviewSectionDependencies(dependencies)
      })
    : undefined;
  for (const warning of [...scopeSections?.warnings ?? [], ...reviewSections?.warnings ?? []]) stdout(`::warning::${warning}\n`);
  const question = readInput("ask", env)?.trim();
  // Answered from this plan's own evidence only, as fixmap ask does; no model is ever called.
  const answerMarkdown = question
    ? renderFixMapAnswerMarkdown(await answerFixMapQuestion(JSON.parse(renderJsonReport(report)) as unknown, question), { headingLevel: 2 })
    : undefined;
  const planMarkdown = renderMarkdownReport(report);
  // The preview sections join the readable report only; the JSON report keeps the FixMapReport
  // contract that verify mode and downstream tools validate.
  const extraMarkdown = [answerMarkdown, scopeSections?.markdown, workspaceSection, reviewSections?.markdown].filter(Boolean).join("\n");
  const markdown = extraMarkdown ? `${planMarkdown.trimEnd()}\n\n${extraMarkdown}` : planMarkdown;
  const output = format === "json" ? renderJsonReport(report) : markdown;

  stdout(output);

  if (env.GITHUB_STEP_SUMMARY) {
    // A json workflow got a markdown-only summary, so the tab an operator actually opens
    // never showed the shape their pipeline consumes. The readable report still leads; the
    // JSON follows in a collapsed block so the summary stays scannable.
    appendBoundedStepSummary(env.GITHUB_STEP_SUMMARY, format === "json" ? withJsonDetails(markdown, output) : markdown, dependencies, appendFile, stdout);
  }

  if (env.GITHUB_OUTPUT) {
    appendFile(env.GITHUB_OUTPUT, renderActionOutputs(output, report, dependencies.uuid ?? randomUUID) +
      (scopeSections?.changeScopeAffectedCount !== undefined ? `change-scope-affected-count=${scopeSections.changeScopeAffectedCount}\n` : "") +
      breakingContractOutput(reviewSections));
  }

  const token = readInput("github-token", env) || env.GITHUB_TOKEN;
  const commentAuthor = readInput("comment-author", env);
  if (token) {
    try {
      const comment = format === "json"
        ? `\`\`\`json\n${output.trimEnd()}\n\`\`\`\n${extraMarkdown ? `\n${extraMarkdown}` : ""}`
        : markdown;
      await upsertPullRequestComment(token, event, comment, commentAuthor, env, dependencies.createClient);
    } catch (error) {
      if (!isPermissionDeniedError(error)) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error);
      stdout(
        `::warning::FixMap could not comment on the pull request, which is expected when the token is read-only (for example on forked pull requests). The bounded report remains in the step summary and report output; run FixMap locally with --output if either surface reports truncation. ${detail}\n`
      );
    }
  }
}

function parseMode(value: string | undefined): "plan" | "verify" {
  if (!value) {
    return "plan";
  }
  const normalized = value.toLowerCase();
  if (normalized === "plan" || normalized === "verify") {
    return normalized;
  }
  throw new Error(`Invalid mode input ${JSON.stringify(value)}; expected plan or verify.`);
}

type VerifyModeContext = {
  env: NodeJS.ProcessEnv;
  dependencies: ActionDependencies;
  readFile: (path: string) => string;
  appendFile: (path: string, contents: string) => void;
  stdout: (text: string) => void;
  format: "markdown" | "json";
  failOn: "error" | "warning";
  diffSpec: string | undefined;
  baseRef: string | undefined;
  headRef: string | undefined;
  workingTree: boolean;
  includeUntracked: boolean;
  noCache: boolean;
  contracts: boolean;
  diffRefs: { baseRef: string; headRef: string } | undefined;
};

function reviewSectionDependencies(dependencies: ActionDependencies) {
  return {
    ...(dependencies.scanRepo ? { scanRepo: dependencies.scanRepo } : {}),
    ...(dependencies.compareContractRefs ? { compareContractRefs: dependencies.compareContractRefs } : {}),
    ...(dependencies.compareArchitectureRefs ? { compareArchitectureRefs: dependencies.compareArchitectureRefs } : {})
  };
}

function breakingContractOutput(sections: ReviewSections | undefined): string {
  return sections?.breakingContractCount !== undefined ? `breaking-contract-count=${sections.breakingContractCount}\n` : "";
}

async function runVerifyMode(context: VerifyModeContext): Promise<void> {
  const reportPath = readInput("report-path", context.env);
  if (!reportPath) {
    throw new Error(
      "FixMap verify mode needs report-path pointing at the JSON plan this change was made from. " +
      "Save one with a prior plan step using format: json, then download it as an artifact."
    );
  }
  if (!context.diffSpec && !context.baseRef && !context.workingTree) {
    throw new Error("FixMap verify mode needs diff, base/head, or working-tree so it can see what changed.");
  }

  let report: FixMapReport;
  try {
    report = JSON.parse(stripByteOrderMark(context.readFile(reportPath))) as FixMapReport;
  } catch (error) {
    throw new Error(
      `FixMap could not read the plan at "${reportPath}": ${error instanceof Error ? error.message : String(error)}.`
    );
  }
  const loaded = validateFixMapReport(report, `"${reportPath}"`);
  if (!loaded.success) throw new Error(loaded.message);
  report = loaded.report;

  const repoRoot = (context.dependencies.cwd ?? process.cwd)();
  const repo = await (context.dependencies.scanRepo ?? scanRepo)({
    repoRoot,
    diffSpec: context.diffSpec,
    baseRef: context.baseRef,
    headRef: context.headRef,
    workingTree: context.workingTree,
    includeUntracked: context.includeUntracked,
    useCache: !context.noCache,
    includeHistory: true,
    internalExclude: [resolve(repoRoot, reportPath)]
  });
  const diffFailure = repo.diagnostics.find((diagnostic) => diagnostic.code === "diff-unavailable");
  if (diffFailure) {
    throw new Error(`${diffFailure.message} Verification needs a resolvable diff.`);
  }

  const baseline = await contractBaselineOrError(repo, {
    repoRoot,
    diffSpec: context.diffSpec,
    baseRef: context.baseRef,
    headRef: context.headRef,
    workingTree: context.workingTree
  });
  const result = verifyPlan(report, repo, { ...(baseline.comparison ? { contractComparison: baseline.comparison } : {}), ...(baseline.error ? { contractBaselineError: baseline.error } : {}) });
  // Contract changes are advisory here too: only verify findings decide whether the step fails.
  const contractSections = context.contracts
    ? await buildReviewSections(
        { contracts: true, reviewers: false, reviewersHistoryAuthors: true, architectureDrift: false },
        {
          repoRoot,
          useCache: !context.noCache,
          now: (context.dependencies.now ?? (() => new Date().toISOString()))(),
          changedPaths: [],
          ...(context.diffRefs ? { diffRefs: context.diffRefs } : {}),
          ...reviewSectionDependencies(context.dependencies)
        }
      )
    : undefined;
  for (const warning of contractSections?.warnings ?? []) context.stdout(`::warning::${warning}\n`);
  const verifyMarkdown = renderVerifyMarkdown(result);
  const markdown = contractSections ? `${verifyMarkdown.trimEnd()}\n\n${contractSections.markdown}` : verifyMarkdown;
  const output = context.format === "json" ? `${JSON.stringify(result, null, 2)}\n` : markdown;

  context.stdout(output);

  if (context.env.GITHUB_STEP_SUMMARY) {
    appendBoundedStepSummary(context.env.GITHUB_STEP_SUMMARY, markdown, context.dependencies, context.appendFile, context.stdout);
  }
  if (context.env.GITHUB_OUTPUT) {
    context.appendFile(
      context.env.GITHUB_OUTPUT,
      renderVerifyOutputs(output, result, context.dependencies.uuid ?? randomUUID) + breakingContractOutput(contractSections)
    );
  }

  // Error findings (an edit the next build discards, a broken policy rule, a mismatched plan) fail
  // the step rather than being reported and scrolled past. Warnings stay advisory unless fail-on asks.
  if (result.findings.some((finding) =>
    finding.severity === "error" || (context.failOn === "warning" && finding.severity === "warning")
  )) {
    const errors = result.findings.filter((finding) => finding.severity === "error");
    throw new Error(
      errors.length === 0
        ? "FixMap verification found findings at or above the configured warning threshold."
        : errors.length === 1 && errors[0]!.code === "edit-in-generated-location"
          ? "FixMap verification found an edit in a generated or retired location, which the next build discards."
          : `FixMap verification found ${errors.length} error finding${errors.length === 1 ? "" : "s"}: ${[...new Set(errors.map((finding) => finding.code))].join(", ")}.`
    );
  }
}

export function renderVerifyOutputs(
  reportText: string,
  result: VerifyResult,
  uuid: () => string = randomUUID
): string {
  const delimiter = `fixmap_${uuid().replaceAll("-", "")}`;
  const fittedReport = fitOutputReport(reportText);
  const terminated = fittedReport.endsWith("\n") ? fittedReport : `${fittedReport}\n`;
  return [
    `report<<${delimiter}\n`,
    terminated,
    `${delimiter}\n`,
    `finding-count=${result.findings.length}\n`,
    `changed-file-count=${result.changedFiles.length}\n`
  ].join("");
}

function parseFormat(value: string | undefined): "markdown" | "json" {
  if (!value) {
    return "markdown";
  }
  const normalized = value.toLowerCase();
  if (normalized === "markdown" || normalized === "json") {
    return normalized;
  }
  throw new Error(`Invalid format input ${JSON.stringify(value)}; expected markdown or json.`);
}

function parseLimit(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const normalized = value.trim();
  const parsed = Number(normalized);
  if (!/^\d+$/.test(normalized) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > 20) throw new Error("limit must be a whole number from 1 to 20.");
  return parsed;
}

function parseFailOn(value: string | undefined): "error" | "warning" {
  const normalized = value?.trim().toLowerCase() ?? "error";
  if (normalized === "error" || normalized === "warning") return normalized;
  throw new Error("fail-on must be error or warning.");
}

function parseBooleanInput(name: string, value: string | undefined): boolean {
  if (!value) return false;
  if (/^(?:true|1|yes)$/i.test(value)) return true;
  if (/^(?:false|0|no)$/i.test(value)) return false;
  throw new Error(`${name} must be true or false.`);
}

export function renderActionOutputs(
  reportText: string,
  report: Pick<FixMapReport, "contextFiles" | "testRoutes">,
  uuid: () => string = randomUUID
): string {
  const delimiter = `fixmap_${uuid().replaceAll("-", "")}`;
  const fittedReport = fitOutputReport(reportText);
  const terminatedReport = fittedReport.endsWith("\n") ? fittedReport : `${fittedReport}\n`;
  return [
    `report<<${delimiter}\n`,
    terminatedReport,
    `${delimiter}\n`,
    `context-count=${report.contextFiles.length}\n`,
    `test-route-count=${report.testRoutes.length}\n`
  ].join("");
}

function fitOutputReport(reportText: string): string {
  const bytes = Buffer.from(reportText);
  if (bytes.length <= ACTION_OUTPUT_REPORT_LIMIT_BYTES) return reportText;
  const footer = Buffer.from(OUTPUT_TRUNCATION_FOOTER);
  let end = ACTION_OUTPUT_REPORT_LIMIT_BYTES - footer.length;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return `${bytes.subarray(0, end).toString("utf8")}${OUTPUT_TRUNCATION_FOOTER}`;
}

/**
 * Splitting on every comma tore `src/{auth,billing}/**` into `src/{auth` and `billing}/**`,
 * so a brace pattern was not merely unsupported — it was corrupted into two patterns that
 * matched the wrong things. Commas inside braces are left alone now, which makes the Action
 * agree with the CLI: the brace is a literal, so the pattern matches nothing and the files
 * still rank, rather than silently excluding a directory nobody named.
 */
export function withJsonDetails(markdown: string, json: string): string {
  return `${markdown}\n\n<details>\n<summary>JSON report</summary>\n\n\`\`\`json\n${json.trimEnd()}\n\`\`\`\n\n</details>\n`;
}

/**
 * Truncating at a byte offset can land inside a fenced block, leaving an unterminated ``` that
 * swallows the footer explaining the truncation. Cutting back to the last blank line keeps the
 * summary parseable, and any fence left open is closed explicitly.
 */
export function trimToBoundary(text: string): string {
  const lastBreak = text.lastIndexOf("\n\n");
  const trimmed = lastBreak > text.length / 2 ? text.slice(0, lastBreak) : text;
  const fences = (trimmed.match(/^```/gm) ?? []).length;
  return fences % 2 === 0 ? trimmed : `${trimmed}\n\`\`\``;
}

export function splitExcludeInput(raw: string): string[] {
  const patterns: string[] = [];
  let current = "";
  let depth = 0;

  for (const character of raw) {
    if (character === "{") depth += 1;
    else if (character === "}") depth = Math.max(0, depth - 1);

    if (character === "\n" || character === "\r" || (character === "," && depth === 0)) {
      patterns.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  patterns.push(current);

  return patterns.map((pattern) => pattern.trim()).filter(Boolean);
}

export function fitStepSummary(markdown: string, limitBytes = STEP_SUMMARY_LIMIT_BYTES): string {
  const bytes = Buffer.from(markdown);
  if (bytes.length <= limitBytes) {
    return markdown;
  }

  const footer = Buffer.from(TRUNCATION_FOOTER);
  if (footer.length >= limitBytes) {
    throw new Error("GitHub step-summary limit is too small for the FixMap truncation notice.");
  }

  // trimToBoundary may append "\n```". Reserve those four bytes before cutting.
  let end = limitBytes - footer.length - Buffer.byteLength("\n```");
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return `${trimToBoundary(bytes.subarray(0, end).toString("utf8"))}${TRUNCATION_FOOTER}`;
}

function appendBoundedStepSummary(
  path: string,
  markdown: string,
  dependencies: ActionDependencies,
  appendFile: (path: string, contents: string) => void,
  stdout: (text: string) => void
): void {
  const fileSize = dependencies.fileSize ?? ((summaryPath: string) => {
    try { return statSync(summaryPath).size; } catch { return 0; }
  });
  const remaining = Math.max(0, STEP_SUMMARY_LIMIT_BYTES - fileSize(path));
  if (remaining <= Buffer.byteLength(TRUNCATION_FOOTER)) {
    stdout("::warning::FixMap skipped its step summary because earlier steps already consumed GitHub's 1 MiB summary budget. The bounded report remains available through the report output.\n");
    return;
  }
  appendFile(path, fitStepSummary(markdown, remaining));
}

function readInput(name: string, env: NodeJS.ProcessEnv): string | undefined {
  const githubName = `INPUT_${name.replace(/ /g, "_").toUpperCase()}`;
  const shellSafeName = `INPUT_${name.replace(/[- ]/g, "_").toUpperCase()}`;
  const value = env[githubName] || env[shellSafeName];
  return value?.trim() || undefined;
}

function readEvent(
  eventPath: string | undefined,
  readFile: (path: string) => string
): PullRequestEvent | undefined {
  if (!eventPath) {
    return undefined;
  }

  try {
    return JSON.parse(readFile(eventPath)) as PullRequestEvent;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`FixMap could not read the GitHub event payload: ${detail}`);
  }
}

async function upsertPullRequestComment(
  token: string,
  event: PullRequestEvent | undefined,
  markdown: string,
  commentAuthor: string | undefined,
  env: NodeJS.ProcessEnv,
  createClient: typeof createGitHubClient = createGitHubClient
): Promise<void> {
  if (!event?.pull_request?.number || !env.GITHUB_REPOSITORY) {
    return;
  }

  const [owner, repoName] = env.GITHUB_REPOSITORY.split("/");
  if (!owner || !repoName) {
    throw new Error("FixMap requires GITHUB_REPOSITORY in owner/repository form to comment on a pull request.");
  }

  await createClient().upsertPullRequestComment({
    token,
    owner,
    repo: repoName,
    issueNumber: event.pull_request.number,
    markdown,
    commentAuthor
  });
}
