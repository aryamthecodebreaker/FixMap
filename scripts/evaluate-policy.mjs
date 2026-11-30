#!/usr/bin/env node
// Feature bench 7, architecture rules: compares the boundary violations FixMap reports, from a
// policy written by `fixmap policy init --from-import-linter`, with the direct-import violations
// import-linter 2.16 reports for the same contracts (scripts/policy-reference/lint.py).
//
// Two modes per case, both scored:
//   drop  ignore_imports are removed from the configuration file before either tool reads it, so
//         the imports the authors excused are real violations (the main measure)
//   keep  the configuration as committed; both tools should honour the same exceptions
// FixMap's violations are the boundary violations in its architecture snapshot at the case commit
// (`fixmap history --from HEAD --to HEAD`, after committing the generated .fixmap/policy.json to a
// scratch commit). A violation is an importing file and an imported file. A case is unavailable
// when import-linter or FixMap fails on it.
//
// Usage: node scripts/evaluate-policy.mjs --split development|held-out|all [--set policy] [--limit N]
// Needs: PYTHON=<python with import-linter 2.16>. Bench tooling only (the Linux workflow).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const split = option("--split", "development");
const set = option("--set", "policy");
const limit = Number(option("--limit", "0"));
const benchDir = resolve(`benchmarks/feature-bench-7/${set}`);
const frozen = JSON.parse(readFileSync(join(benchDir, "cases.json"), "utf8"));
const cases = frozen.cases.filter((entry) => split === "all" || entry.split === split).slice(0, limit > 0 ? limit : undefined);
const CLI = resolve("packages/cli/dist/cli.js");
const PYTHON = process.env.PYTHON ?? "python3";
const LINT = resolve("scripts/policy-reference/lint.py");

const git = (dir, ...gitArgs) => execFileSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024, timeout: 1_200_000, ...options });
  if (result.error) throw result.error;
  return result;
}
const firstLine = (result) => `${result.stderr || ""}\n${result.stdout || ""}`.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 300) ?? `exit ${result.status}`;

