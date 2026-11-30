#!/usr/bin/env node
// Feature bench 9, multiple repositories: compares the consumer -> provider links of
// `fixmap workspace` with the workspace links the package manager recorded in its lockfile
// (scripts/lib/lockfile-links.mjs: pnpm importers with `link:` versions, npm lockfile v3 `"link": true`).
//
// Per case: check out the pinned commit, write a workspace config with one repository per
// workspace package folder (the root folder excluded, as the lockfile's root importer is), run
// `fixmap workspace --format json`, and compare its dependency edges (consumer repository ->
// provider repository) with the lockfile's links, across all dependency kinds the lockfile records.
// A case is unavailable when the checkout or FixMap fails.
//
// Usage: node scripts/evaluate-workspace.mjs --split development|held-out|all [--set workspace] [--limit N]
// Bench tooling only; it adds nothing to the FixMap product.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { workspaceLinks } from "./lib/lockfile-links.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const split = option("--split", "development");
const set = option("--set", "workspace");
const limit = Number(option("--limit", "0"));
// Set 1 (workspace) scored every link FixMap reports. Later sets score the links FixMap reports as
// declared dependencies (basis "declared", 0.9.22+) and count import-only links separately, since
// a lockfile records only declared links.
const measure = option("--measure", set === "workspace" ? "all" : "declared");
if (measure !== "all" && measure !== "declared") throw new Error("--measure must be all or declared");
const benchDir = resolve(`benchmarks/feature-bench-9/${set}`);
const frozen = JSON.parse(readFileSync(join(benchDir, "cases.json"), "utf8"));
const cases = frozen.cases.filter((entry) => split === "all" || entry.split === split).slice(0, limit > 0 ? limit : undefined);
const CLI = resolve("packages/cli/dist/cli.js");

const git = (dir, ...gitArgs) => execFileSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const idFor = (folder, index) => `ws-${String(index + 1).padStart(2, "0")}`;

const results = [];
let index = 0;
for (const entry of cases) {
  index++;
  const record = { repo: entry.repo, commit: entry.commit, lockfile: entry.lockfile };
  const dir = mkdtempSync(join(tmpdir(), "fixmap-ws-eval-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${entry.repo}.git`);
    git(dir, "fetch", "--quiet", "--depth", "1", "origin", entry.commit);
    git(dir, "checkout", "--force", "--quiet", entry.commit);
    const reference = workspaceLinks(entry.lockfile, readFileSync(join(dir, entry.lockfile), "utf8"));
    const folders = reference.workspaces;
    const idByFolder = new Map(folders.map((folder, position) => [folder, idFor(folder, position)]));
    const config = { workspaceConfigVersion: 1, workspace: "bench", repositories: folders.map((folder) => ({ id: idByFolder.get(folder), path: folder })) };
    const configPath = join(dir, ".fixmap-bench-workspace.json");
    writeFileSync(configPath, JSON.stringify(config, null, 2));
    const result = spawnSync(process.execPath, [CLI, "workspace", "--config", configPath, "--format", "json", "--no-cache"], { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024, timeout: 1_200_000 });
    if (result.status !== 0) throw new Error(`fixmap workspace failed: ${(result.stderr || result.stdout).trim().split("\n")[0]?.slice(0, 300)}`);
    const workspace = JSON.parse(result.stdout);
    const folderById = new Map([...idByFolder].map(([folder, id]) => [id, folder]));
    const edgeOf = (dependency) => `${folderById.get(dependency.consumerRepository)}\t${folderById.get(dependency.providerRepository)}`;
    const importOnly = new Set(workspace.dependencies.filter((dependency) => dependency.basis === "import-only").map(edgeOf));
    const fixmap = new Set(workspace.dependencies
      .filter((dependency) => measure === "all" || dependency.basis !== "import-only")
      .map((dependency) => `${folderById.get(dependency.consumerRepository)}\t${folderById.get(dependency.providerRepository)}`)
      .filter((edge) => !edge.includes("undefined") && edge.split("\t")[0] !== edge.split("\t")[1]));
    const truth = new Set(reference.edges);
    const tp = [...fixmap].filter((edge) => truth.has(edge)).length;
    Object.assign(record, {
      status: "scored", workspaces: folders.length, reference: truth.size, fixmap: fixmap.size,
      tp, fp: fixmap.size - tp, fn: truth.size - tp, exact: tp === truth.size && tp === fixmap.size,
      missed: [...truth].filter((edge) => !fixmap.has(edge)).sort().slice(0, 20),
      extra: [...fixmap].filter((edge) => !truth.has(edge)).sort().slice(0, 20),
      importOnlyLinks: [...importOnly].filter((edge) => !edge.includes("undefined")).length,
      diagnostics: (workspace.diagnostics ?? []).slice(0, 10).map((diagnostic) => diagnostic.code ?? diagnostic.message)
    });
  } catch (error) {
    record.status = "unavailable";
    record.reason = String(error.message).split("\n")[0].slice(0, 300);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (error) { console.error(`cleanup: ${error.message}`); }
  }
  results.push(record);
  console.error(`[${index}/${cases.length}] ${entry.repo}: ${record.status}` +
    (record.status === "scored" ? ` tp=${record.tp} fp=${record.fp} fn=${record.fn}` : ` (${record.reason})`));
}

const scored = results.filter((row) => row.status === "scored");
const sum = (key) => scored.reduce((total, row) => total + row[key], 0);
const ratio = (a, b) => b === 0 ? null : Number((a / b).toFixed(3));
const tp = sum("tp"), fp = sum("fp"), fn = sum("fn");
const summary = {
  cases: results.length, scored: scored.length, unavailable: results.length - scored.length,
  links: tp + fn, tp, fp, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn),
  exactCases: scored.filter((row) => row.exact).length, exactRate: ratio(scored.filter((row) => row.exact).length, scored.length),
  measure, importOnlyLinks: sum("importOnlyLinks")
};
const out = join(benchDir, `results-${split}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ benchmark: `feature-bench-9/${set}`, split, evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
console.error(`Wrote ${out}`);
