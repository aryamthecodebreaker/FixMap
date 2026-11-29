import { describe, expect, it } from "vitest";
import { evaluateArchitecturePolicy, parseArchitecturePolicy } from "../src/architecture.js";
import { findImportLinterConfig, parseImportLinterConfig, translateImportLinter } from "../src/import-linter.js";
import type { RepoFile, RepoMap } from "../src/types.js";

const INI = `[importlinter]
root_packages =
    myapp
include_external_packages = True

[importlinter:contract:domain-boundary]
name = Domain depends on nothing else
type = forbidden
source_modules =
    myapp.domain
forbidden_modules =
    myapp.web
    flask
ignore_imports =
    myapp.domain.legacy -> myapp.web.forms

; a comment
[importlinter:contract:other]
name = Not translated
type = protected
`;

const TOML = `[tool.black]
line-length = 100

[tool.importlinter]
root_package = "kedro"

[[tool.importlinter.contracts]]
name = "Layers"
type = "layers"
containers = "kedro"
layers = [
    "framework",  # top
    "runner | io",
    "config",
]
ignore_imports = ["kedro.config.loader -> kedro.framework.hooks"]

[[tool.importlinter.contracts]]
name = "Pipeline and IO are independent"
type = "independence"
modules = ["kedro.pipeline", "kedro.io"]

[tool.other]
layers = ["not", "ours"]
`;

function file(path: string, textSample = ""): RepoFile {
  return { path, extension: path.slice(path.lastIndexOf(".")), sizeBytes: textSample.length, isSource: true, isTest: false, kind: "code", textSample };
}

describe("import-linter translation", () => {
  it("parses INI contracts with multi-line lists, comments and unknown types", () => {
    const config = parseImportLinterConfig(".importlinter", INI)!;
    expect(config.rootPackages).toEqual(["myapp"]);
    expect(config.contracts.map((contract) => [contract.id, contract.type])).toEqual([["domain-boundary", "forbidden"], ["other", "protected"]]);
    expect(config.contracts[0]!.options.forbidden_modules).toEqual(["myapp.web", "flask"]);
  });

  it("translates forbidden contracts, skips external packages and turns ignore_imports into allow entries", () => {
    const config = parseImportLinterConfig(".importlinter", INI)!;
    const translation = translateImportLinter(config, [file("src/myapp/__init__.py"), file("src/myapp/domain/__init__.py")]);
    expect(translation.boundaries).toEqual([{
      id: "il-domain-boundary",
      from: ["src/myapp/domain.py", "src/myapp/domain/**"],
      deny: ["src/myapp/web.py", "src/myapp/web/**"],
      reason: "import-linter contract \"Domain depends on nothing else\"",
      severity: "error",
      allow: [{
        from: ["src/myapp/domain/legacy.py", "src/myapp/domain/legacy/__init__.py"],
        to: ["src/myapp/web/forms.py", "src/myapp/web/forms/__init__.py"],
        reason: "import-linter ignore_imports in \"Domain depends on nothing else\": myapp.domain.legacy -> myapp.web.forms"
      }]
    }]);
    expect(translation.skipped.join("\n")).toContain("flask is not a package in this repository");
    expect(translation.skipped.join("\n")).toContain("contract type \"protected\" is not translated");
    expect(translation.notes.join(" ")).toContain("direct imports");
  });

  it("translates TOML layers (independent siblings included) and independence contracts", () => {
    const config = parseImportLinterConfig("pyproject.toml", TOML)!;
    expect(config.rootPackages).toEqual(["kedro"]);
    const translation = translateImportLinter(config, [file("kedro/__init__.py")]);
    const rules = Object.fromEntries(translation.boundaries.map((rule) => [rule.from[0], rule.deny]));
    expect(rules["kedro/runner.py"]).toEqual(["kedro/framework.py", "kedro/framework/**", "kedro/io.py", "kedro/io/**"]);
    expect(rules["kedro/config.py"]).toEqual(["kedro/framework.py", "kedro/framework/**", "kedro/runner.py", "kedro/runner/**", "kedro/io.py", "kedro/io/**"]);
    expect(rules["kedro/framework.py"]).toBeUndefined();
    expect(rules["kedro/pipeline.py"]).toEqual(["kedro/io.py", "kedro/io/**"]);
    expect(translation.boundaries.every((rule) => /^il-[a-z0-9._-]+$/.test(rule.id))).toBe(true);
  });

  it("finds the first configuration in import-linter's lookup order", () => {
    expect(findImportLinterConfig([file("pyproject.toml", TOML), file(".importlinter", INI)])?.source).toBe(".importlinter");
    expect(findImportLinterConfig([file("setup.cfg", "[metadata]\nname = x\n"), file("pyproject.toml", TOML)])?.source).toBe("pyproject.toml");
  });

  it("produces a valid policy whose allow entries silence exactly the reviewed import", () => {
    const config = parseImportLinterConfig(".importlinter", INI)!;
    const files = [
      file("myapp/__init__.py"),
      file("myapp/domain/__init__.py"),
      file("myapp/domain/legacy.py", "from myapp.web.forms import Form\n"),
      file("myapp/domain/model.py", "from myapp.web.views import View\n"),
      file("myapp/web/__init__.py"),
      file("myapp/web/forms.py", "class Form: pass\n"),
      file("myapp/web/views.py", "class View: pass\n")
    ];
    const translation = translateImportLinter(config, files);
    const policy = parseArchitecturePolicy({
      path: ".fixmap/policy.json",
      content: JSON.stringify({ architecturePolicyVersion: 1, boundaries: translation.boundaries }),
      fingerprint: "test"
    });
    const repo = { files, changedFiles: [] } as unknown as RepoMap;
    const findings = evaluateArchitecturePolicy(policy, { repo }).findings.filter((finding) => finding.code === "boundary-violation");
    expect(findings.map((finding) => finding.paths)).toEqual([["myapp/domain/model.py", "myapp/web/views.py"]]);
  });
});
