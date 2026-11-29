import { describe, expect, it } from "vitest";
import { checkVerifyNarrative, verifyPlan } from "../src/verify.js";
import type { FixMapReport, RepoMap } from "../src/types.js";

// Feature bench 2 (alibaba/spring-cloud-alibaba #4415): eight deep Java paths made the
// "files changed" statement 837 characters, over the 800-character narration bound.
const longPath = (index: number) =>
  `spring-cloud-alibaba-starters/spring-cloud-starter-alibaba-nacos-discovery/src/main/java/com/alibaba/cloud/nacos/registry/NacosServiceRegistryAutoConfiguration${index}.java`;

function narrate(changed: string[]) {
  const repo: RepoMap = {
    root: "/r", packageScripts: [], diffText: "", packageManager: "maven", diagnostics: [],
    changedFiles: changed,
    files: changed.map((path) => ({ path, extension: ".java", sizeBytes: 10, isSource: true, isTest: false, kind: "code", textSample: "class A {}\n", textSampleComplete: true }))
  };
  const report: FixMapReport = {
    reportVersion: 1, summary: "s", testRoutes: [], risks: [], changedFiles: [], diagnostics: [],
    contextFiles: changed.map((path, index) => ({ rank: index + 1, path, score: 1, confidence: "high", reasons: ["task match"] }))
  };
  return verifyPlan(report, repo).narrative ?? [];
}

describe("Verify narration statement bound", () => {
  it("lists long changed paths only while the statement stays inside the bound", () => {
    const changed = Array.from({ length: 9 }, (_, index) => longPath(index));
    const narrative = narrate(changed);
    const statement = narrative[0]!;
    expect(statement.text.startsWith("9 files changed: ")).toBe(true);
    expect(statement.text).toMatch(/ and \d+ more\.$/);
    expect(statement.text.length).toBeLessThanOrEqual(800);
    expect(statement.evidence).toHaveLength(9);
    expect(checkVerifyNarrative(narrative)).toEqual([]);
  });

  it("keeps short path lists whole", () => {
    const narrative = narrate(["src/a.java", "src/b.java"]);
    expect(narrative[0]!.text).toBe("2 files changed: src/a.java, src/b.java.");
  });
});
