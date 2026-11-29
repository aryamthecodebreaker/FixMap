#!/usr/bin/env node
// Feature bench 6, architecture drift: compares `fixmap history --from <parent> --to <commit>` with
// the drift between two import graphs built by independent tools at the same two commits.
//
//   Go:                 `go list -e -json ./...` for every go.mod (linux, darwin, windows, js/wasm
//                       and wasip1/wasm unioned; Imports, TestImports and XTestImports), compared at package-folder
//                       level because Go imports name packages, not files. Same-folder edges drop.
//   Python:             grimp 3.19 (scripts/architecture-reference/python-graph.py), file level.
//   TypeScript and JS:  dependency-cruiser 18.7.2 with TypeScript 5.9.3, file level, type-only
//                       imports included (--ts-pre-compilation-deps), run from the root and from
//                       every folder with its own tsconfig.json (aliases), edges unioned.
//
// Scope: an edge counts only when both ends are units the reference tool analysed at that commit
// (FixMap edges into files the reference never saw are left out, and so are reference edges into
// committed generated output: node_modules, .git, .venv, .cache and FixMap's generated folders).
// FixMap's edges come from the two snapshots in its history report, filtered the same way.
// Package roots: for Go and JS/TS an edge is scored only when both ends sit under the same nearest
// go.mod or package.json folder. Without installing anything, dependency-cruiser cannot resolve an
// import of a sibling workspace package and go list resolves a sibling module from the module proxy,
// so cross-root edges are counted separately as a diagnostic, never scored.
// A case is unavailable when a reference tool or FixMap fails at either commit.
//
// Usage: node scripts/evaluate-architecture.mjs --split development|held-out|all [--set architecture] [--kinds go,...] [--limit N]
// Needs: ARCH_TOOLS=<dir with node_modules/dependency-cruiser>, PYTHON=<python with grimp>, go.
// Bench tooling only (the Linux held-out workflow); it adds nothing to the FixMap product.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const split = option("--split", "development");
const set = option("--set", "architecture");
const limit = Number(option("--limit", "0"));
const benchDir = resolve(`benchmarks/feature-bench-6/${set}`);
const frozen = JSON.parse(readFileSync(join(benchDir, "cases.json"), "utf8"));
const kinds = option("--kinds", "go,python,typescript,javascript").split(",");
const cases = frozen.cases.filter((entry) => (split === "all" || entry.split === split) && kinds.includes(entry.kind)).slice(0, limit > 0 ? limit : undefined);
const CLI = resolve("packages/cli/dist/cli.js");
const TOOLS = resolve(process.env.ARCH_TOOLS ?? join(tmpdir(), "fixmap-arch-tools"));
const PYTHON = process.env.PYTHON ?? "python3";
const PY_GRAPH = resolve("scripts/architecture-reference/python-graph.py");
const EXCLUDED = new Set([".cache", ".git", ".venv", "node_modules", ".idea", ".netlify", ".next", ".nuxt", ".output",
  ".turbo", ".vercel", ".vscode", "build", "coverage", "dist", "target", "vendor"]);
const excludedPath = (path) => path.split("/").slice(0, -1).some((segment) => EXCLUDED.has(segment));
const DEPCRUISE_EXCLUDE = `(^|/)(${[...EXCLUDED].map((name) => name.replace(/\./g, "\\.")).join("|")})/`;
const JS_SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;

function failure(result) {
  const lines = `${result.stderr || ""}\n${result.stdout || ""}`.split("\n").map((line) => line.trim()).filter(Boolean);
  return (lines.find((line) => /error/i.test(line)) ?? lines[0] ?? `exit ${result.status}`).slice(0, 300);
}
function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024, timeout: 900_000, ...options });
  if (result.error) throw result.error;
  return result;
}
const git = (dir, ...gitArgs) => execFileSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

