import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { FixMapReport } from "@aryam/fixmap-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli-runner.js";
import { createFixMapMcpServer } from "../src/mcp.js";

// #703: graph could only rescan; a saved plan already stores the Impact Graph, and the
// exported diagram must describe the reviewed report, not whatever the checkout is now.
// None of these paths exist on disk, so any rescan would produce a different graph.
const report: FixMapReport = {
  reportVersion: 1,
  summary: "FixMap found 2 context files, 1 impact file, and generated 0 test routes.",
  contextFiles: [
    { rank: 1, path: "src/stored/a.ts", score: 20, confidence: "high", reasons: ["path matches task terms: stored"] },
    { rank: 2, path: "src/stored/b.ts", score: 10, confidence: "medium", reasons: ["content matches task terms: stored"] }
  ],
  testRoutes: [],
  risks: [],
  changedFiles: [],
  diagnostics: [],
  impact: {
    seeds: ["src/stored/a.ts"],
    files: [{ path: "test/stored/a.test.ts", score: 9, confidence: "high", evidence: [{ kind: "imports", seed: "src/stored/a.ts", reason: "this file imports src/stored/a.ts" }] }],
    primaryImports: [{ from: "src/stored/a.ts", to: "src/stored/b.ts" }],
    inspectionOrder: ["src/stored/a.ts", "src/stored/b.ts", "test/stored/a.test.ts"],
    history: { available: false, eligibleCommits: 0, shallow: false, truncated: false }
  }
};
const text = `${JSON.stringify(report, null, 2)}\n`;
const sha256 = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;

let dir: string;
let planPath: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fixmap-graph-report-"));
  planPath = join(dir, "plan.json");
  await writeFile(planPath, text);
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function cli(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, { stdout: (value) => out.push(value), stderr: (value) => err.push(value) });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

describe("fixmap graph --report", () => {
  it("renders the stored graph as JSON with the report's fingerprints", async () => {
    const result = await cli(["graph", "--report", planPath, "--format", "json"]);
    expect(result.code, result.stderr).toBe(0);
    const graph = JSON.parse(result.stdout);
    expect(graph.graphVersion).toBe(1);
    expect(graph.nodes.map((node: { path: string }) => node.path)).toEqual(["src/stored/a.ts", "src/stored/b.ts", "test/stored/a.test.ts"]);
    expect(graph.edges).toHaveLength(2);
    expect(graph.source).toEqual({
      kind: "saved-report",
      report: planPath,
      reportFingerprint: sha256(text),
      graphFingerprint: sha256(JSON.stringify(report.impact))
    });
  });

  it("renders the stored graph as Mermaid with the fingerprints as comments", async () => {
    const result = await cli(["graph", "--report", planPath]);
    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.split("\n");
    expect(lines[0]).toBe("flowchart TD");
    expect(result.stdout).toContain(`%% Report: ${sha256(text)}`);
    expect(result.stdout).toContain(`%% Graph: ${sha256(JSON.stringify(report.impact))}`);
    expect(result.stdout).toContain('["src/stored/a.ts"]');
  });

  it("refuses to mix a saved report with a fresh scan", async () => {
    const result = await cli(["graph", "--report", planPath, "--issue", "fix login"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--report");
    expect(result.stderr).toContain("fixmap graph --report <plan.json>");
  });

  it("documents --report in graph usage", async () => {
    const result = await cli(["graph", "--help"]);
    expect(result.stdout).toContain("fixmap graph --report <plan.json>");
  });
});

describe("fixmap_graph MCP report input", () => {
  it.each(["path", "object"])("renders a saved report passed as a %s without rescanning", async (shape) => {
    const server = createFixMapMcpServer();
    const client = new Client({ name: "fixmap-graph-report", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const tools = await client.listTools();
      expect(tools.tools.find((tool) => tool.name === "fixmap_graph")?.inputSchema.properties?.report).toBeDefined();
      const result = await client.callTool({
        name: "fixmap_graph",
        arguments: { report: shape === "path" ? planPath : report, format: "json" }
      });
      const content = (result.content as Array<{ text: string }>)[0]!.text;
      expect(result.isError, content).toBeFalsy();
      const graph = JSON.parse(content);
      expect(graph.nodes).toHaveLength(3);
      expect(graph.source).toMatchObject({ kind: "saved-report", reportFingerprint: sha256(text), graphFingerprint: sha256(JSON.stringify(report.impact)) });
      const mixed = await client.callTool({ name: "fixmap_graph", arguments: { report: planPath, issue: "fix login" } });
      expect(mixed.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
