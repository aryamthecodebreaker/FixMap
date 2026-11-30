/**
 * Reads the JSON reports of common open-source scanners into FixMap's normalized supply-chain
 * bundle, so `fixmap supply-chain --input` and `fixmap plan --supply-chain` take scanner output
 * as written:
 *   osv-scanner   `osv-scanner --format json` (results[].packages[].vulnerabilities[])
 *   cyclonedx     a CycloneDX JSON BOM, with or without a vulnerabilities section
 *   fixmap        an already normalized bundle (supplyChainBundleVersion 1)
 * FixMap runs no scanner and fetches nothing; the report is evidence from the tool that wrote it.
 * Browser-safe: the caller supplies the document fingerprint (sha256 of the bytes it read).
 */
import type { SupplyChainEvidenceBundle, SupplyChainSeverity } from "./supply-chain.js";

export type SupplyChainFormat = "fixmap" | "osv-scanner" | "cyclonedx";

export type SupplyChainConversion = {
  /** sha256:<hex> of the document bytes, computed by the caller. */
  documentFingerprint: string;
  /** Used when the report carries no timestamp (osv-scanner JSON has none). */
  generatedAt: string;
  /** Absolute scan root; manifest and lockfile paths under it become repository-relative. */
  pathBase?: string;
};

type Bundle = SupplyChainEvidenceBundle;
type Component = Bundle["components"][number];
type Finding = Bundle["findings"][number];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, max) : undefined;

export function detectSupplyChainFormat(value: unknown): SupplyChainFormat | undefined {
  if (!isRecord(value)) return undefined;
  if (value.supplyChainBundleVersion !== undefined) return "fixmap";
  if (value.bomFormat === "CycloneDX") return "cyclonedx";
  if (Array.isArray(value.results) && value.results.every((result) => isRecord(result) && (Array.isArray(result.packages) || result.packages === undefined))) return "osv-scanner";
  return undefined;
}

/** Converts a detected scanner report; a FixMap bundle is returned unchanged for validation. */
export function supplyChainBundleFromReport(value: unknown, options: SupplyChainConversion): unknown {
  const format = detectSupplyChainFormat(value);
  if (format === "osv-scanner") return supplyChainBundleFromOsvScanner(value, options);
  if (format === "cyclonedx") return supplyChainBundleFromCycloneDx(value, options);
  if (format === "fixmap") return value;
  throw new Error("Unrecognized supply-chain input: expected a FixMap bundle, osv-scanner JSON (--format json), or a CycloneDX JSON BOM.");
}

const PURL_TYPES: Record<string, string> = {
  npm: "npm", pypi: "pypi", go: "golang", "crates.io": "cargo", maven: "maven", rubygems: "gem",
  packagist: "composer", nuget: "nuget", pub: "pub", hex: "hex", swifturl: "swift"
};

function purlFor(ecosystem: string, name: string, version: string | undefined): string | undefined {
  const type = PURL_TYPES[ecosystem.toLowerCase()];
  if (!type) return undefined;
  const encode = (part: string): string => encodeURIComponent(part).replace(/%2F/gi, "/");
  let path = encode(name);
  if (type === "maven" && name.includes(":")) path = name.split(":").map(encode).join("/");
  if (type === "npm" && name.startsWith("@")) path = `%40${encode(name.slice(1))}`;
  return `pkg:${type}/${path}${version ? `@${encodeURIComponent(version)}` : ""}`;
}

function severityFromLabel(value: unknown): SupplyChainSeverity | undefined {
  const label = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (label === "critical") return "critical";
  if (label === "high") return "high";
  if (label === "moderate" || label === "medium") return "medium";
  if (label === "low") return "low";
  if (label === "info" || label === "none" || label === "informational") return "info";
  return undefined;
}

function severityFromScore(value: unknown): SupplyChainSeverity | undefined {
  const score = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(score)) return undefined;
  if (score >= 9) return "critical";
  if (score >= 7) return "high";
  if (score >= 4) return "medium";
  if (score > 0) return "low";
  return "info";
}

