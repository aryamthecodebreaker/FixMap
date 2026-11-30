import type { EvidenceConfidence } from "./evidence.js";
import { inlineProse, markdownCode } from "./markdown.js";
import { isRepositoryRelativePath } from "./paths.js";
import type { SupplyChainEvidenceBundle, SupplyChainFindingKind, SupplyChainSeverity } from "./supply-chain.js";

export type ReportSupplyChainFinding = {
  id: string;
  kind: SupplyChainFindingKind;
  severity: SupplyChainSeverity;
  confidence: EvidenceConfidence;
  summary: string;
  package: { name: string; version?: string; purl?: string };
  /** Manifests among the report's paths that declare this package. */
  manifestPaths: string[];
  advisoryId?: string;
  fixedVersion?: string;
  licenseId?: string;
  policy?: string;
  sourceUrl?: string;
};

/**
 * External scanner/SBOM findings for packages declared in manifests the report covers.
 * Claims are shown as supplied; FixMap never fetched, scanned, or verified them.
 */
export type ReportSupplyChain = {
  supplyChainVersion: 1;
  source: {
    tool: string;
    toolVersion: string;
    databaseVersion?: string;
    /** Producer-declared fingerprint of the original scanner document. */
    documentFingerprint: string;
    generatedAt: string;
    /** SHA-256 of the exact bundle bytes FixMap read. */
    documentSha256: string;
  };
  findings: ReportSupplyChainFinding[];
  /** Bundle findings not attached: their manifests are outside the report, or the size bound was reached. */
  omittedFindings: number;
};

export const MAX_REPORT_SUPPLY_CHAIN_FINDINGS = 50;

const SEVERITIES: readonly string[] = ["critical", "high", "medium", "low", "info", "unknown"];

export function buildReportSupplyChain(
  bundle: SupplyChainEvidenceBundle,
  documentSha256: string,
  focusPaths: ReadonlySet<string>,
  taskText = ""
): ReportSupplyChain {
  const components = new Map(bundle.components.map((component) => [component.id, component]));
  const relevant: ReportSupplyChainFinding[] = [];
  const named: ReportSupplyChainFinding[] = [];
  const scoped: ReportSupplyChainFinding[] = [];
  // A package the task names ("Bump lodash from 4.17.20 to 4.17.21"), or an advisory it cites,
  // is what the plan is about, so its findings come with every manifest that declares the package,
  // even when ranking left the lockfile out of the report.
  const isNamed = (finding: SupplyChainEvidenceBundle["findings"][number], name: string) =>
    namesPackage(taskText, name) || (finding.advisoryId !== undefined && namesAdvisory(taskText, finding.advisoryId));
  // A dependency update or security fix that names no package ("Bump the web group in /web with
  // 11 updates", "Fix npm audit findings") is about every advisory in its scope: the directory it
  // names, or the whole repository.
  const scope = bundle.findings.some((finding) => {
    const component = components.get(finding.componentId);
    return component !== undefined && isNamed(finding, component.name);
  }) ? undefined : dependencyTaskScope(taskText);
  // "Bump the cargo group ..." also names the ecosystem: Dependabot names groups after it by default.
  const ecosystems = scope === undefined ? undefined : taskEcosystems(taskText);
  for (const finding of bundle.findings) {
    const component = components.get(finding.componentId);
    if (!component) continue;
    const named_ = isNamed(finding, component.name);
    const focused = component.paths.filter((path) => focusPaths.has(path));
    const inScope = scope === undefined || !inEcosystems(component.purl, ecosystems)
      ? []
      : component.paths.filter((path) => scope === "" || path.startsWith(`${scope}/`));
    const manifestPaths = named_ ? component.paths : focused.length > 0 ? focused : inScope;
    if (manifestPaths.length === 0) continue;
    (named_ ? named : focused.length > 0 ? relevant : scoped).push({
      id: finding.id,
      kind: finding.kind,
      severity: finding.severity,
      confidence: finding.confidence,
      summary: finding.summary,
      package: {
        name: component.name,
        ...(component.version ? { version: component.version } : {}),
        ...(component.purl ? { purl: component.purl } : {})
      },
      manifestPaths,
      ...(finding.advisoryId ? { advisoryId: finding.advisoryId } : {}),
      ...(finding.fixedVersion ? { fixedVersion: finding.fixedVersion } : {}),
      ...(finding.licenseId ? { licenseId: finding.licenseId } : {}),
      ...(finding.policy ? { policy: finding.policy } : {}),
      ...(finding.sourceUrl ? { sourceUrl: finding.sourceUrl } : {})
    });
  }
  // The validated bundle is already ordered by severity, then id; findings for packages the task
  // names come first, then those for manifests in the report, then those in the task's scope. An
  // update can only resolve an advisory that has a fixed version, so within the scope those come
  // first (the sort is stable, keeping severity order inside each group).
  const fixableFirst = [...scoped].sort((a, b) => Number(b.fixedVersion !== undefined) - Number(a.fixedVersion !== undefined));
  const findings = [...named, ...relevant, ...fixableFirst].slice(0, MAX_REPORT_SUPPLY_CHAIN_FINDINGS);
  return {
    supplyChainVersion: 1,
    source: {
      tool: bundle.source.tool,
      toolVersion: bundle.source.toolVersion,
      ...(bundle.source.databaseVersion ? { databaseVersion: bundle.source.databaseVersion } : {}),
      documentFingerprint: bundle.source.documentFingerprint,
      generatedAt: bundle.generatedAt,
      documentSha256
    },
    findings,
    omittedFindings: bundle.findings.length - findings.length
  };
}

