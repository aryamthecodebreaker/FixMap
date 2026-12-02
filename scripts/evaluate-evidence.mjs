#!/usr/bin/env node
// Evidence import, real-world check (feature bench 12; pre-registered in this header before any
// run). Cases: benchmarks/feature-bench-12/evidence/cases.json, merged public pull requests where
// pinned Semgrep (1.185.0, semgrep/semgrep-rules@a5ad1714) flags a changed file at the merge
// commit's first parent and the flag is gone at the merge commit. For each case the evaluator
// rescans the changed files at base with the same pinned scanner and then:
//   1. converts: every SARIF result naming a repository file becomes exactly one evidence item, in
//      order, with the result's path, rule id, start line and level, and confidence high / medium /
//      low for error / warning / note (checked against an independent reading of the raw SARIF);
//   2. attaches: `fixmap plan --diff <base>..<head> --evidence base.sarif` (the reviewer's view of
//      the fixing pull request) lists every resolved finding of the case (same rule and file) in
//      report.evidence.items;
//   3. accounts: report.evidence.items + omittedItems equals the converted count, with no
//      diagnostics, and the recorded documentSha256 is the SHA-256 of the SARIF bytes.
// A case passes when all three hold. Bar: every scored case passes. A case is unavailable when its
// checkout or scan fails, or when the rescan no longer reports a resolved finding of the case (the
// premise; counted separately). Reported, not barred: the same plan from the pull request title
// alone (--issue, no diff) attaching at least one resolved finding.
// Dev run on the development split first (fixes allowed, bar unchanged), then held-out once.
//
// Usage: node scripts/evaluate-evidence.mjs --split development|held-out [--limit N]
//   (Linux workflow; needs semgrep on PATH and SEMGREP_RULES)
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { evidenceBundleFromSarif } from "../packages/core/dist/index.js";
import { findings, git, scan } from "./lib/semgrep-bench.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const split = option("--split", "development");
const limit = Number(option("--limit", "0"));
const benchDir = resolve("benchmarks/feature-bench-12/evidence");
const cases = JSON.parse(readFileSync(join(benchDir, "cases.json"), "utf8")).cases
  .filter((entry) => split === "all" || entry.split === split).slice(0, limit > 0 ? limit : undefined);
const CLI = resolve("packages/cli/dist/cli.js");
const fixmap = (dir, ...cliArgs) => spawnSync(process.execPath, [CLI, ...cliArgs], { cwd: dir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 900_000 });
const CONFIDENCE = { error: "high", warning: "medium", note: "low", none: "low" };

