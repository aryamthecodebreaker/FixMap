import { describe, expect, it } from "vitest";
import { parseYamlSubset } from "../src/yaml-subset.js";

// Feature bench 3 (webhookx-io/webhookx f8ec0091): an OpenAPI example written as a JSON object on
// its own lines, closing at the opening brace's indent, failed with "unterminated flow collection",
// so the whole spec was skipped and a removed path went unnoticed.
describe("flow collections that open on their own line", () => {
  it("reads a multi-line object whose closing brace aligns with its opening brace", () => {
    const yaml = [
      "example:",
      "  {",
      '    "id": "0000",',
      '    "plan": "free"',
      "  }",
      "next: 1"
    ].join("\n");
    expect(parseYamlSubset(yaml)).toEqual({ example: { id: "0000", plan: "free" }, next: 1 });
  });

  it("reads a multi-line array the same way", () => {
    expect(parseYamlSubset(["items:", "  [", "    1,", "    2", "  ]"].join("\n"))).toEqual({ items: [1, 2] });
  });

  it("still rejects a flow collection that never closes", () => {
    expect(() => parseYamlSubset(["example:", "  {", '    "id": 1', "next: 2"].join("\n"))).toThrow(/unterminated flow collection/);
  });
});
