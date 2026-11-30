#!/usr/bin/env node
// Builds the frozen case list for feature bench 10 (benchmarks/feature-bench-10/conflicts): pairs of
// real pull requests that were open at the same time in one repository and changed at least one
// file in common, so FixMap's agent conflict detection can be checked against Git's own merge.
//
// Mechanical rules, committed before any case is evaluated:
//   1. GitHub repository search, per language (JavaScript, TypeScript, Python, Go, Java, Ruby, PHP,
//      Rust): `language:<L> stars:>1000 pushed:>2026-10-01 archived:false`, sorted by stars, first
//      100. Drop forks and every repository in any earlier benchmark file under benchmarks/ (a
//      "repo" or "repository" field).
//   2. Per repository, the 100 most recently updated closed pull requests; keep merged ones with at
//      most 50 changed files whose head commit is reported.
//   3. A pair is two kept pull requests whose open windows (created_at to merged_at) overlap and
//      whose changed files (the pull request files API) share at least one path present in both.
//      Pairs are visited newest first (by the later merged_at); at most 4 pairs per repository, and
//      a pull request is in at most one pair.
//   4. Visit repositories by language in the order above, round robin, each language by stars;
//      stop at 160 pairs. A pair is a development case when the first byte of
//      sha256("owner/name#A-B") mod 4 == 0 (A < B); development cases may inform the bars and
//      fixes. All other cases are held out and run once.
//
// Usage: node scripts/build-conflict-cases.mjs [--out <path>]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gh, sleep } from "./lib/gh-api.mjs";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-10/conflicts/cases.json";
const LANGUAGES = ["JavaScript", "TypeScript", "Python", "Go", "Java", "Ruby", "PHP", "Rust"];
const MAX_CASES = 160;
const PAIRS_PER_REPOSITORY = 4;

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
const queues = LANGUAGES.map((language) => {
  const result = gh("search/repositories", { q: `language:${language} stars:>1000 pushed:>2026-10-01 archived:false`, sort: "stars", order: "desc", per_page: 100 });
  sleep(7_000);
  return (result?.items ?? []).filter((item) => !item.fork && !used.has(item.full_name.toLowerCase())).map((item) => ({ repo: item.full_name, language, stars: item.stargazers_count }));
});

function pairsFor(repo) {
  const pulls = (gh(`repos/${repo}/pulls`, { state: "closed", sort: "updated", direction: "desc", per_page: 100 }) ?? [])
    .filter((pull) => pull.merged_at && pull.head?.sha && pull.created_at);
  const kept = [];
  for (const pull of pulls) {
    const files = gh(`repos/${repo}/pulls/${pull.number}/files`, { per_page: 100 });
    if (!Array.isArray(files) || files.length === 0 || files.length > 50) continue;
    kept.push({
      number: pull.number,
      head: pull.head.sha,
      created: Date.parse(pull.created_at),
      merged: Date.parse(pull.merged_at),
      files: new Set(files.filter((file) => file.status !== "added" && file.status !== "removed").map((file) => file.filename))
    });
  }
  const candidates = [];
  for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++) {
    const [a, b] = [kept[i], kept[j]].sort((x, y) => x.number - y.number);
    if (a.created > b.merged || b.created > a.merged) continue;
    const shared = [...a.files].filter((path) => b.files.has(path)).sort();
    if (shared.length === 0) continue;
    candidates.push({ a, b, shared, newest: Math.max(a.merged, b.merged) });
  }
  candidates.sort((x, y) => y.newest - x.newest || x.a.number - y.a.number || x.b.number - y.b.number);
  const taken = new Set();
  const pairs = [];
  for (const candidate of candidates) {
    if (pairs.length >= PAIRS_PER_REPOSITORY) break;
    if (taken.has(candidate.a.number) || taken.has(candidate.b.number)) continue;
    taken.add(candidate.a.number); taken.add(candidate.b.number);
    pairs.push(candidate);
  }
  return pairs;
}

const cases = [];
for (let round = 0; cases.length < MAX_CASES && queues.some((queue) => round < queue.length); round++) {
  for (const queue of queues) {
    if (cases.length >= MAX_CASES || round >= queue.length) continue;
    const { repo, language, stars } = queue[round];
    for (const pair of pairsFor(repo)) {
      if (cases.length >= MAX_CASES) break;
      const key = `${repo}#${pair.a.number}-${pair.b.number}`;
      cases.push({
        repo, language, stars,
        pullRequests: [pair.a.number, pair.b.number],
        heads: [pair.a.head, pair.b.head],
        sharedFiles: pair.shared,
        split: createHash("sha256").update(key).digest()[0] % 4 === 0 ? "development" : "held-out"
      });
    }
    console.error(`${language} ${repo}: ${cases.length} pairs`);
  }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: dirname(out).replaceAll("\\", "/").replace(/^.*benchmarks\//, ""),
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-conflict-cases.mjs header",
  excludedRepositoryCount: used.size,
  counts: { development: cases.filter((entry) => entry.split === "development").length, heldOut: cases.filter((entry) => entry.split === "held-out").length },
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
