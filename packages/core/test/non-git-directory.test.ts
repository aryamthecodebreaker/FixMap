import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFixMapReport } from "../src/plan.js";
import { renderMarkdownReport } from "../src/report.js";

// #715: a plain folder (no .git) used to answer "vague task, 0 context files" with no hint
// that the folder was not a Git repository or what the directory walk scanned.
describe("plain directory without .git", () => {
  async function plainFolder(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "fixmap-plain-"));
    await writeFile(join(root, "a.js"), "function a(){}\n");
    return root;
  }

  it("says the folder is not a Git repository and what was scanned", async () => {
    const root = await plainFolder();
    try {
      const report = await buildFixMapReport({ repoRoot: root, issueText: "fix a", useCache: false });
      const diagnostic = report.diagnostics.find((entry) => entry.code === "not-git-repository");
      expect(diagnostic).toBeDefined();
      expect(diagnostic?.message).toMatch(/not a Git repository/);
      expect(diagnostic?.message).toMatch(/scanned 1 file\b/);
      expect(diagnostic?.message).toMatch(/node_modules/);
      expect(renderMarkdownReport(report)).toMatch(/not a Git repository/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("still ranks a.js from the plain directory scan when the task names it", async () => {
    const root = await plainFolder();
    try {
      const report = await buildFixMapReport({ repoRoot: root, issueText: "fix the bug in a.js", useCache: false });
      expect(report.contextFiles.map((file) => file.path)).toEqual(["a.js"]);
      expect(report.diagnostics.some((entry) => entry.code === "not-git-repository")).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
