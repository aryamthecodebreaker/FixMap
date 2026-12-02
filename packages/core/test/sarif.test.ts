import { describe, expect, it } from "vitest";
import { parseEvidenceProviderBundle } from "../src/evidence-bundle.js";
import { evidenceBundleFromSarif, isSarifLog } from "../src/sarif.js";

// Shape of a CodeQL SARIF 2.1.0 upload: rules with tags and security-severity, results with
// physical locations relative to the checkout (uriBaseId %SRCROOT%).
const CODEQL = {
  $schema: "https://json.schemastore.org/sarif-2.1.0.json",
  version: "2.1.0",
  runs: [{
    tool: {
      driver: {
        name: "CodeQL",
        semanticVersion: "2.19.3",
        rules: [
          { id: "js/insecure-randomness", shortDescription: { text: "Insecure randomness" }, defaultConfiguration: { level: "warning" },
            properties: { tags: ["security", "external/cwe/cwe-338"], "security-severity": "7.8" } },
          { id: "js/unused-local-variable", shortDescription: { text: "Unused variable" }, defaultConfiguration: { level: "note" },
            properties: { tags: ["maintainability"] } }
        ]
      }
    },
    results: [
      { ruleId: "js/insecure-randomness", message: { text: "Math.random() is used to generate a reset token." },
        locations: [{ physicalLocation: { artifactLocation: { uri: "src/auth/reset-password.ts", uriBaseId: "%SRCROOT%" }, region: { startLine: 12 } } }] },
      { ruleId: "js/unused-local-variable", message: { text: "Unused variable tmp." },
        locations: [{ physicalLocation: { artifactLocation: { uri: "./src/util%20files/a.ts" }, region: { startLine: 3 } } }] },
      { ruleId: "js/insecure-randomness", level: "error", message: { text: "Outside the repository." },
        locations: [{ physicalLocation: { artifactLocation: { uri: "file:///home/runner/work/x.ts" } } }] },
      { ruleId: "js/insecure-randomness", message: { text: "No location." } }
    ]
  }]
};

describe("SARIF evidence", () => {
  it("converts results with repository files into evidence items, mapping level and security tags", () => {
    expect(isSarifLog(CODEQL)).toBe(true);
    expect(isSarifLog({ bundleVersion: 1 })).toBe(false);
    const bundle = evidenceBundleFromSarif(CODEQL);
    expect(bundle.provider).toEqual({ id: "codeql", version: "2.19.3" });
    expect(bundle.result.items).toEqual([
      {
        id: "codeql:js/insecure-randomness:1", kind: "security", confidence: "medium",
        summary: "Math.random() is used to generate a reset token.",
        subjects: [{ kind: "file", path: "src/auth/reset-password.ts" }],
        metadata: { tool: "CodeQL", ruleId: "js/insecure-randomness", level: "warning", startLine: 12 }
      },
      {
        id: "codeql:js/unused-local-variable:1", kind: "custom", confidence: "low",
        summary: "Unused variable tmp.",
        subjects: [{ kind: "file", path: "src/util files/a.ts" }],
        metadata: { tool: "CodeQL", ruleId: "js/unused-local-variable", level: "note", startLine: 3 }
      }
    ]);
  });

  it("is accepted by the evidence bundle reader, which fingerprints the original SARIF bytes", () => {
    const json = JSON.stringify(CODEQL);
    const parsed = parseEvidenceProviderBundle(json);
    expect(parsed.provider.id).toBe("codeql");
    expect(parsed.provider.collect({} as never)).toMatchObject({ items: [{ id: "codeql:js/insecure-randomness:1" }, { id: "codeql:js/unused-local-variable:1" }] });
    expect(parsed.documentSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("names the provider sarif when runs come from different tools, and rejects non-SARIF", () => {
    const mixed = { version: "2.1.0", runs: [CODEQL.runs[0], { tool: { driver: { name: "Semgrep OSS", version: "1.90.0" } }, results: [] }] };
    expect(evidenceBundleFromSarif(mixed).provider).toEqual({ id: "sarif", version: "multiple" });
    expect(evidenceBundleFromSarif({ version: "2.1.0", runs: [{ tool: { driver: { name: "Semgrep OSS" } }, results: [] }] }).provider.id).toBe("semgrep-oss");
    expect(() => evidenceBundleFromSarif({ runs: [] })).toThrow(/Not a SARIF/);
  });
});
