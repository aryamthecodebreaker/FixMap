// Same behavior across interfaces: the CLI, the MCP server and the GitHub Action are three ways
// into one engine, so the same request on the same repository must produce the same JSON. This
// runs each shared feature through every interface that offers it and compares the results,
// ignoring only timestamps. The Action adds features to its report as short markdown sections, so
// for those the test renders the CLI's JSON with the Action's own section renderer and requires
// the Action's report to contain exactly that text: same facts, shorter form.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { renderChangeDossierMarkdown, renderFixMapAnswerMarkdown, type ChangeDossier, type FixMapAnswer, type VerifyNarrativeStatement } from "@aryam/fixmap-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../../cli/src/cli-runner.js";
import { createFixMapMcpServer } from "../../cli/src/mcp.js";
import { renderArchitectureDriftSection, renderContractSection, renderReviewerSection } from "../src/review-sections.js";
import { runAction } from "../src/runner.js";
import { renderCapabilityDiffSection, renderChangeScopeSection } from "../src/scope-sections.js";
import { renderWorkspaceSection } from "../src/workspace-section.js";

/** Holds the checkout (app/), a second checkout that consumes it (storefront/), and job inputs. */
let jobRoot = "";
let root = "";
let client: Client;

const files: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true, scripts: { test: "vitest run" }, dependencies: { lodash: "4.17.20" } }),
  "package-lock.json": JSON.stringify({ name: "shop", lockfileVersion: 3, packages: { "": { dependencies: { lodash: "4.17.20" } }, "node_modules/lodash": { version: "4.17.20" } } }),
  "src/auth/reset-password.ts": "import { sendEmail } from './email';\nexport function resetPassword(email: string) { return sendEmail(email, 'reset'); }\n",
  "src/auth/email.ts": "export function sendEmail(to: string, kind: string) { return `${kind}:${to}`; }\n",
  "src/auth/reset-password.test.ts": "import { resetPassword } from './reset-password';\ntest('reset', () => resetPassword('a@b.c'));\n",
  "api/openapi.yaml": "openapi: 3.0.3\ninfo:\n  title: Shop\n  version: 1.0.0\npaths:\n  /reset:\n    post:\n      responses:\n        '200':\n          description: ok\n"
};

/** The pull request: a breaking API change and a new import, committed on top of the base. */
const headChanges: Record<string, string> = {
  "api/openapi.yaml": "openapi: 3.0.3\ninfo:\n  title: Shop\n  version: 2.0.0\npaths:\n  /password-reset:\n    post:\n      responses:\n        '200':\n          description: ok\n",
  "src/auth/templates.ts": "export const RESET_SUBJECT = 'Reset your password';\n",
  "src/auth/email.ts": "import { RESET_SUBJECT } from './templates';\nexport function sendEmail(to: string, kind: string) { return `${kind}:${to}:${RESET_SUBJECT}`; }\n"
};

const consumerFiles: Record<string, string> = {
  "package.json": JSON.stringify({ name: "storefront", private: true, dependencies: { shop: "1.0.0" } }),
  "src/index.ts": "import { resetPassword } from 'shop';\nexport const reset = resetPassword;\n"
};

/** Removes values that legitimately differ between two runs: clock readings. */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !/(?:At|^asOf|durationMs)$/.test(key))
      .map(([key, entry]) => [key, normalize(entry)]));
  }
  return value;
}

async function cli(args: string[]): Promise<unknown> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(args, { stdout: (text: string) => stdout.push(text), stderr: (text: string) => stderr.push(text) });
  expect(code, stderr.join("")).toBe(0);
  return normalize(JSON.parse(stdout.join("")));
}

async function runText(args: string[]): Promise<string> {
  let text = "";
  const stderr: string[] = [];
  const code = await runCli(args, { stdout: (chunk: string) => { text += chunk; }, stderr: (chunk: string) => stderr.push(chunk) });
  expect(code, stderr.join("")).toBe(0);
  return text;
}

async function mcp(name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ text: string }>)[0]!.text;
  expect(result.isError, text).toBeFalsy();
  return normalize(JSON.parse(text));
}

async function writeTree(dir: string, tree: Record<string, string>): Promise<void> {
  for (const [path, contents] of Object.entries(tree)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), contents);
  }
}

function commitAll(dir: string, message: string): void {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=FixMap Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir });
  if (message === "base") git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", message);
}

