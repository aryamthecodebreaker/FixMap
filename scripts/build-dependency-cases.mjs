#!/usr/bin/env node
// Builds the frozen case list for feature bench 8 (benchmarks/feature-bench-8/dependency-risk):
// merged Dependabot pull requests, so FixMap's supply-chain evidence in a plan can be checked
// against what osv-scanner itself says the pull request fixed.
//
// Mechanical rules, committed before any case is evaluated:
//   1. GitHub issue search per ecosystem: `is:pr is:merged author:app/dependabot "Bumps" "GHSA-"
//      language:<L>` (Dependabot security updates cite their advisory; the first set, without
//      "GHSA-", was nearly all plain version bumps and left 36 of 40 development cases unscorable) for JavaScript, TypeScript, Python, Go, Java, Ruby, PHP and Rust, sorted by
//      most recently updated, up to 10 pages of 100.
//   2. Keep the newest such pull request per repository; drop forks, archived repositories,
//      repositories under 50 stars, and every repository in any earlier benchmark file under
//      benchmarks/ (a "repo" or "repository" field).
//   3. Keep a pull request when it has a merge commit with exactly one parent pinned as the base
//      and changed at most 20 files, all of them dependency manifests or lockfiles.
//   4. Stop at 240 candidates, 30 per language at most. Which candidates are scored is decided
//      by osv-scanner at evaluation time (an advisory reported at the base commit and gone at the
//      merge commit); candidates without one are listed as unscorable, never dropped silently.
//   5. A repository is a development repository when the first byte of sha256(owner/name) mod 4
//      == 0; its cases may inform the bars and the fixes. All other cases are held out, run once.
//
// Usage: node scripts/build-dependency-cases.mjs [--out <path>]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-8/dependency-risk/cases.json";
const LANGUAGES = ["JavaScript", "TypeScript", "Python", "Go", "Java", "Ruby", "PHP", "Rust"];
const PER_LANGUAGE = 30;
const MAX_CASES = 240;
const MANIFEST = /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|requirements[^/]*\.txt|Pipfile(?:\.lock)?|poetry\.lock|pyproject\.toml|uv\.lock|setup\.cfg|setup\.py|go\.mod|go\.sum|pom\.xml|build\.gradle(?:\.kts)?|gradle\.lockfile|Gemfile(?:\.lock)?|composer\.(?:json|lock)|Cargo\.(?:toml|lock)|[^/]+\.gemspec)$/;

function gh(path, fields = {}) {
  const flags = Object.entries(fields).flatMap(([key, value]) => ["-f", `${key}=${value}`]);
  for (let attempt = 1; ; attempt++) {
    try {
      return JSON.parse(execFileSync("gh", ["api", "-X", "GET", path, ...flags], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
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

const used = usedRepositories();
const seen = new Set();
const cases = [];
for (const language of LANGUAGES) {
  let kept = 0;
  for (let page = 1; page <= 10 && kept < PER_LANGUAGE && cases.length < MAX_CASES; page++) {
    const result = gh("search/issues", { q: `is:pr is:merged author:app/dependabot "Bumps" "GHSA-" language:${language}`, sort: "updated", order: "desc", per_page: 100, page });
    sleep(7_000); // search allows about 10 requests a minute
    for (const item of result?.items ?? []) {
      if (kept >= PER_LANGUAGE || cases.length >= MAX_CASES) break;
      const repo = item.repository_url.split("/repos/")[1];
      if (!repo || seen.has(repo) || used.has(repo.toLowerCase())) continue;
      seen.add(repo);
      const meta = gh(`repos/${repo}`);
      if (!meta || meta.fork || meta.archived || meta.stargazers_count < 50) continue;
      const pull = gh(`repos/${repo}/pulls/${item.number}`);
      if (!pull?.merge_commit_sha || pull.changed_files > 20) continue;
      const merge = gh(`repos/${repo}/commits/${pull.merge_commit_sha}`);
      if (merge?.parents?.length !== 1) continue;
      const files = (gh(`repos/${repo}/pulls/${item.number}/files`, { per_page: 100 }) ?? []).map((file) => file.filename);
      if (files.length === 0 || !files.every((path) => MANIFEST.test(path))) continue;
      cases.push({
        repo, language, stars: meta.stargazers_count, pullRequest: item.number, title: pull.title,
        base: merge.parents[0].sha, head: pull.merge_commit_sha, changedFiles: files.sort(),
        split: isDevelopment(repo) ? "development" : "held-out"
      });
      kept++;
      console.error(`${language} ${repo}#${item.number}: ${cases.length} total`);
    }
  }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: dirname(out).replaceAll("\\", "/").replace(/^.*benchmarks\//, ""),
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-dependency-cases.mjs header",
  excludedRepositoryCount: used.size,
  counts: { development: cases.filter((entry) => entry.split === "development").length, heldOut: cases.filter((entry) => entry.split === "held-out").length },
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