export function renderSupplyChainReportMarkdown(evidence: ReportSupplyChain): string[] {
  const { source } = evidence;
  return [
    "",
    "## Supply-Chain Evidence",
    "",
    `Imported from ${markdownCode(source.tool)} ${inlineProse(source.toolVersion)}` +
      `${source.databaseVersion ? `, database ${inlineProse(source.databaseVersion)}` : ""}, generated ${source.generatedAt} ` +
      `(bundle sha256 ${markdownCode(source.documentSha256)}). Findings are shown as supplied; FixMap did not fetch advisories, run a scanner, or verify exploitability.`,
    "",
    ...(evidence.findings.length > 0
      ? evidence.findings.map((finding) => {
        const details = [
          finding.advisoryId && `advisory ${markdownCode(finding.advisoryId)}`,
          finding.fixedVersion && `fixed in ${markdownCode(finding.fixedVersion)}`,
          finding.licenseId && `license ${markdownCode(finding.licenseId)}`,
          finding.policy && `policy ${inlineProse(finding.policy)}`
        ].filter(Boolean).join("; ");
        const name = `${finding.package.name}${finding.package.version ? `@${finding.package.version}` : ""}`;
        return `- **${finding.severity}** ${finding.kind} for ${markdownCode(name)} declared in ${finding.manifestPaths.map(markdownCode).join(", ")}: ` +
          `${inlineProse(finding.summary)}${details ? ` (${details})` : ""}`;
      })
      : ["- No imported findings are for packages declared in manifests among this report's files."]),
    ...(evidence.omittedFindings > 0
      ? ["", `${evidence.omittedFindings} further finding${evidence.omittedFindings === 1 ? " was" : "s were"} for manifests outside this report or over the listing limit.`]
      : [])
  ];
}

export function isReportSupplyChain(candidate: unknown): candidate is ReportSupplyChain {
  if (!isRecord(candidate) || candidate.supplyChainVersion !== 1 || !isRecord(candidate.source)) return false;
  const source = candidate.source;
  if (!text(source.tool, 100) || !text(source.toolVersion, 100) || !optionalText(source.databaseVersion, 200) ||
    typeof source.documentFingerprint !== "string" || !/^sha256:[a-f0-9]{64}$/.test(source.documentFingerprint) ||
    typeof source.generatedAt !== "string" || !Number.isFinite(Date.parse(source.generatedAt)) ||
    typeof source.documentSha256 !== "string" || !/^[a-f0-9]{64}$/.test(source.documentSha256) ||
    !Number.isSafeInteger(candidate.omittedFindings) || (candidate.omittedFindings as number) < 0 ||
    !Array.isArray(candidate.findings) || candidate.findings.length > MAX_REPORT_SUPPLY_CHAIN_FINDINGS) return false;
  return candidate.findings.every((finding) => isRecord(finding) &&
    text(finding.id, 80) && ["vulnerability", "outdated-version", "license-policy"].includes(String(finding.kind)) &&
    SEVERITIES.includes(String(finding.severity)) && ["low", "medium", "high"].includes(String(finding.confidence)) &&
    text(finding.summary, 1_000) && isRecord(finding.package) && text(finding.package.name, 300) &&
    optionalText(finding.package.version, 300) &&
    (finding.package.purl === undefined || (typeof finding.package.purl === "string" && finding.package.purl.startsWith("pkg:"))) &&
    Array.isArray(finding.manifestPaths) && finding.manifestPaths.length > 0 && finding.manifestPaths.every(isRepositoryRelativePath) &&
    optionalText(finding.advisoryId, 300) && optionalText(finding.fixedVersion, 300) &&
    optionalText(finding.licenseId, 200) && optionalText(finding.policy, 500) &&
    (finding.sourceUrl === undefined || (typeof finding.sourceUrl === "string" && finding.sourceUrl.startsWith("https://"))));
}

