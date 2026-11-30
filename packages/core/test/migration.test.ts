import { describe, expect, it } from "vitest";
import { buildIdentityGraph, createGraphIdentity } from "../src/identity-graph.js";
import { buildMigrationPlan, type MigrationStep } from "../src/migration.js";
import type { GraphEntityKind, IdentityGraphNode } from "../src/identity-graph.js";
import type { MappedRuntimeEvidence } from "../src/runtime-evidence.js";

const workspace = "company";
const repository = createGraphIdentity({ workspace, kind: "repository", key: "users" });
const schema = createGraphIdentity({ workspace, kind: "file", parent: repository, key: "db/schema.sql" });
const service = createGraphIdentity({ workspace, kind: "file", parent: repository, key: "src/users.ts" });
const consumer = createGraphIdentity({ workspace, kind: "file", parent: repository, key: "src/consumer.ts" });
const contract = createGraphIdentity({ workspace, kind: "contract", parent: repository, key: "users-api" });

function node(id: string, kind: GraphEntityKind, key: string, parent?: string): IdentityGraphNode {
  return { id, kind, key, ...(kind === "repository" ? {} : { repository: "users", parent }), derivedFrom: [] };
}

const graph = buildIdentityGraph({
  workspace,
  nodes: [
    node(repository, "repository", "users"),
    node(schema, "file", "db/schema.sql", repository),
    node(service, "file", "src/users.ts", repository),
    node(consumer, "file", "src/consumer.ts", repository),
    node(contract, "contract", "users-api", repository)
  ],
  edges: []
});

function step(id: string, overrides: Partial<MigrationStep> = {}): MigrationStep {
  return {
    id,
    summary: `Perform ${id}`,
    dependsOn: [],
    edits: [service],
    impacts: [consumer],
    contracts: [contract],
    compatibility: { mode: "not-required", reason: "Internal-only atomic change." },
    tests: [{ command: `npm test -- ${id}`, reason: `Verify ${id}.` }],
    rollback: { trigger: `${id} verification fails.`, action: `Revert ${id}.` },
    ...overrides
  };
}

describe("migration planner", () => {
  it("builds dependency phases with compatibility, tests, rollback, and per-phase blast radius", () => {
    const plan = buildMigrationPlan(graph, [
      step("contract", { dependsOn: ["dual-write"], edits: [consumer] }),
      step("expand", {
        edits: [schema],
        compatibility: {
          mode: "backward-compatible",
          reason: "Add the nullable column before writers use it.",
          exitCriteria: "Every supported deployment reads both schemas."
        }
      }),
      step("dual-write", {
        dependsOn: ["expand"],
        compatibility: {
          mode: "dual-write",
          reason: "Keep old and new fields synchronized during rollout.",
          exitCriteria: "All consumers read the new field and backfill is complete."
        }
      })
    ]);

    expect(plan.graphFingerprint).toBe(graph.version.fingerprint);
    expect(plan.phases.map((phase) => phase.stepIds)).toEqual([["expand"], ["dual-write"], ["contract"]]);
    expect(plan.phases[1]).toMatchObject({
      prerequisites: ["expand"],
      compatibilityWindows: [{ stepId: "dual-write", strategy: expect.objectContaining({ mode: "dual-write" }) }],
      tests: [expect.objectContaining({ stepId: "dual-write", command: "npm test -- dual-write" })],
      rollbackPoints: [expect.objectContaining({ stepId: "dual-write", action: "Revert dual-write." })],
      blastRadius: { totalIdentities: 3 }
    });
    expect(plan.fingerprint).toMatch(/^migration:[a-f0-9]{16}$/);
  });

  it("rejects dependency cycles, unknown identities, and incomplete safety details", () => {
    expect(() => buildMigrationPlan(graph, [
      step("a", { dependsOn: ["b"] }),
      step("b", { dependsOn: ["a"] })
    ])).toThrow("dependency cycle");
    expect(() => buildMigrationPlan(graph, [step("missing", { edits: ["fixmap://missing"] })]))
      .toThrow("absent from the graph");
    expect(() => buildMigrationPlan(graph, [step("untested", { tests: [] })]))
      .toThrow("Invalid migration step");
    expect(() => buildMigrationPlan(graph, [step("window", {
      compatibility: { mode: "dual-read", reason: "Read both formats." }
    })])).toThrow("exit criteria");
    expect(() => buildMigrationPlan(graph, [step("parallel-a"), step("parallel-b")]))
      .toThrow("add an explicit dependency");
  });

  it("is deterministic across input and identity order", () => {
    const first = step("first", { edits: [schema, service], impacts: [consumer, service] });
    const second = step("second", { edits: [consumer], dependsOn: ["first"] });
    const a = buildMigrationPlan(graph, [first, second]);
    const b = buildMigrationPlan(graph, [
      second,
      { ...first, edits: [...first.edits].reverse(), impacts: [...first.impacts].reverse() }
    ]);
    expect(a).toEqual(b);
  });
});