// ---------- reference graphs: { scope: Set<unit>, edges: Set<"from\tto"> } ----------
function goReference(dir) {
  const modules = [];
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (!statSync(path).isDirectory()) { if (name === "go.mod") modules.push(folder); continue; }
      if (name.startsWith(".") || name.startsWith("_") || name === "testdata" || EXCLUDED.has(name)) continue;
      walk(path);
    }
  };
  walk(dir);
  const dirOf = new Map();
  const imports = new Map();
  for (const moduleDir of modules) {
    for (const [goos, goarch] of [["linux", "amd64"], ["darwin", "arm64"], ["windows", "amd64"], ["js", "wasm"], ["wasip1", "wasm"]]) {
      const result = run("go", ["list", "-e", "-json", "./..."], {
        cwd: moduleDir,
        env: { ...process.env, GOOS: goos, GOARCH: goarch, GOFLAGS: "-mod=mod", GOWORK: "off", CGO_ENABLED: "0" }
      });
      for (const pkg of parseConcatenatedJson(result.stdout)) {
        if (!pkg.ImportPath || !pkg.Dir) continue;
        const unit = relative(dir, pkg.Dir).replaceAll("\\", "/") || ".";
        if (unit.startsWith("..") || excludedPath(`${unit}/x.go`)) continue;
        dirOf.set(pkg.ImportPath, unit);
        const set = imports.get(unit) ?? new Set();
        for (const path of [...(pkg.Imports ?? []), ...(pkg.TestImports ?? []), ...(pkg.XTestImports ?? [])]) set.add(path);
        imports.set(unit, set);
      }
    }
  }
  if (dirOf.size === 0) throw new Error("go list found no packages");
  const edges = new Set();
  for (const [unit, paths] of imports) {
    for (const path of paths) {
      const target = dirOf.get(path);
      if (target !== undefined && target !== unit) edges.add(`${unit}\t${target}`);
    }
  }
  return { scope: new Set(dirOf.values()), edges };
}

function parseConcatenatedJson(text) {
  const values = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") { if (depth === 0) start = index; depth++; }
    else if (char === "}") { depth--; if (depth === 0 && start >= 0) { values.push(JSON.parse(text.slice(start, index + 1))); start = -1; } }
  }
  return values;
}

function pythonReference(dir) {
  const result = run(PYTHON, [PY_GRAPH, dir]);
  if (result.status !== 0) throw new Error(`grimp failed: ${failure(result)}`);
  const parsed = JSON.parse(result.stdout);
  if (parsed.scope.length === 0) throw new Error("no Python packages with __init__.py");
  return { scope: new Set(parsed.scope), edges: new Set(parsed.edges.map(([from, to]) => `${from}\t${to}`)) };
}

// dependency-cruiser takes one tsconfig per run, and path aliases (`@/components/...`) live in the
// tsconfig of each app in a monorepo. So it runs once from the repository root (with the root
// tsconfig when there is one) and once more from every other folder holding a tsconfig.json (at
// most 25, shallowest first), each with its own; edges are unioned. A tsconfig dependency-cruiser
// cannot use (for example a solution file whose "files" list is empty) is retried without it.
const MAX_NESTED_TSCONFIGS = 25;
function jsReference(dir) {
  const bin = join(TOOLS, "node_modules", "dependency-cruiser", "bin", "dependency-cruiser.mjs");
  const nested = git(dir, "ls-files").split("\n")
    .filter((path) => posix.basename(path) === "tsconfig.json" && path !== "tsconfig.json" && !excludedPath(path))
    .map((path) => posix.dirname(path))
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
    .slice(0, MAX_NESTED_TSCONFIGS);
  const scope = new Set();
  const edges = new Set();
  const inRepo = (path) => typeof path === "string" && !path.startsWith("..") && !posix.isAbsolute(path) &&
    JS_SOURCE.test(path) && !excludedPath(path) && existsSync(join(dir, path));
  const cruise = (folder) => {
    const cwd = folder === "." ? dir : join(dir, folder);
    const attempts = existsSync(join(cwd, "tsconfig.json")) ? [["--ts-config", "tsconfig.json"], []] : [[]];
    let result;
    for (const tsconfig of attempts) {
      result = run(process.execPath, [bin, "--no-config", "--output-type", "json", "--ts-pre-compilation-deps",
        "--exclude", DEPCRUISE_EXCLUDE, "--do-not-follow", "node_modules", ...tsconfig, "."], { cwd });
      if (result.stdout.trim().startsWith("{")) return JSON.parse(result.stdout);
    }
    if (folder === ".") throw new Error(`dependency-cruiser failed: ${failure(result)}`);
    return undefined;
  };
  for (const folder of [".", ...nested]) {
    const parsed = cruise(folder);
    if (!parsed) continue;
    const fromRoot = (path) => typeof path === "string" ? posix.normalize(folder === "." ? path : posix.join(folder, path)) : path;
    const modules = (parsed.modules ?? []).map((module) => ({ ...module, source: fromRoot(module.source) }));
    for (const module of modules) if (inRepo(module.source)) scope.add(module.source);
    for (const module of modules) {
      if (!scope.has(module.source)) continue;
      for (const dependency of module.dependencies ?? []) {
        const resolved = fromRoot(dependency.resolved);
        if (dependency.couldNotResolve || dependency.coreModule || !inRepo(resolved) || resolved === module.source) continue;
        scope.add(resolved);
        edges.add(`${module.source}\t${resolved}`);
      }
    }
  }
  if (scope.size === 0) throw new Error("dependency-cruiser found no modules");
  return { scope, edges };
}