function text(value: unknown, max: number): boolean {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function optionalText(value: unknown, max: number): boolean {
  return value === undefined || text(value, max);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const UPDATE_VERB = /\b(?:bump(?:s|ed|ing)?|upgrad(?:e|es|ed|ing)|updat(?:e|es|ed|ing)|refresh(?:es|ed|ing)?)\b/i;
// "group" counts only in Dependabot's "bump the <name> group" form, and no subject counts as a path
// segment ("packages/web"), so "Update the README group section" is not a dependency task.
const DEPENDENCY_SUBJECT = /\b(?:deps|dependenc(?:y|ies)|dev-?dependencies|packages?|librar(?:y|ies)|lock ?files?|modules|crates|gems|requirements)\b(?![/\\])|\bbump(?:s|ed|ing)? the \S+ group\b/i;
const SECURITY_TASK = /\b(?:vulnerab\w*|security (?:fix(?:es)?|updates?|patch(?:es)?)|advisor(?:y|ies)|(?:npm|yarn|pnpm|cargo|pip|bundle) audit|audit fix)\b|\b(?:CVE-\d{4}-\d{4,}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|RUSTSEC-\d{4}-\d{4})\b/i;

/**
 * For a dependency-update or security task, the repository-relative directory it names
 * ("in /web" -> "web"), "" for the whole repository, or undefined when the task is not one.
 */
function dependencyTaskScope(taskText: string): string | undefined {
  if (!taskText || !((UPDATE_VERB.test(taskText) && DEPENDENCY_SUBJECT.test(taskText)) || SECURITY_TASK.test(taskText))) return undefined;
  const directory = taskText.match(/\bin\s+\/([^\s,;:()'"`]*)/)?.[1]?.replace(/\/+$/, "") ?? "";
  return directory.split("/").some((part) => part === ".." || part === ".") ? "" : directory;
}

/** Dependabot ecosystem names (and audit commands) -> package-URL types. */
const ECOSYSTEM_PURL_TYPES: Record<string, string> = {
  npm_and_yarn: "npm", npm: "npm", yarn: "npm", pnpm: "npm", bun: "npm",
  cargo: "cargo", composer: "composer",
  pip: "pypi", uv: "pypi", poetry: "pypi", pipenv: "pypi",
  bundler: "gem", bundle: "gem", gomod: "golang", go_modules: "golang",
  maven: "maven", gradle: "maven", nuget: "nuget", pub: "pub", mix: "hex", hex: "hex", swift: "swift"
};

/**
 * The package-URL types a dependency task is limited to: the ecosystem a Dependabot group is named
 * after ("bump the composer group"), or an ecosystem audit ("cargo audit"). Undefined means any:
 * a custom group name ("the security group") or no ecosystem word limits nothing.
 */
function taskEcosystems(taskText: string): Set<string> | undefined {
  const named = [
    taskText.match(/\bbump(?:s|ed|ing)? the ([\w-]+) group\b/i)?.[1],
    taskText.match(/\b(npm|yarn|pnpm|cargo|pip|bundle) audit\b/i)?.[1]
  ].map((word) => word && ECOSYSTEM_PURL_TYPES[word.toLowerCase()]).filter((type): type is string => Boolean(type));
  return named.length > 0 ? new Set(named) : undefined;
}

/** A component with no package URL cannot be placed in an ecosystem, so it is kept. */
function inEcosystems(purl: string | undefined, ecosystems: ReadonlySet<string> | undefined): boolean {
  if (!ecosystems || !purl) return true;
  const type = purl.match(/^pkg:([a-z0-9.+-]+)\//i)?.[1]?.toLowerCase();
  return type === undefined || ecosystems.has(type);
}

/** Whether the task cites the advisory id (GHSA-..., CVE-..., RUSTSEC-...) exactly. */
function namesAdvisory(taskText: string, advisoryId: string): boolean {
  if (!taskText || advisoryId.length < 6) return false;
  const escaped = advisoryId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "i").test(taskText);
}

/** Whether the task text names the package as a whole word (lodash, @babel/traverse, org.yaml:snakeyaml). */
function namesPackage(taskText: string, name: string): boolean {
  if (!taskText || name.length < 2) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w@/.:-])${escaped}(?![\\w/:-])`, "i").test(taskText);
}
