import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { scanRepoAtRef } from "./architecture-history.js";
import type { HistoricalRepoMap } from "./architecture-history.js";
import { buildCapabilityMap, capabilityStoreFromRepo } from "./capabilities.js";
import type { CapabilityDefinition, CapabilityMap } from "./capabilities.js";
import { markdownCode } from "./markdown.js";

const exec = promisify(execFile);

export type CapabilityRefSnapshot = {
  requestedRef: string;
  commit: string;
  state: "present" | "absent";
  capability?: CapabilityDefinition;
  map?: CapabilityMap;
  testAssociations: Array<{ path: string; sourceFingerprint: string }>;
  reason?: string;
};

export type CapabilityPathRename = {
  from: string;
  to: string;
  /** The renamed file's content fingerprint differs between the two refs. */
  contentChanged: boolean;
};

export type CapabilityPathDiff = {
  added: string[];
  removed: string[];
  modified: string[];
  unchanged: string[];
  /** Paths Git reports as renamed between the two commits; they appear in neither added nor removed. */
  renamed: CapabilityPathRename[];
};

/**
 * An anchor whose file Git reports as renamed between the two refs. `followed` is true when the
 * capability definition at the newer ref anchors the new path, so the capability keeps its scope;
 * false when the definition still names the old path (a stale anchor the owner should update).
 */
export type CapabilityAnchorRename = {
  operation: "touch" | "add";
  from: string;
  to: string;
  followed: boolean;
};

export type CapabilityEntityDiff = {
  added: string[];
  removed: string[];
  modified: string[];
  unchanged: string[];
};

export type CapabilityHistoryDiff = {
  capabilityHistoryVersion: 1;
  id: string;
  from: CapabilityRefSnapshot;
  to: CapabilityRefSnapshot;
  definitionChanged: boolean;
  selected: CapabilityPathDiff;
  affected: CapabilityPathDiff;
  contracts: CapabilityEntityDiff;
  decisions: CapabilityEntityDiff;
  testAssociations: CapabilityEntityDiff;
  reviewers: CapabilityEntityDiff;
  architectureFindings: CapabilityEntityDiff;
  anchorRenames: CapabilityAnchorRename[];
  summary: string;
};

/** Compare two exact committed capability maps without checkout or worktree mutation. */
export async function compareCapabilityRefs(input: {
  repoRoot: string;
  id: string;
  fromRef: string;
  toRef: string;
  asOf: string;
}): Promise<CapabilityHistoryDiff> {
  if (!Number.isFinite(Date.parse(input.asOf))) throw new Error("Capability history requires a valid asOf timestamp.");
  const id = input.id.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) throw new Error("Capability history requires a valid capability id.");
  const [historicalFrom, historicalTo] = await Promise.all([
    scanRepoAtRef({ repoRoot: input.repoRoot, ref: input.fromRef }),
    scanRepoAtRef({ repoRoot: input.repoRoot, ref: input.toRef })
  ]);
  const from = capabilitySnapshot(historicalFrom, id, input.asOf);
  const to = capabilitySnapshot(historicalTo, id, input.asOf);
  const renames = await gitRenames(input.repoRoot, from.commit, to.commit);
  const selected = comparePaths(from.map?.scope.selected ?? [], to.map?.scope.selected ?? [], renames);
  const affected = comparePaths(from.map?.scope.affected ?? [], to.map?.scope.affected ?? [], renames);
  const anchorRenames = (from.capability?.anchors ?? []).flatMap((anchor): CapabilityAnchorRename[] => {
    const renamedTo = renames.get(anchor.path);
    if (!renamedTo) return [];
    const followed = (to.capability?.anchors ?? []).some((entry) => entry.path === renamedTo);
    return [{ operation: anchor.operation, from: anchor.path, to: renamedTo, followed }];
  });
  const contracts = compareEntities(
    from.map?.scope.contracts.map((entry) => ({ id: entry.id, fingerprint: `${entry.sourceFingerprint}\0${canonicalize(entry.entries)}` })) ?? [],
    to.map?.scope.contracts.map((entry) => ({ id: entry.id, fingerprint: `${entry.sourceFingerprint}\0${canonicalize(entry.entries)}` })) ?? []
  );
  const decisions = compareEntities(
    from.map?.scope.decisions.map((entry) => ({ id: entry.id, fingerprint: entry.sourceFingerprint })) ?? [],
    to.map?.scope.decisions.map((entry) => ({ id: entry.id, fingerprint: entry.sourceFingerprint })) ?? []
  );
  const testAssociations = compareEntities(
    from.testAssociations.map((entry) => ({ id: entry.path, fingerprint: entry.sourceFingerprint })),
    to.testAssociations.map((entry) => ({ id: entry.path, fingerprint: entry.sourceFingerprint }))
  );
  const reviewers = compareEntities(reviewerEntities(from.map), reviewerEntities(to.map));
  const architectureFindings = compareEntities(findingEntities(from.map), findingEntities(to.map));
  const definitionChanged = canonicalize(from.capability ?? null) !== canonicalize(to.capability ?? null);
  const totalChanges = [selected, affected, contracts, decisions, testAssociations, reviewers, architectureFindings]
    .reduce((total, diff) => total + diff.added.length + diff.removed.length + diff.modified.length, definitionChanged ? 1 : 0) +
    selected.renamed.length + affected.renamed.length;
  const stale = to.state === "present" ? anchorRenames.filter((entry) => !entry.followed) : [];
  const staleNote = stale.length === 0
    ? ""
    : ` ${stale.length === 1 ? "Anchor" : "Anchors"} ${stale.map((entry) => `${entry.from} -> ${entry.to}`).join(", ")} ${stale.length === 1 ? "was" : "were"} renamed, but the definition at ${to.commit} still names the old ${stale.length === 1 ? "path" : "paths"}; update the capability anchors.`;
  return {
    capabilityHistoryVersion: 1,
    id,
    from,
    to,
    definitionChanged,
    selected,
    affected,
    contracts,
    decisions,
    testAssociations,
    reviewers,
    architectureFindings,
    anchorRenames,
    summary: (totalChanges === 0
      ? `Capability ${id} has no evidenced change between ${from.commit} and ${to.commit}.`
      : `Capability ${id} has ${totalChanges.toLocaleString()} evidenced ${totalChanges === 1 ? "change" : "changes"} between ${from.commit} and ${to.commit}.`) + staleNote
  };
}

