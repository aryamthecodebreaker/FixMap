import { describe, expect, it } from "vitest";
import { compareContractInventories, inventoryContracts } from "../src/contracts.js";

// Feature bench 3 (octobox/octobox f4fb5906, now a development case): oasdiff reported removed
// success responses as breaking; FixMap's inventory had no response entries and saw no change.
const spec = (responses: string) => [
  "openapi: 3.0.0",
  "info:",
  "  title: Notifications",
  "  version: '1'",
  "paths:",
  "  /notifications:",
  "    get:",
  "      responses:",
  responses
].join("\n");
const compare = (before: string, after: string) => compareContractInventories(
  inventoryContracts([{ path: "openapi.yaml", content: spec(before), fingerprint: `git:${"a".repeat(40)}` }]),
  inventoryContracts([{ path: "openapi.yaml", content: spec(after), fingerprint: `git:${"b".repeat(40)}` }])
);

describe("OpenAPI success responses", () => {
  it("calls removing a success response breaking", () => {
    const comparison = compare("        '200':\n          description: ok", "        '404':\n          description: missing");
    expect(comparison.changes.filter((change) => change.compatibility === "breaking").map((change) => change.reason))
      .toEqual(["Removed response response:GET /notifications:200."]);
  });

  it("calls adding a success response compatible", () => {
    const comparison = compare("        '200':\n          description: ok", "        '200':\n          description: ok\n        '201':\n          description: created");
    expect(comparison.changes.map((change) => change.compatibility)).toEqual(["compatible"]);
  });

  it("ignores error responses, which clients do not rely on succeeding", () => {
    const comparison = compare("        '200':\n          description: ok\n        '500':\n          description: boom", "        '200':\n          description: ok");
    expect(comparison.changes).toEqual([]);
  });
});
