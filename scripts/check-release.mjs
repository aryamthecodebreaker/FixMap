#!/usr/bin/env node
// Checks a published FixMap release the way a user meets it, on the machine it runs on: the npm
// package from the registry (CLI and MCP server over stdio), the GitHub Action bundle at the tag,
// and, when named, the standalone download attached to the GitHub release (checksum, then run).
// Everything runs against a fresh two-repository fixture. Nothing is published or changed.
//
// Usage: node scripts/check-release.mjs --version 0.9.25 [--action-root <dir>] [--asset fixmap-linux-x64] [--repo owner/name]
//   The Action check reads packages/action/dist/index.mjs from --action-root (default: the current
//   directory), which must be a checkout of the release tag. --asset needs the gh CLI with a token.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const version = option("--version")?.replace(/^v/, "");
const asset = option("--asset");
const repository = option("--repo") ?? "aryamthecodebreaker/FixMap";
const actionRoot = resolve(option("--action-root") ?? ".");
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: node scripts/check-release.mjs --version <x.y.z> [--asset <file>] [--repo owner/name]");
  process.exit(2);
}

const root = mkdtempSync(join(tmpdir(), "fixmap-release-check-"));
const failures = [];
const check = async (name, body) => {
  try {
    const detail = await body();
    console.log(`ok   ${name}${detail ? `: ${detail}` : ""}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
};
const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600_000, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.slice(0, 3).join(" ")} exited ${result.status}: ${(result.stderr || result.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  return result.stdout;
};
const git = (cwd, ...gitArgs) => run("git", ["-c", "user.name=FixMap Release Check", "-c", "user.email=release-check@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...gitArgs], { cwd });
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const expect = (condition, message) => { if (!condition) throw new Error(message); };

// Fixture: a package (shop) changed by its last commit, and a second checkout that depends on it.
const app = join(root, "app");
const storefront = join(root, "storefront");
write(join(app, "package.json"), JSON.stringify({ name: "shop", version: "1.0.0", scripts: { test: "node --test" } }));
write(join(app, "src/reset.ts"), "export function resetPassword(email: string) { return `reset:${email}`; }\n");
write(join(app, "src/reset.test.ts"), "import { resetPassword } from './reset';\nresetPassword('a@b.c');\n");
git(app, "init", "-q", "-b", "main");
git(app, "add", "-A");
git(app, "commit", "-q", "-m", "base");
write(join(app, "src/reset.ts"), "export function resetPassword(email: string) { return `reset-link:${email}`; }\n");
git(app, "commit", "-q", "-am", "change the reset link");
write(join(storefront, "package.json"), JSON.stringify({ name: "storefront", private: true, dependencies: { shop: "1.0.0" } }));
write(join(storefront, "src/index.ts"), "import { resetPassword } from 'shop';\nexport const reset = resetPassword;\n");
git(storefront, "init", "-q", "-b", "main");
git(storefront, "add", "-A");
git(storefront, "commit", "-q", "-m", "base");
const workspaceConfig = join(root, "workspace.json");
write(workspaceConfig, JSON.stringify({ workspaceConfigVersion: 1, workspace: "shop", repositories: [{ id: "app", path: app }, { id: "storefront", path: storefront }] }));
const task = "password reset link is wrong";
const expectedLink = "storefront->app declared";
const linksOf = (workspace) => workspace.dependencies.map((dependency) => `${dependency.consumerRepository}->${dependency.providerRepository} ${dependency.basis}`);

// 1. The npm package, installed fresh from the registry.
const install = join(root, "install");
mkdirSync(install);
const cliPath = join(install, "node_modules", "@aryam", "fixmap", "dist", "cli.js");
const cli = (...cliArgs) => run(process.execPath, [cliPath, ...cliArgs], { cwd: app });
let cliLinks = [];
await check("npm install", () => {
  writeFileSync(join(install, "package.json"), "{\"private\":true}");
  // One command string through the shell (npm is a script on Windows); version is digits and dots only.
  run(`npm install --no-audit --no-fund --prefer-online @aryam/fixmap@${version}`, [], { cwd: install, shell: true });
  const installed = JSON.parse(readFileSync(join(install, "node_modules", "@aryam", "fixmap", "package.json"), "utf8")).version;
  const core = JSON.parse(readFileSync(join(install, "node_modules", "@aryam", "fixmap-core", "package.json"), "utf8")).version;
  expect(installed === version && core === version, `installed fixmap ${installed}, core ${core}`);
  return `@aryam/fixmap and @aryam/fixmap-core ${version}`;
});
await check("CLI version and features", () => {
  expect(cli("--version").includes(version), "--version does not print the release version");
  const features = JSON.parse(cli("features", "--format", "json")).features;
  expect(features.length > 0, "no features listed");
  return `${features.length} features, ${features.filter((feature) => feature.preview).length} in preview`;
});
await check("CLI plan, workspace and verify", () => {
  const planPath = join(root, "plan.json");
  cli("plan", "--issue", task, "--base", "HEAD~1", "--head", "HEAD", "--format", "json", "--output", planPath, "--no-cache");
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  expect(plan.contextFiles.some((file) => file.path === "src/reset.ts"), "plan does not rank src/reset.ts");
  cliLinks = linksOf(JSON.parse(cli("workspace", "--config", workspaceConfig, "--format", "json", "--no-cache")));
  expect(JSON.stringify(cliLinks) === JSON.stringify([expectedLink]), `workspace links ${JSON.stringify(cliLinks)}`);
  const verify = JSON.parse(cli("verify", "--report", planPath, "--diff", "HEAD~1..HEAD", "--workspace", workspaceConfig, "--format", "json", "--no-cache"));
  expect(verify.narrative.some((statement) => statement.text.includes("storefront")), "verify does not name the consuming checkout");
  return "plan ranks the changed file; one declared link; verify names storefront";
});

// 2. The MCP server from the same install, over stdio as an MCP client starts it.
await check("MCP server over stdio", async () => {
  const sdk = (path) => import(pathToFileURL(join(install, "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm", path)).href);
  const { Client } = await sdk("client/index.js");
  const { StdioClientTransport } = await sdk("client/stdio.js");
  const client = new Client({ name: "fixmap-release-check", version });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cliPath, "mcp"], cwd: app }));
  try {
    expect(client.getServerVersion()?.version === version, `server reports ${client.getServerVersion()?.version}`);
    const { tools } = await client.listTools();
    const result = await client.callTool({ name: "fixmap_workspace", arguments: { config: workspaceConfig, format: "json", noCache: true } });
    expect(!result.isError, result.content?.[0]?.text ?? "tool error");
    const links = linksOf(JSON.parse(result.content[0].text));
    expect(JSON.stringify(links) === JSON.stringify(cliLinks), `MCP links ${JSON.stringify(links)} differ from the CLI's`);
    return `${tools.length} tools; workspace matches the CLI`;
  } finally {
    await client.close();
  }
});

