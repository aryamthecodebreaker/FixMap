import { describe, expect, it } from "vitest";
import { buildWorkspaceImpact, buildWorkspaceMap } from "../src/workspace.js";
import { discoverWorkspaceServices } from "../src/workspace-services.js";
import type { RepoFile, RepoMap } from "../src/types.js";

function file(path: string, textSample: string, complete = true): RepoFile {
  return {
    path,
    contentFingerprint: `worktree:${"a".repeat(64)}`,
    extension: path.slice(path.lastIndexOf(".")),
    sizeBytes: textSample.length,
    isTest: false,
    isSource: true,
    kind: "config",
    textSample,
    textSampleComplete: complete
  };
}

function repo(root: string, files: RepoFile[]): RepoMap {
  return { root, files, packageScripts: [], changedFiles: [], diffText: "", packageManager: "npm", diagnostics: [] };
}

const payments = `apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: payments
spec:
  type: service
  owner: team-pay
  providesApis:
    - payments-api
---
apiVersion: backstage.io/v1alpha1
kind: Resource
metadata:
  name: ledger-db
spec:
  type: database
`;

const checkout = `apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: checkout
spec:
  type: service
  consumesApis: [payments-api, 'api:default/catalog-api']
  dependsOn:
    - resource:default/ledger-db
`;

const catalogApi = `apiVersion: backstage.io/v1alpha1
kind: API
metadata:
  name: catalog-api
spec:
  type: openapi
`;

describe("service discovery from catalog files", () => {
  it("links repositories through APIs they provide or define and entities they depend on", () => {
    const services = discoverWorkspaceServices([
      { id: "payments", repo: repo("/p", [file("catalog-info.yaml", payments)]) },
      { id: "checkout", repo: repo("/c", [file("catalog-info.yaml", checkout)]) },
      { id: "catalog", repo: repo("/k", [file("docs/catalog-info.yml", catalogApi)]) }
    ])!;
    expect(services.entities.map((entity) => `${entity.repository} ${entity.ref}`)).toEqual([
      "catalog api:default/catalog-api",
      "checkout component:default/checkout",
      "payments component:default/payments",
      "payments resource:default/ledger-db"
    ]);
    expect(services.links.map((link) => [link.consumerRepository, link.relation, link.entity, link.providerRepository])).toEqual([
      ["checkout", "consumes-api", "api:default/catalog-api", "catalog"],
      ["checkout", "consumes-api", "api:default/payments-api", "payments"],
      ["checkout", "depends-on", "resource:default/ledger-db", "payments"]
    ]);
    expect(services.links[1]!.evidence).toEqual([
      { path: "catalog-info.yaml", detail: "component:default/checkout lists api:default/payments-api in spec.consumesApis." },
      { path: "catalog-info.yaml", detail: "payments declares api:default/payments-api." }
    ]);
    expect(services.diagnostics).toEqual([]);
  });

  it("links nothing for a reference two repositories declare, and reports unreadable files", () => {
    const services = discoverWorkspaceServices([
      { id: "a", repo: repo("/a", [file("catalog-info.yaml", payments)]) },
      { id: "b", repo: repo("/b", [file("catalog-info.yaml", payments)]) },
      { id: "c", repo: repo("/c", [file("catalog-info.yaml", checkout), file("svc/catalog-info.yaml", "kind: [unclosed", true), file("big/catalog-info.yaml", payments, false)]) }
    ])!;
    expect(services.links.filter((link) => link.entity === "api:default/payments-api")).toEqual([]);
    expect(services.diagnostics.map((diagnostic) => diagnostic.code).sort()).toEqual([
      "catalog-ref-ambiguous", "catalog-ref-ambiguous", "catalog-unparseable", "catalog-unparseable"
    ]);
  });

  it("returns nothing when no repository has a catalog file", () => {
    expect(discoverWorkspaceServices([{ id: "a", repo: repo("/a", [file("README.md", "# hi")]) }])).toBeUndefined();
  });

  it("carries catalog links into the workspace map and its impact traversal", () => {
    const map = buildWorkspaceMap([
      { id: "payments", repo: repo("/p", [file("catalog-info.yaml", payments)]) },
      { id: "checkout", repo: repo("/c", [file("catalog-info.yaml", checkout)]) }
    ], { workspace: "shop" });
    expect(map.dependencies).toEqual([]);
    expect(map.services?.links).toHaveLength(2);
    const impact = buildWorkspaceImpact(map, ["payments"]);
    expect(impact.repositories).toEqual([expect.objectContaining({
      repository: "checkout",
      distance: 1,
      via: "checkout consumes api:default/payments-api from payments (catalog)",
      evidence: expect.arrayContaining([expect.objectContaining({ kind: "catalog", path: "catalog-info.yaml" })])
    })]);
  });
});

