import { describe, expect, it, vi } from "vitest";
import type { FixMapReport } from "@aryam/fixmap-core";
import { fitStepSummary, renderActionOutputs, renderVerifyOutputs, runAction, splitExcludeInput, trimToBoundary, withJsonDetails } from "../src/runner.js";
import { FIXMAP_REPORT_MARKER, fitCommentBody, MAX_COMMENT_BODY_CHARS } from "../src/github.js";

const report: FixMapReport = {
  summary: "Mapped password reset changes.",
  contextFiles: [{
    rank: 1,
    path: "src/auth.ts",
    score: 1,
    confidence: "high",
    reasons: ["matches task"]
  }],
  testRoutes: [],
  risks: [],
  changedFiles: [],
  diagnostics: []
};

describe("GitHub Action runner", () => {
  it("writes all outputs in one append with a collision-resistant delimiter", () => {
    expect(renderActionOutputs("report without newline", report, () => "1234-5678")).toBe(
      "report<<fixmap_12345678\n" +
      "report without newline\n" +
      "fixmap_12345678\n" +
      "context-count=1\n" +
      "test-route-count=0\n"
    );
  });

  it("bounds both plan and verify report outputs and points to a real complete-artifact path", () => {
    const oversized = "🙂".repeat(500_000);
    const planOutput = renderActionOutputs(oversized, report, () => "stable");
    const verifyOutput = renderVerifyOutputs(oversized, {
      summary: "",
      changedFiles: [],
      findings: [],
      diagnostics: []
    }, () => "stable");

    for (const output of [planOutput, verifyOutput]) {
      expect(output).toContain("Run FixMap locally with --output for a complete report");
      expect(output).not.toContain("�");
      expect(Buffer.byteLength(output)).toBeLessThan(925 * 1024);
    }
  });

  it("truncates oversized summaries by bytes and retains an explicit notice", () => {
    const summary = fitStepSummary("🙂".repeat(100), 180);
    expect(Buffer.byteLength(summary)).toBeLessThanOrEqual(180);
    expect(summary).not.toContain("�");
    expect(summary).toContain("report truncated");
  });

  it("executes the Action path with injected GitHub files and services", async () => {
    const writes: Array<{ path: string; contents: string }> = [];
    const stdout = vi.fn();
    const buildReport = vi.fn(async () => report);

    await runAction({
      GITHUB_EVENT_PATH: "event.json",
      GITHUB_OUTPUT: "output.txt",
      GITHUB_STEP_SUMMARY: "summary.md",
      INPUT_FORMAT: "json"
    }, {
      appendFile: (path, contents) => writes.push({ path, contents }),
      buildReport,
      cwd: () => "C:/repo",
      readFile: () => JSON.stringify({ pull_request: { number: 7, title: "Fix password reset" } }),
      stdout,
      uuid: () => "stable-id"
    });

    expect(buildReport).toHaveBeenCalledWith(expect.objectContaining({
      repoRoot: "C:/repo",
      issueText: "Fix password reset"
    }));
    expect(writes).toHaveLength(2);
    expect(writes[0]?.path).toBe("summary.md");
    expect(writes[1]?.contents).toContain("report<<fixmap_stableid\n");
    expect(writes[1]?.contents).toContain("\nfixmap_stableid\ncontext-count=1\n");
    expect(stdout).toHaveBeenCalledOnce();
  });

  it("treats a pull request title that starts with a GitHub URL as prose, never fetching it (#722)", async () => {
    for (const title of ["https://github.com/owner/repo/issues/710 breaks password reset", "https://github.com/owner/repo/issues/710"]) {
      const buildReport = vi.fn(async () => report);
      const fetchIssue = vi.fn();
      await runAction({ GITHUB_EVENT_PATH: "event.json", INPUT_FORMAT: "json" }, {
        appendFile: () => undefined,
        buildReport,
        fetchIssue,
        cwd: () => "C:/repo",
        readFile: () => JSON.stringify({ pull_request: { number: 1, title, body: "The reset flow fails when the token expired." } }),
        stdout: vi.fn()
      });
      expect(fetchIssue).not.toHaveBeenCalled();
      expect(buildReport).toHaveBeenCalledWith(expect.objectContaining({ issueText: expect.stringContaining(title) }));
    }
  });

  it.each(["true", "True", "TRUE", "yes", "1", "maybe"])(
    "rejects allow-annotation-write=%s outside annotate mode with the specific message (#727)",
    async (value) => {
      await expect(runAction({ INPUT_ALLOW_ANNOTATION_WRITE: value }, { stdout: vi.fn() }))
        .rejects.toThrow("Annotation inputs require mode: annotate.");
    }
  );

  it("fits its appended summary into the bytes earlier steps left available", async () => {
    const writes: Array<{ path: string; contents: string }> = [];
    const large = structuredClone(report);
    large.summary = "x".repeat(20_000);
    await runAction({ INPUT_ISSUE: "x", GITHUB_STEP_SUMMARY: "summary.md" }, {
      appendFile: (path, contents) => writes.push({ path, contents }),
      buildReport: vi.fn(async () => large),
      fileSize: () => 1024 * 1024 - 500,
      stdout: vi.fn()
    });
    expect(Buffer.byteLength(writes[0]?.contents ?? "")).toBeLessThanOrEqual(500);
    expect(writes[0]?.contents).toContain("report truncated");
  });

  it("accepts case-insensitive format input", async () => {
    const stdout = vi.fn();
    await runAction({ INPUT_ISSUE: "password reset", INPUT_FORMAT: "JSON" }, {
      buildReport: vi.fn(async () => structuredClone(report)),
      stdout
    });

    expect(stdout.mock.calls[0]?.[0]).toContain('"contextFiles"');
  });

  it("passes no-cache through to a fresh plan scan", async () => {
    const buildReport = vi.fn(async () => structuredClone(report));
    await runAction({ INPUT_ISSUE: "password reset", INPUT_NO_CACHE: "true" }, {
      buildReport,
      stdout: vi.fn()
    });
    expect(buildReport).toHaveBeenCalledWith(expect.objectContaining({ useCache: false }));
  });

  it("fetches same-repository GitHub issue URLs before ranking", async () => {
    const buildReport = vi.fn(async () => structuredClone(report));
    await runAction({
      GITHUB_REPOSITORY: "owner/repository",
      INPUT_ISSUE: "https://github.com/owner/repository/issues/123"
    }, {
      buildReport,
      fetchIssue: async () => ({ title: "Reset emails fail", body: "Password reset is broken" }),
      stdout: vi.fn()
    });

    expect(buildReport).toHaveBeenCalledWith(expect.objectContaining({
      issueText: "Reset emails fail\n\nPassword reset is broken"
    }));
  });

  it("fetches a pull request URL and names it as one", async () => {
    const buildReport = vi.fn(async () => structuredClone(report));
    const stdout = vi.fn();

    await runAction({
      GITHUB_REPOSITORY: "owner/repository",
      INPUT_ISSUE: "https://github.com/owner/repository/pull/123"
    }, {
      buildReport,
      fetchIssue: async () => ({ title: "Fix reset emails", body: "Rewrites the mailer." }),
      stdout
    });

    expect(buildReport).toHaveBeenCalledWith(expect.objectContaining({
      issueText: "Fix reset emails\n\nRewrites the mailer."
    }));
    expect(stdout.mock.calls[0]?.[0]).toContain("/pull/123");
  });

  it("verifies a saved plan against the diff in verify mode", async () => {
    const stdout = vi.fn();
    const writes: Array<{ path: string; contents: string }> = [];

    await runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD",
      GITHUB_OUTPUT: "/tmp/output"
    }, {
      readFile: () => JSON.stringify(report),
      appendFile: (path, contents) => writes.push({ path, contents }),
      scanRepo: async () => scannedRepo(["src/auth.ts"]),
      uuid: () => "stable-id",
      stdout
    });

    expect(stdout.mock.calls[0]?.[0]).toContain("# FixMap Verification");
    expect(writes[0]?.contents).toContain("changed-file-count=1");
  });

  it("does not mistake pull-request event context for an explicit verify issue input", async () => {
    const stdout = vi.fn();
    await expect(runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD",
      GITHUB_EVENT_PATH: "event.json"
    }, {
      readFile: (path) => path === "event.json"
        ? JSON.stringify({ pull_request: { number: 7, title: "Fix password reset" } })
        : JSON.stringify(report),
      scanRepo: async () => scannedRepo(["src/auth.ts"]),
      stdout
    })).resolves.toBeUndefined();
    expect(stdout.mock.calls[0]?.[0]).toContain("# FixMap Verification");
  });

  it("accepts a verify report saved by a Windows editor with a byte-order mark", async () => {
    const stdout = vi.fn();
    const scanRepo = vi.fn(async () => scannedRepo(["src/auth.ts"]));
    await expect(runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD"
    }, {
      readFile: () => `\uFEFF${JSON.stringify(report)}`,
      scanRepo,
      stdout
    })).resolves.toBeUndefined();
    expect(stdout.mock.calls[0]?.[0]).toContain("# FixMap Verification");
    expect(scanRepo).toHaveBeenCalledWith(expect.objectContaining({
      internalExclude: [expect.stringMatching(/plan\.json$/)]
    }));
  });

  it("passes no-cache through to a fresh verify scan", async () => {
    const scanRepo = vi.fn(async () => scannedRepo(["src/auth.ts"]));
    await runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD",
      INPUT_NO_CACHE: "true"
    }, {
      readFile: () => JSON.stringify(report),
      scanRepo,
      stdout: vi.fn()
    });
    expect(scanRepo).toHaveBeenCalledWith(expect.objectContaining({ useCache: false }));
  });

  it("rejects a truncated non-empty report before scanning or dereferencing missing fields", async () => {
    const scanRepo = vi.fn(async () => scannedRepo(["src/auth.ts"]));
    await expect(runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD"
    }, {
      readFile: () => JSON.stringify({ reportVersion: 1, contextFiles: [{ path: "src/auth.ts" }] }),
      scanRepo,
      stdout: vi.fn()
    })).rejects.toThrow("complete FixMap report envelope");
    expect(scanRepo).not.toHaveBeenCalled();
  });

  it("rejects an incomplete marked version 1 entry before scanning", async () => {
    const scanRepo = vi.fn(async () => scannedRepo(["src/auth.ts"]));
    await expect(runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD"
    }, {
      readFile: () => JSON.stringify({ ...report, reportVersion: 1, contextFiles: [{ path: "src/auth.ts" }] }),
      scanRepo,
      stdout: vi.fn()
    })).rejects.toThrow("version 1 requires");
    expect(scanRepo).not.toHaveBeenCalled();
  });

  it("says what verify mode needs when report-path is missing", async () => {
    await expect(runAction({ INPUT_MODE: "verify", INPUT_DIFF: "main...HEAD" }, { stdout: vi.fn() }))
      .rejects.toThrow("report-path");
  });

  it("rejects an unknown mode rather than silently planning", async () => {
    await expect(runAction({ INPUT_MODE: "audit", INPUT_ISSUE: "x" }, { stdout: vi.fn() }))
      .rejects.toThrow("expected plan or verify");
  });

  it("fails the step when verification finds an edit the build discards", async () => {
    // The one finding that is wrong regardless of the task, so it must not be scrolled past.
    await expect(runAction({
      INPUT_MODE: "verify",
      INPUT_REPORT_PATH: "plan.json",
      INPUT_DIFF: "main...HEAD"
    }, {
      readFile: () => JSON.stringify(report),
      scanRepo: async () => scannedRepo(["dist/auth.js"]),
      stdout: vi.fn()
    })).rejects.toThrow("generated or retired location");
  });

  it("opts into failing verify mode on advisory warnings", async () => {
    const dependencies = {
      readFile: () => JSON.stringify(report),
      scanRepo: async () => scannedRepo(["src/auth.ts"]),
      stdout: vi.fn()
    };
    await expect(runAction({
      INPUT_MODE: "verify", INPUT_REPORT_PATH: "plan.json", INPUT_DIFF: "main...HEAD"
    }, dependencies)).resolves.toBeUndefined();
    await expect(runAction({
      INPUT_MODE: "verify", INPUT_REPORT_PATH: "plan.json", INPUT_DIFF: "main...HEAD", INPUT_FAIL_ON: "warning"
    }, dependencies)).rejects.toThrow("configured warning threshold");
  });

  it.each(["0xA", "0b101", "1e1", "+5", "5.0"])("rejects non-decimal limit spelling %s", async (limit) => {
    await expect(runAction({ INPUT_ISSUE: "x", INPUT_LIMIT: limit }, { stdout: vi.fn() }))
      .rejects.toThrow("whole number from 1 to 20");
  });
});