// 3. The GitHub Action bundle at this checkout, with a pull-request event.
await check("GitHub Action bundle", () => {
  const bundle = join(actionRoot, "packages/action/dist/index.mjs");
  expect(existsSync(bundle), "packages/action/dist/index.mjs not found; run from a checkout of the release tag");
  const actionVersion = JSON.parse(readFileSync(join(actionRoot, "packages/action/package.json"), "utf8")).version;
  expect(actionVersion === version, `this checkout's Action is ${actionVersion}; check out v${version}`);
  const event = join(root, "event.json");
  writeFileSync(event, JSON.stringify({ pull_request: { number: 1, title: task, body: "" } }));
  const output = join(root, "github-output.txt");
  const env = { ...process.env, GITHUB_WORKSPACE: root, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(root, "summary.md"),
    INPUT_ISSUE: task, INPUT_BASE: "HEAD~1", INPUT_HEAD: "HEAD", INPUT_WORKSPACE: workspaceConfig, INPUT_FORMAT: "markdown" };
  for (const key of ["GITHUB_TOKEN", "INPUT_GITHUB-TOKEN", "GITHUB_BASE_REF", "GITHUB_HEAD_REF"]) delete env[key];
  const stdout = run(process.execPath, [bundle], { cwd: app, env });
  expect(stdout.includes("## Cross-repository impact") && stdout.includes("storefront"), "report lacks the cross-repository section");
  expect(/^report<<|context-count=/m.test(readFileSync(output, "utf8")), "no step outputs written");
  return "report and outputs written; cross-repository section names storefront";
});

// 4. The standalone download for this platform, checked against its published checksum.
if (asset) {
  await check(`standalone ${asset}`, () => {
    const downloads = join(root, "downloads");
    mkdirSync(downloads);
    run("gh", ["release", "download", `v${version}`, "--repo", repository, "--dir", downloads, "--pattern", asset, "--pattern", `${asset}.sha256`]);
    const executable = join(downloads, asset);
    const expected = readFileSync(`${executable}.sha256`, "utf8").trim().split(/\s+/)[0];
    const actual = createHash("sha256").update(readFileSync(executable)).digest("hex");
    expect(expected === actual, `checksum ${actual} does not match ${expected}`);
    if (process.platform !== "win32") chmodSync(executable, 0o755);
    expect(run(executable, ["--version"]).includes(version), "--version does not print the release version");
    const plan = JSON.parse(run(executable, ["plan", "--issue", task, "--repo", app, "--format", "json", "--no-cache"]));
    expect(plan.contextFiles.some((file) => file.path === "src/reset.ts"), "plan does not rank src/reset.ts");
    return "checksum matches; runs and plans";
  });
}

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ }
console.log(failures.length === 0 ? `\nRelease ${version} checks passed on ${process.platform}-${process.arch}.` : `\n${failures.length} check(s) failed: ${failures.join(", ")}`);
process.exit(failures.length === 0 ? 0 : 1);
