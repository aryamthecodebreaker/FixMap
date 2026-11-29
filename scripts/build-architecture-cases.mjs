#!/usr/bin/env node
// Builds the frozen case list for feature bench 6 (benchmarks/feature-bench-6/architecture):
// real commits that changed a repository's internal imports, used to check `fixmap history`
// (architecture drift) against import graphs built by independent tools.
//
// Mechanical rules, committed before any case is evaluated:
//   1. Four kinds: go, python, typescript, javascript (GitHub's primary-language label).
//   2. Repository search per kind: `language:<L> stars:>=300 fork:false archived:false size:<60000
//      pushed:>=2026-06-01`, sorted by stars (descending), up to 10 pages of 100.
//   3. Drop every repository that appears in any earlier benchmark file under benchmarks/ (any JSON
//      string of the form owner/name in a "repo" or "repository" field), so no case is on a
//      repository an earlier FixMap test has seen.
//   4. Visit repositories in that order. For each, read the 100 newest commits on the default branch
//      (newest first, from a --depth 101 clone) and keep commits with exactly one parent and at most
//      100 changed files whose patch adds or removes an internal import in a source file of the kind
//      (rules in INTERNAL below; vendor, node_modules, testdata, third_party, dist and build folders
//      never count). At most 3 commits per repository; a repository with no qualifying commit, or
//      one that cannot be cloned, is skipped.
//   5. Stop a kind at 45 cases. A repository is a development repository when the first byte of
//      sha256(owner/name) mod 4 == 0; its cases may inform the bars. All other cases are held out
//      and are run once.
//
// Usage: node scripts/build-architecture-cases.mjs [--out <path>] [--kinds go,python,...]
// This uses public GitHub data during development only; it adds nothing to the FixMap product.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "benchmarks/feature-bench-6/architecture/cases.json";
const MAX_PER_REPO = 3;
const MAX_PER_KIND = 45;
const MAX_FILES = 100;
const SKIP = /(^|\/)(vendor|node_modules|testdata|third_party|dist|build)\//;

const ALL_KINDS = {
  go: { language: "Go", source: /\.go$/ },
  python: { language: "Python", source: /\.py$/ },
  typescript: { language: "TypeScript", source: /\.(?:[cm]?tsx?)$/ },
  javascript: { language: "JavaScript", source: /\.(?:[cm]?jsx?)$/ }
};
const selected = args.includes("--kinds") ? args[args.indexOf("--kinds") + 1].split(",") : Object.keys(ALL_KINDS);
const KINDS = Object.fromEntries(Object.entries(ALL_KINDS).filter(([kind]) => selected.includes(kind)));

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RELATIVE_JS = /^[+-](?!\+\+|--).*(?:\bfrom\s*['"]\.{1,2}\/|\brequire\(\s*['"]\.{1,2}\/|\bimport\(\s*['"]\.{1,2}\/|^[+-]\s*import\s*['"]\.{1,2}\/)/;
const INTERNAL = {
  // An import of the module path declared by the root go.mod (or a package under it).
  go: (line, context) => context.module !== undefined &&
    new RegExp(`^[+-]\\s*(?:import\\s+)?(?:[\\w.]+\\s+)?"${escape(context.module)}(?:/[^"]*)?"`).test(line),
  // A relative import, or an import of one of the repository's own top-level packages.
  python: (line, context) => /^[+-]\s*from\s+\.+[\w.]*\s+import\b/.test(line) ||
    (context.packages.length > 0 && new RegExp(`^[+-]\\s*(?:from\\s+(?:${context.packages.map(escape).join("|")})(?:\\.[\\w.]+)?\\s+import\\b|import\\s+(?:${context.packages.map(escape).join("|")})(?:[.\\s,]|$))`).test(line)),
  typescript: (line) => RELATIVE_JS.test(line),
  javascript: (line) => RELATIVE_JS.test(line)
};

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
const git = (dir, ...gitArgs) => execFileSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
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

function contextFor(kind, dir) {
  if (kind === "go") {
    let text = "";
    try { text = git(dir, "show", "HEAD:go.mod"); } catch { /* no root go.mod */ }
    return { module: text.match(/^module\s+(\S+)/m)?.[1], packages: [] };
  }
  if (kind === "python") {
    const packages = new Set();
    for (const path of git(dir, "ls-tree", "-r", "--name-only", "HEAD").split("\n")) {
      const match = path.match(/^(?:src\/)?([A-Za-z_]\w*)\/__init__\.py$/);
      if (match && !/^(tests?|docs?|examples?|scripts?)$/i.test(match[1])) packages.add(match[1]);
    }
    return { packages: [...packages].sort() };
  }
  return { packages: [] };
}

const used = usedRepositories();
const cases = [];
for (const [kind, rule] of Object.entries(KINDS)) {
  let kept = 0;
  for (let page = 1; page <= 10 && kept < MAX_PER_KIND; page++) {
    const result = gh("search/repositories", {
      q: `language:${rule.language} stars:>=300 fork:false archived:false size:<60000 pushed:>=2026-06-01`,
      sort: "stars", order: "desc", per_page: 100, page
    });
    sleep(2_500);
    for (const meta of result?.items ?? []) {
      if (kept >= MAX_PER_KIND) break;
      const repo = meta.full_name;
      if (used.has(repo.toLowerCase()) || meta.fork || meta.archived) continue;
      const dir = mkdtempSync(join(tmpdir(), "fixmap-arch-"));
      let perRepo = 0;
      try {
        execFileSync("git", ["clone", "--quiet", "--no-checkout", "--single-branch", "--depth", "101", `https://github.com/${repo}.git`, dir], { stdio: "ignore", timeout: 600_000 });
        const context = contextFor(kind, dir);
        if (kind === "go" && !context.module) continue;
        const commits = git(dir, "log", "-n", "100", "--format=%H %P").trim().split("\n").map((line) => line.split(" ").filter(Boolean));
        for (const [sha, ...parents] of commits) {
          if (perRepo >= MAX_PER_REPO || kept >= MAX_PER_KIND) break;
          if (parents.length !== 1) continue;
          const files = git(dir, "show", "--format=", "--name-only", sha).split("\n").filter(Boolean);
          if (files.length === 0 || files.length > MAX_FILES) continue;
          const touched = files.filter((file) => rule.source.test(file) && !SKIP.test(file) &&
            git(dir, "show", "--format=", "--unified=0", sha, "--", file).split("\n").some((line) => INTERNAL[kind](line, context)));
          if (touched.length === 0) continue;
          cases.push({
            kind, repo, stars: meta.stargazers_count, before: parents[0], after: sha,
            importChangingFiles: touched.sort(),
            split: isDevelopment(repo) ? "development" : "held-out"
          });
          perRepo++;
          kept++;
        }
      } catch (error) {
        console.error(`${kind} ${repo}: skipped (${String(error.message).split("\n")[0]})`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      if (perRepo > 0) console.error(`${kind} ${repo}: ${perRepo} case(s), ${kept} total`);
    }
  }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({
  benchmark: dirname(out).replaceAll("\\", "/").replace(/^.*benchmarks\//, ""),
  frozenAt: new Date().toISOString(),
  rules: "scripts/build-architecture-cases.mjs header",
  excludedRepositoryCount: used.size,
  counts: Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, {
    development: cases.filter((entry) => entry.kind === kind && entry.split === "development").length,
    heldOut: cases.filter((entry) => entry.kind === kind && entry.split === "held-out").length
  }])),
  cases
}, null, 2)}\n`);
console.error(`Wrote ${cases.length} cases to ${out}`);
