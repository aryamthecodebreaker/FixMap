#!/usr/bin/env node
// Change dossier, real-world check (pre-registered in this header before any run): on real merged
// pull requests, a dossier built from the pull request's diff must
//   1. list exactly the files GitHub reports the pull request changed (cases.json changedFiles),
//   2. pass `fixmap validate`,
//   3. verify after `fixmap dossier sign` with a throwaway ed25519 key and an allowed_signers file,
//   4. fail verification after one field of the stored dossier changes.
// A case passes when all four hold. Bar: every available case passes. A case is unavailable when
// its checkout fails.
// Cases: benchmarks/feature-bench-8/dependency-risk-2/cases.json (base, head and changed files of
// 218 merged Dependabot pull requests); they are new to this feature. Results:
// benchmarks/feature-bench-11/dossier/results-all.json.
//
// Run 2 (set by --run 2, written before it ran): run 1 scored 58 of 60 and missed the all-pass
// bar. In both misses git's own diff of the same base and head commits lists exactly what the
// dossier listed; GitHub's pull-request file list differs because it compares the pull request with
// its original fork point, not with the merge commit's parent. A dossier records the diff it is
// given, so from run 2 check 1 compares with `git diff --name-only <base> <head>` (GitHub's list
// is reported as a secondary count), on fresh cases 61-120. Bar unchanged: every case passes.
//
// Usage: node scripts/evaluate-dossier.mjs [--limit N]   (Linux workflow; needs ssh-keygen; the
// workflow runs the first 60 cases, fixed before any run)
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const limit = Number(args.includes("--limit") ? args[args.indexOf("--limit") + 1] : "0");
const runNumber = Number(args.includes("--run") ? args[args.indexOf("--run") + 1] : "1");
const offset = runNumber === 2 ? 60 : 0;
const cases = JSON.parse(readFileSync("benchmarks/feature-bench-8/dependency-risk-2/cases.json", "utf8")).cases
  .slice(offset, limit > 0 ? offset + limit : undefined);
const CLI = resolve("packages/cli/dist/cli.js");
const git = (dir, ...gitArgs) => execFileSync("git", ["-c", "user.name=FixMap Bench", "-c", "user.email=bench@example.invalid", "-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const fixmap = (dir, ...cliArgs) => spawnSync(process.execPath, [CLI, ...cliArgs], { cwd: dir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 600_000 });

const keyDir = mkdtempSync(join(tmpdir(), "fixmap-dossier-key-"));
const key = join(keyDir, "id_ed25519");
execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "bench", "-f", key]);
const allowed = join(keyDir, "allowed_signers");
writeFileSync(allowed, `bench@example.invalid ${readFileSync(`${key}.pub`, "utf8").trim()}\n`);

const results = [];
let index = 0;
for (const entry of cases) {
  index++;
  const record = { repo: entry.repo, pullRequest: entry.pullRequest };
  const dir = mkdtempSync(join(tmpdir(), "fixmap-dossier-eval-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${entry.repo}.git`);
    git(dir, "fetch", "--quiet", "--depth", "1", "origin", entry.base, entry.head);
    git(dir, "checkout", "--force", "--quiet", entry.head);
    const report = join(dir, "..", `plan-${index}.json`);
    const plan = fixmap(dir, "plan", "--repo", dir, "--issue", entry.title, "--format", "json", "--output", report, "--no-cache");
    if (plan.status !== 0) throw new Error(`plan failed: ${(plan.stderr || "").trim().split("\n")[0]}`);
    const created = fixmap(dir, "dossier", "create", "--repo", dir, "--report", report, "--task", entry.title, "--diff", `${entry.base}..${entry.head}`);
    if (created.status !== 0) throw new Error(`dossier create failed: ${(created.stderr || "").trim().split("\n")[0]}`);
    const name = readdirSync(join(dir, ".fixmap", "dossiers")).find((file) => file.endsWith(".json"));
    const id = name.replace(/\.json$/, "");
    const file = join(dir, ".fixmap", "dossiers", name);
    const dossier = JSON.parse(readFileSync(file, "utf8"));
    const listed = [...(dossier.diff?.changedFiles ?? [])].sort();
    const github = [...entry.changedFiles].sort();
    const gitList = git(dir, "-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", entry.base, entry.head).trim().split("\n").filter(Boolean).sort();
    const expected = runNumber === 2 ? gitList : github;
    const filesMatch = JSON.stringify(listed) === JSON.stringify(expected);
    record.githubListMatches = JSON.stringify(listed) === JSON.stringify(github);
    const validates = fixmap(dir, "validate", file, "--format", "json").status === 0;
    const signed = fixmap(dir, "dossier", "sign", id, "--repo", dir, "--key", key).status === 0;
    const verifies = signed && fixmap(dir, "dossier", "verify", id, "--repo", dir, "--allowed-signers", allowed, "--identity", "bench@example.invalid").status === 0;
    // Tamper: change the request summary and keep the stored fingerprint, as a hand edit would.
    writeFileSync(file, JSON.stringify({ ...dossier, request: { ...dossier.request, summary: `${dossier.request.summary} (edited)` } }, null, 2));
    const tamperRejected = fixmap(dir, "dossier", "verify", id, "--repo", dir, "--allowed-signers", allowed, "--identity", "bench@example.invalid").status !== 0;
    Object.assign(record, {
      status: "scored", filesMatch, validates, verifies, tamperRejected,
      pass: filesMatch && validates && verifies && tamperRejected,
      ...(filesMatch ? {} : { listed: listed.slice(0, 20), expected: expected.slice(0, 20) })
    });
    rmSync(report, { force: true });
  } catch (error) {
    record.status = "unavailable";
    record.reason = String(error.message).split("\n")[0].slice(0, 300);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* best effort */ }
  }
  results.push(record);
  console.error(`[${index}/${cases.length}] ${entry.repo}#${entry.pullRequest}: ${record.status}${record.status === "scored" ? ` pass=${record.pass}` : ` (${record.reason})`}`);
}
rmSync(keyDir, { recursive: true, force: true });

const scored = results.filter((row) => row.status === "scored");
const count = (key) => scored.filter((row) => row[key]).length;
const summary = {
  cases: results.length, scored: scored.length, unavailable: results.length - scored.length,
  passed: count("pass"), filesMatch: count("filesMatch"), validates: count("validates"), verifies: count("verifies"), tamperRejected: count("tamperRejected"),
  meetsBar: scored.length > 0 && count("pass") === scored.length
};
summary.githubListMatches = count("githubListMatches");
const out = resolve(`benchmarks/feature-bench-11/dossier/results-run-${runNumber}.json`);
mkdirSync(resolve("benchmarks/feature-bench-11/dossier"), { recursive: true });
writeFileSync(out, `${JSON.stringify({ benchmark: "feature-bench-11/dossier", evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
