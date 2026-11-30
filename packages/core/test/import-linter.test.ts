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
      from: ["/src/myapp/domain.py", "/src/myapp/domain/**"],
      deny: ["/src/myapp/web.py", "/src/myapp/web/**"],
      reason: "import-linter contract \"Domain depends on nothing else\"",
      severity: "error",
      allow: [{
        from: ["/src/myapp/domain/legacy.py", "/src/myapp/domain/legacy/__init__.py"],
        to: ["/src/myapp/web/forms.py", "/src/myapp/web/forms/__init__.py"],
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
    expect(rules["/kedro/runner.py"]).toEqual(["/kedro/framework.py", "/kedro/framework/**", "/kedro/io.py", "/kedro/io/**"]);
    expect(rules["/kedro/config.py"]).toEqual(["/kedro/framework.py", "/kedro/framework/**", "/kedro/runner.py", "/kedro/runner/**", "/kedro/io.py", "/kedro/io/**"]);
    expect(rules["/kedro/framework.py"]).toBeUndefined();
    expect(rules["/kedro/pipeline.py"]).toEqual(["/kedro/io.py", "/kedro/io/**"]);
    expect(translation.boundaries.every((rule) => /^il-[a-z0-9._-]+$/.test(rule.id))).toBe(true);
  });

  it("translates wildcard ignore_imports and skips a forbidden module that contains the source", () => {
    const config = parseImportLinterConfig(".importlinter", [
      "[importlinter]", "root_packages =", "    library", "    snpdb", "    plugin", "",
      "[importlinter:contract:base]", "name = library is a base layer", "type = forbidden",
      "source_modules =", "    library", "forbidden_modules =", "    snpdb",
      "ignore_imports =", "    library.**.tests.** -> **", "    library.vg.** -> **", "",
      "[importlinter:contract:plugins]", "name = Plugins use the public API", "type = forbidden",
      // As in InvenTree: forbidding the package plugin leaves plugin.mixins allowed for
      // plugin.builtin; listed submodules such as plugin.registry stay forbidden.
      "source_modules =", "    plugin.builtin", "forbidden_modules =", "    plugin", "    plugin.registry", ""
    ].join("\n"))!;
    const files = [
      file("library/__init__.py"), file("snpdb/__init__.py"), file("plugin/__init__.py"),
      file("library/utils/tests/test_db.py", "from snpdb.models import Model\n"),
      file("library/vg/cli.py", "from snpdb.models import Model\n"),
      file("library/core.py", "from snpdb.models import Model\n"),
      file("snpdb/models.py", "class Model: pass\n"),
      file("plugin/builtin/__init__.py"),
      file("plugin/builtin/a.py", "from plugin.builtin import b\nfrom plugin.registry import r\nfrom plugin.mixins import M\nimport plugin\n"),
      file("plugin/builtin/b.py", "x = 1\n"),
      file("plugin/registry.py", "r = 1\n"),
      file("plugin/mixins.py", "class M: pass\n")
    ];
    const translation = translateImportLinter(config, files);
    const policy = parseArchitecturePolicy({
      path: ".fixmap/policy.json",
      content: JSON.stringify({ architecturePolicyVersion: 1, boundaries: translation.boundaries }),
      fingerprint: "test"
    });
    const repo = { files, changedFiles: [] } as unknown as RepoMap;
    const violations = evaluateArchitecturePolicy(policy, { repo }).findings
      .filter((finding) => finding.code === "boundary-violation").map((finding) => finding.paths);
    expect(violations).toEqual([
      ["library/core.py", "snpdb/models.py"],
      ["plugin/builtin/a.py", "plugin/registry.py"]
    ]);
  });

  it("honours exclude_type_checking_imports: imports under if TYPE_CHECKING: do not count", () => {
    const config = parseImportLinterConfig(".importlinter", [
      "[importlinter]", "root_package = app", "exclude_type_checking_imports = True", "",
      "[importlinter:contract:low]", "name = models stay below views", "type = forbidden",
      "source_modules =", "    app.models", "forbidden_modules =", "    app.views", ""
    ].join("\n"))!;
    expect(config.excludeTypeCheckingImports).toBe(true);
    const files = [
      file("app/__init__.py"), file("app/models/__init__.py"), file("app/views/__init__.py"),
      file("app/models/typed.py", "from typing import TYPE_CHECKING\n\nif TYPE_CHECKING:\n    from app.views.page import Page\n\nx = 1\n"),
      file("app/models/both.py", "import typing\nif typing.TYPE_CHECKING:\n    from app.views.page import Page\nfrom app.views.page import Page\n"),
      file("app/models/runtime.py", "def f():\n    from app.views.page import Page\n"),
      file("app/views/page.py", "class Page: pass\n")
    ];
    const translation = translateImportLinter(config, files);
    expect(translation.boundaries.every((rule) => rule.ignoreTypeOnlyImports === true)).toBe(true);
    const policy = parseArchitecturePolicy({
      path: ".fixmap/policy.json",
      content: JSON.stringify({ architecturePolicyVersion: 1, boundaries: translation.boundaries }),
      fingerprint: "test"
    });
    const repo = { files, changedFiles: [] } as unknown as RepoMap;
    const violations = evaluateArchitecturePolicy(policy, { repo }).findings
      .filter((finding) => finding.code === "boundary-violation").map((finding) => finding.paths[0]);
    expect(violations).toEqual(["app/models/both.py", "app/models/runtime.py"]);
  });

  it("anchors patterns at the root so a root package named tools does not match core/detections/tools.py", () => {
    const config = parseImportLinterConfig(".importlinter", [
      "[importlinter]", "root_packages =", "    core", "    tools", "",
      "[importlinter:contract:lib]", "name = core does not import tools", "type = forbidden",
      "source_modules =", "    core", "forbidden_modules =", "    tools", ""
    ].join("\n"))!;
    const files = [
      file("core/__init__.py"), file("core/detections/__init__.py"), file("tools/__init__.py"),
      file("core/agents.py", "from core.detections.tools import run\nfrom tools.cli import main\n"),
      file("core/detections/tools.py", "def run(): pass\n"),
      file("tools/cli.py", "def main(): pass\n")
    ];
    const translation = translateImportLinter(config, files);
    const policy = parseArchitecturePolicy({
      path: ".fixmap/policy.json",
      content: JSON.stringify({ architecturePolicyVersion: 1, boundaries: translation.boundaries }),
      fingerprint: "test"
    });
    const violations = evaluateArchitecturePolicy(policy, { repo: { files, changedFiles: [] } as unknown as RepoMap }).findings
      .filter((finding) => finding.code === "boundary-violation").map((finding) => finding.paths);
    expect(violations).toEqual([["core/agents.py", "tools/cli.py"]]);
  });

  it("expands wildcard source and forbidden modules so a module never forbids itself", () => {
    const config = parseImportLinterConfig(".importlinter", [
      "[importlinter]", "root_packages =", "    evo", "    scripts", "",
      // evo-agents: the wildcard source evo.hub.* includes evo.hub.server itself.
      "[importlinter:contract:hub]", "name = only the server imports the server", "type = forbidden",
      "source_modules =", "    evo.hub.*", "forbidden_modules =", "    evo.hub.server", "",
      // ai-agents: the wildcard forbidden scripts.* includes every source.
      "[importlinter:contract:libs]", "name = libs are self-contained", "type = forbidden",
      "source_modules =", "    scripts.common", "    scripts.core", "forbidden_modules =", "    scripts.*", ""
    ].join("\n"))!;
    const files = [
      file("evo/__init__.py"), file("evo/hub/__init__.py"), file("evo/hub/server/__init__.py", "from evo.hub.server import api\n"),
      file("evo/hub/server/api.py", "from evo.hub.server.db import x\n"), file("evo/hub/server/db.py", "x = 1\n"),
      file("evo/hub/cli.py", "from evo.hub.server.api import y\n"),
      file("scripts/__init__.py"), file("scripts/common/__init__.py", "from scripts.common import util\n"),
      file("scripts/common/util.py", "from scripts.core import c\n"), file("scripts/core/__init__.py", "c = 1\n"),
      file("scripts/other.py", "o = 1\n")
    ];
    const translation = translateImportLinter(config, files);
    const policy = parseArchitecturePolicy({
      path: ".fixmap/policy.json",
      content: JSON.stringify({ architecturePolicyVersion: 1, boundaries: translation.boundaries }),
      fingerprint: "test"
    });
    const violations = evaluateArchitecturePolicy(policy, { repo: { files, changedFiles: [] } as unknown as RepoMap }).findings
      .filter((finding) => finding.code === "boundary-violation").map((finding) => finding.paths);
    expect(violations).toEqual([
      ["evo/hub/cli.py", "evo/hub/server/api.py"],
      ["scripts/common/util.py", "scripts/core/__init__.py"]
    ]);
  });

  it("honours exceptions that start with a wildcard (**.tests -> **)", () => {
    const config = parseImportLinterConfig("pyproject.toml", [
      "[tool.importlinter]", "root_packages = [\"aml\", \"deposits\"]", "",
      "[[tool.importlinter.contracts]]", "name = \"apps are independent\"", "type = \"independence\"",
      "modules = [\"aml\", \"deposits\"]", "ignore_imports = [\"**.tests -> **\", \"**.tests.** -> **\"]", ""
    ].join("\n"))!;
    const files = [
      file("xcash/__init__.py"), file("xcash/aml/__init__.py"), file("xcash/deposits/__init__.py"),
      file("xcash/aml/tests.py", "from deposits.models import Deposit\n"),
      file("xcash/aml/tests/test_api.py", "from deposits.models import Deposit\n"),
      file("xcash/aml/service.py", "from deposits.models import Deposit\n"),
      file("xcash/deposits/models.py", "class Deposit: pass\n")
    ];
    const translation = translateImportLinter(config, files);
    const policy = parseArchitecturePolicy({
      path: ".fixmap/policy.json",
      content: JSON.stringify({ architecturePolicyVersion: 1, boundaries: translation.boundaries }),
      fingerprint: "test"
    });
    const violations = evaluateArchitecturePolicy(policy, { repo: { files, changedFiles: [] } as unknown as RepoMap }).findings
      .filter((finding) => finding.code === "boundary-violation").map((finding) => finding.paths);
    expect(violations).toEqual([["xcash/aml/service.py", "xcash/deposits/models.py"]]);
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
