import { describe, expect, it } from "vitest";
import { buildChangeScope } from "../src/change-scope.js";
import { buildMigrationPlan } from "../src/migration.js";
import type { MigrationStep } from "../src/migration.js";
import { deriveMigrationDraft } from "../src/migration-draft.js";
import type { RepoFile, RepoMap } from "../src/types.js";

function file(path: string, textSample: string): RepoFile {
  return {
    path,
    contentFingerprint: `worktree:${(path.length % 16).toString(16).repeat(64)}`,
    extension: path.includes(".") ? path.slice(path.lastIndexOf(".")) : "",
    sizeBytes: textSample.length,
    isTest: /(?:^|\/)test/.test(path),
    isSource: true,
    kind: path.endsWith(".json") ? "config" : "code",
    textSample,
    textSampleComplete: true
  };
}

function repository(files: RepoFile[]): RepoMap {
  return {
    root: "/repo",
    files,
    packageScripts: [{ name: "test", command: "vitest run", packageDir: "" }],
    changedFiles: [],
    diffText: "",
    packageManager: "npm",
    diagnostics: []
  };
}

const repo = repository([
  file("package.json", "{\"name\":\"root\",\"private\":true}"),
  file("packages/money/package.json", "{\"name\":\"money\"}"),
  file("packages/money/src/amount.ts", "export const amount = (cents: number) => cents / 100;\n"),
  file("packages/billing/package.json", "{\"name\":\"billing\"}"),
  file("packages/billing/src/invoice.ts", "import { amount } from '../../money/src/amount';\nexport const invoice = () => amount(100);\n"),
  file("apps/web/package.json", "{\"name\":\"web\"}"),
  file("apps/web/src/page.ts", "import { invoice } from '../../../packages/billing/src/invoice';\nexport const page = invoice;\n")
]);

function scope() {
  return buildChangeScope(repo, {
    workspace: "shop",
    repository: "store",
    anchors: [
      { operation: "touch", path: "packages/money/src/amount.ts" },
      { operation: "touch", path: "packages/billing/src/invoice.ts" }
    ],
    direction: "dependents",
    maxDepth: 2,
    asOf: "2026-11-30T00:00:00.000Z"
  });
}

describe("migration draft from a change scope", () => {
  it("orders package steps providers first and attaches impacts to the step they were reached from", () => {
    const draft = deriveMigrationDraft(repo, scope());
    expect(draft.steps.map((step) => step.id)).toEqual(["packages-billing", "packages-money"]);
    const [billing, money] = draft.steps;
    expect(billing!.dependsOn).toEqual(["packages-money"]);
    expect(money!.dependsOn).toEqual([]);
    expect(draft.draft.ordering).toEqual([{ stepId: "packages-billing", dependsOn: "packages-money", reason: "packages/billing/src/invoice.ts imports packages/money/src/amount.ts." }]);
    expect(billing!.impacts.map((id) => id.split("/file/")[1])).toEqual(["apps/web/src/page.ts"]);
    expect(money!.impacts).toEqual([]);
    expect(draft.draft.incomplete).toEqual([
      { stepId: "packages-billing", fields: ["compatibility", "rollback", "tests"] },
      { stepId: "packages-money", fields: ["compatibility", "rollback", "tests"] }
    ]);
    expect(draft.graph.edges.map((edge) => edge.reason)).toEqual(expect.arrayContaining([
      "packages/billing/src/invoice.ts imports packages/money/src/amount.ts.",
      "apps/web/src/page.ts imports packages/billing/src/invoice.ts."
    ]));
  });

  it("is refused by the planner until a person fills the safety fields, then plans in dependency order", () => {
    const draft = deriveMigrationDraft(repo, scope());
    expect(() => buildMigrationPlan(draft.graph, draft.steps as unknown as MigrationStep[]))
      .toThrow(/compatibility strategy|Invalid migration step/);
    const filled = draft.steps.map((step): MigrationStep => ({
      ...step,
      compatibility: { mode: "backward-compatible", reason: "Old callers keep working.", exitCriteria: "All callers migrated." },
      tests: [{ command: "npm test", reason: "Unit tests cover the package." }],
      rollback: { trigger: "Invoices total wrong.", action: "Revert the step's commit." }
    }));
    const plan = buildMigrationPlan(draft.graph, filled);
    expect(plan.phases.map((phase) => phase.stepIds)).toEqual([["packages-money"], ["packages-billing"]]);
  });

  it("merges packages joined by an import cycle into one step", () => {
    const cyclic = repository([
      file("packages/a/package.json", "{}"),
      file("packages/a/index.ts", "import { b } from '../b/index';\nexport const a = 1;\n"),
      file("packages/b/package.json", "{}"),
      file("packages/b/index.ts", "import { a } from '../a/index';\nexport const b = 2;\n")
    ]);
    const result = buildChangeScope(cyclic, {
      workspace: "w",
      repository: "r",
      anchors: [{ operation: "touch", path: "packages/a/index.ts" }, { operation: "touch", path: "packages/b/index.ts" }],
      asOf: "2026-11-30T00:00:00.000Z"
    });
    const draft = deriveMigrationDraft(cyclic, result);
    expect(draft.steps.map((step) => [step.id, step.edits.length, step.dependsOn])).toEqual([["packages-a_packages-b", 2, []]]);
  });
});
