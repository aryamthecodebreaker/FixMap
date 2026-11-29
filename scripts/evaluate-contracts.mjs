#!/usr/bin/env node
// Feature bench 3, API contracts: does FixMap's contract comparison agree with an established
// checker on whether a real commit broke its API? See benchmarks/feature-bench-3/contracts.
//
//   node scripts/evaluate-contracts.mjs --split development|held-out|all [--set contracts|contracts-2] [--out <path>]
//
// --set picks the frozen case list under benchmarks/feature-bench-3/<set>/ (default: contracts).
// The re-test set contracts-2 is judged whole: every case in it is held out.
//
// Needs `oasdiff` and `buf` on PATH (installed only inside the Linux bench workflow). File
// contents come from raw.githubusercontent.com at the frozen commit SHAs. This is development
// tooling: the FixMap product gains no network, API or account behavior.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const split = args.includes("--split") ? args[args.indexOf("--split") + 1] : undefined;
if (!["development", "held-out", "all"].includes(split)) throw new Error("Pass --split development, held-out or all.");
const set = args.includes("--set") ? args[args.indexOf("--set") + 1] : "contracts";
if (!/^contracts(-\d+)?$/.test(set)) throw new Error(`Unknown contract set ${set}.`);
const casesPath = `benchmarks/feature-bench-3/${set}/cases.json`;
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : `benchmarks/feature-bench-3/${set}/results-${split}.json`;
const core = await import(pathToFileURL(join(process.cwd(), "packages/core/dist/index.js")).href);
const frozen = JSON.parse(readFileSync(casesPath, "utf8"));
const cases = frozen.cases.filter((entry) => split === "all" || entry.split === split);

async function raw(repo, sha, path) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetch(`https://raw.githubusercontent.com/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`);
    if (response.ok) return response.text();
    if (response.status === 404) return undefined;
    await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
  }
  return undefined;
}

function fixmapVerdict(entry, before, after) {
  const source = (content, sha) => ({ path: entry.path, content, fingerprint: `git:${sha}` });
  const comparison = core.compareContractInventories(
    core.inventoryContracts([source(before, entry.before)]),
    core.inventoryContracts([source(after, entry.after)])
  );
  const breaking = comparison.changes.filter((change) => change.compatibility === "breaking");
  const unknown = comparison.changes.filter((change) => change.compatibility === "unknown");
  // A contract FixMap could not read on either side yields no changes; that is "unknown", not "compatible".
  const unreadable = comparison.diagnostics.some((diagnostic) => diagnostic.code === "contract-parse-failed");
  const verdict = breaking.length > 0 ? "breaking" : unknown.length > 0 || unreadable ? "unknown" : "compatible";
  return { verdict, changes: comparison.changes.length, breaking: breaking.map((change) => change.reason).slice(0, 5) };
}

