#!/usr/bin/env node
// Feature bench 10, agent conflicts: does FixMap's conflict detection agree with Git about which
// concurrent changes collide?
//
// Per case (two pull requests open at the same time that changed a common file):
//   1. Fetch both head commits (partial clone, blobs on demand) and take their merge base.
//   2. Truth: `git merge-tree --write-tree` of the two heads. A conflict is any conflicted path.
//   3. FixMap: one change intent per pull request, built from its diff against the merge base:
//      each changed file is an edit zone (its graph identity), narrowed to the base-side line
//      ranges its hunks touch (`git diff -U0`). A pure insertion after line n is placed on line n+1:
//      Git conflicts it with edits to lines n and n+1, and integer ranges cannot name the gap
//      between lines, so it also conflicts with an edit to line n+2 (a known over-report).
//      A file with more than 50 hunks has its closest ranges merged until 50 remain (FixMap's
//      per-zone limit), the coarser zone an agent would declare.
//      detectChangeConflicts (packages/core) runs on the two intents. FixMap predicts a conflict
//      when it reports an edit-edit error; an edit-disjoint-ranges warning predicts none.
//   4. Baseline: "a shared file means a conflict", which predicts a conflict for every case.
// Intents built from the real hunks measure the conflict logic given exact zones, an upper bound
// on what an agent declaring zones before editing would get. A case is unavailable when a fetch,
// merge base, or merge-tree fails.
//
// Usage: node scripts/evaluate-conflicts.mjs --split development|held-out|all [--set conflicts] [--limit N]
// Bench tooling only; it adds nothing to the FixMap product.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { createGraphIdentity, detectChangeConflicts } = await import(pathToFileURL(resolve("packages/core/dist/index.js")).href);

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const split = option("--split", "development");
const set = option("--set", "conflicts");
const limit = Number(option("--limit", "0"));
const benchDir = resolve(`benchmarks/feature-bench-10/${set}`);
const frozen = JSON.parse(readFileSync(join(benchDir, "cases.json"), "utf8"));
const cases = frozen.cases.filter((entry) => split === "all" || entry.split === split).slice(0, limit > 0 ? limit : undefined);

