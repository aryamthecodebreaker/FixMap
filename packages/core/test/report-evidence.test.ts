import { describe, expect, it } from "vitest";
import type { CollectedEvidenceItem } from "../src/evidence.js";
import { MAX_REPORT_EVIDENCE_ITEMS, prioritizeEvidence } from "../src/report-evidence.js";

const item = (id: string, path: string, ruleId: string, confidence: "high" | "medium" | "low" = "medium"): CollectedEvidenceItem => ({
  id, kind: "finding", title: ruleId, confidence, subjects: [{ kind: "file", path }],
  metadata: { ruleId }, provider: { id: "sarif", version: "1" }
} as unknown as CollectedEvidenceItem);

describe("prioritizeEvidence", () => {
  // Feature bench 12: 620 Semgrep findings on 9 changed files, and the first 50 in scanner order
  // were all repeats, so the finding the pull request fixed in the other files never made the plan.
  it("keeps one finding of each rule per file before any repeat", () => {
    const noisy = Array.from({ length: 60 }, (_, index) => item(`n${index}`, "a.py", "http-connection"));
    const ordered = prioritizeEvidence([...noisy, item("b", "b.py", "http-connection"), item("c", "c.py", "eval")], new Set(["a.py", "b.py", "c.py"]));
    const kept = ordered.slice(0, MAX_REPORT_EVIDENCE_ITEMS).map((entry) => entry.id);
    expect(kept.slice(0, 3)).toEqual(["n0", "b", "c"]);
    expect(ordered).toHaveLength(62);
  });

  it("puts changed files first, then higher confidence, and otherwise keeps the provider's order", () => {
    const ordered = prioritizeEvidence([
      item("context-high", "ctx.ts", "r1", "high"),
      item("changed-low", "edit.ts", "r2", "low"),
      item("changed-high", "edit.ts", "r3", "high"),
      item("changed-high-2", "edit.ts", "r4", "high")
    ], new Set(["edit.ts"]));
    expect(ordered.map((entry) => entry.id)).toEqual(["changed-high", "changed-high-2", "changed-low", "context-high"]);
  });
});