const REFERENCE = { go: goReference, python: pythonReference, typescript: jsReference, javascript: jsReference };

// ---------- FixMap ----------
function fixmapEdges(kind, snapshotEdges, scope) {
  const edges = new Set();
  for (const { from, to } of snapshotEdges) {
    if (kind === "go") {
      if (!from.endsWith(".go") || !to.endsWith(".go")) continue;
      const a = posix.dirname(from), b = posix.dirname(to);
      if (a !== b && scope.has(a) && scope.has(b)) edges.add(`${a}\t${b}`);
    } else if (scope.has(from) && scope.has(to) && from !== to) edges.add(`${from}\t${to}`);
  }
  return edges;
}

function packageRoots(dir, kind) {
  if (kind === "python") return undefined;
  const marker = kind === "go" ? "go.mod" : "package.json";
  return new Set(git(dir, "ls-files").split("\n").filter((path) => posix.basename(path) === marker && !excludedPath(path))
    .map((path) => posix.dirname(path)));
}
function rootOf(roots, unit, kind) {
  let folder = kind === "go" ? unit : posix.dirname(unit);
  for (;;) {
    if (roots.has(folder)) return folder;
    if (folder === "." || folder === "") return "";
    folder = posix.dirname(folder);
  }
}
function splitByRoot(edges, roots, kind) {
  if (!roots) return { same: edges, cross: new Set() };
  const same = new Set(), cross = new Set();
  for (const edge of edges) {
    const [from, to] = edge.split("\t");
    (rootOf(roots, from, kind) === rootOf(roots, to, kind) ? same : cross).add(edge);
  }
  return { same, cross };
}

const difference = (a, b) => new Set([...a].filter((value) => !b.has(value)));
const intersect = (a, b) => [...a].filter((value) => b.has(value)).length;

function score(reference, fixmap) {
  const tp = intersect(fixmap, reference);
  return { tp, fp: fixmap.size - tp, fn: reference.size - tp };
}

function checkout(dir, sha) {
  git(dir, "checkout", "--force", "--quiet", sha);
  git(dir, "clean", "-fdxq");
}

