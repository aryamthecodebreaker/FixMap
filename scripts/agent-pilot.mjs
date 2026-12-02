#!/usr/bin/env node
// Runs the agent pilot pre-registered in benchmarks/agent-pilot/PREREGISTRATION.md: one coding agent,
// one arm (baseline or fixmap), on the six frozen tasks, each from a fresh checkout outside the user's
// folders. Records whether the run changed the file the merged fix changed, plus the tokens, cost,
// time and turns the agent reports. Results append to benchmarks/agent-pilot/runs.jsonl; transcripts
// and diffs go to benchmarks/agent-pilot/transcripts/.
//
// Usage: node scripts/agent-pilot.mjs --agent claude|codex|opencode --arm baseline|fixmap [--task <id>]
//        [--smoke <frozen task id outside the six>]  (tests the harness; writes smoke.jsonl, not runs.jsonl)
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const agent = option("--agent");
const arm = option("--arm");
const only = option("--task");
const smoke = option("--smoke");
const spawn = createRequire(import.meta.url)("cross-spawn");
if (!["claude", "codex", "opencode"].includes(agent) || !["baseline", "fixmap"].includes(arm)) {
  console.error("Usage: node scripts/agent-pilot.mjs --agent claude|codex|opencode --arm baseline|fixmap [--task <id>]");
  process.exit(2);
}

const PILOT = "fixmap-agent-pilot-1";
const MODELS = { claude: "claude-sonnet-5-5", codex: "gpt-6.1-terra", opencode: "opencode/deepseek-v4.1-flash-free" };
const FIXMAP_VERSION = "0.9.24";
const TIME_LIMIT_MS = 20 * 60_000;
const WORK = "C:/fixmap-agent-pilot";
const OUT = resolve("benchmarks/agent-pilot");
const BASE_PROMPT = "Fix the issue described in TASK.md in this repository. Find the cause and change the source code to fix it. Do not install dependencies, run the test suite or commit. Stop when the fix is in place.";
const FIXMAP_PROMPT = `${BASE_PROMPT} Before exploring, run: fixmap plan --issue-file TASK.md --format agent --no-cache --output fixmap-plan.json and start from the files it lists. After editing, run: fixmap verify --report fixmap-plan.json --working-tree --no-cache`;
const OWN_FILES = new Set(["TASK.md", "fixmap-plan.json", "opencode.json"]);

const hash = (text) => createHash("sha256").update(text).digest("hex");
const frozen = JSON.parse(readFileSync("benchmarks/agent-study/tasks.json", "utf8")).tasks;
const dataset = JSON.parse(readFileSync("benchmarks/heldout/dataset.json", "utf8"));
const cases = dataset.cases ?? dataset;
const tasks = [...frozen].sort((a, b) => (hash(`${PILOT}:${a.taskId}`) < hash(`${PILOT}:${b.taskId}`) ? -1 : 1)).slice(0, 6)
  .map((task) => {
    const slug = task.repository.replace("https://github.com/", "").replace(/\.git$/, "");
    return { ...task, slug, expected: cases.find((entry) => entry.slug === slug).expected };
  })
  .filter((task) => !only || task.taskId === only);
if (smoke) {
  if (tasks.some((task) => task.taskId === smoke)) throw new Error("--smoke must name a frozen task outside the pilot's six");
  const task = frozen.find((entry) => entry.taskId === smoke);
  const slug = task.repository.replace("https://github.com/", "").replace(/.git$/, "");
  tasks.splice(0, tasks.length, { ...task, slug, expected: cases.find((entry) => entry.slug === slug).expected });
}
const RUNS_FILE = smoke ? "smoke.jsonl" : "runs.jsonl";