/** Removes ignore_imports (and its continuation lines or array) from an INI or TOML configuration. */
export function stripIgnoreImports(text, toml) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!/^\s*ignore_imports\s*[=:]/.test(line)) { out.push(line); continue; }
    if (toml) {
      let depth = 0, started = false;
      for (; index < lines.length; index++) {
        for (const char of lines[index].replace(/#.*$/, "")) {
          if (char === "[") { depth++; started = true; } else if (char === "]") depth--;
        }
        if (!started || depth <= 0) break;
      }
    } else {
      while (index + 1 < lines.length && /^\s+\S/.test(lines[index + 1]) && !/^\s*[#;]/.test(lines[index + 1])) index++;
    }
  }
  return out.join("\n");
}

function fixmapViolations(dir, entry, mode) {
  const configPath = join(dir, entry.config);
  if (mode === "drop") writeFileSync(configPath, stripIgnoreImports(readFileSync(configPath, "utf8"), entry.config.endsWith(".toml")));
  rmSync(join(dir, ".fixmap", "policy.json"), { force: true });
  const init = run(process.execPath, [CLI, "policy", "init", "--from-import-linter", "--repo", dir]);
  // Nothing translatable means FixMap enforces no boundary here: zero violations, scored as such.
  if (init.status !== 0 && /has no contract FixMap can translate/.test(init.stderr)) return new Set();
  if (init.status !== 0) throw new Error(`fixmap policy init failed: ${firstLine(init)}`);
  git(dir, "add", "-A");
  git(dir, "add", "-f", ".fixmap/policy.json"); // some repositories ignore .fixmap/ or *.json
  git(dir, "-c", "user.email=bench@fixmap.invalid", "-c", "user.name=bench", "commit", "--quiet", "--no-verify", "-m", "bench policy");
  const history = run(process.execPath, [CLI, "history", "--repo", dir, "--from", "HEAD", "--to", "HEAD", "--format", "json", "--no-cache"]);
  if (history.status !== 0) throw new Error(`fixmap history failed: ${firstLine(history)}`);
  const report = JSON.parse(history.stdout);
  return new Set(report.to.snapshot.boundaryViolations.map((violation) => `${violation.from}\t${violation.to}`));
}

function referenceViolations(dir, entry, mode) {
  const result = run(PYTHON, [LINT, dir, entry.config, mode]);
  if (result.status !== 0) throw new Error(`import-linter reference failed: ${firstLine(result)}`);
  const parsed = JSON.parse(result.stdout);
  if (parsed.error) throw new Error(`import-linter: ${parsed.error}`);
  return { pairs: new Set(parsed.violations.map(([from, to]) => `${from}\t${to}`)), contracts: parsed.contracts, skipped: parsed.skipped, unmapped: parsed.unmapped ?? [], rawTail: parsed.rawTail ?? "", scope: new Set(parsed.scope ?? []) };
}

const results = [];
let index = 0;
for (const entry of cases) {
  index++;
  const record = { repo: entry.repo, commit: entry.commit, config: entry.config };
  const dir = mkdtempSync(join(tmpdir(), "fixmap-policy-eval-"));
  try {
    git(dir, "init", "--quiet");
    git(dir, "remote", "add", "origin", `https://github.com/${entry.repo}.git`);
    git(dir, "fetch", "--quiet", "--depth", "1", "origin", entry.commit);
    for (const mode of ["drop", "keep"]) {
      git(dir, "checkout", "--force", "--quiet", entry.commit);
      git(dir, "clean", "-fdxq");
      const reference = referenceViolations(dir, entry, mode);
      git(dir, "checkout", "--force", "--quiet", entry.commit);
      const everything = fixmapViolations(dir, entry, mode);
      // Score only files import-linter can see (grimp skips folders without __init__.py even inside
      // a package); FixMap violations outside that scope are counted, not scored.
      const inScope = (pair) => pair.split("\t").every((path) => reference.scope.has(path));
      const fixmap = new Set([...everything].filter(inScope));
      const tp = [...fixmap].filter((pair) => reference.pairs.has(pair)).length;
      record[mode] = {
        reference: reference.pairs.size, fixmap: fixmap.size, tp, fp: fixmap.size - tp, fn: reference.pairs.size - tp,
        outOfScopeFixmap: everything.size - fixmap.size,
        exact: tp === fixmap.size && tp === reference.pairs.size, restatedContracts: reference.contracts,
        missed: [...reference.pairs].filter((pair) => !fixmap.has(pair)).sort().slice(0, 25),
        extra: [...fixmap].filter((pair) => !reference.pairs.has(pair)).sort().slice(0, 25),
        skipped: reference.skipped.slice(0, 10), unmapped: reference.unmapped,
        ...(fixmap.size !== tp || reference.pairs.size !== tp ? { referenceOutputTail: reference.rawTail } : {})
      };
    }
    record.status = "scored";
  } catch (error) {
    // A case that failed in either mode is unavailable as a whole.
    delete record.drop;
    delete record.keep;
    record.status = "unavailable";
    record.reason = String(error.message).split("\n")[0].slice(0, 300);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (error) { console.error(`cleanup: ${error.message}`); }
  }
  results.push(record);
  const drop = record.drop;
  console.error(`[${index}/${cases.length}] ${entry.repo}: ${record.status}` +
    (drop ? ` drop tp=${drop.tp} fp=${drop.fp} fn=${drop.fn} keep fp=${record.keep.fp} fn=${record.keep.fn}` : ` (${record.reason})`));
}

function summarize(rows, mode) {
  const scored = rows.filter((row) => row.status === "scored");
  const sum = (key) => scored.reduce((total, row) => total + row[mode][key], 0);
  const tp = sum("tp"), fp = sum("fp"), fn = sum("fn");
  const ratio = (a, b) => b === 0 ? null : Number((a / b).toFixed(3));
  return {
    cases: rows.length, scored: scored.length, unavailable: rows.length - scored.length,
    casesWithViolations: scored.filter((row) => row[mode].reference > 0).length,
    tp, fp, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn),
    exactCases: scored.filter((row) => row[mode].exact).length, exactRate: ratio(scored.filter((row) => row[mode].exact).length, scored.length)
  };
}

const summary = { drop: summarize(results, "drop"), keep: summarize(results, "keep") };
const out = join(benchDir, `results-${split}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ benchmark: `feature-bench-7/${set}`, split, evaluatedAt: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
console.error(`Wrote ${out}`);
