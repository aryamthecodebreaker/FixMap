#!/usr/bin/env node
// Feature bench 3, sensitive data: at the commit before a real "stop logging/leaking secrets"
// fix, does FixMap's sensitive-data evidence flag a file the fix changed, without flagging most
// of the repository? See benchmarks/feature-bench-3/sensitive-data.
//
//   node scripts/evaluate-sensitive.mjs --split development|held-out [--out <path>]
//
// A file is "flagged" when it is an endpoint of any source-to-sink relationship FixMap reports.
// Baseline: every code file that mentions a credential/token/PII word and also the word "log".
// Development tooling only; the FixMap product gains no network, API or account behavior.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const split = args.includes("--split") ? args[args.indexOf("--split") + 1] : undefined;
if (split !== "development" && split !== "held-out") throw new Error("Pass --split development or --split held-out.");
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : `benchmarks/feature-bench-3/sensitive-data/results-${split}.json`;
const core = await import(pathToFileURL(join(process.cwd(), "packages/core/dist/index.js")).href);
const frozen = JSON.parse(readFileSync("benchmarks/feature-bench-3/sensitive-data/cases.json", "utf8"));
const cases = frozen.cases.filter((entry) => entry.split === split);
const git = (cwd, argv) => execFileSync("git", argv, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024, timeout: 20 * 60_000 }).trim();
const BASELINE_DATA = /\b(?:password|passwd|secret|credential|api[_-]?key|token|email|ssn|card)\b/i;
const BASELINE_LOG = /\blog\b|\blogger\b|\blogging\b/i;

const results = [];
for (const [index, entry] of cases.entries()) {
  const dir = mkdtempSync(join(tmpdir(), "fixmap-sensitive-"));
  try {
    git(dir, ["init", "--quiet"]);
    git(dir, ["remote", "add", "origin", `https://github.com/${entry.repo}.git`]);
    // One full pack for the single commit: a blobless clone fetched every file the scan read one
    // object at a time, which ran for hours.
    git(dir, ["fetch", "--quiet", "--depth=1", "origin", entry.before]);
    const { repo } = await core.scanRepoAtRef({ repoRoot: dir, ref: entry.before });
    const signals = core.sensitiveDataFlowEvidenceProvider.collect({ repo });
    const pathById = new Map(signals.items.flatMap((item) => item.subjects?.[0]?.path ? [[item.id, item.subjects[0].path]] : []));
    const flagged = new Set(signals.relationships.flatMap((relation) => [pathById.get(relation.from), pathById.get(relation.to)]).filter(Boolean));
    const code = repo.files.filter((file) => file.kind === "code");
    const baseline = new Set(code.filter((file) => BASELINE_DATA.test(file.textSample) && BASELINE_LOG.test(file.textSample)).map((file) => file.path));
    const present = entry.changedSource.filter((path) => code.some((file) => file.path === path));
    const row = {
      ...entry, status: present.length ? "ok" : "unavailable", ...(present.length ? {} : { reason: "no changed source file is a code file FixMap reads at the parent commit" }),
      codeFiles: code.length,
      fixmap: { hit: present.some((path) => flagged.has(path)), flagged: flagged.size, share: code.length ? Number((flagged.size / code.length).toFixed(4)) : 0 },
      baseline: { hit: present.some((path) => baseline.has(path)), flagged: baseline.size, share: code.length ? Number((baseline.size / code.length).toFixed(4)) : 0 }
    };
    results.push(row);
    console.log(`[${index + 1}/${cases.length}] ${entry.repo}#${entry.pullRequest} fixmap=${row.fixmap.hit}(${row.fixmap.flagged}/${code.length}) baseline=${row.baseline.hit}(${row.baseline.flagged})`);
  } catch (error) {
    results.push({ ...entry, status: "unavailable", reason: String(error.message ?? error).slice(0, 300) });
    console.log(`[${index + 1}/${cases.length}] ${entry.repo}#${entry.pullRequest} unavailable: ${String(error.message ?? error).slice(0, 120)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Bars are judged on cases labeled genuine (LABELING.md, labels.json), blind to these results.
const labels = new Map(JSON.parse(readFileSync("benchmarks/feature-bench-3/sensitive-data/labels.json", "utf8")).labels.map((entry) => [`${entry.repo}#${entry.pullRequest}`, entry.label]));
const allOk = results.filter((entry) => entry.status === "ok");
const genuine = allOk.filter((entry) => labels.get(`${entry.repo}#${entry.pullRequest}`) === "genuine");
// Amendment (PREREGISTRATION.md, before the held-out run): a fix that changed only test files has no
// leak site among its changed files, so neither arm can legitimately point at one.
const TEST_PATH = /(^|\/)(tests?|spec|__tests__)\/|[._-](test|spec)\.\w+$|Tests?\.(java|cs|kt)$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/i;
const judged = genuine.filter((entry) => !entry.changedSource.every((path) => TEST_PATH.test(path)));
const median = (values) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };
const arm = (rows, name) => ({
  recall: rows.length ? Number((rows.filter((entry) => entry[name].hit).length / rows.length).toFixed(3)) : null,
  hits: rows.filter((entry) => entry[name].hit).length,
  medianShare: median(rows.map((entry) => entry[name].share))
});
const verdict = (rows) => {
  const fixmap = arm(rows, "fixmap"), baseline = arm(rows, "baseline");
  const bars = { hitRateAtLeastBaseline: fixmap.recall !== null && fixmap.recall >= baseline.recall, shareAtMostBaseline: fixmap.medianShare !== null && fixmap.medianShare <= baseline.medianShare };
  return { cases: rows.length, fixmap, baseline, bars: { ...bars, meetsBar: bars.hitRateAtLeastBaseline && bars.shareAtMostBaseline } };
};
const summary = {
  split, cases: results.length, available: allOk.length, unavailable: results.length - allOk.length,
  // Judged: genuine cases whose fix changed a non-test file. Also reported: every genuine case.
  judged: verdict(judged),
  allGenuine: verdict(genuine)
};
mkdirSync(join(out, ".."), { recursive: true });
writeFileSync(out, `${JSON.stringify({ recordedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
