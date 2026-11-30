import { describe, expect, it } from "vitest";
import {
  addOutcomeRecord,
  createOutcomeRecord,
  emptyOutcomeStore,
  removeOutcomeRecord,
  summarizeOutcomeCalibration,
  summarizeOutcomeCohorts,
  validateOutcomeStore
} from "../src/outcomes.js";

function record(id: string) {
  return createOutcomeRecord({
    id,
    taskId: `task-${id}`,
    repositoryIdentity: "fixmap://workspace/company/repository/api",
    planFingerprint: "plan:0123456789abcdef",
    recordedAt: "2026-08-21T12:00:00Z",
    predictedPaths: ["src/auth.ts", "src/session.ts"],
    editedPaths: ["src/auth.ts", "src/new.ts"],
    testOutcomes: [{
      command: "npm test -- auth",
      status: "passed" as const,
      relatedPaths: ["test/auth.test.ts"],
      evidence: "Process exited 0 in the isolated CI job."
    }],
    taskAssessment: {
      status: "unknown" as const,
      source: "unassessed" as const,
      reason: "A passing test is not treated as task-success evidence."
    }
  });
}

describe("outcome feedback", () => {
  it("keeps predictions, edits, test outcomes, and task assessment separate", () => {
    const outcome = record("one");
    expect(outcome.predictedPaths).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(outcome.editedPaths).toEqual(["src/auth.ts", "src/new.ts"]);
    expect(outcome.testOutcomes[0]?.status).toBe("passed");
    expect(outcome.taskAssessment).toMatchObject({ status: "unknown", source: "unassessed" });
  });

  it("reports visible micro-calibration without changing weights", () => {
    const store = addOutcomeRecord(emptyOutcomeStore(), record("one"));
    const calibration = summarizeOutcomeCalibration(store);
    expect(calibration.totals).toEqual({
      predictedPaths: 2,
      editedPaths: 2,
      correctlyPredictedEdits: 1,
      predictedButUnedited: 1,
      editedButUnpredicted: 1
    });
    expect(calibration.precision).toBe(0.5);
    expect(calibration.recall).toBe(0.5);
    expect(calibration.testOutcomes.passed).toBe(1);
    expect(calibration.taskAssessments.unknown).toBe(1);
    expect(calibration.automaticWeightChanges).toBe(false);
    expect(calibration).not.toHaveProperty("recommendedWeights");
  });

  it("is reversible through explicit record removal", () => {
    const populated = addOutcomeRecord(emptyOutcomeStore(), record("one"));
    expect(removeOutcomeRecord(populated, "one")).toEqual(emptyOutcomeStore());
    expect(() => removeOutcomeRecord(populated, "missing")).toThrow("not found");
  });

  it("normalizes paths and timestamps and rejects duplicates, traversal, or fabricated assessed status", () => {
    const normalized = createOutcomeRecord({
      ...record("one"),
      id: "normalized",
      taskId: "task-normalized",
      predictedPaths: ["src\\auth.ts"],
      recordedAt: "2026-08-21T17:30:00+05:30"
    });
    expect(normalized.predictedPaths).toEqual(["src/auth.ts"]);
    expect(normalized.recordedAt).toBe("2026-08-21T12:00:00.000Z");
    expect(() => validateOutcomeStore({ outcomeStoreVersion: 1, records: [record("one"), record("one")] }))
      .toThrow("Duplicate outcome record id");
    expect(() => createOutcomeRecord({ ...record("one"), id: "bad-path", predictedPaths: ["../secret"] }))
      .toThrow("Invalid predicted outcome paths");
    expect(() => createOutcomeRecord({
      ...record("one"), id: "fake", taskAssessment: { status: "succeeded", source: "unassessed", reason: "No assessor." }
    })).toThrow("Invalid task outcome assessment");
  });

  it("returns null precision and recall when there is no denominator", () => {
    const empty = summarizeOutcomeCalibration(emptyOutcomeStore());
    expect(empty.precision).toBeNull();
    expect(empty.recall).toBeNull();
  });
});

describe("outcome cohorts", () => {
  function at(id: string, recordedAt: string, editedPaths: string[]) {
    return { ...record(id), recordedAt, editedPaths };
  }
  const store = {
    outcomeStoreVersion: 1 as const,
    records: [
      at("a", "2026-12-28T10:00:00Z", ["src/auth.ts"]),
      at("b", "2027-01-03T23:59:59Z", ["src/new.ts"]),
      at("c", "2027-01-04T00:00:00Z", ["src/auth.ts", "src/session.ts"]),
      at("d", "2026-11-30T00:00:00Z", ["src/auth.ts"])
    ]
  };

  it("groups by ISO week across a year boundary, oldest first, without drawing a trend", () => {
    const weeks = summarizeOutcomeCohorts(store, { by: "week" });
    expect(weeks.cohorts.map((cohort) => [cohort.period, cohort.records])).toEqual([["2026-W49", 1], ["2026-W53", 2], ["2027-W01", 1]]);
    const yearEnd = weeks.cohorts[1]!;
    expect(yearEnd).toMatchObject({ from: "2026-12-28T00:00:00.000Z", to: "2027-01-04T00:00:00.000Z", small: true, predictedPaths: 4, editedPaths: 2, correctlyPredictedEdits: 1, precision: 0.25, recall: 0.5 });
    expect(weeks.automaticWeightChanges).toBe(false);
    expect(weeks).not.toHaveProperty("trend");
  });

  it("groups by UTC month and rejects other periods", () => {
    const months = summarizeOutcomeCohorts(store, { by: "month" });
    expect(months.cohorts.map((cohort) => [cohort.period, cohort.records])).toEqual([["2026-11", 1], ["2026-12", 1], ["2027-01", 2]]);
    expect(() => summarizeOutcomeCohorts(store, { by: "day" as never })).toThrow(/week or month/);
  });
});
