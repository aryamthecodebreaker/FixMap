// Pinned Semgrep runs for feature bench 12 (evidence import). Bench tooling only, run inside the
// held-out workflow: the workflow installs semgrep==1.185.0 and clones semgrep/semgrep-rules at a
// fixed commit into $SEMGREP_RULES. Nothing here is part of FixMap, and no scanner output is committed.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";

/** semgrep-rules language directories, chosen by the file extensions a scan covers. */
const RULE_DIRS = {
  ".py": "python", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".ts": "typescript", ".tsx": "typescript", ".go": "go", ".java": "java", ".rb": "ruby", ".php": "php",
  ".c": "c", ".h": "c", ".cs": "csharp", ".kt": "kotlin", ".scala": "scala", ".rs": "rust"
};

export const SCANNED_EXTENSIONS = new Set(Object.keys(RULE_DIRS));

export function git(dir, ...args) {
  return execFileSync("git", ["-c", "user.name=FixMap Bench", "-c", "user.email=bench@example.invalid", "-C", dir, ...args],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

/** Files changed between two commits, without rename detection (a rename is a delete and an add). */
export function changedFiles(dir, base, head) {
  return git(dir, "-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", base, head).split("\n").filter(Boolean);
}

/**
 * Scans the given repository-relative files at the checked-out commit and returns the parsed SARIF
 * log, or undefined when Semgrep did not write one. Files missing at this commit are left out.
 */
export function scan(dir, files, out) {
  const present = files.filter((file) => SCANNED_EXTENSIONS.has(extname(file).toLowerCase()) && existsSync(join(dir, file)));
  if (present.length === 0) return { version: "2.1.0", runs: [] };
  const rules = process.env.SEMGREP_RULES;
  if (!rules) throw new Error("SEMGREP_RULES is not set");
  const configs = [...new Set(present.map((file) => RULE_DIRS[extname(file).toLowerCase()]))]
    .flatMap((name) => ["--config", join(rules, name)]);
  rmSync(out, { force: true });
  const result = spawnSync("semgrep", ["scan", "--metrics=off", "--disable-version-check", "--quiet", "--sarif",
    "--output", out, "--timeout", "30", "--max-target-bytes", "2000000", ...configs, "--", ...present],
    { cwd: dir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 900_000 });
  if (!existsSync(out)) throw new Error(`semgrep wrote no SARIF (exit ${result.status}): ${(result.stderr || "").trim().split("\n").slice(-1)[0]?.slice(0, 200)}`);
  return JSON.parse(readFileSync(out, "utf8"));
}

/** Every SARIF result that names a repository-relative file: { ruleId, path, startLine, level }. */
export function findings(log) {
  const rows = [];
  for (const run of log.runs ?? []) {
    // SARIF 3.27.10: a result without a level takes its rule's default level, else "warning".
    const defaults = new Map((run.tool?.driver?.rules ?? []).map((rule) => [rule.id, rule.defaultConfiguration?.level]));
    for (const result of run.results ?? []) {
      const location = result.locations?.[0]?.physicalLocation;
      const uri = location?.artifactLocation?.uri;
      if (typeof uri !== "string" || /^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith("/")) continue;
      rows.push({
        ruleId: result.ruleId,
        path: decodeURIComponent(uri).replace(/^\.\//, ""),
        startLine: location.region?.startLine,
        level: result.level ?? defaults.get(result.ruleId) ?? "warning"
      });
    }
  }
  return rows;
}