beforeAll(async () => {
  jobRoot = await mkdtemp(join(tmpdir(), "fixmap-parity-"));
  root = join(jobRoot, "app");
  await writeTree(root, files);
  commitAll(root, "base");
  // The product area is committed before the pull request so its map can be compared at both refs.
  await cli(["capability", "create", "reset", "--name", "Password reset", "--touch", "src/auth/reset-password.ts", "--repo", root, "--format", "json"]);
  commitAll(root, "define the password reset product area");
  await writeTree(root, headChanges);
  commitAll(root, "rename the reset endpoint and move the subject to templates");
  await writeTree(join(jobRoot, "storefront"), consumerFiles);
  commitAll(join(jobRoot, "storefront"), "base");
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "parity", version: "0.0.0" });
  await Promise.all([createFixMapMcpServer().connect(serverTransport), client.connect(clientTransport)]);
}, 60_000);

afterAll(async () => {
  await client?.close();
  await rm(jobRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("the same request gives the same answer in every interface", { timeout: 60_000 }, () => {
  it("plan: CLI, MCP and the GitHub Action", async () => {
    const task = "password reset email is not sent";
    const fromCli = await cli(["plan", "--issue", task, "--repo", root, "--format", "json", "--no-cache"]);
    const fromMcp = await mcp("fixmap_plan", { issue: task, repo: root, format: "json", noCache: true });
    let actionStdout = "";
    await runAction({ INPUT_ISSUE: task, INPUT_FORMAT: "json", INPUT_NO_CACHE: "true" }, {
      cwd: () => root,
      appendFile: () => undefined,
      stdout: (text) => { actionStdout += text; }
    });
    const fromAction = normalize(JSON.parse(actionStdout));
    expect(fromMcp).toEqual(fromCli);
    expect(fromAction).toEqual(fromCli);
  });

  it("verify and ask: CLI and MCP, from the same saved plan", async () => {
    const plan = join(root, "..", `plan-${process.pid}.json`);
    await cli(["plan", "--issue", "password reset email is not sent", "--repo", root, "--format", "json", "--output", plan, "--no-cache"]).catch(() => undefined);
    await writeFile(join(root, "src/auth/email.ts"), "export function sendEmail(to: string, kind: string) { return `${kind}->${to}`; }\n");
    try {
      expect(await mcp("fixmap_verify", { report: plan, repo: root, workingTree: true, format: "json", noCache: true }))
        .toEqual(await cli(["verify", "--report", plan, "--repo", root, "--working-tree", "--format", "json", "--no-cache"]));
      expect(await mcp("fixmap_ask", { report: plan, question: "Which tests should I run?", format: "json" }))
        .toEqual(await cli(["ask", "--report", plan, "--question", "Which tests should I run?", "--format", "json"]));
    } finally {
      await writeFile(join(root, "src/auth/email.ts"), headChanges["src/auth/email.ts"]!);
      await rm(plan, { force: true });
    }
  });

  it("change scope: CLI and MCP", async () => {
    expect(await mcp("fixmap_change_scope", { touch: ["src/auth/email.ts"], repo: root, format: "json", noCache: true }))
      .toEqual(await cli(["change-scope", "--touch", "src/auth/email.ts", "--repo", root, "--format", "json", "--no-cache"]));
  });

  it("contracts: CLI and MCP", async () => {
    expect(await mcp("fixmap_contracts", { action: "list", repo: root, format: "json" }))
      .toEqual(await cli(["contracts", "--repo", root, "--format", "json"]));
  });

  it("supply-chain: CLI and MCP", async () => {
    const report = join(root, "..", `osv-${process.pid}.json`);
    await writeFile(report, JSON.stringify({ results: [{ source: { path: join(root, "package-lock.json"), type: "lockfile" }, packages: [{
      package: { name: "lodash", version: "4.17.20", ecosystem: "npm" },
      vulnerabilities: [{ id: "GHSA-35jh-r3h4-6jhm", summary: "Command Injection in lodash", database_specific: { severity: "HIGH" } }],
      groups: [{ ids: ["GHSA-35jh-r3h4-6jhm"], max_severity: "7.2" }]
    }] }] }));
    try {
      expect(await mcp("fixmap_supply_chain", { input: report, format: "json" }))
        .toEqual(await cli(["supply-chain", "--input", report, "--format", "json"]));
    } finally {
      await rm(report, { force: true });
    }
  });

  it("product areas: CLI and MCP", async () => {
    expect(await mcp("fixmap_capability", { id: "reset", repo: root, format: "json", noCache: true }))
      .toEqual(await cli(["capability", "reset", "--repo", root, "--format", "json", "--no-cache"]));
  });

  it("workspace: CLI and MCP", async () => {
    const config = join(root, "..", `workspace-${process.pid}.json`);
    await writeFile(config, JSON.stringify({ workspaceConfigVersion: 1, workspace: "shop", repositories: [{ id: "app", path: root }] }));
    try {
      expect(await mcp("fixmap_workspace", { config, format: "json", noCache: true }))
        .toEqual(await cli(["workspace", "--config", config, "--format", "json", "--no-cache"]));
    } finally {
      await rm(config, { force: true });
    }
  });

  it("every Action input: its section restates the CLI's answer, and the CLI and MCP agree", { timeout: 180_000 }, async () => {
    const task = "password reset email is not sent after the lodash upgrade";
    const question = "Which tests should I run?";
    const inputs = join(jobRoot, "inputs");
    await mkdir(inputs, { recursive: true });
    const sarif = join(inputs, "semgrep.sarif");
    await writeFile(sarif, JSON.stringify({ version: "2.1.0", runs: [{
      tool: { driver: { name: "Semgrep", rules: [{ id: "js.eval", defaultConfiguration: { level: "error" } }] } },
      results: [{ ruleId: "js.eval", level: "error", message: { text: "eval of user input" },
        locations: [{ physicalLocation: { artifactLocation: { uri: "src/auth/email.ts" }, region: { startLine: 2 } } }] }]
    }] }));
    const osv = join(inputs, "osv.json");
    await writeFile(osv, JSON.stringify({ results: [{ source: { path: join(root, "package-lock.json"), type: "lockfile" }, packages: [{
      package: { name: "lodash", version: "4.17.20", ecosystem: "npm" },
      vulnerabilities: [{ id: "GHSA-35jh-r3h4-6jhm", summary: "Command Injection in lodash", database_specific: { severity: "HIGH" } }],
      groups: [{ ids: ["GHSA-35jh-r3h4-6jhm"], max_severity: "7.2" }]
    }] }] }));
    const workspace = join(inputs, "workspace.json");
    await writeFile(workspace, JSON.stringify({ workspaceConfigVersion: 1, workspace: "shop", repositories: [
      { id: "app", path: root }, { id: "storefront", path: join(jobRoot, "storefront") }
    ] }));
    const plan = join(inputs, "plan.json");
    const range = "HEAD~1..HEAD";

    // The plan with imported findings: CLI and MCP JSON, then the Action's report below.
    const planArgs = ["plan", "--issue", task, "--base", "HEAD~1", "--head", "HEAD", "--evidence", sarif, "--supply-chain", osv, "--repo", root, "--no-cache"];
    const cliPlan = await cli([...planArgs, "--format", "json"]) as { evidence?: { items: unknown[] }; supplyChain?: unknown };
    expect(cliPlan.evidence?.items).toHaveLength(1);
    expect(JSON.stringify(cliPlan.supplyChain)).toContain("GHSA-35jh-r3h4-6jhm");
    expect(await mcp("fixmap_plan", { issue: task, base: "HEAD~1", head: "HEAD", evidence: [sarif], supplyChain: osv, repo: root, format: "json", noCache: true }))
      .toEqual(cliPlan);
    expect(await runText([...planArgs, "--format", "json", "--output", plan])).toBe("");
    await runText(["dossier", "create", "--report", plan, "--task", task, "--diff", range, "--repo", root]);
    const listed = await cli(["dossier", "list", "--repo", root, "--format", "json"]) as unknown;
    const dossierId = JSON.stringify(listed).match(/"id":"([^"]+)"/)![1]!;

    // Each feature from the CLI, checked against MCP.
    const pairs: Record<string, [string[], [string, Record<string, unknown>]]> = {
      ask: [["ask", "--report", plan, "--question", question, "--format", "json"], ["fixmap_ask", { report: plan, question, format: "json" }]],
      changeScope: [["change-scope", "--touch", "src/auth/email.ts", "--repo", root, "--format", "json", "--no-cache"], ["fixmap_change_scope", { touch: ["src/auth/email.ts"], repo: root, format: "json", noCache: true }]],
      capability: [["capability", "reset", "--repo", root, "--format", "json", "--no-cache"], ["fixmap_capability", { id: "reset", repo: root, format: "json", noCache: true }]],
      capabilityDiff: [["capability", "diff", "reset", range, "--repo", root, "--format", "json"], ["fixmap_capability", { id: "reset", from: "HEAD~1", to: "HEAD", repo: root, format: "json" }]],
      dossier: [["dossier", "show", dossierId, "--repo", root, "--format", "json"], ["fixmap_dossier", { action: "show", id: dossierId, repo: root, format: "json" }]],
      workspaceMap: [["workspace", "--config", workspace, "--format", "json", "--no-cache"], ["fixmap_workspace", { config: workspace, format: "json", noCache: true }]],
      verify: [["verify", "--report", plan, "--diff", range, "--workspace", workspace, "--repo", root, "--format", "json", "--no-cache"], ["fixmap_verify", { report: plan, diff: range, workspace, repo: root, format: "json", noCache: true }]],
      contracts: [["contracts", "diff", range, "--repo", root, "--format", "json"], ["fixmap_contracts", { action: "diff", from: "HEAD~1", to: "HEAD", repo: root, format: "json" }]],
      reviewers: [["reviewers", "--diff", range, "--repo", root, "--format", "json", "--no-cache"], ["fixmap_reviewers", { diff: range, repo: root, format: "json", noCache: true }]],
      drift: [["history", "--from", "HEAD~1", "--to", "HEAD", "--repo", root, "--format", "json", "--no-cache"], ["fixmap_history", { from: "HEAD~1", to: "HEAD", repo: root, format: "json", noCache: true }]]
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fromCli: Record<string, any> = {};
    for (const [feature, [cliArgs, [tool, toolArgs]]] of Object.entries(pairs)) {
      fromCli[feature] = await cli(cliArgs);
      expect(await mcp(tool, toolArgs), feature).toEqual(fromCli[feature]);
    }
    // The readable reports: the same markdown from the CLI and MCP.
    for (const [feature, [cliArgs, [tool, toolArgs]]] of Object.entries({ plan: [planArgs, ["fixmap_plan", { issue: task, base: "HEAD~1", head: "HEAD", evidence: [sarif], supplyChain: osv, repo: root, noCache: true }]] as const, ...pairs })) {
      const result = await client.callTool({ name: tool, arguments: { ...toolArgs, format: "markdown" } });
      const fromMcp = (result.content as Array<{ text: string }>)[0]!.text;
      expect(result.isError, fromMcp).toBeFalsy();
      expect(fromMcp.trimEnd(), `${feature} markdown`).toBe((await runText([...cliArgs.filter((arg) => arg !== "json" && arg !== "--format"), "--format", "markdown"])).trimEnd());
    }

    // The Action on the same pull request, with every feature input set.
    let markdown = "";
    await runAction({
      INPUT_ISSUE: task, INPUT_BASE: "HEAD~1", INPUT_HEAD: "HEAD", INPUT_NO_CACHE: "true",
      INPUT_EVIDENCE: sarif, "INPUT_SUPPLY-CHAIN": osv, INPUT_ASK: question,
      "INPUT_CHANGE-SCOPE-TOUCH": "src/auth/email.ts", INPUT_CAPABILITY: "reset", INPUT_DOSSIER: dossierId,
      INPUT_WORKSPACE: workspace, INPUT_CONTRACTS: "true", INPUT_REVIEWERS: "true", "INPUT_ARCHITECTURE-DRIFT": "true",
      GITHUB_WORKSPACE: jobRoot, GITHUB_EVENT_PATH: "event.json"
    }, {
      cwd: () => root,
      readFile: (path) => path === "event.json" ? JSON.stringify({ pull_request: { number: 7, title: task, body: "" } }) : readFileSync(path, "utf8"),
      appendFile: () => undefined,
      stdout: (text) => { if (!text.startsWith("::")) markdown += text; }
    });

    expect(markdown.startsWith((await runText([...planArgs, "--format", "markdown"])).trimEnd()), "plan").toBe(true);
    const statements = (fromCli.verify.narrative as VerifyNarrativeStatement[])
      .filter((statement) => statement.evidence.some((entry) => entry.kind === "cross-repository"));
    expect(statements.length, "a storefront statement").toBeGreaterThan(0);
    const expected: Record<string, string> = {
      ask: renderFixMapAnswerMarkdown(fromCli.ask as FixMapAnswer, { headingLevel: 2 }),
      changeScope: renderChangeScopeSection(fromCli.changeScope),
      capability: renderChangeScopeSection(fromCli.capability.scope, "### Current map"),
      capabilityDiff: renderCapabilityDiffSection(fromCli.capabilityDiff),
      // Rendered from the raw JSON: the dossier section prints its timestamps, which normalize() drops.
      dossier: renderChangeDossierMarkdown(JSON.parse(await runText(pairs.dossier![0])) as ChangeDossier, { headingLevel: 2 }),
      workspace: renderWorkspaceSection({
        workspace: fromCli.workspaceMap.workspace, repository: "app",
        repositoryCount: fromCli.workspaceMap.repositories.length, dependencyCount: fromCli.workspaceMap.dependencies.length,
        changedPathCount: fromCli.verify.changedFiles.length, statements
      }),
      contracts: renderContractSection(fromCli.contracts),
      reviewers: renderReviewerSection(fromCli.reviewers),
      drift: renderArchitectureDriftSection(fromCli.drift)
    };
    for (const [feature, section] of Object.entries(expected)) {
      expect(markdown, feature).toContain(section.trimEnd());
    }
  });
});
