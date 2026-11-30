import type { ChangeScopePath, ChangeScopeResult } from "./change-scope.js";
import { buildIdentityGraph, createGraphEdgeIdentity } from "./identity-graph.js";
import type { IdentityGraph, IdentityGraphEdge, IdentityGraphNode } from "./identity-graph.js";
import { buildImportGraph } from "./import-graph.js";
import type { MigrationCompatibility, MigrationStep } from "./migration.js";
import type { RepoMap } from "./types.js";

/** A derived step: everything FixMap can evidence, with the human safety decisions left blank. */
export type MigrationDraftStep = Omit<MigrationStep, "compatibility" | "rollback"> & {
  compatibility: { mode: MigrationCompatibility["mode"] | ""; reason: string; exitCriteria?: string };
  rollback: { trigger: string; action: string };
};

export type MigrationDraft = {
  migrationInputVersion: 1;
  draft: {
    source: "change-scope";
    anchors: string[];
    /** Why each step waits for another: the first observed import or declared dependency. */
    ordering: Array<{ stepId: string; dependsOn: string; reason: string }>;
    /** Per step, the fields a person must fill before `fixmap migrate` accepts the input. */
    incomplete: Array<{ stepId: string; fields: Array<"compatibility" | "rollback" | "tests"> }>;
    note: string;
  };
  graph: IdentityGraph;
  steps: MigrationDraftStep[];
};

const MANIFEST = /(?:^|\/)(?:package\.json|pyproject\.toml|setup\.py|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|composer\.json|[^/]+\.gemspec|[^/]+\.csproj)$/;

/**
 * Derive a migration input from a change-scope result: one step per package root that holds
 * selected files (packages joined by an import cycle share a step), ordered providers first along
 * observed imports between selected files. Affected files become impacts of the step they were
 * reached from, contract files among a step's files become its contracts, and test routes whose
 * related files touch a step become its tests. Compatibility and rollback are never derived: they
 * stay blank, so `fixmap migrate` refuses the draft until a person decides them.
 */
