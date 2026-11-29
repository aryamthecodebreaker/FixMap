import { argumentsCarrySecret, argumentsLogWholeObject, identifierWords, isSensitiveIdentifier, taintedNames } from "./sensitive-identifiers.js";
import { buildImportGraph } from "./import-graph.js";
import type { EvidenceItem, EvidenceProvider, EvidenceProviderResult, EvidenceRelationship } from "./evidence.js";
import type { RepoFile, RepoMap } from "./types.js";

export type SensitiveDataCategory = "credential" | "token" | "pii" | "payment";
export type SensitiveSinkCategory = "logging" | "network" | "storage" | "analytics";

type SignalRule<T extends string> = { id: string; category: T; pattern: RegExp };
type ClassifiedFile = {
  file: RepoFile;
  sources: SensitiveDataCategory[];
  sinks: SensitiveSinkCategory[];
  /** Sink categories whose calls in this file receive secret data in their arguments. */
  secretSinks: SensitiveSinkCategory[];
  /** Secret names that reach those sink calls (a pulled import flow must share one with its source). */
  secretNames: string[];
  /** Function names this file defines, for matching calls into it from importers (wrappers). */
  functions: string[];
};

const MAX_ANALYZED_FILES = 5_000;
const MAX_RELATIONSHIPS = 10_000;
export const SENSITIVE_DATA_PROVIDER_ID = "fixmap-sensitive-data";
export const SENSITIVE_DATA_PROVIDER_VERSION = "1.0.0";
const PROVIDER_VERSION = SENSITIVE_DATA_PROVIDER_VERSION;

const SOURCE_RULES: readonly SignalRule<SensitiveDataCategory>[] = [
  // Matched inside identifiers too (has_password, dbPassword, apiKey): code names secrets that way.
  { id: "credential-password", category: "credential", pattern: /(?:password|passwd|passphrase|credential|secret(?!ary)|api[_-]?key|private[_-]?key|access[_-]?key)/i },
  { id: "token-auth", category: "token", pattern: /(?:access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?token|bearer|authorization|jwt)/i },
  { id: "pii-contact", category: "pii", pattern: /\b(?:email[_-]?address|phone[_-]?number|date[_-]?of[_-]?birth|social[_-]?security|ssn)\b/i },
  { id: "payment-card", category: "payment", pattern: /\b(?:card[_-]?number|payment[_-]?method|cvv|cvc|iban)\b/i }
];

