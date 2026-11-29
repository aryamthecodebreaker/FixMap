import { describe, expect, it } from "vitest";
import { buildImpactMap } from "../src/impact.js";
import { buildReportFromRepo, buildTestRoutes } from "../src/report.js";
import type { PackageScript, RepoFile, RepoMap, TestRoute } from "../src/types.js";

function code(path: string, textSample = "", isTest = false): RepoFile {
  return {
    path,
    extension: path.slice(path.lastIndexOf(".")),
    sizeBytes: Math.max(1, textSample.length),
    isSource: true,
    isTest,
    kind: "code",
    textSample,
    textSampleComplete: true
  };
}

function repoOf(files: RepoFile[], packageScripts: PackageScript[] = []): RepoMap {
  return { root: "/repo", files, packageScripts, changedFiles: [], diffText: "", packageManager: "npm", diagnostics: [] };
}

// #718: a Next.js app with many `test:<topic>` scripts, each running its own file.
describe("root test:* scripts are ranked against the task (#718)", () => {
  const topics = ["school-access", "course-source-context", "degraded-content", "stream-idle", "chat-provider", "free-chat"];
  const scripts: PackageScript[] = topics.map((topic) => ({
    name: `test:${topic}`,
    command: `ts-node scripts/test-${topic}.ts`,
    packageDir: ""
  }));
  const files = [
    code("app/chat/stream.ts", "export function streamReply() {}"),
    code("app/billing/invoice.ts", "export function createInvoice() {}"),
    code("app/(admin)/admin/tests/page.tsx", "export default function Page() {}"),
    ...topics.map((topic) => code(`scripts/test-${topic}.ts`, "console.log('ok');"))
  ];
  const repo = repoOf(files, scripts);
  const task = "Chat reply never finishes: client stream has no timeout and no Stop button";

  it("routes the scripts whose name or target matches the task, not the first three declared", () => {
    const routes = buildTestRoutes(repo, ["app/chat/stream.ts"], task);
    const commands = routes.map((route) => route.command);

    expect(commands).toContain("npm run test:stream-idle");
    expect(commands).toContain("npm run test:chat-provider");
    expect(commands).not.toContain("npm run test:school-access");
    expect(commands).not.toContain("npm run test:course-source-context");
  });

  it("takes relatedFiles from the file the script runs", () => {
    const routes = buildTestRoutes(repo, ["app/chat/stream.ts"], task);
    const streamIdle = routes.find((route) => route.command === "npm run test:stream-idle");

    expect(streamIdle?.relatedFiles).toEqual(["scripts/test-stream-idle.ts"]);
    expect(routes.flatMap((route) => route.relatedFiles)).not.toContain("app/(admin)/admin/tests/page.tsx");
  });

  it("routes nothing and says so when no script matches the task", () => {
    expect(buildTestRoutes(repo, ["app/billing/invoice.ts"], "Invoices are created twice")).toEqual([]);

    const report = buildReportFromRepo(repo, { issueText: "Invoices are created twice for createInvoice", limit: 3 });
    expect(report.testRoutes).toEqual([]);
    const diagnostic = report.diagnostics.find((entry) => entry.code === "no-test-route");
    expect(diagnostic?.message).toContain("none matched");
  });

  it("keeps declaration order when there are only a few test:* scripts", () => {
    const few = repoOf(files, scripts.slice(0, 2));
    expect(buildTestRoutes(few, ["app/chat/stream.ts"], task).map((route) => route.command)).toEqual([
      "npm run test:school-access",
      "npm run test:course-source-context"
    ]);
  });
});

// #702: a package-wide route is not per-file test evidence for a config file.
describe("package-level test routes in the impact graph (#702)", () => {
  const route: TestRoute = {
    command: "npm --prefix packages/cli run test",
    kind: "test",
    reason: "nearest package (packages/cli) script named test",
    relatedFiles: ["packages/cli/test/alternatives-command.test.ts"]
  };
  const repo = repoOf([
    { path: ".dockerignore", extension: "", sizeBytes: 10, isSource: false, isTest: false, kind: "config", textSample: "node_modules" },
    code("packages/cli/src/alternatives-command.ts", "export function run() {}"),
    code("packages/cli/test/alternatives-command.test.ts", "it('works', () => {});", true)
  ]);

  it("does not attach a routed test to a changed config file", () => {
    const impact = buildImpactMap(repo, [".dockerignore"], [route]);
    const evidence = impact.files.flatMap((file) => file.evidence).filter((entry) => entry.kind === "test-route");
    expect(evidence).toEqual([]);
  });

  it("still attaches the routed test to a changed source file it relates to", () => {
    const impact = buildImpactMap(repo, [".dockerignore", "packages/cli/src/alternatives-command.ts"], [route]);
    const test = impact.files.find((file) => file.path === "packages/cli/test/alternatives-command.test.ts");
    expect(test?.evidence).toContainEqual(expect.objectContaining({ kind: "test-route", seed: "packages/cli/src/alternatives-command.ts" }));
  });
});

// #693: a related test belongs to the source it relates to.
describe("per-source test relationships (#693)", () => {
  const repo = repoOf([
    code("billing/invoice.ts", "export function createInvoice() {}"),
    code("billing/invoice.test.ts", "it('creates one invoice', () => {});", true),
    code("auth/reset-password.ts", "export function resetPassword() {}"),
    code("auth/reset-password.test.ts", "it('resets', () => {});", true)
  ], [{ name: "test", command: "vitest run", packageDir: "" }]);

  it("lists the billing test first for a billing-first context and never the auth test for billing alone", () => {
    const both = buildTestRoutes(repo, ["billing/invoice.ts", "auth/reset-password.ts"]);
    expect(both[0]?.relatedFiles[0]).toBe("billing/invoice.test.ts");

    const billingOnly = buildTestRoutes(repo, ["billing/invoice.ts"]);
    expect(billingOnly[0]?.relatedFiles).toEqual(["billing/invoice.test.ts"]);
  });

  it("never attributes an auth test to a billing seed in the impact graph", () => {
    const sample = repoOf([
      code("src/billing/invoice.ts", "export function createInvoice() {}"),
      code("src/config.ts", "export const config = {};"),
      code("test/auth/reset-password.test.ts", "it('resets', () => {});", true)
    ]);
    const route: TestRoute = { command: "npm run test", kind: "test", reason: "repository root script named test", relatedFiles: ["test/auth/reset-password.test.ts"] };
    const impact = buildImpactMap(sample, ["src/billing/invoice.ts", "src/config.ts"], [route]);
    const evidence = impact.files.flatMap((file) => file.evidence).filter((entry) => entry.kind === "test-route");
    expect(evidence).toEqual([]);
  });
});
