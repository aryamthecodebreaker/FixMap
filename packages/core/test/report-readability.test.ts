import { describe, expect, it } from "vitest";
import { renderAgentReport, renderJsonReport, renderMarkdownReport } from "../src/report.js";
import type { FixMapReport } from "../src/types.js";

// #714: the default text report printed "None found" sections on every run, long run-on
// reason chains, and co-change-only files mixed in with import and test evidence.
function sampleReport(overrides: Partial<FixMapReport> = {}): FixMapReport {
  return {
    reportVersion: 1,
    summary: "FixMap found 1 context file, 3 impact files, and generated 0 test routes.",
    changedFiles: [],
    testRoutes: [],
    risks: [],
    diagnostics: [],
    contextFiles: [{
      rank: 1,
      path: "src/index.js",
      score: 30,
      confidence: "high",
      reasons: [
        "path matches task terms: color",
        "content matches task terms: color, level",
        "BM25 whole-file candidate #1",
        "BM25 symbol candidate #1: createChalk"
      ]
    }],
    impact: {
      seeds: ["src/index.js"],
      files: [
        { path: "readme.md", score: 9, confidence: "medium", evidence: [{ kind: "co-change", seed: "src/index.js", reason: "changed with src/index.js in 12 commits", occurrences: 12 }] },
        { path: "test/index.test.js", score: 8, confidence: "high", evidence: [{ kind: "imports", seed: "src/index.js", reason: "this file imports src/index.js" }] },
        { path: "package.json", score: 5, confidence: "low", evidence: [{ kind: "co-change", seed: "src/index.js", reason: "changed with src/index.js in 4 commits", occurrences: 4 }] }
      ],
      inspectionOrder: ["src/index.js", "test/index.test.js"],
      history: { available: true, eligibleCommits: 40, shallow: false, truncated: false }
    },
    ...overrides
  };
}

describe("default markdown report readability", () => {
  it("hides sections that would only say None found", () => {
    const markdown = renderMarkdownReport(sampleReport());
    expect(markdown).not.toContain("None found");
    for (const heading of ["## Test Routes", "## Risk Map", "## Changed Files", "## Diagnostics"]) {
      expect(markdown).not.toContain(heading);
    }
    expect(markdown).toContain("## Context Files");
  });

  it("shortens per-file reasons and points at the full detail", () => {
    const markdown = renderMarkdownReport(sampleReport());
    const line = markdown.split("\n").find((entry) => entry.startsWith("- `src/index.js`")) ?? "";
    expect(line).toContain("path matches task terms: color; content matches task terms: color, level");
    expect(line).toContain("(+2 more)");
    expect(line).not.toContain("BM25");
    expect(markdown).toContain("--format json");
    expect(markdown).toContain("--explain <path>");
  });

  it("lists co-change-only files separately, after files with import or test evidence", () => {
    const markdown = renderMarkdownReport(sampleReport());
    const impact = markdown.split("## Impact Graph")[1] ?? "";
    const [main = "", coChange = ""] = impact.split("Co-change history only");
    expect(main).toContain("`test/index.test.js`");
    expect(main).not.toContain("`readme.md`");
    expect(main).not.toContain("`package.json`");
    expect(coChange).toContain("`readme.md`");
    expect(coChange).toContain("`package.json`");
  });

  it("leaves JSON and agent output unchanged", () => {
    const report = sampleReport();
    expect(JSON.parse(renderJsonReport(report))).toEqual(report);
    expect(renderAgentReport(report)).toContain("INSPECT:\nreadme.md  # impact: changed with src/index.js in 12 commits");
    expect(renderAgentReport(report)).toContain("RISK:\n- None found");
  });
});