function scannedRepo(changedFiles: string[]) {
  return {
    root: "/repo",
    files: [{
      path: "src/auth.ts",
      extension: ".ts",
      sizeBytes: 10,
      isSource: true,
      isTest: false,
      kind: "code" as const,
      textSample: ""
    }],
    packageScripts: [],
    changedFiles,
    diffText: "",
    packageManager: "npm" as const,
    diagnostics: []
  };
}

describe("Action input and output guards", () => {
  // Splitting every comma tore `src/{auth,billing}/**` into two patterns that matched the
  // wrong things — worse than the brace simply being unsupported.
  it("does not split commas inside brace groups", () => {
    expect(splitExcludeInput("src/{auth,billing}/**")).toEqual(["src/{auth,billing}/**"]);
    expect(splitExcludeInput("docs/**,apps/web")).toEqual(["docs/**", "apps/web"]);
    expect(splitExcludeInput("a/**\nb/**,c/{d,e}/**")).toEqual(["a/**", "b/**", "c/{d,e}/**"]);
  });

  // GitHub rejects a comment over 65,536 characters with a 422, after the run has finished.
  it("truncates an oversized comment body instead of letting the API reject it", () => {
    const body = fitCommentBody(`${FIXMAP_REPORT_MARKER}\n${"x".repeat(70_000)}`);

    expect(body.length).toBeLessThanOrEqual(MAX_COMMENT_BODY_CHARS);
    expect(body).toContain("truncated to fit GitHub's comment size limit");
  });

  it("reserves room for a closing Markdown fence inside the comment limit", () => {
    const body = fitCommentBody(`\`\`\`json\n${"x".repeat(500)}`, 180);

    expect(body.length).toBeLessThanOrEqual(180);
    expect((body.match(/^```/gm) ?? []).length % 2).toBe(0);
  });

  it("leaves a comment that already fits completely alone", () => {
    const body = `${FIXMAP_REPORT_MARKER}\n# FixMap Report\n`;
    expect(fitCommentBody(body)).toBe(body);
  });

  // Cutting at a byte offset could land inside a fence, leaving an unterminated ``` that
  // swallowed the footer explaining the truncation.
  it("closes a fence left open by truncation", () => {
    expect(trimToBoundary("intro\n\n```json\n{\"a\": 1")).toContain("```");
    expect((trimToBoundary("intro\n\n```json\n{\"a\": 1").match(/^```/gm) ?? []).length % 2).toBe(0);
  });

  // A json workflow got a markdown-only step summary, so the tab an operator opens never
  // showed the shape their pipeline consumes.
  it("appends the JSON report to the summary in json mode", () => {
    const summary = withJsonDetails("# FixMap Report", '{"summary":"x"}');
    expect(summary).toContain("<details>");
    expect(summary).toContain('```json');
    expect(summary).toContain('{"summary":"x"}');
  });
});