const git = (dir, ...gitArgs) => execFileSync("git", ["-c", "core.quotepath=false", "-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

/** Base-side line ranges each changed file's hunks touch, from `git diff -U0 base head`. */
function editZones(dir, base, head) {
  const diff = git(dir, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", base, head);
  const zones = new Map();
  let path;
  for (const line of diff.split("\n")) {
    if (line.startsWith("--- ")) {
      // Git ends a path containing spaces with a tab on the ---/+++ lines.
      path = line === "--- /dev/null" ? undefined : line.slice(6).replace(/\t$/, "");
      if (path && !zones.has(path)) zones.set(path, []);
      continue;
    }
    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/);
    if (!hunk || !path) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    zones.get(path).push(count === 0 ? { startLine: start + 1, endLine: start + 1 } : { startLine: start, endLine: start + count - 1 });
  }
  for (const [path, ranges] of zones) zones.set(path, coalesce(ranges, 50));
  return zones;
}

/** A zone holds at most 50 ranges: merge the closest neighbours until it fits (never splits). */
function coalesce(ranges, max) {
  const merged = [...ranges].sort((a, b) => a.startLine - b.startLine).map((range) => ({ ...range }));
  while (merged.length > max) {
    let best = 0;
    for (let i = 1; i < merged.length - 1; i++) {
      if (merged[i + 1].startLine - merged[i].endLine < merged[best + 1].startLine - merged[best].endLine) best = i;
    }
    merged.splice(best, 2, { startLine: merged[best].startLine, endLine: Math.max(merged[best].endLine, merged[best + 1].endLine) });
  }
  return merged;
}

function intent(id, zones, fingerprint) {
  return {
    changeIntentVersion: 1,
    id,
    baseGraphFingerprint: fingerprint,
    edits: [...zones].map(([path, ranges]) => ({
      identity: createGraphIdentity({ workspace: "bench", kind: "file", key: path }),
      ...(ranges.length > 0 ? { ranges } : {})
    })),
    impacts: [],
    contracts: []
  };
}

const results = [];
let index = 0;
for (const entry of cases) {
  index++;
  const [a, b] = entry.pullRequests;
  const record = { repo: entry.repo, pullRequests: entry.pullRequests, heads: entry.heads };
  const dir = mkdtempSync(join(tmpdir(), "fixmap-conflict-eval-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${entry.repo}.git`);
    git(dir, "fetch", "--quiet", "--filter=blob:none", "origin", ...entry.heads);
    const base = git(dir, "merge-base", entry.heads[0], entry.heads[1]).trim();
    const merge = spawnSync("git", ["-C", dir, "merge-tree", "--write-tree", "--name-only", "--no-messages", entry.heads[0], entry.heads[1]], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (merge.status !== 0 && merge.status !== 1) throw new Error(`merge-tree failed: ${(merge.stderr || "").trim().split("\n")[0]}`);
    const conflicted = merge.status === 1 ? merge.stdout.trim().split("\n").slice(1).filter(Boolean).sort() : [];
    // Only files both sides change can produce an edit-edit conflict, so each intent declares those
    // (a long-lived branch can otherwise exceed FixMap's 1,000 zones per intent).
    const allA = editZones(dir, base, entry.heads[0]);
    const allB = editZones(dir, base, entry.heads[1]);
    const zonesA = new Map([...allA].filter(([path]) => allB.has(path)));
    const zonesB = new Map([...allB].filter(([path]) => allA.has(path)));
    record.sharedChangedFiles = zonesA.size;
    const analysis = detectChangeConflicts([intent(`pr-${a}`, zonesA, `commit:${base}`), intent(`pr-${b}`, zonesB, `commit:${base}`)]);
    const errors = analysis.conflicts.filter((conflict) => conflict.kind === "edit-edit");
    const warnings = analysis.conflicts.filter((conflict) => conflict.kind === "edit-disjoint-ranges");
    const pathOf = (identity) => decodeURIComponent(identity.split("/file/").pop());
    Object.assign(record, {
      status: "scored",
      base,
      truthConflict: conflicted.length > 0,
      conflictedFiles: conflicted.slice(0, 20),
      fixmapConflict: errors.length > 0,
      fixmapConflictFiles: [...new Set(errors.flatMap((conflict) => conflict.identities.map(pathOf)))].sort().slice(0, 20),
      fixmapDisjointFiles: [...new Set(warnings.flatMap((conflict) => conflict.identities.map(pathOf)))].sort().slice(0, 20)
    });
  } catch (error) {
    record.status = "unavailable";
    record.reason = String(error.message).split("\n")[0].slice(0, 300);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (error) { console.error(`cleanup: ${error.message}`); }
  }
  results.push(record);
  console.error(`[${index}/${cases.length}] ${entry.repo}#${a}-${b}: ${record.status}` +
    (record.status === "scored" ? ` truth=${record.truthConflict} fixmap=${record.fixmapConflict}` : ` (${record.reason})`));
}

const scored = results.filter((row) => row.status === "scored");
const count = (predicate) => scored.filter(predicate).length;
const ratio = (a, b) => b === 0 ? null : Number((a / b).toFixed(3));
const tp = count((row) => row.truthConflict && row.fixmapConflict);
const fp = count((row) => !row.truthConflict && row.fixmapConflict);
const fn = count((row) => row.truthConflict && !row.fixmapConflict);
const tn = count((row) => !row.truthConflict && !row.fixmapConflict);
const conflicts = tp + fn;
const summary = {
  cases: results.length, scored: scored.length, unavailable: results.length - scored.length,
  realConflicts: conflicts,
  fixmap: { tp, fp, fn, tn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), accuracy: ratio(tp + tn, scored.length) },
  sharedFileBaseline: { precision: ratio(conflicts, scored.length), recall: conflicts > 0 ? 1 : null, accuracy: ratio(conflicts, scored.length) }
};
const out = join(benchDir, `results-${split}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ benchmark: `feature-bench-10/${set}`, split, evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
console.error(`Wrote ${out}`);
