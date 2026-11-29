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

// Contract re-test (MarquezProject/marquez, lissy93/dashy; now development cases): two more valid
// flow forms that failed with "unterminated flow collection".
describe("more flow collection forms", () => {
  it("accepts a closing bracket at the key's own indent", () => {
    const yaml = ["fields: [", "  {'name': 'a'},", "  {'name': 'b'}", "]", "next: 1"].join("\n");
    expect(parseYamlSubset(yaml)).toEqual({ fields: [{ name: "a" }, { name: "b" }], next: 1 });
  });

  it("reads an apostrophe inside a plain scalar as text, not a quote", () => {
    const yaml = "path: { type: string, description: File name of the page's config }\nnext: 1";
    expect(parseYamlSubset(yaml)).toEqual({ path: { type: "string", description: "File name of the page's config" }, next: 1 });
  });
});