const results = [];
let index = 0;
for (const entry of cases) {
  index++;
  const record = { repo: entry.repo, pullRequest: entry.pullRequest };
  const dir = mkdtempSync(join(tmpdir(), "fixmap-evidence-eval-"));
  const sarifPath = join(dir, "..", `evidence-${process.pid}-${index}.sarif`);
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${entry.repo}.git`);
    git(dir, "fetch", "--quiet", "--depth", "2", "origin", entry.head);
    git(dir, "checkout", "--force", "--quiet", entry.base);
    const files = git(dir, "-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", entry.base, entry.head).split("\n").filter(Boolean);
    const log = scan(dir, files, sarifPath);
    const raw = findings(log);
    const key = (row) => `${row.ruleId}\t${row.path}`;
    const present = new Set(raw.map(key));
    const resolvedNow = entry.resolved.filter((row) => present.has(key(row)));
    if (resolvedNow.length === 0) {
      record.status = "unavailable";
      record.reason = "premise: rescan reports none of the resolved findings";
      record.premise = false;
      continue;
    }
    git(dir, "checkout", "--force", "--quiet", entry.head);

    // 1. Conversion, compared with an independent reading of the raw SARIF.
    const items = evidenceBundleFromSarif(log).result.items;
    const conversionErrors = [];
    if (items.length !== raw.length) conversionErrors.push(`items ${items.length} != results ${raw.length}`);
    raw.forEach((row, i) => {
      const item = items[i];
      if (!item) return;
      const level = String(row.level);
      if (item.subjects[0]?.path !== row.path || item.metadata.ruleId !== row.ruleId ||
        item.metadata.startLine !== row.startLine || item.metadata.level !== level ||
        item.confidence !== (CONFIDENCE[level] ?? "low")) conversionErrors.push(`result ${i}: ${row.ruleId} ${row.path}:${row.startLine}`);
    });
    const converts = conversionErrors.length === 0;

    // 2 and 3. The fixing pull request's plan with the base scan attached.
    const report = join(dir, "..", `plan-${process.pid}-${index}.json`);
    const plan = fixmap(dir, "plan", "--repo", dir, "--diff", `${entry.base}..${entry.head}`, "--issue", entry.title,
      "--evidence", sarifPath, "--format", "json", "--output", report, "--no-cache");
    if (plan.status !== 0) throw new Error(`plan failed: ${(plan.stderr || "").trim().split("\n")[0]}`);
    const evidence = JSON.parse(readFileSync(report, "utf8")).evidence ?? { items: [], omittedItems: -1, diagnostics: ["missing"], sources: [] };
    rmSync(report, { force: true });
    const attachedKeys = new Set(evidence.items.flatMap((item) => item.subjects.map((subject) => `${item.metadata?.ruleId}\t${subject.path}`)));
    const missing = resolvedNow.filter((row) => !attachedKeys.has(key(row)));
    const attaches = missing.length === 0;
    const digest = createHash("sha256").update(readFileSync(sarifPath)).digest("hex");
    const accounts = evidence.items.length + evidence.omittedItems === items.length &&
      evidence.diagnostics.length === 0 && evidence.sources[0]?.documentSha256 === digest;

    // Reported only: the plan from the title alone.
    const titleReport = join(dir, "..", `title-${process.pid}-${index}.json`);
    const titlePlan = fixmap(dir, "plan", "--repo", dir, "--issue", entry.title, "--evidence", sarifPath, "--format", "json", "--output", titleReport, "--no-cache");
    let titleAttaches = false;
    if (titlePlan.status === 0) {
      const titleItems = JSON.parse(readFileSync(titleReport, "utf8")).evidence?.items ?? [];
      const titleKeys = new Set(titleItems.flatMap((item) => item.subjects.map((subject) => `${item.metadata?.ruleId}\t${subject.path}`)));
      titleAttaches = resolvedNow.some((row) => titleKeys.has(key(row)));
    }
    rmSync(titleReport, { force: true });

    Object.assign(record, {
      status: "scored", premise: true, converted: items.length, resolved: resolvedNow.length,
      attached: evidence.items.length, omitted: evidence.omittedItems,
      converts, attaches, accounts, titleAttaches, pass: converts && attaches && accounts,
      ...(converts ? {} : { conversionErrors: conversionErrors.slice(0, 5) }),
      ...(attaches ? {} : { missing: missing.slice(0, 5) }),
      ...(accounts ? {} : { diagnostics: evidence.diagnostics.slice(0, 3) })
    });
  } catch (error) {
    record.status = "unavailable";
    record.reason = String(error.message).split("\n")[0].slice(0, 300);
  } finally {
    rmSync(sarifPath, { force: true });
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* best effort */ }
    results.push(record);
    console.error(`[${index}/${cases.length}] ${entry.repo}#${entry.pullRequest}: ${record.status}${record.status === "scored" ? ` pass=${record.pass}` : ` (${record.reason})`}`);
  }
}

const scored = results.filter((row) => row.status === "scored");
const count = (field) => scored.filter((row) => row[field]).length;
const summary = {
  split, cases: results.length, scored: scored.length,
  unavailable: results.length - scored.length, premiseLost: results.filter((row) => row.premise === false).length,
  passed: count("pass"), converts: count("converts"), attaches: count("attaches"), accounts: count("accounts"),
  titleAttaches: count("titleAttaches"),
  meetsBar: scored.length > 0 && count("pass") === scored.length
};
mkdirSync(benchDir, { recursive: true });
writeFileSync(join(benchDir, `results-${split}.json`), `${JSON.stringify({ benchmark: "feature-bench-12/evidence", split, evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
