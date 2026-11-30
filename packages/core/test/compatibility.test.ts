import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerFixMapQuestion } from "../src/ask.js";
import { checkArtifactCompatibility, supportedArtifactVersions } from "../src/compatibility.js";

/** Real artifacts written by published releases (scripts/generate-compat-fixtures.mjs). */
const root = join(__dirname, "fixtures", "compat");
const fixtures = readdirSync(root).sort().flatMap((version) =>
  readdirSync(join(root, version)).sort().map((file) => ({ version, file, value: JSON.parse(readFileSync(join(root, version, file), "utf8")) as Record<string, unknown> })));

describe("saved artifact compatibility", () => {
  it("covers several releases and artifact kinds", () => {
    expect(new Set(fixtures.map((fixture) => fixture.version))).toEqual(new Set(["0.9.0", "0.9.5", "0.9.7", "0.9.8", "0.9.10", "0.9.12", "0.9.14", "0.9.16", "0.9.18", "0.9.19", "0.9.20", "0.9.21"]));
    expect(fixtures.length).toBeGreaterThanOrEqual(15);
  });

  for (const fixture of fixtures) {
    it(`reads the ${fixture.file.replace(".json", "")} written by FixMap ${fixture.version}`, () => {
      const result = checkArtifactCompatibility(fixture.value);
      expect(result.status, result.message).toBe("supported");
      expect(result.kind).toBe(fixture.file.replace(".json", ""));
    });
  }

  it("answers questions from a report written by an older release", async () => {
    for (const fixture of fixtures.filter((entry) => entry.file === "report.json")) {
      const answer = await answerFixMapQuestion(fixture.value, "Which tests should I run?");
      expect(answer.claimsVerified).toBe(false);
    }
  });

  it("tells the user to upgrade when an artifact comes from a newer FixMap", () => {
    for (const fixture of fixtures) {
      const field = checkArtifactCompatibility(fixture.value).versionField!;
      const newer = checkArtifactCompatibility({ ...fixture.value, [field]: 2 });
      expect(newer.status).toBe("newer-version");
      expect(newer.message).toMatch(/written by a newer FixMap.*upgrade FixMap/);
    }
  });

  it("rejects unknown objects, invalid version values, and damaged artifacts with a reason", () => {
    expect(checkArtifactCompatibility([1, 2])).toMatchObject({ status: "unknown-kind", kind: "unknown" });
    expect(checkArtifactCompatibility({ hello: "world" })).toMatchObject({ status: "unknown-kind" });
    expect(checkArtifactCompatibility({ reportVersion: "1" })).toMatchObject({ status: "invalid", message: expect.stringMatching(/positive whole number/) });
    expect(checkArtifactCompatibility({ reportVersion: 0 })).toMatchObject({ status: "invalid" });
    const store = fixtures.find((fixture) => fixture.file === "annotation-store.json")!.value;
    expect(checkArtifactCompatibility({ ...store, annotations: "nope" })).toMatchObject({ status: "invalid" });
  });

  it("still reads legacy reports that predate reportVersion", () => {
    const report = { ...fixtures.find((fixture) => fixture.file === "report.json")!.value };
    delete report.reportVersion;
    expect(checkArtifactCompatibility(report)).toMatchObject({ status: "supported", kind: "report", message: expect.stringContaining("legacy") });
  });

  it("lists one supported version per kind", () => {
    const kinds = supportedArtifactVersions();
    expect(new Set(kinds.map((entry) => entry.kind)).size).toBe(kinds.length);
    expect(kinds.every((entry) => entry.supportedVersions.length > 0)).toBe(true);
  });
});

/** Every field path in an artifact with its JSON type; array elements share one "[]" path. */
function fieldShapes(value: unknown, path = "", out = new Map<string, Set<string>>()): Map<string, Set<string>> {
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (path) (out.get(path) ?? out.set(path, new Set()).get(path)!).add(type);
  if (Array.isArray(value)) for (const entry of value) fieldShapes(entry, `${path}[]`, out);
  else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) fieldShapes(entry, path ? `${path}.${key}` : key, out);
  }
  return out;
}

describe("field changes between released artifact versions", () => {
  const byKind = new Map<string, Array<{ version: string; value: Record<string, unknown> }>>();
  for (const fixture of fixtures) {
    const kind = fixture.file.replace(".json", "");
    byKind.set(kind, [...(byKind.get(kind) ?? []), { version: fixture.version, value: fixture.value }]);
  }
  const compared = [...byKind].filter(([, versions]) => versions.length > 1);

  it("compares every artifact kind written by more than one release", () => {
    expect(compared.map(([kind]) => kind).sort()).toEqual(
      ["agent-intent", "annotation-store", "architecture-policy", "capability-store", "change-dossier", "outcome-record", "report", "workspace-map"]);
  });

  for (const [kind, versions] of compared) {
    it(`keeps every ${kind} field and its type across releases that share a version number`, () => {
      const sorted = [...versions].sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }));
      for (let index = 1; index < sorted.length; index += 1) {
        const older = sorted[index - 1]!;
        const newer = sorted[index]!;
        const field = checkArtifactCompatibility(newer.value).versionField!;
        // A breaking field change must come with a new version number; the registry then decides support.
        if (older.value[field] !== newer.value[field]) continue;
        const before = fieldShapes(older.value);
        const after = fieldShapes(newer.value);
        const changes: string[] = [];
        for (const [path, types] of before) {
          const now = after.get(path);
          if (!now) changes.push(`${path} dropped (${older.version} -> ${newer.version})`);
          // An older null only shows the field is nullable; it says nothing about the non-null type.
          else for (const type of types) if (type !== "null" && !now.has(type)) {
            changes.push(`${path} changed from ${[...types].join("|")} to ${[...now].join("|")} (${older.version} -> ${newer.version})`);
          }
        }
        expect(changes.filter((change) => !ALLOWED_FIELD_CHANGES.has(`${kind}:${change.split(" ")[0]}`)), kind).toEqual([]);
      }
    });
  }
});

/**
 * Reviewed differences between fixtures that are not contract changes, such as an optional field
 * the older fixture happened to contain. Each entry is kind:field-path; add one only after checking
 * the validator still accepts both shapes.
 */
const ALLOWED_FIELD_CHANGES = new Set<string>([]);

describe("field shape comparison", () => {
  it("sees a dropped field, a changed type, and nested array fields", () => {
    const before = fieldShapes({ a: 1, list: [{ path: "x", score: 2 }], gone: "y" });
    const after = fieldShapes({ a: "1", list: [{ path: "x" }] });
    expect([...before.keys()].sort()).toEqual(["a", "gone", "list", "list[]", "list[].path", "list[].score"]);
    expect(after.get("a")).toEqual(new Set(["string"]));
    expect(after.has("gone")).toBe(false);
    expect(after.has("list[].score")).toBe(false);
  });
});