describe("service links in the cross-repository verify narrative", () => {
  it("names consumers of an API whose component folder the diff changes, as an inference", async () => {
    const { buildWorkspaceVerifyNarrative } = await import("../src/workspace.js");
    const nested = `apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: payments
spec:
  providesApis: [payments-api]
`;
    const map = buildWorkspaceMap([
      { id: "platform", repo: repo("/p", [file("services/payments/catalog-info.yaml", nested), file("services/payments/src/charge.ts", "export {}"), file("services/search/src/index.ts", "export {}")]) },
      { id: "checkout", repo: repo("/c", [file("catalog-info.yaml", checkout)]) }
    ], { workspace: "shop" });
    const inside = buildWorkspaceVerifyNarrative(map, "platform", ["services/payments/src/charge.ts"]);
    expect(inside).toEqual([expect.objectContaining({
      classification: "inference",
      text: "checkout consumes api:default/payments-api, declared by services/payments/catalog-info.yaml in platform, and this diff changes 1 file under it: services/payments/src/charge.ts."
    })]);
    expect(buildWorkspaceVerifyNarrative(map, "platform", ["services/search/src/index.ts"])).toEqual([]);
  });
});

describe("workspace maps with repeated or missing packages", () => {
  it("keeps one package per name in a repository and reports fixtures that repeat it", () => {
    const map = buildWorkspaceMap([
      { id: "lib", repo: repo("/l", [
        file("package.json", JSON.stringify({ name: "foo", version: "1.0.0" })),
        file("test/fixtures/a/package.json", JSON.stringify({ name: "foo", version: "0.0.0" })),
        file("index.js", "export const foo = 1;\n")
      ]) },
      { id: "app", repo: repo("/a", [file("package.json", JSON.stringify({ name: "app", dependencies: { foo: "^1.0.0" } }))]) }
    ], { workspace: "shop" });
    expect(map.packages.filter((pkg) => pkg.name === "foo")).toEqual([expect.objectContaining({ manifestPath: "package.json", version: "1.0.0" })]);
    expect(map.diagnostics).toContainEqual(expect.objectContaining({ code: "duplicate-package", repositories: ["lib"] }));
    expect(map.dependencies.map((dependency) => `${dependency.consumerRepository}->${dependency.providerRepository}`)).toEqual(["app->lib"]);
  });

  it("reports a repository with no scannable files as a warning", () => {
    const map = buildWorkspaceMap([
      { id: "empty", repo: repo("/e", []) },
      { id: "app", repo: repo("/a", [file("package.json", JSON.stringify({ name: "app" }))]) }
    ], { workspace: "shop" });
    expect(map.diagnostics).toContainEqual(expect.objectContaining({ code: "empty-repository", severity: "warning", repositories: ["empty"] }));
  });
});

describe("declared and import-only workspace links", () => {
  it("marks a link declared when a manifest lists the package and import-only when only code imports it", () => {
    const map = buildWorkspaceMap([
      { id: "lib", repo: repo("/l", [file("package.json", JSON.stringify({ name: "@acme/lib", version: "1.0.0" })), file("src/index.ts", "export const lib = 1;\n")]) },
      { id: "app", repo: repo("/a", [file("package.json", JSON.stringify({ name: "app", dependencies: { "@acme/lib": "^1.0.0" } }))]) },
      { id: "docs", repo: repo("/d", [file("package.json", JSON.stringify({ name: "docs" })), { ...file("example.ts", "import { lib } from '@acme/lib';\nexport default lib;\n"), kind: "code" }]) }
    ], { workspace: "shop" });
    expect(map.dependencies.map((dependency) => [dependency.consumerRepository, dependency.basis])).toEqual([["app", "declared"], ["docs", "import-only"]]);
  });
});