export function renderCapabilityHistoryMarkdown(diff: CapabilityHistoryDiff): string {
  const lines = [
    `# FixMap Capability Diff: ${diff.id}`,
    "",
    diff.summary,
    "",
    `From ${markdownCode(diff.from.requestedRef)} at ${markdownCode(diff.from.commit)}: ${diff.from.state}.`,
    `To ${markdownCode(diff.to.requestedRef)} at ${markdownCode(diff.to.commit)}: ${diff.to.state}.`,
    `Definition changed: ${diff.definitionChanged ? "yes" : "no"}.`,
    "",
    "## Selected scope",
    "",
    ...renderDiff(diff.selected),
    "",
    "## Structural consequences",
    "",
    ...renderDiff(diff.affected),
    "",
    "## Contracts",
    "",
    ...renderDiff(diff.contracts),
    "",
    "## Decisions",
    "",
    ...renderDiff(diff.decisions),
    "",
    "## Test associations",
    "",
    ...renderDiff(diff.testAssociations),
    "",
    "## Reviewers",
    "",
    ...renderDiff(diff.reviewers),
    "",
    "## Architecture findings",
    "",
    ...renderDiff(diff.architectureFindings),
    "",
    "## Anchor renames",
    "",
    ...(diff.anchorRenames.length > 0
      ? diff.anchorRenames.map((entry) => `- ${entry.operation} ${markdownCode(entry.from)} -> ${markdownCode(entry.to)}: ${entry.followed ? "definition follows the new path" : "definition still names the old path"}`)
      : ["- No anchored file was renamed"]),
    "",
    "Both sides were read from immutable Git objects. FixMap did not check out either ref or interpret product semantics.",
    ""
  ];
  return lines.join("\n");
}

function capabilitySnapshot(historical: HistoricalRepoMap, id: string, asOf: string): CapabilityRefSnapshot {
  const loaded = capabilityStoreFromRepo(historical.repo);
  if (!loaded) {
    return {
      requestedRef: historical.requestedRef,
      commit: historical.commit,
      state: "absent",
      testAssociations: [],
      reason: ".fixmap/capabilities.json is absent at this ref."
    };
  }
  const capability = loaded.store.capabilities.find((entry) => entry.id === id);
  if (!capability) {
    return {
      requestedRef: historical.requestedRef,
      commit: historical.commit,
      state: "absent",
      testAssociations: [],
      reason: `Capability ${id} is absent at this ref.`
    };
  }
  const map = buildCapabilityMap(historical.repo, { id, asOf });
  const scopedPaths = new Set([...map.scope.selected, ...map.scope.affected].map((entry) => entry.path));
  const testAssociations = historical.repo.files
    .filter((file) => file.isTest && scopedPaths.has(file.path) && file.contentFingerprint)
    .map((file) => ({ path: file.path, sourceFingerprint: file.contentFingerprint! }))
    .sort((left, right) => left.path.localeCompare(right.path));
  return {
    requestedRef: historical.requestedRef,
    commit: historical.commit,
    state: "present",
    capability,
    map,
    testAssociations
  };
}

/**
 * Renames since the capability store was last committed: committed renames from that commit to
 * HEAD, then staged ones, chained (a -> b -> c gives a -> c). Empty when Git is unavailable, the
 * store was never committed, or nothing was renamed. Read-only.
 */