export function deriveMigrationDraft(repo: Pick<RepoMap, "files">, scope: ChangeScopeResult): MigrationDraft {
  if (scope.changeScopeVersion !== 1) throw new Error("Migration drafts require a version-1 change scope.");
  if (scope.selected.length === 0) throw new Error("Migration drafts require at least one resolved selected path.");
  const scopePaths = [...scope.selected, ...scope.affected];
  const pathSet = new Set(scopePaths.map((entry) => entry.path));
  const identityByPath = new Map(scopePaths.map((entry) => [entry.path, entry.identity]));

  // The whole repository resolves imports (manifests, tsconfig, go.mod), as change-scope does; only
  // edges among scope paths are kept, so the graph and the step order rest on the same observed edges.
  const importGraph = buildImportGraph(repo.files);
  const imports: Array<{ from: string; to: string }> = [];
  for (const [from, targets] of importGraph.imports) {
    if (!pathSet.has(from)) continue;
    for (const to of targets) if (pathSet.has(to) && to !== from) imports.push({ from, to });
  }
  imports.sort((left, right) => left.from.localeCompare(right.from) || left.to.localeCompare(right.to));

  const graph = buildIdentityGraph({
    workspace: scope.workspace,
    nodes: [
      { id: scope.repositoryIdentity, kind: "repository", key: scope.repository, derivedFrom: [] },
      ...scopePaths.map((entry): IdentityGraphNode => ({
        id: entry.identity,
        kind: "file",
        key: entry.path,
        repository: scope.repository,
        parent: scope.repositoryIdentity,
        derivedFrom: []
      }))
    ],
    edges: imports.map(({ from, to }): IdentityGraphEdge => {
      const fromId = identityByPath.get(from)!;
      const toId = identityByPath.get(to)!;
      return {
        id: createGraphEdgeIdentity("imports", fromId, toId),
        kind: "imports",
        from: fromId,
        to: toId,
        confidence: "high",
        reason: `${from} imports ${to}.`,
        derivedFrom: []
      };
    })
  });

  // Group selected files by their nearest package root.
  const roots = repo.files.filter((file) => MANIFEST.test(file.path))
    .map((file) => directoryOf(file.path))
    .sort((left, right) => right.length - left.length);
  const rootOf = (path: string) => roots.find((root) => root !== "." && path.startsWith(`${root}/`)) ?? ".";
  const groupOfSelected = new Map(scope.selected.map((entry) => [entry.path, rootOf(entry.path)]));
  const groupKeys = [...new Set(groupOfSelected.values())].sort();

  // Provider-first order: a package whose non-test code imports another selected package, or whose
  // package.json declares it as a runtime dependency, depends on it. The first reason seen is kept.
  const groupSet = new Set(groupKeys);
  const groupEdges = new Map(groupKeys.map((key) => [key, new Set<string>()]));
  const ordering = new Map<string, string>();
  const link = (consumer: string, provider: string, reason: string) => {
    if (consumer === provider || !groupSet.has(consumer) || !groupSet.has(provider)) return;
    groupEdges.get(consumer)!.add(provider);
    if (!ordering.has(`${consumer}\0${provider}`)) ordering.set(`${consumer}\0${provider}`, reason);
  };
  const testPaths = new Set(repo.files.filter((file) => file.isTest).map((file) => file.path));
  for (const [from, targets] of [...importGraph.imports].sort(([left], [right]) => left.localeCompare(right))) {
    if (testPaths.has(from)) continue;
    for (const to of [...targets].sort()) link(rootOf(from), rootOf(to), `${from} imports ${to}.`);
  }
  const rootByName = new Map<string, string>();
  const declared = new Map<string, string[]>();
  for (const manifest of repo.files.filter((file) => /(?:^|\/)package\.json$/.test(file.path) && groupSet.has(directoryOf(file.path)))) {
    const root = directoryOf(manifest.path);
    try {
      const parsed = JSON.parse(manifest.textSample) as Record<string, unknown>;
      if (typeof parsed.name === "string") rootByName.set(parsed.name, root);
      declared.set(root, ["dependencies", "peerDependencies", "optionalDependencies"]
        .flatMap((section) => Object.keys((parsed[section] ?? {}) as Record<string, unknown>)));
    } catch {
      // An unparseable manifest contributes no declared dependency.
    }
  }
  for (const [root, names] of declared) {
    for (const name of names) {
      const provider = rootByName.get(name);
      if (provider) link(root, provider, `${root === "." ? "" : `${root}/`}package.json depends on ${name}.`);
    }
  }
  const components = stronglyConnected(groupKeys, groupEdges);
  const componentOf = new Map<string, number>();
  components.forEach((members, index) => members.forEach((member) => componentOf.set(member, index)));
  const stepIds = uniqueStepIds(components);

  // Affected files join the step they were reached from, nearest first.
  const stepOfPath = new Map<string, number>();
  for (const [path, group] of groupOfSelected) stepOfPath.set(path, componentOf.get(group)!);
  const affected = [...scope.affected].sort((left, right) => left.distance - right.distance || left.path.localeCompare(right.path));
  for (const entry of affected) {
    const step = predecessors(entry).map((path) => stepOfPath.get(path)).find((value) => value !== undefined);
    if (step !== undefined) stepOfPath.set(entry.path, step);
  }

  const steps = components.map((members, index): MigrationDraftStep => {
    const edits = scope.selected.filter((entry) => stepOfPath.get(entry.path) === index);
    const impacts = scope.affected.filter((entry) => stepOfPath.get(entry.path) === index);
    const stepPaths = new Set([...edits, ...impacts].map((entry) => entry.path));
    const dependsOn = [...new Set(members.flatMap((member) => [...groupEdges.get(member)!]
      .map((provider) => componentOf.get(provider)!)
      .filter((component) => component !== index)))]
      .map((component) => stepIds[component]!).sort();
    const tests = scope.testRoutes
      .filter((route) => route.relatedFiles.some((path) => stepPaths.has(path)))
      .map((route) => ({ command: route.command, reason: route.reason }));
    const where = members.map((member) => member === "." ? "the repository root" : member).join(", ");
    return {
      id: stepIds[index]!,
      summary: `Change ${edits.length.toLocaleString()} selected ${edits.length === 1 ? "file" : "files"} in ${where}.`,
      dependsOn,
      edits: edits.map((entry) => entry.identity).sort(),
      impacts: impacts.map((entry) => entry.identity).sort(),
      contracts: [...new Set(scope.contracts.filter((contract) => stepPaths.has(contract.path))
        .map((contract) => identityByPath.get(contract.path)!))].sort(),
      compatibility: { mode: "", reason: "" },
      tests: uniqueTests(tests),
      rollback: { trigger: "", action: "" }
    };
  }).sort((left, right) => left.id.localeCompare(right.id));

  return {
    migrationInputVersion: 1,
    draft: {
      source: "change-scope",
      anchors: scope.anchors.map((anchor) => `${anchor.operation} ${anchor.path}`),
      ordering: steps.flatMap((step) => step.dependsOn.map((dependency) => {
        const consumer = components[stepIds.indexOf(step.id)]!;
        const provider = components[stepIds.indexOf(dependency)]!;
        const reason = consumer.flatMap((left) => provider.map((right) => ordering.get(`${left}\0${right}`)))
          .find((entry): entry is string => entry !== undefined)!;
        return { stepId: step.id, dependsOn: dependency, reason };
      })),
      incomplete: steps.map((step) => ({
        stepId: step.id,
        fields: [
          "compatibility" as const,
          "rollback" as const,
          ...(step.tests.length === 0 ? ["tests" as const] : [])
        ]
      })),
      note: "Derived from observed imports, change-scope traversal, contracts and test routes. Compatibility strategy, exit criteria and rollback are decisions FixMap does not make: fill them (and any missing tests), then run `fixmap migrate --input` on this file."
    },
    graph,
    steps
  };
}