function repoPath(path: unknown, base: string | undefined): string | undefined {
  if (typeof path !== "string" || !path.trim()) return undefined;
  let normalized = path.replace(/\\/g, "/");
  const root = base?.replace(/\\/g, "/").replace(/\/+$/, "");
  if (root && normalized.toLowerCase().startsWith(`${root.toLowerCase()}/`)) normalized = normalized.slice(root.length + 1);
  // Only repository-relative paths are kept: an absolute path outside the scan root says nothing
  // about which file of this repository declares the package.
  if (/^(?:\/|[A-Za-z]:)/.test(normalized) || normalized.split("/").includes("..")) return undefined;
  return normalized.replace(/^\.\//, "");
}

function finalize(components: Component[], findings: Finding[], source: Bundle["source"], generatedAt: string): Bundle {
  return { supplyChainBundleVersion: 1, generatedAt, source, components, findings };
}

export function supplyChainBundleFromOsvScanner(value: unknown, options: SupplyChainConversion): Bundle {
  if (detectSupplyChainFormat(value) !== "osv-scanner" || !isRecord(value)) throw new Error("Not osv-scanner JSON output.");
  type Entry = { name: string; version?: string; ecosystem: string; paths: Set<string>; vulnerabilities: Map<string, Record<string, unknown>>; groups: Array<Record<string, unknown>> };
  const entries = new Map<string, Entry>();
  for (const result of value.results as unknown[]) {
    if (!isRecord(result)) continue;
    const sourcePath = isRecord(result.source) ? repoPath(result.source.path, options.pathBase) : undefined;
    for (const item of Array.isArray(result.packages) ? result.packages : []) {
      if (!isRecord(item) || !isRecord(item.package)) continue;
      const name = text(item.package.name, 300);
      if (!name) continue;
      const version = text(item.package.version, 300);
      const ecosystem = text(item.package.ecosystem, 100) ?? "unknown";
      const key = `${ecosystem}\u0000${name}\u0000${version ?? ""}`;
      const entry: Entry = entries.get(key) ?? { name, ecosystem, paths: new Set<string>(), vulnerabilities: new Map(), groups: [], ...(version ? { version } : {}) };
      if (sourcePath) entry.paths.add(sourcePath);
      for (const vulnerability of Array.isArray(item.vulnerabilities) ? item.vulnerabilities : []) {
        if (isRecord(vulnerability) && typeof vulnerability.id === "string") entry.vulnerabilities.set(vulnerability.id, vulnerability);
      }
      for (const group of Array.isArray(item.groups) ? item.groups : []) if (isRecord(group)) entry.groups.push(group);
      entries.set(key, entry);
    }
  }
  const sorted = [...entries.values()].sort((a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name) || (a.version ?? "").localeCompare(b.version ?? ""));
  const components: Component[] = [];
  const findings: Finding[] = [];
  sorted.forEach((entry, index) => {
    const id = `osv-pkg-${String(index + 1).padStart(5, "0")}`;
    const purl = purlFor(entry.ecosystem, entry.name, entry.version);
    components.push({ id, name: entry.name, ...(entry.version ? { version: entry.version } : {}), ...(purl ? { purl } : {}), licenses: [], paths: [...entry.paths].sort().slice(0, 100) });
    for (const [advisory, vulnerability] of [...entry.vulnerabilities].sort(([a], [b]) => a.localeCompare(b))) {
      // osv-scanner groups aliases (GHSA and CVE of one issue) and gives the group's highest score.
      const group = entry.groups.find((candidate) => Array.isArray(candidate.ids) && candidate.ids.includes(advisory));
      const severity = severityFromLabel(isRecord(vulnerability.database_specific) ? vulnerability.database_specific.severity : undefined) ??
        severityFromScore(group?.max_severity) ?? "unknown";
      const fixed = fixedVersionFor(vulnerability, entry.name);
      findings.push({
        id: `osv-${String(findings.length + 1).padStart(5, "0")}`,
        kind: "vulnerability",
        severity,
        confidence: "high",
        componentId: id,
        summary: text(vulnerability.summary, 1_000) ?? text(vulnerability.details, 1_000) ?? `${advisory} affects ${entry.name}${entry.version ? ` ${entry.version}` : ""}.`,
        advisoryId: advisory.slice(0, 300),
        ...(fixed ? { fixedVersion: fixed } : {}),
        sourceUrl: `https://osv.dev/vulnerability/${encodeURIComponent(advisory)}`
      });
    }
  });
  return finalize(components, findings, { tool: "osv-scanner", toolVersion: "unknown", documentFingerprint: options.documentFingerprint }, options.generatedAt);
}

function fixedVersionFor(vulnerability: Record<string, unknown>, name: string): string | undefined {
  for (const affected of Array.isArray(vulnerability.affected) ? vulnerability.affected : []) {
    if (!isRecord(affected) || (isRecord(affected.package) && affected.package.name !== name)) continue;
    for (const range of Array.isArray(affected.ranges) ? affected.ranges : []) {
      if (!isRecord(range)) continue;
      for (const event of Array.isArray(range.events) ? range.events : []) {
        const fixed = isRecord(event) ? text(event.fixed, 300) : undefined;
        if (fixed) return fixed;
      }
    }
  }
  return undefined;
}

export function supplyChainBundleFromCycloneDx(value: unknown, options: SupplyChainConversion): Bundle {
  if (detectSupplyChainFormat(value) !== "cyclonedx" || !isRecord(value)) throw new Error("Not a CycloneDX JSON BOM.");
  const flat: Array<Record<string, unknown>> = [];
  const walk = (list: unknown): void => {
    for (const component of Array.isArray(list) ? list : []) {
      if (!isRecord(component)) continue;
      flat.push(component);
      walk(component.components);
    }
  };
  walk(value.components);
  const components: Component[] = [];
  const idByRef = new Map<string, string>();
  flat.forEach((component) => {
    const name = text(component.name, 300);
    if (!name) return;
    const id = `cdx-${String(components.length + 1).padStart(5, "0")}`;
    const version = text(component.version, 300);
    const purl = typeof component.purl === "string" && component.purl.startsWith("pkg:") && component.purl.length <= 1_000 ? component.purl : undefined;
    const licenses = (Array.isArray(component.licenses) ? component.licenses : []).flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const license = isRecord(entry.license) ? text(entry.license.id, 200) ?? text(entry.license.name, 200) : undefined;
      return license ? [license] : text(entry.expression, 200) ? [text(entry.expression, 200)!] : [];
    }).slice(0, 100);
    components.push({ id, name: [component.group, name].filter((part) => typeof part === "string" && part).join("/").slice(0, 300) || name, ...(version ? { version } : {}), ...(purl ? { purl } : {}), licenses, paths: [] });
    if (typeof component["bom-ref"] === "string") idByRef.set(component["bom-ref"], id);
  });
  const findings: Finding[] = [];
  for (const vulnerability of Array.isArray(value.vulnerabilities) ? value.vulnerabilities : []) {
    if (!isRecord(vulnerability)) continue;
    const advisory = text(vulnerability.id, 300);
    const ratings = Array.isArray(vulnerability.ratings) ? vulnerability.ratings.filter(isRecord) : [];
    const severities = ratings.map((rating) => severityFromLabel(rating.severity) ?? severityFromScore(rating.score)).filter((entry): entry is SupplyChainSeverity => Boolean(entry));
    const order: SupplyChainSeverity[] = ["critical", "high", "medium", "low", "info"];
    const severity = order.find((level) => severities.includes(level)) ?? "unknown";
    const url = isRecord(vulnerability.source) && typeof vulnerability.source.url === "string" && /^https:\/\//.test(vulnerability.source.url) ? vulnerability.source.url : undefined;
    for (const affected of Array.isArray(vulnerability.affects) ? vulnerability.affects : []) {
      const componentId = isRecord(affected) && typeof affected.ref === "string" ? idByRef.get(affected.ref) : undefined;
      if (!componentId) continue;
      findings.push({
        id: `cdx-vuln-${String(findings.length + 1).padStart(5, "0")}`,
        kind: "vulnerability",
        severity,
        confidence: "high",
        componentId,
        summary: text(vulnerability.description, 1_000) ?? text(vulnerability.detail, 1_000) ?? `${advisory ?? "An advisory"} affects this component.`,
        ...(advisory ? { advisoryId: advisory } : {}),
        ...(url && url.length <= 1_000 ? { sourceUrl: url } : {})
      });
    }
  }
  const metadata = isRecord(value.metadata) ? value.metadata : {};
  const tools = Array.isArray(metadata.tools) ? metadata.tools : isRecord(metadata.tools) && Array.isArray(metadata.tools.components) ? metadata.tools.components : [];
  const tool = tools.find(isRecord);
  const generatedAt = typeof metadata.timestamp === "string" && Number.isFinite(Date.parse(metadata.timestamp)) ? metadata.timestamp : options.generatedAt;
  return finalize(components, findings, {
    tool: text(tool?.name, 100) ?? "cyclonedx",
    toolVersion: text(tool?.version, 100) ?? "unknown",
    documentFingerprint: options.documentFingerprint
  }, generatedAt);
}
