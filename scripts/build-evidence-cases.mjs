#!/usr/bin/env node
// Builds feature bench 12's cases (evidence import on real scanner output). Runs in the held-out
// workflow on branch eval/evidence-collect, where pinned Semgrep and semgrep-rules are installed.
//
// A case is a merged public pull request whose title or body mentions Semgrep, where the pinned
// scanner reports at least one finding at the merge commit's first parent (base) on a file the pull
// request changes, and that (rule, file) pair is gone at the merge commit (head): a finding the
// pull request resolved. At most two cases per repository; 120 cases. Splits are assigned by a hash
// of repo#number, so search order does not decide which cases are held out.
//
// The file is rewritten after every accepted case, and collection stops at --deadline-minutes
// (default 240), so a slow search or a job timeout keeps every case found so far.
//
// --from-list <file> skips the search and rechecks exactly the pull requests listed (one repo#number
// per line) under the same rule, for rebuilding a set whose collection was cut off before it saved.
//
// Usage: node scripts/build-evidence-cases.mjs [--max 120] [--deadline-minutes 240] [--from-list <file>]
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { gh } from "./lib/gh-api.mjs";
import { SCANNED_EXTENSIONS, changedFiles, findings, git, scan } from "./lib/semgrep-bench.mjs";

const args = process.argv.slice(2);
const max = Number(args.includes("--max") ? args[args.indexOf("--max") + 1] : "120");
const deadline = Date.now() + 60_000 * Number(args.includes("--deadline-minutes") ? args[args.indexOf("--deadline-minutes") + 1] : "240");
const pastDeadline = () => Date.now() > deadline;
const fromList = args.includes("--from-list") ? args[args.indexOf("--from-list") + 1] : undefined;
const QUERIES = ["semgrep in:title is:pr is:merged is:public", "semgrep in:body is:pr is:merged is:public"];
const out = resolve("benchmarks/feature-bench-12/evidence/cases.json");

const seen = new Set();
const perRepo = new Map();
const cases = [];
let visited = 0;
const listed = fromList ? readFileSync(fromList, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
for (const key of listed) {
  const [repo, number] = key.split("#");
  if (seen.has(key) || (perRepo.get(repo) ?? 0) >= 2 || cases.length >= max || pastDeadline()) continue;
  seen.add(key);
  visited++;
  const row = tryCase(repo, Number(number));
  if (!row) { console.error(`${key}: no longer qualifies`); continue; }
  cases.push(row);
  perRepo.set(repo, (perRepo.get(repo) ?? 0) + 1);
  console.error(`${key}: ${row.resolved.length} resolved, ${row.baseFindings} base findings, ${cases.length} total (${visited} rechecked)`);
  save();
}
for (const q of fromList ? [] : QUERIES) {
  for (let page = 1; page <= 10 && cases.length < max && !pastDeadline(); page++) {
    const found = gh("search/issues", { q, per_page: 100, page, sort: "created", order: "desc" });
    const items = found?.items ?? [];
    if (items.length === 0) break;
    for (const item of items) {
      if (cases.length >= max || pastDeadline()) break;
      const repo = item.repository_url.replace("https://api.github.com/repos/", "");
      const key = `${repo}#${item.number}`;
      if (seen.has(key) || (perRepo.get(repo) ?? 0) >= 2) continue;
      seen.add(key);
      visited++;
      const row = tryCase(repo, item.number, item.title);
      if (!row) continue;
      cases.push(row);
      perRepo.set(repo, (perRepo.get(repo) ?? 0) + 1);
      console.error(`${key}: ${row.resolved.length} resolved, ${row.baseFindings} base findings, ${cases.length} total (${visited} visited)`);
      save();
    }
  }
}

save();
console.log(`${cases.length} cases (${visited} pull requests visited${pastDeadline() ? ", stopped at the deadline" : ""}) -> ${out}`);

/** Writes every case so far, with splits assigned by hash so the order found never decides them. */
function save() {
  const hash = (row) => createHash("sha256").update(`${row.repo}#${row.pullRequest}`).digest("hex");
  const ordered = [...cases].sort((a, b) => (hash(a) < hash(b) ? -1 : 1));
  ordered.forEach((row, index) => { row.split = index % 2 === 0 ? "development" : "held-out"; });
  mkdirSync(resolve("benchmarks/feature-bench-12/evidence"), { recursive: true });
  writeFileSync(out, `${JSON.stringify({
    benchmark: "feature-bench-12/evidence",
    builtAt: new Date().toISOString(),
    scanner: { tool: "semgrep", version: process.env.SEMGREP_VERSION ?? "unknown", rules: `semgrep/semgrep-rules@${process.env.SEMGREP_RULES_SHA ?? "unknown"}` },
    ...(fromList ? { rebuiltFrom: fromList } : { queries: QUERIES }),
    visited,
    stoppedAtDeadline: pastDeadline(),
    cases: ordered
  }, null, 2)}
`);
}

function tryCase(repo, number, title) {
  const pull = gh(`repos/${repo}/pulls/${number}`);
  if (!pull?.merged_at || !pull.merge_commit_sha) return undefined;
  const dir = mkdtempSync(join(tmpdir(), "fixmap-evidence-case-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${repo}.git`);
    git(dir, "fetch", "--quiet", "--depth", "2", "origin", pull.merge_commit_sha);
    const head = pull.merge_commit_sha;
    const base = git(dir, "rev-parse", `${head}^1`).trim();
    const files = changedFiles(dir, base, head);
    if (files.length === 0 || files.length > 100 || !files.some((file) => SCANNED_EXTENSIONS.has(extname(file).toLowerCase()))) return undefined;
    git(dir, "checkout", "--force", "--quiet", base);
    const before = findings(scan(dir, files, join(dir, "..", `${process.pid}-base.sarif`)));
    if (before.length === 0) return undefined;
    git(dir, "checkout", "--force", "--quiet", head);
    const after = new Set(findings(scan(dir, files, join(dir, "..", `${process.pid}-head.sarif`))).map((row) => `${row.ruleId}\t${row.path}`));
    const resolved = before.filter((row) => !after.has(`${row.ruleId}\t${row.path}`));
    if (resolved.length === 0) return undefined;
    return {
      repo, pullRequest: number, title: String(title ?? pull.title).slice(0, 300), base, head,
      changedFiles: files.length, baseFindings: before.length,
      resolved: resolved.slice(0, 20).map(({ ruleId, path, startLine }) => ({ ruleId, path, startLine }))
    };
  } catch (error) {
    console.error(`${repo}#${number}: skipped (${String(error.message).split("\n")[0].slice(0, 200)})`);
    return undefined;
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* best effort */ }
  }
}