function directoryOf(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
}

/** The scope paths this affected path was reached from, per its traversal evidence. */
function predecessors(entry: ChangeScopePath): string[] {
  return entry.evidence.flatMap((evidence) => {
    if (evidence.kind === "dependency") return evidence.from ? [evidence.from] : [];
    if (evidence.kind === "dependent") return [evidence.to];
    return [evidence.from, evidence.to].filter((path): path is string => path !== undefined && path !== entry.path);
  }).sort();
}

/** Tarjan's algorithm; components come out in reverse topological order and are re-sorted by name. */
function stronglyConnected(keys: readonly string[], edges: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const result: string[][] = [];
  const visit = (key: string): void => {
    index.set(key, counter);
    low.set(key, counter);
    counter += 1;
    stack.push(key);
    onStack.add(key);
    for (const next of [...(edges.get(key) ?? [])].sort()) {
      if (!index.has(next)) {
        visit(next);
        low.set(key, Math.min(low.get(key)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(key, Math.min(low.get(key)!, index.get(next)!));
      }
    }
    if (low.get(key) === index.get(key)) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== key);
      result.push(component.sort());
    }
  };
  for (const key of keys) if (!index.has(key)) visit(key);
  return result.sort((left, right) => left[0]!.localeCompare(right[0]!));
}

function uniqueStepIds(components: readonly string[][]): string[] {
  const used = new Set<string>();
  return components.map((members) => {
    const base = members.map((member) => member === "." ? "root" : member.replace(/[^A-Za-z0-9._:-]+/g, "-")).join("+")
      .replace(/\+/g, "_").replace(/^[^A-Za-z0-9]+/, "").slice(0, 100) || "step";
    let id = base;
    for (let suffix = 2; used.has(id); suffix += 1) id = `${base}-${suffix}`;
    used.add(id);
    return id;
  });
}

function uniqueTests(tests: Array<{ command: string; reason: string }>): Array<{ command: string; reason: string }> {
  const seen = new Set<string>();
  return tests.filter((test) => {
    const key = `${test.command}\0${test.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((left, right) => left.command.localeCompare(right.command) || left.reason.localeCompare(right.reason));
}
