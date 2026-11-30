#!/usr/bin/env node
// Builds the frozen case list for feature bench 9 (benchmarks/feature-bench-9/workspace): real
// JavaScript monorepos whose package manager lockfile records which workspace package links to
// which, so FixMap's cross-repository workspace graph can be checked against the package
// manager's own resolution.
//
// Mechanical rules, committed before any case is evaluated (second version; see the note below):
//   1. GitHub repository search for `language:TypeScript` and `language:JavaScript`, each with
//      `stars:>500 pushed:>2026-09-01 archived:false`, sorted by stars, up to 10 pages of 100.
//   2. Drop forks and every repository in any earlier benchmark file under benchmarks/ (a "repo" or
//      "repository" field).
//   3. Visit repositories by stars (descending), then name. Read the default branch's root
//      pnpm-lock.yaml, or, when there is none, its root package-lock.json. Keep the repository when
//      that lockfile parses and lists between 3 and 32 workspace packages (excluding the root) with
//      at least one link between two of them, and pin the default branch's head commit.
//   4. Stop at 120 cases. A repository is a development repository when the first byte of
//      sha256(owner/name) mod 4 == 0; its cases may inform the bars and the fixes. All other cases
//      are held out and run once.
//
// Note: the first version found repositories by GitHub code search for lockfile contents. Code
// search returns mostly small repositories, so after the 100-star filter it yielded 5 cases (twice,
// 30 Nov). Those cases were never evaluated or committed; this version replaced the rules first.
//
// Usage: node scripts/build-workspace-cases.mjs [--out <path>]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gh, rawFile, sleep } from "./lib/gh-api.mjs";
import { workspaceLinks } from "./lib/lockfile-links.mjs";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-9/workspace/cases.json";
const LANGUAGES = ["TypeScript", "JavaScript"];
const MAX_CASES = 120;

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

const used = usedRepositories();
const seen = new Set();
const candidates = [];
for (const language of LANGUAGES) {
  for (let page = 1; page <= 10; page++) {
    const result = gh("search/repositories", { q: `language:${language} stars:>500 pushed:>2026-09-01 archived:false`, sort: "stars", order: "desc", per_page: 100, page });
    sleep(7_000);
    if (!result) throw new Error(`Repository search failed for ${language} page ${page}; rerun later.`);
    for (const item of result.items) {
      if (item.fork || seen.has(item.full_name) || used.has(item.full_name.toLowerCase())) continue;
      seen.add(item.full_name);
      candidates.push({ repo: item.full_name, stars: item.stargazers_count, branch: item.default_branch });
    }
    console.error(`search ${language} page ${page}: ${result.items.length} items, ${candidates.length} candidates so far`);
    if (result.items.length < 100) break;
  }
}
candidates.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));

const cases = [];
let visited = 0;
for (const candidate of candidates) {
  if (cases.length >= MAX_CASES) break;
  visited++;
  let lockfile = "pnpm-lock.yaml";
  let text = rawFile(candidate.repo, lockfile, candidate.branch);
  if (text === undefined) {
    lockfile = "package-lock.json";
    text = rawFile(candidate.repo, lockfile, candidate.branch);
  }
  if (text === undefined) continue;
  let links;
  try { links = workspaceLinks(lockfile, text); } catch { continue; }
  if (links.workspaces.length < 3 || links.workspaces.length > 32 || links.edges.length === 0) continue;
  const commit = gh(`repos/${candidate.repo}/commits/${candidate.branch}`)?.sha;
  if (!commit) continue;
  // The lockfile was read at the branch; re-read it at the pinned commit so the case is exact.
  const pinned = rawFile(candidate.repo, lockfile, commit);
  if (pinned === undefined) continue;
  try { links = workspaceLinks(lockfile, pinned); } catch { continue; }
  if (links.workspaces.length < 3 || links.workspaces.length > 32 || links.edges.length === 0) continue;
  cases.push({
    repo: candidate.repo, stars: candidate.stars, commit, lockfile,
    workspaces: links.workspaces.length, links: links.edges.length,
    split: isDevelopment(candidate.repo) ? "development" : "held-out"
  });
  console.error(`${candidate.repo}: ${lockfile}, ${links.workspaces.length} packages, ${links.edges.length} links, ${cases.length} total (${visited} visited)`);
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
