#!/usr/bin/env node
// Feature bench 8, dependency risk: checks that a FixMap plan, given an osv-scanner report,
// surfaces the advisory a real dependency fix resolved and points at a manifest or lockfile the
// fix changed.
//
// Per case (a merged Dependabot pull request, base commit -> merge commit):
//   1. osv-scanner v2.7.1 (`scan source -r --format json`) runs at the base commit and at the merge
//      commit. An advisory group (aliases joined, as osv-scanner groups them) reported at the base
//      and gone at the merge commit was resolved by the pull request. A case with none resolved is
//      unscorable and listed as such.
//   2. FixMap plans at the base commit with the pull request title as the task and the base report
//      as --supply-chain.
//   3. The case passes when the plan's supply-chain findings include a resolved advisory (by any of
//      its group's ids) whose manifest paths include a file the pull request changed. Surfaced
//      (the advisory appears at all) and located (it points at a changed file) are also reported.
// A case is unavailable when a checkout, osv-scanner or FixMap fails.
//
// Usage: node scripts/evaluate-dependency.mjs --split development|held-out|all [--set dependency-risk-2] [--limit N]
// Needs: osv-scanner on PATH. Bench tooling only (the Linux workflow); it adds nothing to FixMap.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const split = option("--split", "development");
const set = option("--set", "dependency-risk-2");
const limit = Number(option("--limit", "0"));
const benchDir = resolve(`benchmarks/feature-bench-8/${set}`);
const frozen = JSON.parse(readFileSync(join(benchDir, "cases.json"), "utf8"));
// --shard k/n keeps every n-th case starting at the k-th, so n jobs together run each case once.
const shardOption = option("--shard", "");
const shardMatch = shardOption.match(/^([1-9]\d*)\/([1-9]\d*)$/);
if (shardOption && (!shardMatch || Number(shardMatch[1]) > Number(shardMatch[2]))) throw new Error("--shard must be k/n with 1 <= k <= n");
const [shard, shards] = shardMatch ? [Number(shardMatch[1]), Number(shardMatch[2])] : [1, 1];
const cases = frozen.cases.filter((entry) => split === "all" || entry.split === split)
  .filter((_, position) => position % shards === shard - 1)
  .slice(0, limit > 0 ? limit : undefined);
// Linux only: cap osv-scanner's address space so a heavy resolution fails one case instead of
// exhausting the runner (a held-out run lost its runner once, 30 Nov 2026).
const OSV_MEMORY_BYTES = 10 * 1024 ** 3;
const capMemory = process.platform === "linux" && spawnSync("prlimit", ["--version"]).status === 0;
const CLI = resolve("packages/cli/dist/cli.js");

const git = (dir, ...gitArgs) => execFileSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024, timeout: 1_200_000, ...options });
  if (result.error) throw result.error;
  return result;
}
const firstLine = (result) => `${result.stderr || ""}\n${result.stdout || ""}`.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 300) ?? `exit ${result.status}`;

/** Advisory groups in an osv-scanner report: each group is the set of ids osv-scanner joined. */
function advisoryGroups(report) {
  const groups = [];
  for (const result of report.results ?? []) {
    for (const item of result.packages ?? []) {
      const listed = new Set((item.vulnerabilities ?? []).map((vulnerability) => vulnerability.id));
      for (const group of item.groups ?? []) groups.push(new Set(group.ids ?? []));
      for (const id of listed) if (!groups.some((group) => group.has(id))) groups.push(new Set([id]));
    }
  }
  return groups;
}

function scan(dir, out) {
  // osv-scanner exits 1 when it finds vulnerabilities; that is a result, not a failure.
  const osvArgs = ["scan", "source", "-r", "--format", "json", "--output-file", out, dir];
  const result = capMemory
    ? run("prlimit", [`--as=${OSV_MEMORY_BYTES}`, "osv-scanner", ...osvArgs])
    : run("osv-scanner", osvArgs);
  // Exit 128 is osv-scanner's "No package sources found": nothing it can scan, so no advisory
  // either side, which makes the case unscorable rather than unavailable.
  if (result.status === 128 && /No package sources found/i.test(result.stderr || "")) return { results: [] };
  if (result.status !== 0 && result.status !== 1) {
    // Its first stderr lines are progress ("Scanning dir ..."); the reason is the last one.
    const last = (result.stderr || "").split("\n").map((line) => line.trim()).filter(Boolean).pop()?.slice(0, 300) ?? "";
    throw new Error(`osv-scanner failed (exit ${result.status}): ${last || firstLine(result)}`);
  }
  return JSON.parse(readFileSync(out, "utf8"));
}