const results = [];
const byRepo = new Map();
for (const entry of cases) byRepo.set(entry.repo, [...(byRepo.get(entry.repo) ?? []), entry]);
let index = 0;
for (const [repo, entries] of byRepo) {
  const dir = mkdtempSync(join(tmpdir(), "fixmap-arch-eval-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${repo}.git`);
    for (const entry of entries) {
      index++;
      const record = { repo, kind: entry.kind, before: entry.before, after: entry.after };
      try {
        git(dir, "fetch", "--quiet", "--depth", "2", "origin", entry.after);
        const reference = {};
        const roots = {};
        for (const side of ["before", "after"]) {
          checkout(dir, entry[side]);
          roots[side] = packageRoots(dir, entry.kind);
          reference[side] = REFERENCE[entry.kind](dir);
          reference[side].edges = splitByRoot(reference[side].edges, roots[side], entry.kind).same;
          if (entry.kind === "go") git(dir, "checkout", "--force", "--quiet", entry[side]);
        }
        const history = run(process.execPath, [CLI, "history", "--repo", dir, "--from", entry.before, "--to", entry.after,
          "--format", "json", "--no-policy", "--no-cache"]);
        if (history.status !== 0) throw new Error(`fixmap history failed: ${failure(history)}`);
        const report = JSON.parse(history.stdout);
        const byRoot = {
          before: splitByRoot(fixmapEdges(entry.kind, report.from.snapshot.edges, reference.before.scope), roots.before, entry.kind),
          after: splitByRoot(fixmapEdges(entry.kind, report.to.snapshot.edges, reference.after.scope), roots.after, entry.kind)
        };
        const fixmap = { before: byRoot.before.same, after: byRoot.after.same };
        const referenceDrift = { added: difference(reference.after.edges, reference.before.edges), removed: difference(reference.before.edges, reference.after.edges) };
        const fixmapDrift = { added: difference(fixmap.after, fixmap.before), removed: difference(fixmap.before, fixmap.after) };
        const added = score(referenceDrift.added, fixmapDrift.added);
        const removed = score(referenceDrift.removed, fixmapDrift.removed);
        const graph = score(reference.after.edges, fixmap.after);
        const sample = (set) => [...set].sort().slice(0, 40);
        Object.assign(record, {
          status: "scored",
          scope: reference.after.scope.size,
          referenceEdges: reference.after.edges.size,
          referenceDrift: { added: referenceDrift.added.size, removed: referenceDrift.removed.size },
          fixmapDrift: { added: fixmapDrift.added.size, removed: fixmapDrift.removed.size },
          drift: { tp: added.tp + removed.tp, fp: added.fp + removed.fp, fn: added.fn + removed.fn },
          graph,
          exact: added.fp + added.fn + removed.fp + removed.fn === 0,
          truncated: report.to.snapshot.truncated,
          crossRootFixmapEdges: byRoot.after.cross.size,
          missed: sample(new Set([...difference(referenceDrift.added, fixmapDrift.added)].map((edge) => `+ ${edge}`)
            .concat([...difference(referenceDrift.removed, fixmapDrift.removed)].map((edge) => `- ${edge}`)))),
          extra: sample(new Set([...difference(fixmapDrift.added, referenceDrift.added)].map((edge) => `+ ${edge}`)
            .concat([...difference(fixmapDrift.removed, referenceDrift.removed)].map((edge) => `- ${edge}`)))),
          graphMissed: sample(difference(reference.after.edges, fixmap.after)).slice(0, 15),
          graphExtra: sample(difference(fixmap.after, reference.after.edges)).slice(0, 15)
        });
      } catch (error) {
        Object.assign(record, { status: "unavailable", reason: String(error.message).split("\n")[0].slice(0, 300) });
      }
      results.push(record);
      const d = record.drift;
      console.error(`[${index}/${cases.length}] ${entry.kind} ${repo} ${entry.after.slice(0, 8)}: ${record.status}` +
        (d ? ` drift tp=${d.tp} fp=${d.fp} fn=${d.fn}${record.exact ? " exact" : ""}` : ` (${record.reason})`));
    }
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (error) { console.error(`cleanup: ${error.message}`); }
  }
}

function summarize(rows) {
  const scored = rows.filter((row) => row.status === "scored");
  const sum = (pick) => scored.reduce((total, row) => total + pick(row), 0);
  const drift = { tp: sum((row) => row.drift.tp), fp: sum((row) => row.drift.fp), fn: sum((row) => row.drift.fn) };
  const graph = { tp: sum((row) => row.graph.tp), fp: sum((row) => row.graph.fp), fn: sum((row) => row.graph.fn) };
  const ratio = (a, b) => b === 0 ? null : Number((a / b).toFixed(3));
  return {
    cases: rows.length, scored: scored.length, unavailable: rows.length - scored.length,
    casesWithReferenceDrift: scored.filter((row) => row.referenceDrift.added + row.referenceDrift.removed > 0).length,
    drift: { ...drift, precision: ratio(drift.tp, drift.tp + drift.fp), recall: ratio(drift.tp, drift.tp + drift.fn) },
    exactCases: scored.filter((row) => row.exact).length,
    exactRate: ratio(scored.filter((row) => row.exact).length, scored.length),
    graph: { ...graph, precision: ratio(graph.tp, graph.tp + graph.fp), recall: ratio(graph.tp, graph.tp + graph.fn) }
  };
}

const summary = {
  all: summarize(results),
  ...Object.fromEntries(["go", "python", "typescript", "javascript"].map((kind) => [kind, summarize(results.filter((row) => row.kind === kind))]))
};
const out = join(benchDir, `results-${split}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ benchmark: `feature-bench-6/${set}`, split, evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
console.error(`Wrote ${out}`);
