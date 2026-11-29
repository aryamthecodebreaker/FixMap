#!/usr/bin/env node
// Development aid for feature bench 3, API contracts: recompute FixMap's verdict on every recorded
// case and compare it with the checker verdicts already recorded in results-*.json. No checker runs
// here. All recorded cases are development cases once their held-out run is published; a fix tuned
// with this script must be judged on a new fresh set.
//
//   node scripts/rescore-contracts.mjs [--show-disagreements]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const show = process.argv.includes("--show-disagreements");
const core = await import(pathToFileURL(join(process.cwd(), "packages/core/dist/index.js")).href);
const sets = ["contracts", "contracts-2"];
const recorded = sets.flatMap((set) => ["development", "held-out", "all"].flatMap((split) => {
  try { return JSON.parse(readFileSync(`benchmarks/feature-bench-3/${set}/results-${split}.json`, "utf8")).results.map((entry) => ({ ...entry, set })); } catch { return []; }
})).filter((entry) => entry.status === "ok");

const raw = async (repo, sha, path) => (await fetch(`https://raw.githubusercontent.com/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`)).text();
const verdictOf = (before, after, entry) => {
  const source = (content, sha) => ({ path: entry.path, content, fingerprint: `git:${sha}` });
  const comparison = core.compareContractInventories(core.inventoryContracts([source(before, entry.before)]), core.inventoryContracts([source(after, entry.after)]));
  const breaking = comparison.changes.filter((change) => change.compatibility === "breaking");
  const unreadable = comparison.diagnostics.some((diagnostic) => diagnostic.code === "contract-parse-failed");
  const parse = comparison.diagnostics.find((diagnostic) => diagnostic.code === "contract-parse-failed")?.message;
  return { parse, verdict: breaking.length ? "breaking" : comparison.changes.some((change) => change.compatibility === "unknown") || unreadable ? "unknown" : "compatible", breaking: breaking.map((change) => change.reason).slice(0, 3) };
};

const rows = [];
for (const entry of recorded) {
  const [before, after] = await Promise.all([raw(entry.repo, entry.before, entry.path), raw(entry.repo, entry.after, entry.path)]);
  let now;
  try { now = verdictOf(before, after, entry); } catch (error) { now = { verdict: "error", breaking: [String(error.message ?? error)] }; }
  rows.push({ ...entry, now });
}
const tally = (kind) => {
  const subset = rows.filter((row) => kind === "all" || row.kind === kind);
  const breaking = subset.filter((row) => row.checker.verdict === "breaking");
  const compatible = subset.filter((row) => row.checker.verdict === "compatible");
  return {
    cases: subset.length,
    caught: `${breaking.filter((row) => row.now.verdict === "breaking").length}/${breaking.length}`,
    falseAlarms: `${compatible.filter((row) => row.now.verdict === "breaking").length}/${compatible.length}`,
    agreement: Number((subset.filter((row) => row.now.verdict === row.checker.verdict).length / subset.length).toFixed(3)),
    changedSinceRecorded: subset.filter((row) => row.now.verdict !== row.fixmap.verdict).length
  };
};
console.log(JSON.stringify({ all: tally("all"), openapi: tally("openapi"), protobuf: tally("protobuf") }, null, 2));
if (show) for (const row of rows.filter((entry) => entry.now.verdict !== entry.checker.verdict)) {
  console.log(`[${row.set}] ${row.kind} ${row.repo} ${row.after.slice(0, 8)} checker=${row.checker.verdict} fixmap=${row.now.verdict} ${row.now.breaking.join(" | ").slice(0, 140)}${row.now.parse ? ` PARSE: ${row.now.parse.slice(0, 120)}` : ""}`);
}