describe("migration runtime gates", () => {
  const gate = { id: "old-path-idle", kind: "no-observations" as const, identities: [service], minimumWindowHours: 24, reason: "Remove the old path only once nothing calls it." };
  function runtime(hours: number, observations: Array<{ path: string; status: "ok" | "error" }>): MappedRuntimeEvidence {
    const from = Date.parse("2026-11-01T00:00:00.000Z");
    return {
      runtimeEvidenceVersion: 1,
      source: {
        format: "opentelemetry", tool: "collector", version: "1", documentFingerprint: "sha256:" + "a".repeat(64),
        capturedFrom: new Date(from).toISOString(), capturedTo: new Date(from + hours * 3_600_000).toISOString(),
        redactionReviewed: true, redactionSummary: "No payloads."
      },
      observations: observations.map((entry, index) => ({
        id: `span-${index}`, kind: "span", name: "call",
        subject: { repositoryId: "users", path: entry.path, contentFingerprint: "sha256:" + "b".repeat(64) },
        evidenceReference: `trace-${index}`,
        measurement: { durationMs: 3, status: entry.status },
        classification: "observation"
      })),
      unresolved: [],
      diagnostics: [],
      claims: { spanDurationIsCpuTime: false, profileSamplesAreWallClockTime: false, causalImpactInferred: false }
    };
  }

  it("reports a gate as not evaluated without runtime evidence", () => {
    const plan = buildMigrationPlan(graph, [step("contract", { runtimeGates: [gate] })]);
    expect(plan.runtimeEvidence).toBeUndefined();
    expect(plan.phases[0]!.runtimeGates).toEqual([expect.objectContaining({ gateId: "old-path-idle", status: "not-evaluated", paths: ["src/users.ts"] })]);
  });

  it("passes, fails, or refuses a short window against supplied evidence", () => {
    const quiet = buildMigrationPlan(graph, [step("contract", { runtimeGates: [gate] })], { runtime: runtime(48, [{ path: "src/consumer.ts", status: "ok" }]) });
    expect(quiet.phases[0]!.runtimeGates[0]).toMatchObject({ status: "pass", observations: 0 });
    expect(quiet.runtimeEvidence).toMatchObject({ windowHours: 48, observations: 1 });
    const busy = buildMigrationPlan(graph, [step("contract", { runtimeGates: [gate] })], { runtime: runtime(48, [{ path: "src/users.ts", status: "ok" }]) });
    expect(busy.phases[0]!.runtimeGates[0]).toMatchObject({ status: "fail", observations: 1 });
    const short = buildMigrationPlan(graph, [step("contract", { runtimeGates: [gate] })], { runtime: runtime(2, []) });
    expect(short.phases[0]!.runtimeGates[0]).toMatchObject({ status: "insufficient-window" });
    const errors = { ...gate, id: "no-errors", kind: "no-errors" as const };
    const failing = buildMigrationPlan(graph, [step("contract", { runtimeGates: [errors] })], { runtime: runtime(48, [{ path: "src/users.ts", status: "error" }, { path: "src/users.ts", status: "ok" }]) });
    expect(failing.phases[0]!.runtimeGates[0]).toMatchObject({ status: "fail", observations: 2, errors: 1 });
  });

  it("rejects a gate on a non-file identity or with an invalid window", () => {
    expect(() => buildMigrationPlan(graph, [step("contract", { runtimeGates: [{ ...gate, identities: [contract] }] })])).toThrow(/not a file identity/);
    expect(() => buildMigrationPlan(graph, [step("contract", { runtimeGates: [{ ...gate, minimumWindowHours: 0 }] })])).toThrow(/invalid runtime gate/);
  });
});
