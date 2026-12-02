// SARIF 2.1.0 (the format CodeQL, Semgrep, ESLint and most scanners can write) converted into a
// FixMap evidence bundle, so `--evidence` accepts a scanner's own output. Data only: nothing is
// fetched or executed, and every claim stays the scanner's.

type Json = Record<string, unknown>;

export type SarifEvidenceBundle = {
  bundleVersion: 1;
  provider: { id: string; version: string };
  result: {
    items: Array<{
      id: string;
      kind: "security" | "custom";
      summary: string;
      confidence: "high" | "medium" | "low";
      subjects: Array<{ kind: "file"; path: string }>;
      metadata: Record<string, string | number | boolean>;
    }>;
  };
};

const MAX_ITEMS = 5_000;

export function isSarifLog(value: unknown): boolean {
  return isRecord(value) && typeof value.version === "string" && value.version.startsWith("2.") && Array.isArray(value.runs);
}

/** Converts a SARIF log; results without a file location are skipped (they name no file to attach to). */
export function evidenceBundleFromSarif(log: unknown): SarifEvidenceBundle {
  if (!isSarifLog(log)) throw new Error("Not a SARIF 2.x log.");
  const runs = (log as Json).runs as unknown[];
  const tools = runs.map((run) => driver(run)).filter((entry): entry is { name: string; version: string } => entry !== undefined);
  const names = [...new Set(tools.map((tool) => tool.name))];
  const id = names.length === 1 ? providerId(names[0]!) : "sarif";
  const version = names.length === 1 ? (tools[0]!.version || "unknown") : "multiple";
  const items: SarifEvidenceBundle["result"]["items"] = [];
  const used = new Map<string, number>();
  for (const run of runs) {
    if (!isRecord(run) || !Array.isArray(run.results)) continue;
    const tool = driver(run)?.name ?? "sarif";
    const rules = ruleIndex(run);
    for (const result of run.results) {
      if (items.length >= MAX_ITEMS) break;
      if (!isRecord(result)) continue;
      const paths = [...new Set((Array.isArray(result.locations) ? result.locations : [])
        .map((location) => filePath(location)).filter((path): path is string => path !== undefined))];
      if (paths.length === 0) continue;
      const ruleId = typeof result.ruleId === "string" ? result.ruleId : typeof (result.rule as Json | undefined)?.id === "string" ? String((result.rule as Json).id) : "result";
      const rule = rules.get(ruleId);
      const level = typeof result.level === "string" ? result.level : levelFromRule(rule);
      const message = text((result.message as Json | undefined)?.text) || text(((rule?.shortDescription) as Json | undefined)?.text) || ruleId;
      const base = slug(`${tool}:${ruleId}`).slice(0, 110) || "result";
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      const line = startLine(Array.isArray(result.locations) ? result.locations[0] : undefined);
      items.push({
        id: `${base}:${n}`,
        kind: isSecurity(rule, result) ? "security" : "custom",
        summary: message.slice(0, 1_000),
        confidence: level === "error" ? "high" : level === "warning" ? "medium" : "low",
        subjects: paths.slice(0, 100).map((path) => ({ kind: "file" as const, path })),
        metadata: {
          tool: tool.slice(0, 1_000),
          ruleId: ruleId.slice(0, 1_000),
          level,
          ...(line !== undefined ? { startLine: line } : {})
        }
      });
    }
  }
  return { bundleVersion: 1, provider: { id, version: version.slice(0, 100) }, result: { items } };
}

function driver(run: unknown): { name: string; version: string } | undefined {
  const tool = isRecord(run) && isRecord(run.tool) && isRecord(run.tool.driver) ? run.tool.driver : undefined;
  if (!tool || typeof tool.name !== "string" || !tool.name.trim()) return undefined;
  const version = typeof tool.semanticVersion === "string" ? tool.semanticVersion : typeof tool.version === "string" ? tool.version : "";
  return { name: tool.name.trim(), version };
}

function ruleIndex(run: Json): Map<string, Json> {
  const rules = isRecord(run.tool) && isRecord(run.tool.driver) && Array.isArray(run.tool.driver.rules) ? run.tool.driver.rules : [];
  return new Map(rules.filter(isRecord).filter((rule) => typeof rule.id === "string").map((rule) => [rule.id as string, rule]));
}

function levelFromRule(rule: Json | undefined): string {
  const level = isRecord(rule?.defaultConfiguration) ? rule!.defaultConfiguration.level : undefined;
  return typeof level === "string" ? level : "warning";
}

function isSecurity(rule: Json | undefined, result: Json): boolean {
  const properties = [rule?.properties, result.properties].filter(isRecord);
  return properties.some((entry) =>
    entry["security-severity"] !== undefined ||
    (Array.isArray(entry.tags) && entry.tags.some((tag) => typeof tag === "string" && /^(?:security|external\/cwe\/)/i.test(tag))));
}

/** A repository-relative path from a SARIF artifact URI, or undefined for anything outside it. */
function filePath(location: unknown): string | undefined {
  const artifact = isRecord(location) && isRecord(location.physicalLocation) && isRecord(location.physicalLocation.artifactLocation)
    ? location.physicalLocation.artifactLocation : undefined;
  if (!artifact || typeof artifact.uri !== "string") return undefined;
  let uri = artifact.uri.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri) && !uri.startsWith("file:")) return undefined;
  uri = uri.replace(/^file:\/\/[^/]*/i, "").replace(/^file:/i, "");
  let path: string;
  try { path = decodeURIComponent(uri); } catch { return undefined; }
  path = path.replace(/\\/g, "/").replace(/^\.\//, "");
  // Absolute paths cannot be placed in the repository without knowing its root, so they are skipped.
  if (!path || path.startsWith("/") || /^[a-z]:\//i.test(path) || path.split("/").includes("..")) return undefined;
  return path;
}

function startLine(location: unknown): number | undefined {
  const region = isRecord(location) && isRecord(location.physicalLocation) && isRecord(location.physicalLocation.region)
    ? location.physicalLocation.region : undefined;
  return region && Number.isSafeInteger(region.startLine) && (region.startLine as number) > 0 ? region.startLine as number : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function providerId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 64) || "sarif";
}

function slug(value: string): string {
  return value.replace(/[^A-Za-z0-9._:/-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").toLowerCase();
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