const results = [];
let index = 0;
for (const entry of cases) {
  index++;
  const record = { repo: entry.repo, pullRequest: entry.pullRequest, base: entry.base, head: entry.head, changedFiles: entry.changedFiles };
  const dir = mkdtempSync(join(tmpdir(), "fixmap-dep-eval-"));
  const work = mkdtempSync(join(tmpdir(), "fixmap-dep-reports-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${entry.repo}.git`);
    git(dir, "fetch", "--quiet", "--depth", "1", "origin", entry.head);
    git(dir, "fetch", "--quiet", "--depth", "1", "origin", entry.base);
    git(dir, "checkout", "--force", "--quiet", entry.head);
    const after = advisoryGroups(scan(dir, join(work, "head.json")));
    git(dir, "checkout", "--force", "--quiet", entry.base);
    git(dir, "clean", "-fdxq");
    const baseReport = join(work, "base.json");
    const before = advisoryGroups(scan(dir, baseReport));
    const afterIds = new Set(after.flatMap((group) => [...group]));
    const resolved = before.filter((group) => ![...group].some((id) => afterIds.has(id)));
    record.resolved = resolved.map((group) => [...group].sort());
    if (resolved.length === 0) {
      record.status = "unscorable";
    } else {
      git(dir, "clean", "-fdxq");
      const plan = run(process.execPath, [CLI, "plan", "--repo", dir, "--issue", entry.title, "--supply-chain", baseReport, "--format", "json", "--no-cache"]);
      if (plan.status !== 0) throw new Error(`fixmap plan failed: ${firstLine(plan)}`);
      const findings = JSON.parse(plan.stdout).supplyChain?.findings ?? [];
      const changed = new Set(entry.changedFiles);
      const matches = (finding) => resolved.some((group) => group.has(finding.advisoryId));
      const surfaced = findings.filter(matches);
      const located = surfaced.filter((finding) => finding.manifestPaths.some((path) => changed.has(path)));
      Object.assign(record, {
        status: "scored",
        findings: findings.length,
        surfaced: surfaced.length > 0,
        located: located.length > 0,
        pass: located.length > 0,
        surfacedManifests: [...new Set(surfaced.flatMap((finding) => finding.manifestPaths))].sort().slice(0, 20)
      });
      if (!record.pass) {
        // Diagnosis only (never scored): where the resolved advisories sit in the imported bundle.
        const imported = run(process.execPath, [CLI, "supply-chain", "--input", baseReport, "--format", "json"], { cwd: dir });
        if (imported.status === 0) {
          const bundle = JSON.parse(imported.stdout).bundle;
          const components = new Map(bundle.components.map((component) => [component.id, component]));
          record.diagnosis = {
            bundleFindings: bundle.findings.length,
            resolvedInBundle: bundle.findings.map((finding, rank) => ({ finding, rank })).filter(({ finding }) => matches(finding)).slice(0, 5)
              .map(({ finding, rank }) => ({
                rank, advisoryId: finding.advisoryId, severity: finding.severity, fixedVersion: finding.fixedVersion,
                package: components.get(finding.componentId)?.name, purl: components.get(finding.componentId)?.purl,
                paths: components.get(finding.componentId)?.paths
              })),
            resolvedIds: resolved.slice(0, 5).map((group) => [...group])
          };
        }
      }
    }
  } catch (error) {
    record.status = "unavailable";
    record.reason = String(error.message).split("\n")[0].slice(0, 300);
  } finally {
    for (const path of [dir, work]) {
      try { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (error) { console.error(`cleanup: ${error.message}`); }
    }
  }
  results.push(record);
  console.error(`[${index}/${cases.length}] ${entry.repo}#${entry.pullRequest}: ${record.status}` +
    (record.status === "scored" ? ` surfaced=${record.surfaced} located=${record.located}` : record.reason ? ` (${record.reason})` : ""));
}

const scored = results.filter((row) => row.status === "scored");
const ratio = (a, b) => b === 0 ? null : Number((a / b).toFixed(3));
const summary = {
  cases: results.length,
  scored: scored.length,
  unscorable: results.filter((row) => row.status === "unscorable").length,
  unavailable: results.filter((row) => row.status === "unavailable").length,
  passed: scored.filter((row) => row.pass).length,
  passRate: ratio(scored.filter((row) => row.pass).length, scored.length),
  surfacedRate: ratio(scored.filter((row) => row.surfaced).length, scored.length),
  locatedRate: ratio(scored.filter((row) => row.located).length, scored.length)
};
const out = join(benchDir, shards > 1 ? `results-${split}-shard-${shard}-of-${shards}.json` : `results-${split}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ benchmark: `feature-bench-8/${set}`, split, evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
console.error(`Wrote ${out}`);
