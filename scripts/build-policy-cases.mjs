#!/usr/bin/env node
// Builds the frozen case list for feature bench 7 (benchmarks/feature-bench-7/policy): real
// repositories whose import-linter configuration lists reviewed exceptions (ignore_imports). With
// the exceptions removed, the imports they excuse are real boundary violations the authors already
// know about, so FixMap's architecture rules can be checked against import-linter itself.
//
// Mechanical rules, committed before any case is evaluated:
//   1. GitHub code search: "ignore_imports filename:.importlinter", "ignore_imports tool.importlinter
//      filename:pyproject.toml" and "ignore_imports importlinter filename:setup.cfg", each split by
//      file size (SIZE_SLICES) and read up to 10 pages of 100.
//   2. One configuration per repository: the root-level file (path without a slash) in
//      import-linter's lookup order (.importlinter, setup.cfg, pyproject.toml); a repository whose
//      only configuration sits in a subfolder is skipped.
//   3. Drop forks, archived repositories, and every repository in any earlier benchmark file
//      under benchmarks/ (a "repo" or "repository" field).
//   4. Pin the default branch's head commit. Keep the repository when, at that commit, the
//      configuration parses and at least one forbidden, layers or independence contract has an
//      ignore_imports entry (parsed with FixMap's import-linter reader; selection only).
//   5. Visit repositories by stars (descending), then name; stop at 120 cases. A repository is a
//      development repository when the first byte of sha256(owner/name) mod 4 == 0; its cases may
//      inform the bars and the fixes. All other cases are held out and run once.
//
// Usage: node scripts/build-policy-cases.mjs [--out <path>]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseImportLinterConfig } from "../packages/core/dist/import-linter.js";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-7/policy/cases.json";
const QUERIES = [
  "ignore_imports filename:.importlinter",
  "ignore_imports tool.importlinter filename:pyproject.toml",
  "ignore_imports importlinter filename:setup.cfg"
];
const SIZE_SLICES = ["size:<1000", "size:1000..4000", "size:4000..15000", "size:>15000"];
const LOOKUP = [".importlinter", "setup.cfg", "pyproject.toml"];
const MAX_CASES = 120;
const TRANSLATED = new Set(["forbidden", "layers", "independence"]);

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
const pathsByRepo = new Map();
for (const query of QUERIES) {
  for (const slice of SIZE_SLICES) {
    for (let page = 1; page <= 10; page++) {
      const result = gh("search/code", { q: `${query} ${slice}`, per_page: 100, page });
      sleep(7_000);
      for (const item of result?.items ?? []) {
        if (item.path.includes("/")) continue;
        const repo = item.repository.full_name;
        pathsByRepo.set(repo, new Set([...(pathsByRepo.get(repo) ?? []), item.path]));
      }
      if ((result?.items ?? []).length < 100) break;
    }
  }
}

const candidates = [];
for (const repo of [...pathsByRepo.keys()].sort()) {
  if (used.has(repo.toLowerCase())) continue;
  const meta = gh(`repos/${repo}`);
  if (!meta || meta.fork || meta.archived) continue;
  candidates.push({ repo, stars: meta.stargazers_count, branch: meta.default_branch });
}
candidates.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));

const cases = [];
for (const { repo, stars, branch } of candidates) {
  if (cases.length >= MAX_CASES) break;
  const head = gh(`repos/${repo}/commits/${branch}`)?.sha;
  if (!head) continue;
  let chosen;
  for (const path of LOOKUP) {
    const body = gh(`repos/${repo}/contents/${path}`, { ref: head });
    if (body?.encoding !== "base64") continue;
    const config = parseImportLinterConfig(path, Buffer.from(body.content, "base64").toString("utf8"));
    if (config) { chosen = { path, config }; break; }
  }
  if (!chosen) continue;
  const excused = chosen.config.contracts.filter((contract) => TRANSLATED.has(contract.type) &&
    Array.isArray(contract.options.ignore_imports) && contract.options.ignore_imports.length > 0);
  if (excused.length === 0) continue;
  cases.push({
    repo, stars, commit: head, config: chosen.path,
    contracts: chosen.config.contracts.length,
    ignoreImports: excused.reduce((total, contract) => total + contract.options.ignore_imports.length, 0),
    split: isDevelopment(repo) ? "development" : "held-out"
  });
  console.error(`${repo}: ${chosen.path}, ${cases.length} total`);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: dirname(out).replaceAll("\\", "/").replace(/^.*benchmarks\//, ""),
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-policy-cases.mjs header",
  excludedRepositoryCount: used.size,
  counts: { development: cases.filter((entry) => entry.split === "development").length, heldOut: cases.filter((entry) => entry.split === "held-out").length },
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
