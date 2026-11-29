#!/usr/bin/env node
// Builds the frozen API-contract case list for feature bench 3 (benchmarks/feature-bench-3/contracts).
//
// Mechanical rules, committed before any case is evaluated:
//   1. GitHub code search for each contract kind (queries below), up to 5 pages of 100 results.
//   2. One file per repository: the lexicographically smallest qualifying path in the results.
//   3. Keep repositories with >= 200 stars that are neither forks nor archived.
//   4. Visit repositories by stars (descending), then name. For each, list commits that touched the
//      file (newest first) and keep commits with one parent where the file existed before and after,
//      changed, and is self-contained: OpenAPI 3 with no external $ref; protobuf whose imports are
//      only google/protobuf/*. At most 4 commits per repository.
//   5. Stop a kind at 80 cases. A repository is a development repository when the first byte of
//      sha256(owner/name) mod 4 == 0; its cases may inform the bars. All other cases are held out.
//
//   6. --exclude <cases.json> (repeatable) drops every repository already used by an earlier set,
//      so a re-test runs on repositories no contract test has seen.
//   7. --wide splits every query into file-size slices (SIZE_SLICES) and reads up to 10 pages of
//      each, because code search returns at most 1,000 results per query and the plain queries are
//      exhausted by the first set.
//   8. --more-names (implies --wide; used for the third set) also searches api.yaml/api.yml and
//      swagger.yaml files whose content is OpenAPI 3, and protobuf files found by `message` or
//      `rpc returns` rather than only `service`.
//
// Usage: node scripts/build-contract-cases.mjs [--out <path>] [--exclude <cases.json>]... [--wide] [--more-names]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-3/contracts/cases.json";
const moreNames = args.includes("--more-names");
const wide = args.includes("--wide") || moreNames;
const SIZE_SLICES = ["size:<2000", "size:2000..8000", "size:8000..30000", "size:>30000"];
const excluded = new Set(args.flatMap((arg, index) => arg === "--exclude" ? JSON.parse(readFileSync(args[index + 1], "utf8")).cases.map((entry) => entry.repo) : []));

const KINDS = {
  openapi: {
    queries: ["filename:openapi.yaml openapi:", "filename:openapi.yml openapi:", "filename:openapi.json openapi"],
    moreQueries: ["filename:api.yaml openapi: 3", "filename:api.yml openapi: 3", "filename:swagger.yaml openapi: 3"],
    accepts: (path) => (moreNames ? /(^|\/)(openapi|api|swagger)\.(ya?ml|json)$/i : /(^|\/)openapi\.(ya?ml|json)$/i).test(path),
    selfContained: (text) => /^\s*["']?openapi["']?\s*:\s*["']?3\./m.test(text) && !/\$ref["']?\s*:\s*["'](?!#)/.test(text)
  },
  protobuf: {
    queries: ["extension:proto syntax proto3 service"],
    moreQueries: ["extension:proto syntax proto3 message", "extension:proto syntax proto3 rpc returns"],
    accepts: (path) => path.endsWith(".proto"),
    selfContained: (text) => /^\s*syntax\s*=\s*["']proto3["']/m.test(text) &&
      [...text.matchAll(/^\s*import\s+(?:public\s+|weak\s+)?["']([^"']+)["']/gm)].every((match) => match[1].startsWith("google/protobuf/"))
  }
};
const SKIP_DIRS = /(^|\/)(vendor|third_party|node_modules|testdata|test|tests|examples?|fixtures?)\//i;
const MAX_PER_REPO = 4;
const MAX_PER_KIND = 80;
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
function fileAt(repo, path, ref) {
  const body = gh(`repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, { ref });
  return body?.encoding === "base64" ? Buffer.from(body.content, "base64").toString("utf8") : undefined;
}
const isDevelopment = (repo) => createHash("sha256").update(repo).digest()[0] % 4 === 0;

const cases = [];
for (const [kind, rule] of Object.entries(KINDS)) {
  const fileByRepo = new Map();
  const baseQueries = moreNames ? [...rule.queries, ...rule.moreQueries] : rule.queries;
  const queries = wide ? baseQueries.flatMap((query) => SIZE_SLICES.map((slice) => `${query} ${slice}`)) : baseQueries;
  for (const query of queries) {
    for (let page = 1; page <= (wide ? 10 : 5); page++) {
      const result = gh("search/code", { q: query, per_page: 100, page });
      sleep(7_000); // code search allows about 10 requests a minute
      for (const item of result?.items ?? []) {
        const repo = item.repository.full_name;
        if (!rule.accepts(item.path) || SKIP_DIRS.test(item.path)) continue;
        const current = fileByRepo.get(repo);
        if (!current || item.path < current) fileByRepo.set(repo, item.path);
      }
      if ((result?.items ?? []).length < 100) break;
    }
  }
  const repos = [];
  for (const repo of [...fileByRepo.keys()].sort()) {
    const meta = gh(`repos/${repo}`);
    if (excluded.has(repo) || !meta || meta.fork || meta.archived || meta.stargazers_count < MIN_STARS) continue;
    repos.push({ repo, path: fileByRepo.get(repo), stars: meta.stargazers_count });
  }
  repos.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));
  let kept = 0;
  for (const { repo, path, stars } of repos) {
    if (kept >= MAX_PER_KIND) break;
    const commits = gh(`repos/${repo}/commits`, { path, per_page: 30 }) ?? [];
    let perRepo = 0;
    for (const commit of commits) {
      if (perRepo >= MAX_PER_REPO || kept >= MAX_PER_KIND) break;
      if (commit.parents?.length !== 1) continue;
      const parent = commit.parents[0].sha;
      const after = fileAt(repo, path, commit.sha);
      const before = after === undefined ? undefined : fileAt(repo, path, parent);
      if (after === undefined || before === undefined || before === after) continue;
      if (!rule.selfContained(after) || !rule.selfContained(before)) continue;
      cases.push({ kind, repo, path, stars, before: parent, after: commit.sha, split: isDevelopment(repo) ? "development" : "held-out" });
      perRepo++;
      kept++;
    }
    console.error(`${kind} ${repo}: ${perRepo} case(s), ${kept} total`);
  }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: "feature-bench-3/contracts",
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-contract-cases.mjs header",
  excludedRepositories: [...excluded].sort(),
  wide,
  moreNames,
  counts: Object.fromEntries(["openapi", "protobuf"].map((kind) => [kind, {
    development: cases.filter((entry) => entry.kind === kind && entry.split === "development").length,
    heldOut: cases.filter((entry) => entry.kind === kind && entry.split === "held-out").length
  }])),
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
