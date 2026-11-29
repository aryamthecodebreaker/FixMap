#!/usr/bin/env node
// Builds the frozen sensitive-data case list for feature bench 3 (benchmarks/feature-bench-3/sensitive-data).
//
// Mechanical rules, committed before any case is evaluated:
//   1. GitHub issue search, merged public pull requests, title-only queries (QUERIES below), up to
//      3 pages of 100 results each.
//   2. The title must match ACTION (log/print/leak/expose/redact/mask/sanitize/scrub ...) and
//      DATA (password/token/secret/credential/API key/email/PII/SSN/card ...), checked locally.
//   3. Repositories with >= 200 stars that are neither forks nor archived; at most 2 pull requests
//      per repository, newest first.
//   4. The pull request changed 1-5 source files (FIXMAP_SOURCE below) and at most 400 lines, and its
//      merge commit has a first parent (FixMap reads the repository at that parent).
//   5. Stop at 120 cases. Development repository: first byte of sha256(owner/name) mod 4 == 0.
//
// Usage: node scripts/build-sensitive-cases.mjs [--out <path>]
// Public GitHub data for evaluation only; it adds nothing to the FixMap product.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-3/sensitive-data/cases.json";
const QUERIES = ["log password", "log token", "log secret", "log credentials", "logging api key", "log email", "redact", "leak token", "expose password", "mask password"]
  .map((terms) => `is:pr is:merged is:public in:title ${terms}`);
const ACTION = /\b(log|logs|logged|logging|logger|print|printed|printing|leak|leaks|leaked|leaking|expose|exposes|exposed|exposing|redact\w*|mask\w*|sanitiz\w*|scrub\w*)\b/i;
const DATA = /\b(password|passwords|passwd|token|tokens|secret|secrets|credential|credentials|api[ _-]?keys?|e-?mails?|pii|personal data|ssn|card numbers?)\b/i;
const FIXMAP_SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|py|java|kt|go|rs|rb|php|cs)$/i;
const MAX_PER_REPO = 2;
const MAX_CASES = 120;
const MIN_STARS = 200;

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

const pulls = new Map();
for (const q of QUERIES) {
  for (let page = 1; page <= 3; page++) {
    const result = gh("search/issues", { q, per_page: 100, page, sort: "created", order: "desc" });
    sleep(2_500);
    for (const item of result?.items ?? []) {
      if (!ACTION.test(item.title) || !DATA.test(item.title)) continue;
      const repo = item.repository_url.replace("https://api.github.com/repos/", "");
      pulls.set(`${repo}#${item.number}`, { repo, number: item.number, title: item.title, createdAt: item.created_at });
    }
    if ((result?.items ?? []).length < 100) break;
  }
}

const candidates = [...pulls.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.repo.localeCompare(b.repo) || a.number - b.number);
const repoMeta = new Map();
const perRepo = new Map();
const cases = [];
for (const pull of candidates) {
  if (cases.length >= MAX_CASES) break;
  if ((perRepo.get(pull.repo) ?? 0) >= MAX_PER_REPO) continue;
  if (!repoMeta.has(pull.repo)) repoMeta.set(pull.repo, gh(`repos/${pull.repo}`));
  const meta = repoMeta.get(pull.repo);
  if (!meta || meta.fork || meta.archived || meta.stargazers_count < MIN_STARS) continue;
  const detail = gh(`repos/${pull.repo}/pulls/${pull.number}`);
  if (!detail?.merge_commit_sha || detail.changed_files > 50) continue;
  const files = gh(`repos/${pull.repo}/pulls/${pull.number}/files`, { per_page: 100 }) ?? [];
  const source = files.filter((file) => FIXMAP_SOURCE.test(file.filename) && file.status !== "added");
  const lines = files.reduce((sum, file) => sum + file.additions + file.deletions, 0);
  if (source.length < 1 || source.length > 5 || lines > 400) continue;
  const merge = gh(`repos/${pull.repo}/commits/${detail.merge_commit_sha}`);
  const parent = merge?.parents?.[0]?.sha;
  if (!parent) continue;
  cases.push({
    repo: pull.repo, pullRequest: pull.number, title: pull.title, stars: meta.stargazers_count, language: meta.language,
    before: parent, mergeCommit: detail.merge_commit_sha, changedSource: source.map((file) => file.filename).sort(),
    split: isDevelopment(pull.repo) ? "development" : "held-out"
  });
  perRepo.set(pull.repo, (perRepo.get(pull.repo) ?? 0) + 1);
  console.error(`${cases.length}. ${pull.repo}#${pull.number} ${pull.title.slice(0, 70)}`);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: "feature-bench-3/sensitive-data",
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-sensitive-cases.mjs header",
  counts: { development: cases.filter((entry) => entry.split === "development").length, heldOut: cases.filter((entry) => entry.split === "held-out").length },
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
