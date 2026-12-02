// Same behavior across interfaces: the CLI, the MCP server and the GitHub Action are three ways
// into one engine, so the same request on the same repository must produce the same JSON. This
// runs each shared feature through every interface that offers it and compares the results,
// ignoring only timestamps.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../../cli/src/cli-runner.js";
import { createFixMapMcpServer } from "../../cli/src/mcp.js";
import { runAction } from "../src/runner.js";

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

async function mcp(name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ text: string }>)[0]!.text;
  expect(result.isError, text).toBeFalsy();
  return normalize(JSON.parse(text));
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "fixmap-parity-"));
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=FixMap Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "parity", version: "0.0.0" });
  await Promise.all([createFixMapMcpServer().connect(serverTransport), client.connect(clientTransport)]);
}, 60_000);

afterAll(async () => {
  await client?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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
      await writeFile(join(root, "src/auth/email.ts"), files["src/auth/email.ts"]!);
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
    await cli(["capability", "create", "reset", "--name", "Password reset", "--touch", "src/auth/reset-password.ts", "--repo", root, "--format", "json"])
      .catch(() => undefined);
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
});
