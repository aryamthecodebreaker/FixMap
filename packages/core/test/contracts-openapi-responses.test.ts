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

// Contract re-test (nextcloud/server, revertinc/revert, owncast ...; now development cases): adding a
// whole new operation listed its required parameters as "added required argument", a false alarm.
describe("new OpenAPI operations and types", () => {
  const withPaths = (paths: string, schemas = "") => [
    "openapi: 3.0.0", "info:", "  title: Rooms", "  version: '1'", "paths:", paths,
    ...(schemas ? ["components:", "  schemas:", schemas] : [])
  ].join("\n");
  const existing = "  /rooms:\n    get:\n      responses:\n        '200':\n          description: ok";
  const added = "  /rooms/{id}/pause:\n    post:\n      parameters:\n        - name: id\n          in: path\n          required: true\n          schema:\n            type: string\n      responses:\n        '200':\n          description: ok";
  const run = (before: string, after: string) => compareContractInventories(
    inventoryContracts([{ path: "openapi.yaml", content: before, fingerprint: `git:${"a".repeat(40)}` }]),
    inventoryContracts([{ path: "openapi.yaml", content: after, fingerprint: `git:${"b".repeat(40)}` }])
  ).changes;

  it("does not call a new operation's required parameters breaking", () => {
    expect(run(withPaths(existing), withPaths(`${existing}\n${added}`)).filter((change) => change.compatibility === "breaking")).toEqual([]);
  });

  it("still calls a new required parameter on an existing operation breaking", () => {
    const before = withPaths(added.replace("      parameters:\n        - name: id\n          in: path\n          required: true\n          schema:\n            type: string\n", ""));
    expect(run(before, withPaths(added)).map((change) => change.compatibility)).toContain("breaking");
  });

  it("does not call a new schema's required fields breaking", () => {
    const schema = "    Room:\n      type: object\n      required: [name]\n      properties:\n        name:\n          type: string";
    expect(run(withPaths(existing), withPaths(existing, schema)).filter((change) => change.compatibility === "breaking")).toEqual([]);
  });
});

// Contract re-test misses (LetsFG/LetsFG, m1k1o/neko-rooms, unlock-protocol/unlock; now development
// cases): breaking changes to inline request bodies were invisible to the inventory.
describe("OpenAPI request bodies", () => {
  const op = (body: string) => [
    "openapi: 3.0.0", "info:", "  title: Rooms", "  version: '1'", "paths:", "  /rooms:", "    post:",
    body, "      responses:", "        '200':", "          description: ok"
  ].join("\n");
  const body = (required: boolean, schema: string) => [
    "      requestBody:", `        required: ${required}`, "        content:", "          application/json:", "            schema:", schema
  ].join("\n");
  const object = (props: string, required = "") => [
    "              type: object", ...(required ? [`              required: [${required}]`] : []), "              properties:", props
  ].join("\n");
  const name = "                name:\n                  type: string";
  const size = "                size:\n                  type: integer";
  const breaking = (before: string, after: string) => compareContractInventories(
    inventoryContracts([{ path: "openapi.yaml", content: op(before), fingerprint: `git:${"a".repeat(40)}` }]),
    inventoryContracts([{ path: "openapi.yaml", content: op(after), fingerprint: `git:${"b".repeat(40)}` }])
  ).changes.filter((change) => change.compatibility === "breaking").map((change) => change.reason);

  it("calls a request body that became required breaking", () => {
    expect(breaking(body(false, object(name)), body(true, object(name)))).toHaveLength(1);
  });

  it("calls a new required request property and a removed one breaking, an optional addition not", () => {
    expect(breaking(body(true, object(name)), body(true, object(`${name}\n${size}`, "size")))).toHaveLength(1);
    expect(breaking(body(true, object(`${name}\n${size}`)), body(true, object(name)))).toHaveLength(1);
    expect(breaking(body(true, object(name)), body(true, object(`${name}\n${size}`)))).toEqual([]);
  });

  it("calls a changed request property type breaking", () => {
    expect(breaking(body(true, object(size)), body(true, object(size.replace("integer", "string"))))).toHaveLength(1);
  });
});
