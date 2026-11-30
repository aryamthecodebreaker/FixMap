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