function checkerVerdict(entry, before, after) {
  const dir = mkdtempSync(join(tmpdir(), "fixmap-contract-"));
  try {
    if (entry.kind === "openapi") {
      const extension = entry.path.slice(entry.path.lastIndexOf("."));
      writeFileSync(join(dir, `before${extension}`), before);
      writeFileSync(join(dir, `after${extension}`), after);
      const run = spawnSync("oasdiff", ["breaking", join(dir, `before${extension}`), join(dir, `after${extension}`), "--fail-on", "ERR"], { encoding: "utf8" });
      if (run.status === 0) return { verdict: "compatible" };
      if (run.status === 1) return { verdict: "breaking", detail: run.stdout.split("\n").filter(Boolean).slice(0, 5) };
      return { verdict: "unavailable", detail: (run.stderr || run.stdout || String(run.error)).slice(0, 300) };
    }
    for (const [side, content] of [["before", before], ["after", after]]) {
      mkdirSync(join(dir, side), { recursive: true });
      writeFileSync(join(dir, side, basename(entry.path)), content);
      writeFileSync(join(dir, side, "buf.yaml"), "version: v2\nbreaking:\n  use:\n    - FILE\n");
    }
    const run = spawnSync("buf", ["breaking", join(dir, "after"), "--against", join(dir, "before")], { encoding: "utf8" });
    if (run.status === 0) return { verdict: "compatible" };
    if (run.status === 100) return { verdict: "breaking", detail: run.stdout.split("\n").filter(Boolean).slice(0, 5) };
    return { verdict: "unavailable", detail: (run.stderr || run.stdout || String(run.error)).slice(0, 300) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const results = [];
for (const [index, entry] of cases.entries()) {
  const before = await raw(entry.repo, entry.before, entry.path);
  const after = await raw(entry.repo, entry.after, entry.path);
  let result;
  if (before === undefined || after === undefined) {
    result = { ...entry, status: "unavailable", reason: "content could not be fetched" };
  } else {
    const checker = checkerVerdict(entry, before, after);
    let fixmap;
    try { fixmap = fixmapVerdict(entry, before, after); } catch (error) { fixmap = { verdict: "error", error: String(error.message ?? error).slice(0, 300) }; }
    result = { ...entry, status: checker.verdict === "unavailable" ? "unavailable" : "ok", checker, fixmap };
  }
  results.push(result);
  console.log(`[${index + 1}/${cases.length}] ${entry.kind} ${entry.repo} ${entry.after.slice(0, 8)} checker=${result.checker?.verdict ?? "-"} fixmap=${result.fixmap?.verdict ?? "-"}`);
}

const scored = results.filter((entry) => entry.status === "ok");
const by = (kind) => scored.filter((entry) => kind === "all" || entry.kind === kind);
const summarize = (rows) => {
  const agree = rows.filter((entry) => entry.fixmap.verdict === entry.checker.verdict).length;
  const checkerBreaking = rows.filter((entry) => entry.checker.verdict === "breaking");
  return {
    cases: rows.length,
    agreement: rows.length ? Number((agree / rows.length).toFixed(3)) : null,
    checkerBreaking: checkerBreaking.length,
    missedBreaking: checkerBreaking.filter((entry) => entry.fixmap.verdict === "compatible").length,
    breakingUnknown: checkerBreaking.filter((entry) => entry.fixmap.verdict === "unknown" || entry.fixmap.verdict === "error").length,
    falseAlarms: rows.filter((entry) => entry.checker.verdict === "compatible" && entry.fixmap.verdict === "breaking").length,
    unknown: rows.filter((entry) => entry.fixmap.verdict === "unknown" || entry.fixmap.verdict === "error").length,
    ...bars(rows, agree, checkerBreaking)
  };
};
// Bars from PREREGISTRATION.md (committed after the development run, before the held-out run).
function bars(rows, agree, checkerBreaking) {
  const compatible = rows.filter((entry) => entry.checker.verdict === "compatible");
  const caught = checkerBreaking.filter((entry) => entry.fixmap.verdict === "breaking").length;
  const falseAlarms = compatible.filter((entry) => entry.fixmap.verdict === "breaking").length;
  const breakingRecall = checkerBreaking.length ? caught / checkerBreaking.length : null;
  const falseAlarmRate = compatible.length ? falseAlarms / compatible.length : null;
  const agreementRate = rows.length ? agree / rows.length : null;
  const alwaysCompatible = rows.length ? compatible.length / rows.length : null;
  const conclusive = checkerBreaking.length >= 5;
  const meetsBar = conclusive && breakingRecall >= 0.8 && falseAlarmRate !== null && falseAlarmRate <= 0.15 && agreementRate > alwaysCompatible;
  const round = (value) => (value === null ? null : Number(value.toFixed(3)));
  return { breakingRecall: round(breakingRecall), falseAlarmRate: round(falseAlarmRate), alwaysCompatibleAgreement: round(alwaysCompatible), conclusive, meetsBar };
}
const summary = { split, cases: results.length, unavailable: results.length - scored.length, all: summarize(by("all")), openapi: summarize(by("openapi")), protobuf: summarize(by("protobuf")) };
mkdirSync(join(out, ".."), { recursive: true });
writeFileSync(out, `${JSON.stringify({ recordedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
