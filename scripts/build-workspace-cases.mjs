#!/usr/bin/env node
// Builds the frozen case list for feature bench 9 (benchmarks/feature-bench-9/workspace): real
// JavaScript monorepos whose package manager lockfile records which workspace package links to
// which, so FixMap's cross-repository workspace graph can be checked against the package
// manager's own resolution.
//
// Mechanical rules, committed before any case is evaluated:
//   1. GitHub code search, split by file size (SIZE_SLICES), up to 10 pages of 100 each, for
//      root-level pnpm-lock.yaml files containing "importers:" and root-level package-lock.json
//      files containing "lockfileVersion": 3 and "link": true.
//   2. Drop forks, archived repositories, repositories under 100 stars, and every repository in
//      any earlier benchmark file under benchmarks/ (a "repo" or "repository" field).
//   3. Pin the default branch's head commit. Keep the repository when, at that commit, the lockfile
//      parses and lists between 3 and 32 workspace packages (excluding the root) with at least one
//      link between two of them.
//   4. Visit repositories by stars (descending), then name; stop at 120 cases. A repository is a
//      development repository when the first byte of sha256(owner/name) mod 4 == 0; its cases may
//      inform the bars and the fixes. All other cases are held out and run once.
//
// Usage: node scripts/build-workspace-cases.mjs [--out <path>]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { workspaceLinks } from "./lib/lockfile-links.mjs";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-9/workspace/cases.json";
const QUERIES = [
  { lockfile: "pnpm-lock.yaml", query: "importers filename:pnpm-lock.yaml" },
  { lockfile: "package-lock.json", query: "\"lockfileVersion\": 3 \"link\": true filename:package-lock.json" }
];
const SIZE_SLICES = ["size:<100000", "size:100000..300000", "size:300000..600000", "size:>600000"];
const MAX_CASES = 120;

function gh(path, fields = {}) {
  const flags = Object.entries(fields).flatMap(([key, value]) => ["-f", `${key}=${value}`]);
  for (let attempt = 1; ; attempt++) {
    try {
      return JSON.parse(execFileSync("gh", ["api", "-X", "GET", path, ...flags], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
    } catch (error) {
      const message = String(error.stderr ?? error.message);
      if (/HTTP 404|HTTP 409|HTTP 422/.test(message) || attempt >= 6) return undefined;
      sleep(Math.min(60_000, 2 ** attempt * 2_000));
    }
  }
}
function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
const isDevelopment = (repo) => createHash("sha256").update(repo).digest()[0] % 4 === 0;

function usedRepositories() {
  const used = new Set();
  const visit = (value, key) => {
    if (typeof value === "string") {
      if ((key === "repo" || key === "repository") && /^[\w.-]+\/[\w.-]+$/.test(value)) used.add(value.toLowerCase());
    } else if (Array.isArray(value)) value.forEach((entry) => visit(entry, key));
    else if (value && typeof value === "object") Object.entries(value).forEach(([name, entry]) => visit(entry, name));
  };
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".json") && resolve(path) !== resolve(out)) {
        try { visit(JSON.parse(readFileSync(path, "utf8"))); } catch { /* not a benchmark file */ }
      }
    }
  };
  walk("benchmarks");
  return used;
}

function rawFile(repo, path, ref) {
  // The contents API refuses files over 1 MB; the raw endpoint serves them.
  try {
    return execFileSync("gh", ["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${path}?ref=${ref}`], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return undefined;
  }
}

const used = usedRepositories();
const lockfileByRepo = new Map();
for (const { lockfile, query } of QUERIES) {
  for (const slice of SIZE_SLICES) {
    for (let page = 1; page <= 10; page++) {
      const result = gh("search/code", { q: `${query} ${slice}`, per_page: 100, page });
      sleep(7_000);
      // A page that failed after every retry is not the end of the results: stop loudly rather
      // than freeze a set silently cut short by rate limits.
      if (!result) throw new Error(`Code search failed for "${query} ${slice}" page ${page}; rerun later.`);
      console.error(`search ${lockfile} ${slice} page ${page}: ${result.items.length} items, ${lockfileByRepo.size} repositories so far`);
      for (const item of result?.items ?? []) {
        if (item.path !== lockfile) continue;
        if (!lockfileByRepo.has(item.repository.full_name)) lockfileByRepo.set(item.repository.full_name, lockfile);
      }
      if ((result?.items ?? []).length < 100) break;
    }
  }
}

const candidates = [];
for (const repo of [...lockfileByRepo.keys()].sort()) {
  if (used.has(repo.toLowerCase())) continue;
  const meta = gh(`repos/${repo}`);
  if (!meta || meta.fork || meta.archived || meta.stargazers_count < 100) continue;
  if (candidates.length % 50 === 0) console.error(`${candidates.length} candidates with 100+ stars`);
  candidates.push({ repo, stars: meta.stargazers_count, branch: meta.default_branch, lockfile: lockfileByRepo.get(repo) });
}
candidates.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));

const cases = [];
for (const candidate of candidates) {
  if (cases.length >= MAX_CASES) break;
  const commit = gh(`repos/${candidate.repo}/commits/${candidate.branch}`)?.sha;
  if (!commit) continue;
  const text = rawFile(candidate.repo, candidate.lockfile, commit);
  if (!text) continue;
  let links;
  try { links = workspaceLinks(candidate.lockfile, text); } catch { continue; }
  if (links.workspaces.length < 3 || links.workspaces.length > 32 || links.edges.length === 0) continue;
  cases.push({
    repo: candidate.repo, stars: candidate.stars, commit, lockfile: candidate.lockfile,
    workspaces: links.workspaces.length, links: links.edges.length,
    split: isDevelopment(candidate.repo) ? "development" : "held-out"
  });
  console.error(`${candidate.repo}: ${candidate.lockfile}, ${links.workspaces.length} packages, ${links.edges.length} links, ${cases.length} total`);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: dirname(out).replaceAll("\\", "/").replace(/^.*benchmarks\//, ""),
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-workspace-cases.mjs header",
  excludedRepositoryCount: used.size,
  counts: { development: cases.filter((entry) => entry.split === "development").length, heldOut: cases.filter((entry) => entry.split === "held-out").length },
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
