import { describe, expect, it } from "vitest";
import { validateSupplyChainEvidenceBundle } from "../src/supply-chain.js";
import { detectSupplyChainFormat, supplyChainBundleFromReport } from "../src/supply-chain-formats.js";

const OPTIONS = { documentFingerprint: `sha256:${"a".repeat(64)}`, generatedAt: "2026-11-30T00:00:00.000Z", pathBase: "/work/repo" };

// Shape of `osv-scanner --format json` (v2): results per scanned source, packages with their
// vulnerabilities, and groups that join aliases and carry the highest CVSS score.
const OSV = {
  results: [
    {
      source: { path: "/work/repo/package-lock.json", type: "lockfile" },
      packages: [
        {
          package: { name: "@babel/traverse", version: "7.22.0", ecosystem: "npm" },
          vulnerabilities: [
            {
              id: "GHSA-67hx-6x53-jw92",
              aliases: ["CVE-2023-45133"],
              summary: "Babel vulnerable to arbitrary code execution when compiling specifically crafted malicious code",
              affected: [{ package: { name: "@babel/traverse", ecosystem: "npm" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "7.23.2" }] }] }],
              database_specific: { severity: "CRITICAL" }
            },
            { id: "CVE-2023-45133", summary: "", details: "Duplicate alias entry." }
          ],
          groups: [{ ids: ["GHSA-67hx-6x53-jw92", "CVE-2023-45133"], max_severity: "9.3" }]
        }
      ]
    },
    {
      source: { path: "/work/repo/services/api/pom.xml", type: "lockfile" },
      packages: [
        { package: { name: "org.yaml:snakeyaml", version: "1.33", ecosystem: "Maven" }, vulnerabilities: [{ id: "GHSA-mjmj-j48q-9wg2", summary: "SnakeYaml Constructor Deserialization RCE" }], groups: [{ ids: ["GHSA-mjmj-j48q-9wg2"], max_severity: "8.3" }] }
      ]
    },
    {
      source: { path: "/work/repo/web/package-lock.json", type: "lockfile" },
      packages: [{ package: { name: "@babel/traverse", version: "7.22.0", ecosystem: "npm" }, vulnerabilities: [] }]
    }
  ]
};

const CYCLONEDX = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  metadata: { timestamp: "2026-11-20T10:00:00Z", tools: { components: [{ name: "trivy", version: "0.57.0" }] } },
  components: [
    { "bom-ref": "pkg:pypi/django@4.2.0", name: "django", version: "4.2.0", purl: "pkg:pypi/django@4.2.0", licenses: [{ license: { id: "BSD-3-Clause" } }],
      components: [{ "bom-ref": "nested", name: "sqlparse", version: "0.4.3", licenses: [{ expression: "BSD-3-Clause" }] }] }
  ],
  vulnerabilities: [
    { id: "CVE-2023-31047", source: { name: "NVD", url: "https://nvd.nist.gov/vuln/detail/CVE-2023-31047" },
      ratings: [{ severity: "medium" }, { score: 9.8, method: "CVSSv31" }], description: "Django file upload validation bypass.", affects: [{ ref: "pkg:pypi/django@4.2.0" }] },
    { id: "CVE-2023-30608", ratings: [{ severity: "medium" }], affects: [{ ref: "nested" }, { ref: "unknown-ref" }] }
  ]
};

describe("supply-chain scanner formats", () => {
  it("detects each format", () => {
    expect(detectSupplyChainFormat(OSV)).toBe("osv-scanner");
    expect(detectSupplyChainFormat(CYCLONEDX)).toBe("cyclonedx");
    expect(detectSupplyChainFormat({ supplyChainBundleVersion: 1 })).toBe("fixmap");
    expect(detectSupplyChainFormat({ hello: 1 })).toBeUndefined();
    expect(() => supplyChainBundleFromReport({ hello: 1 }, OPTIONS)).toThrow("Unrecognized supply-chain input");
  });

  it("reads osv-scanner JSON: one component per package version, repository-relative lockfiles, severity and fix", () => {
    const bundle = validateSupplyChainEvidenceBundle(supplyChainBundleFromReport(OSV, OPTIONS));
    expect(bundle.source).toEqual({ tool: "osv-scanner", toolVersion: "unknown", documentFingerprint: OPTIONS.documentFingerprint });
    const babel = bundle.components.find((component) => component.name === "@babel/traverse")!;
    expect(babel).toMatchObject({ version: "7.22.0", purl: "pkg:npm/%40babel/traverse@7.22.0", paths: ["package-lock.json", "web/package-lock.json"] });
    const maven = bundle.components.find((component) => component.name === "org.yaml:snakeyaml")!;
    expect(maven.purl).toBe("pkg:maven/org.yaml/snakeyaml@1.33");
    expect(maven.paths).toEqual(["services/api/pom.xml"]);
    const ghsa = bundle.findings.find((finding) => finding.advisoryId === "GHSA-67hx-6x53-jw92")!;
    expect(ghsa).toMatchObject({ severity: "critical", fixedVersion: "7.23.2", componentId: babel.id, sourceUrl: "https://osv.dev/vulnerability/GHSA-67hx-6x53-jw92" });
    // The alias carries no label of its own; the group's CVSS 9.3 makes it critical too.
    expect(bundle.findings.find((finding) => finding.advisoryId === "CVE-2023-45133")).toMatchObject({ severity: "critical", summary: "Duplicate alias entry." });
    expect(bundle.findings.find((finding) => finding.advisoryId === "GHSA-mjmj-j48q-9wg2")?.severity).toBe("high");
  });

  it("reads a CycloneDX BOM: nested components, licenses, the highest rating, and only known refs", () => {
    const bundle = validateSupplyChainEvidenceBundle(supplyChainBundleFromReport(CYCLONEDX, OPTIONS));
    expect(bundle.source).toMatchObject({ tool: "trivy", toolVersion: "0.57.0" });
    expect(bundle.generatedAt).toBe("2026-11-20T10:00:00.000Z");
    expect(bundle.components.map((component) => [component.name, component.licenses])).toEqual([["django", ["BSD-3-Clause"]], ["sqlparse", ["BSD-3-Clause"]]]);
    expect(bundle.findings.map((finding) => [finding.advisoryId, finding.severity])).toEqual([["CVE-2023-31047", "critical"], ["CVE-2023-30608", "medium"]]);
  });

  it("drops absolute paths outside the scan root", () => {
    const bundle = validateSupplyChainEvidenceBundle(supplyChainBundleFromReport({
      results: [{ source: { path: "/elsewhere/requirements.txt" }, packages: [{ package: { name: "requests", version: "2.0", ecosystem: "PyPI" } }] }]
    }, OPTIONS));
    expect(bundle.components[0]).toMatchObject({ name: "requests", purl: "pkg:pypi/requests@2.0", paths: [] });
  });
});