const run = (command, commandArgs, cwd) => {
  const result = spawnSync(command, commandArgs, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(" ")}: ${(result.stderr || "").trim().slice(0, 300)}`);
  return result.stdout;
};

// FixMap for the fixmap arm, installed once into its own folder.
const fixmapBin = join(WORK, "fixmap-bin");
if (arm === "fixmap" && !existsSync(join(fixmapBin, "node_modules", "@aryam", "fixmap", "package.json"))) {
  mkdirSync(fixmapBin, { recursive: true });
  writeFileSync(join(fixmapBin, "package.json"), "{\"private\":true}");
  spawnSync(`npm install --no-audit --no-fund @aryam/fixmap@${FIXMAP_VERSION}`, [], { cwd: fixmapBin, shell: true, stdio: "inherit" });
}

function command(prompt, repo) {
  if (agent === "claude") {
    const tools = ["Read", "Grep", "Glob", "Edit", "Write", "Bash(git diff:*)", "Bash(git status:*)", ...(arm === "fixmap" ? ["Bash(fixmap:*)"] : [])];
    return { file: "claude", args: ["-p", prompt, "--output-format", "json", "--model", MODELS.claude, "--permission-mode", "acceptEdits",
      "--allowedTools", ...tools, "--setting-sources", "project", "--strict-mcp-config", "--no-session-persistence"] };
  }
  if (agent === "codex") {
    return { file: "codex", args: ["exec", "--json", "--skip-git-repo-check", "-C", repo, "-m", MODELS.codex, "-s", "workspace-write", prompt] };
  }
  // opencode: the permission list lives in the checkout's opencode.json (excluded from the measured diff).
  const bash = { "*": "deny", "git diff*": "allow", "git status*": "allow", ...(arm === "fixmap" ? { "fixmap *": "allow" } : {}) };
  writeFileSync(join(repo, "opencode.json"), JSON.stringify({ $schema: "https://opencode.ai/config.json", permission: { edit: "allow", webfetch: "deny", bash } }, null, 2));
  return { file: "opencode", args: ["run", "--model", MODELS.opencode, "--format", "json", "--auto", prompt] };
}

/** Tokens, cost and turns as each agent reports them; null where an agent does not report a value. */
function usage(stdout) {
  const lines = stdout.split(/\r?\n/).filter((line) => line.trim().startsWith("{")).map((line) => { try { return JSON.parse(line); } catch { return undefined; } }).filter(Boolean);
  if (agent === "claude") {
    const result = lines.reverse().find((entry) => entry.type === "result") ?? {};
    const u = result.usage ?? {};
    const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    return { inputTokens: input, cachedInputTokens: u.cache_read_input_tokens ?? null, outputTokens: u.output_tokens ?? null, totalTokens: input + (u.output_tokens ?? 0),
      costUsd: result.total_cost_usd ?? null, turns: result.num_turns ?? null, agentError: result.is_error ? String(result.result ?? result.subtype).slice(0, 200) : null };
  }
  if (agent === "codex") {
    let input = 0, cached = 0, output = 0, turns = 0;
    for (const entry of lines) if (entry.type === "turn.completed" && entry.usage) {
      turns++; input += entry.usage.input_tokens ?? 0; cached += entry.usage.cached_input_tokens ?? 0; output += entry.usage.output_tokens ?? 0;
    }
    const failure = lines.find((entry) => entry.type === "turn.failed" || entry.type === "error");
    return { inputTokens: input, cachedInputTokens: cached, outputTokens: output, totalTokens: input + output, costUsd: null, turns, agentError: failure ? JSON.stringify(failure).slice(0, 200) : null };
  }
  let input = 0, cached = 0, output = 0, cost = 0, steps = 0;
  for (const entry of lines) {
    const part = entry.part ?? entry;
    if (part.type === "step-finish" || entry.type === "step_finish") {
      const t = part.tokens ?? {};
      steps++; input += t.input ?? 0; cached += t.cache?.read ?? 0; output += (t.output ?? 0) + (t.reasoning ?? 0); cost += part.cost ?? 0;
    }
  }
  const failure = lines.find((entry) => entry.type === "error");
  return { inputTokens: input + cached, cachedInputTokens: cached, outputTokens: output, totalTokens: input + cached + output, costUsd: cost, turns: steps, agentError: failure ? JSON.stringify(failure).slice(0, 200) : null };
}

function runAgent(prompt, repo, env) {
  const { file, args: commandArgs } = command(prompt, repo);
  return new Promise((done) => {
    const started = Date.now();
    // stdin closed: opencode (and claude -p) wait for piped input while stdin is an open pipe.
    const child = spawn(file, commandArgs, { cwd: repo, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]); }, TIME_LIMIT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - started;
      done({ code, stdout, stderr, durationMs, timedOut: durationMs >= TIME_LIMIT_MS });
    });
  });
}

mkdirSync(join(OUT, "transcripts"), { recursive: true });
for (const task of tasks) {
  const id = `${agent}-${arm}-${task.taskId}`;
  // A fresh folder per run: a background opencode service can keep an earlier run's folder open.
  const repo = join(WORK, "runs", `${id}-${Date.now()}`);
  mkdirSync(repo, { recursive: true });
  run("git", ["init", "-q"], repo);
  run("git", ["remote", "add", "origin", task.repository], repo);
  run("git", ["fetch", "-q", "--depth", "1", "origin", task.revision], repo);
  run("git", ["checkout", "-q", "FETCH_HEAD"], repo);
  writeFileSync(join(repo, "TASK.md"), `${task.taskText}\n`);
  // PWD must name the run's checkout: Git Bash exports the launcher's folder, and opencode takes its
  // working folder from PWD, which sent the first smoke run into this repository instead.
  const env = { ...process.env, PWD: repo, FIXMAP_CACHE_DIR: join(WORK, "cache", id) };
  delete env.OLDPWD;
  if (arm === "fixmap") env.PATH = `${join(fixmapBin, "node_modules", ".bin")}${delimiter}${env.PATH ?? env.Path}`;
  if (env.Path && arm === "fixmap") env.Path = env.PATH;

  console.error(`[${id}] running`);
  // An agent must only ever change its own checkout: this repository (apart from the pilot's own
  // results folder) must be clean before the run and unchanged after it.
  const outside = () => run("git", ["status", "--porcelain"], process.cwd()).split(/\r?\n/).filter((line) => line && !line.includes("benchmarks/agent-pilot/"));
  if (outside().length) throw new Error("The pilot's own repository has uncommitted changes; commit or clean them before running.");
  const result = await runAgent(arm === "fixmap" ? FIXMAP_PROMPT : BASE_PROMPT, repo, env);
  const touched = outside();
  if (touched.length) throw new Error(`${id} changed files outside its checkout: ${touched.join(", ")}`);
  const changed = run("git", ["status", "--porcelain", "--untracked-files=all"], repo).split(/\r?\n/).filter(Boolean)
    .map((line) => line.slice(3).replace(/^"|"$/g, "").replace(/\\/g, "/")).filter((path) => !OWN_FILES.has(path));
  const diff = run("git", ["diff"], repo);
  const usedFixmap = arm === "fixmap" && existsSync(join(repo, "fixmap-plan.json"));
  const transcript = `transcripts/${smoke ? "smoke-" : ""}${id}.jsonl`;
  writeFileSync(join(OUT, transcript), result.stdout);
  writeFileSync(join(OUT, transcript.replace(/.jsonl$/, ".diff")), diff);
  const row = {
    pilot: PILOT, agent, model: MODELS[agent], arm, taskId: task.taskId, repository: task.slug, revision: task.revision,
    expected: task.expected, changedFiles: changed, rightFile: task.expected.some((path) => changed.includes(path)),
    fixmapPlanWritten: arm === "fixmap" ? usedFixmap : null,
    exitCode: result.code, timedOut: result.timedOut, durationMs: result.durationMs, ...usage(result.stdout),
    stderrTail: result.stderr.trim().split(/\r?\n/).slice(-3).join(" | ").slice(0, 300),
    transcript, transcriptSha256: hash(result.stdout), ranAt: new Date().toISOString()
  };
  appendFileSync(join(OUT, RUNS_FILE), `${JSON.stringify(row)}\n`);
  console.error(`[${id}] right file: ${row.rightFile}; changed ${changed.length}; ${row.totalTokens} tokens; ${Math.round(row.durationMs / 1000)} s${row.timedOut ? " (timed out)" : ""}`);
}
