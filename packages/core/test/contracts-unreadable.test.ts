import { describe, expect, it } from "vitest";
import { compareContractInventories, inventoryContracts } from "../src/contracts.js";

// Feature bench 3: when a contract could not be read on either side, the comparison said "No
// supported contract surface changed", which reads as safe. It must say compatibility is unknown.
describe("contracts that cannot be read on either side", () => {
  it("says their compatibility is unknown instead of reporting no change", () => {
    const broken = "openapi: 3.0.0\npaths:\n  /a:\n    get: {\n";
    const side = (sha: string) => inventoryContracts([{ path: "openapi.yml", content: broken, fingerprint: `git:${sha}` }]);
    const comparison = compareContractInventories(side("a".repeat(40)), side("b".repeat(40)));
    expect(comparison.changes).toEqual([]);
    expect(comparison.summary).toBe("Could not read 1 contract file on either side (openapi.yml), so its compatibility is unknown.");
    expect(comparison.diagnostics.some((diagnostic) => diagnostic.code === "contract-parse-failed")).toBe(true);
  });
});

describe("a contract whose parser fails", () => {
  it("is reported as unreadable instead of throwing out of the inventory", () => {
    // Two different fields claim number 1 in one message: invalid protobuf, conflicting entries.
    const content = 'syntax = "proto3";\nmessage A {\n  string one = 1;\n  string two = 1;\n}\n';
    const inventory = inventoryContracts([{ path: "a.proto", content, fingerprint: `git:${"c".repeat(40)}` }]);
    expect(inventory.surfaces).toEqual([]);
    expect(inventory.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["contract-parse-failed"]);
    expect(inventory.diagnostics[0]!.message).toMatch(/conflicting entries/);
  });
});