export async function capabilityRenamesSinceDefinition(repoRoot: string): Promise<Map<string, string>> {
  const git = async (args: string[]) => (await exec("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).stdout;
  try {
    const storeCommit = (await git(["log", "-1", "--format=%H", "--", ".fixmap/capabilities.json"])).trim();
    if (!storeCommit) return new Map();
    const steps: Array<[string, string]> = [];
    // --reverse lists oldest first, so chained renames apply in order.
    const committed = await git(["log", "--reverse", "--format=", "-z", "--name-status", "--find-renames", "--diff-filter=R", `${storeCommit}..HEAD`, "--"]);
    steps.push(...parseRenames(committed));
    steps.push(...parseRenames(await git(["diff", "--cached", "-z", "--name-status", "--find-renames", "--diff-filter=R", "HEAD", "--"])));
    const renames = new Map<string, string>();
    for (const [from, to] of steps) {
      for (const [origin, current] of renames) if (current === from) renames.set(origin, to);
      if (!renames.has(from)) renames.set(from, to);
    }
    return renames;
  } catch {
    return new Map();
  }
}

function parseRenames(stdout: string): Array<[string, string]> {
  const fields = stdout.split("\0");
  const result: Array<[string, string]> = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index++]!.trim();
    if (!status) continue;
    if (status.startsWith("R") || status.startsWith("C")) {
      const from = fields[index++]!;
      const to = fields[index++]!;
      if (status.startsWith("R")) result.push([from, to]);
    } else {
      index++;
    }
  }
  return result;
}

/** Old path -> new path for every file Git detects as renamed between two commits (default similarity). */
async function gitRenames(repoRoot: string, fromCommit: string, toCommit: string): Promise<Map<string, string>> {
  if (fromCommit === toCommit) return new Map();
  const { stdout } = await exec("git", ["diff", "-z", "--name-status", "--find-renames", "--no-ext-diff", fromCommit, toCommit, "--"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024
  });
  return new Map(parseRenames(stdout));
}

function comparePaths(
  previous: Array<{ path: string; sourceFingerprint?: string }>,
  current: Array<{ path: string; sourceFingerprint?: string }>,
  renames: ReadonlyMap<string, string>
): CapabilityPathDiff {
  const before = new Map(previous.map((entry) => [entry.path, entry.sourceFingerprint ?? "unknown"]));
  const after = new Map(current.map((entry) => [entry.path, entry.sourceFingerprint ?? "unknown"]));
  const result = compareMaps(before, after);
  const added = new Set(result.added);
  for (const path of result.removed) {
    const target = renames.get(path);
    if (target === undefined || !added.has(target)) continue;
    result.renamed.push({ from: path, to: target, contentChanged: before.get(path) !== after.get(target) });
    added.delete(target);
  }
  const renamedFrom = new Set(result.renamed.map((entry) => entry.from));
  result.added = result.added.filter((path) => added.has(path));
  result.removed = result.removed.filter((path) => !renamedFrom.has(path));
  return result;
}

function compareEntities(previous: Array<{ id: string; fingerprint: string }>, current: Array<{ id: string; fingerprint: string }>): CapabilityEntityDiff {
  const { added, removed, modified, unchanged } = compareMaps(
    new Map(previous.map((entry) => [entry.id, entry.fingerprint])),
    new Map(current.map((entry) => [entry.id, entry.fingerprint]))
  );
  return { added, removed, modified, unchanged };
}

function compareMaps(previous: Map<string, string>, current: Map<string, string>): CapabilityPathDiff {
  const keys = [...new Set([...previous.keys(), ...current.keys()])].sort();
  const result: CapabilityPathDiff = { added: [], removed: [], modified: [], unchanged: [], renamed: [] };
  for (const key of keys) {
    if (!previous.has(key)) result.added.push(key);
    else if (!current.has(key)) result.removed.push(key);
    else if (previous.get(key) !== current.get(key)) result.modified.push(key);
    else result.unchanged.push(key);
  }
  return result;
}

function reviewerEntities(map: CapabilityMap | undefined): Array<{ id: string; fingerprint: string }> {
  return (map?.scope.reviewers ?? []).map((reviewer) => ({
    id: reviewer.reviewer,
    fingerprint: canonicalize({ paths: reviewer.paths, evidence: reviewer.evidence })
  }));
}

function findingEntities(map: CapabilityMap | undefined): Array<{ id: string; fingerprint: string }> {
  return (map?.scope.architectureFindings ?? []).map((finding) => ({
    id: `${finding.ruleId}:${finding.code}:${finding.paths.join("|")}`,
    fingerprint: canonicalize(finding)
  }));
}

function renderDiff(diff: CapabilityPathDiff | CapabilityEntityDiff): string[] {
  const lines = [
    ...("renamed" in diff ? diff.renamed : []).map((entry) => `- renamed ${markdownCode(entry.from)} -> ${markdownCode(entry.to)}${entry.contentChanged ? " (content changed)" : ""}`),
    ...diff.added.map((entry) => `- added ${markdownCode(entry)}`),
    ...diff.removed.map((entry) => `- removed ${markdownCode(entry)}`),
    ...diff.modified.map((entry) => `- modified ${markdownCode(entry)}`)
  ];
  return lines.length > 0 ? lines : ["- No evidenced changes"];
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