const SINK_RULES: readonly SignalRule<SensitiveSinkCategory>[] = [
  // Log calls in every supported language: JS console, Python logging, Go log/slog, Java and Kotlin
  // loggers and System.out, C# ILogger and Console, Rust print/tracing macros, PHP error_log and PSR-3
  // loggers, and an f-suffixed formatting log method on any receiver (terminal.Infof). Plain
  // .info(/.error( on any receiver doubled the flagged share on development run 8 (toasts, test
  // helpers), and bare print( and fmt.Print flagged 18% on run 2 (mostly CLI output), so both stay out.
  { id: "sink-log", category: "logging", pattern: /(?:\bconsole\.(?:log|info|warn|error|debug)\s*\(|(?:\b|\$this->|_)(?:logger|log|logging|slog|zap|tracing)\s*(?:\.|::|->)\s*(?:debug|info|infof|warn|warnf|warning|error|errorf|trace|fatal|critical|printf|println|print|log\w*)\s*!?\s*\(|\b(?:println|eprintln|print|info|debug|warn|error|trace)!\s*\(|\bConsole\.Write(?:Line)?\s*\(|\bSystem\.(?:out|err)\.print(?:ln|f)?\s*\(|\berror_log\s*\(|\b[A-Za-z_]\w*\s*(?:\.|::|->)\s*(?:infof|debugf|warnf|warningf|errorf|tracef|fatalf)\s*\()/i },
  { id: "sink-network", category: "network", pattern: /\b(?:fetch|axios\.(?:get|post|put|patch)|requests\.(?:get|post|put|patch)|httpClient\.(?:get|post|put|patch)|sendRequest)\s*\(/i },
  { id: "sink-storage", category: "storage", pattern: /\b(?:writeFile|localStorage\.setItem|sessionStorage\.setItem|\.save|\.persist|INSERT\s+INTO|UPDATE\s+[^\s]+\s+SET)\b/i },
  { id: "sink-analytics", category: "analytics", pattern: /\b(?:analytics\.(?:track|identify)|telemetry\.(?:track|capture)|captureEvent|trackEvent)\s*\(/i }
];

/**
 * Local lexical and import-structure evidence. This is deliberately not a taint engine:
 * it never claims that a value flowed, that a sink is unsafe, or that unmatched code is safe.
 */
export const sensitiveDataFlowEvidenceProvider: EvidenceProvider = {
  id: SENSITIVE_DATA_PROVIDER_ID,
  version: PROVIDER_VERSION,
  capabilities: { network: "never", executesCode: false },
  collect({ repo }): EvidenceProviderResult {
    return collectSensitiveDataSignals(repo);
  }
};

/** Synchronous core of the provider, shared by Plan and Verify report attachment. */
export function collectSensitiveDataSignals(repo: Pick<RepoMap, "root" | "files">): EvidenceProviderResult {
  const codeFiles = repo.files.filter((file) => file.kind === "code");
  const eligible = codeFiles.filter((file) => file.textSampleComplete !== false && file.contentFingerprint);
  const selected = eligible.slice(0, MAX_ANALYZED_FILES);
  const classified = selected.map(classifyFile).filter((entry) => entry.sources.length > 0 || entry.sinks.length > 0);
  const exact = classified;
  const skippedFiles = codeFiles.length - selected.length;
  const items: EvidenceItem[] = [scopeItem(repo.root, selected.length, skippedFiles)];
  const itemId = new Map<string, string>();

  for (const entry of exact) {
    for (const category of entry.sources) {
      const id = stableId("source", category, entry.file.path);
      itemId.set(key(entry.file.path, "source", category), id);
      items.push(fileItem(id, entry.file, "source", category));
    }
    for (const category of entry.sinks) {
      const id = stableId("sink", category, entry.file.path);
      itemId.set(key(entry.file.path, "sink", category), id);
      items.push(fileItem(id, entry.file, "sink", category));
    }
  }

  const relationships: EvidenceRelationship[] = [];
  const relationshipIds = new Set<string>();
  for (const entry of exact) {
    for (const source of entry.sources) for (const sink of entry.sinks) {
      // Within a file, a sink counts only when its own call receives secret data.
      if (!entry.secretSinks.includes(sink)) continue;
      pushRelationship(relationships, relationshipIds, {
        from: itemId.get(key(entry.file.path, "source", source))!,
        to: itemId.get(key(entry.file.path, "sink", sink))!,
        relation: "same-file-sensitive-signal-and-sink",
        reason: `${entry.file.path} contains both ${source} vocabulary and a ${sink} call pattern; value flow was not verified.`
      });
    }
  }

  const graph = buildImportGraph(repo.files);
  const byPath = new Map(exact.map((entry) => [entry.file.path, entry]));
  for (const [fromPath, targets] of graph.imports) {
    const from = byPath.get(fromPath);
    if (!from) continue;
    for (const toPath of targets) {
      const to = byPath.get(toPath);
      if (!to) continue;
      // `from` imports `to`: a secret pushed into `to`'s functions, or pulled from `to` into a sink in `from`.
      connectAcrossImport(relationships, relationshipIds, itemId, from, to, false);
      connectAcrossImport(relationships, relationshipIds, itemId, to, from, true);
    }
  }
  return {
    items: items.sort((a, b) => a.id.localeCompare(b.id)),
    relationships: relationships.slice(0, MAX_RELATIONSHIPS).sort((a, b) => a.id.localeCompare(b.id))
  };
}

/**
 * First 1-based line on which any of the given rules matches, so reports can point at a
 * location without quoting it. Returns undefined when no single line matches.
 */
export function sensitiveSignalLine(text: string, ruleIds: readonly string[]): number | undefined {
  const rules = [...SOURCE_RULES, ...SINK_RULES].filter((rule) => ruleIds.includes(rule.id));
  if (rules.length === 0) return undefined;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (rules.some((rule) => rule.pattern.test(lines[index]!))) return index + 1;
  }
  return undefined;
}

function classifyFile(file: RepoFile): ClassifiedFile {
  const sinks = categories(file.textSample, SINK_RULES);
  return {
    file,
    sources: categories(file.textSample, SOURCE_RULES),
    sinks,
    // A sink and secret vocabulary that merely share a file flagged 15% of each repository on the
    // bench. A relationship needs the secret to reach that sink's call (or a wrapper's, via imports).
    ...secretSinksOf(file.textSample, sinks),
    functions: sinks.length > 0 ? definedFunctions(file.textSample) : []
  };
}

const MAX_WRAPPER_FUNCTIONS = 50;
const NOT_FUNCTION_NAMES = new Set(["if", "for", "while", "switch", "catch", "return", "new", "function", "async", "await"]);

/**
 * Words that name a function whose job is to log, send or store something. A file's other functions
 * (New, Get, Set, handle...) are not wrappers: counting every call into an imported Go package as a
 * flow flagged up to a quarter of a repository on development run 10.
 */
const WRAPPER_WORDS = new Set(["log", "logger", "write", "writer", "print", "emit", "send", "post", "track", "audit", "report", "trace",
  "debug", "info", "warn", "warning", "error", "notify", "publish", "save", "store", "persist", "record", "upload", "dump"]);

/** Names of the logging/sending/storing functions a file defines, across the supported languages (lexical, bounded). */
function definedFunctions(text: string): string[] {
  const names = new Set<string>();
  const pattern = /\bfunction\s+([A-Za-z_]\w*)|\bdef\s+([A-Za-z_]\w*)|\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)|\bfn\s+([A-Za-z_]\w*)|\b(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>|\b(?:public|private|protected|internal|static)\s+(?:[\w<>[\],.?]+\s+)+([A-Za-z_]\w*)\s*\(/g;
  for (const match of text.matchAll(pattern)) {
    const name = match.slice(1).find(Boolean);
    if (name && !NOT_FUNCTION_NAMES.has(name) && identifierWords(name).some((word) => WRAPPER_WORDS.has(word))) names.add(name);
    if (names.size >= MAX_WRAPPER_FUNCTIONS) break;
  }
  return [...names];
}

/** Whether the text calls one of `names` with secret vocabulary in its arguments. */
function callsWithSecret(text: string, names: readonly string[]): boolean {
  if (names.length === 0) return false;
  const tainted = taintedNames(text);
  const lines = text.split("\n");
  const call = new RegExp(`\\b(?:${names.map((name) => name.replace(/[$]/g, "\\$")).join("|")})\\s*\\(`);
  return lines.some((line, index) => {
    const match = call.exec(line);
    if (!match) return false;
    const argumentsText = [line.slice(match.index + match[0].length), ...lines.slice(index + 1, index + LOG_ARGUMENT_LINES)].join("\n");
    return argumentsCarrySecret(argumentsText, tainted) || argumentsLogWholeObject(argumentsText);
  });
}

const LOG_ARGUMENT_LINES = 3;

/**
 * Whether any call matching `rule` receives secret data in its arguments (its line and the next
 * two, for wrapped calls). Logging also counts a whole credential-carrying object (req, config, env).
 */
function sinkCallReceivesSecret(text: string, rule: SignalRule<SensitiveSinkCategory>, tainted: ReadonlySet<string>, names: Set<string>): boolean {
  const lines = text.split("\n");
  const call = new RegExp(rule.pattern.source, "i");
  let receives = false;
  lines.forEach((line, index) => {
    const match = call.exec(line);
    if (!match) return;
    const argumentsText = [line.slice(match.index + match[0].length), ...lines.slice(index + 1, index + LOG_ARGUMENT_LINES)].join("\n");
    if (!argumentsCarrySecret(argumentsText, tainted) && !(rule.category === "logging" && argumentsLogWholeObject(argumentsText))) return;
    receives = true;
    for (const name of argumentsText.match(/[A-Za-z_$][\w$]*/g) ?? []) if (isSensitiveIdentifier(name) && names.size < MAX_SECRET_NAMES) names.add(name);
  });
  return receives;
}

const MAX_SECRET_NAMES = 50;

/**
 * Sink categories whose calls in `text` receive secret data, directly or through an earlier
 * assignment, and the secret names those calls receive (for matching a flow across an import).
 */
function secretSinkCategories(text: string, sinks: readonly SensitiveSinkCategory[]): { categories: SensitiveSinkCategory[]; names: string[] } {
  if (sinks.length === 0) return { categories: [], names: [] };
  const tainted = taintedNames(text);
  const names = new Set<string>();
  const categories = SINK_RULES.filter((rule) => sinks.includes(rule.category) && sinkCallReceivesSecret(text, rule, tainted, names)).map((rule) => rule.category);
  return { categories, names: [...names] };
}

function categories<T extends string>(text: string, rules: readonly SignalRule<T>[]): T[] {
  return [...new Set(rules.filter((rule) => rule.pattern.test(text)).map((rule) => rule.category))].sort();
}

function scopeItem(repository: string, scannedFiles: number, skippedFiles: number): EvidenceItem {
  return {
    id: "scope",
    kind: "security",
    summary: "Approximate sensitive-data indicators from local lexical and import-structure analysis; this is not a complete security or taint-flow proof.",
    confidence: "low",
    subjects: [{ kind: "repository", repository }],
    metadata: {
      analysis: "lexical-signals-and-direct-import-structure",
      completeness: "not-a-security-proof",
      scannedFiles,
      skippedFiles
    }
  };
}

function fileItem(
  id: string,
  file: RepoFile,
  role: "source" | "sink",
  category: SensitiveDataCategory | SensitiveSinkCategory
): EvidenceItem {
  const rules = role === "source" ? SOURCE_RULES : SINK_RULES;
  const matchedRuleIds = rules
    .filter((rule) => rule.category === category && rule.pattern.test(file.textSample))
    .map((rule) => rule.id)
    .join(",");
  return {
    id,
    kind: "security",
    summary: `Possible sensitive-data ${role} indicator (${category}) in ${file.path}; lexical evidence only.`,
    confidence: "low",
    subjects: [{ kind: "file", path: file.path }],
    metadata: {
      role,
      category,
      matchedRuleIds,
      sourceFingerprint: file.contentFingerprint!,
      detectorVersion: PROVIDER_VERSION,
      completeness: "not-a-security-proof"
    }
  };
}

function connectAcrossImport(
  relationships: EvidenceRelationship[],
  relationshipIds: Set<string>,
  ids: ReadonlyMap<string, string>,
  sourceEntry: ClassifiedFile,
  sinkEntry: ClassifiedFile,
  sinkImportsSource: boolean
): void {
  for (const source of sourceEntry.sources) for (const sink of sinkEntry.sinks) {
    // Across an import, secret data must move: pushed into one of the sink file's functions
    // (write(password)), or pulled from the source by a sink file whose own sink call receives secret
    // data (import { emailAddress } ... analytics.track(emailAddress)). Naming a secret and importing
    // a module that logs or sends is not a flow.
    const pushed = !sinkImportsSource && callsWithSecret(sourceEntry.file.textSample, sinkEntry.functions);
    const pulled = sinkImportsSource && sinkEntry.secretSinks.includes(sink) &&
      sinkEntry.secretNames.some((name) => mentionsName(sourceEntry.file.textSample, name));
    if (!pushed && !pulled) continue;
    pushRelationship(relationships, relationshipIds, {
      from: ids.get(key(sourceEntry.file.path, "source", source))!,
      to: ids.get(key(sinkEntry.file.path, "sink", sink))!,
      relation: "structurally-connected-sensitive-signal",
      reason: `${sourceEntry.file.path} and ${sinkEntry.file.path} are directly import-connected; runtime data transfer was not verified.`
    });
  }
}

function pushRelationship(
  relationships: EvidenceRelationship[],
  relationshipIds: Set<string>,
  input: Pick<EvidenceRelationship, "from" | "to" | "relation" | "reason">
): void {
  if (relationships.length >= MAX_RELATIONSHIPS) return;
  const id = stableId(input.relation, input.from, input.to);
  if (relationshipIds.has(id)) return;
  relationshipIds.add(id);
  relationships.push({ id, ...input, confidence: "low" });
}

function key(path: string, role: "source" | "sink", category: string): string {
  return `${path}\0${role}\0${category}`;
}

function stableId(...values: string[]): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(values.join("\0"))) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `signal-${hash.toString(16).padStart(16, "0")}`;
}

function secretSinksOf(text: string, sinks: readonly SensitiveSinkCategory[]): { secretSinks: SensitiveSinkCategory[]; secretNames: string[] } {
  const { categories, names } = secretSinkCategories(text, sinks);
  return { secretSinks: categories, secretNames: names };
}

/** Whether `text` contains `name` as a whole identifier. */
function mentionsName(text: string, name: string): boolean {
  let from = text.indexOf(name);
  while (from !== -1) {
    const before = text[from - 1] ?? " ";
    const after = text[from + name.length] ?? " ";
    if (!/[\w$]/.test(before) && !/[\w$]/.test(after)) return true;
    from = text.indexOf(name, from + 1);
  }
  return false;
}
