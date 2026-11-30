import { describe, expect, it } from "vitest";
import { buildImportGraph, findImportProximity } from "../src/import-graph.js";
import type { RepoFile } from "../src/types.js";

function codeFile(path: string, textSample: string): RepoFile {
  const extension = path.slice(path.lastIndexOf("."));
  return { path, extension, sizeBytes: textSample.length, isSource: true, isTest: false, kind: "code", textSample };
}

describe("buildImportGraph", () => {
  it("does not resolve a standard-library import to a repository folder of the same name", () => {
    const graph = buildImportGraph([
      codeFile("packages/net_addr/net_addr/ip4_address.py", "import socket\nimport logging\nimport email.message\nfrom net_addr import helpers\n"),
      codeFile("packages/net_addr/net_addr/__init__.py", ""),
      codeFile("packages/net_addr/net_addr/helpers.py", "x = 1\n"),
      codeFile("packages/pytcp/pytcp/socket/__init__.py", ""),
      codeFile("packages/pytcp/pytcp/runtime/email/message.py", ""),
      codeFile("logging/__init__.py", "")
    ]);
    // logging/__init__.py sits at the repository root, so an exact match still counts.
    expect([...(graph.imports.get("packages/net_addr/net_addr/ip4_address.py") ?? [])].sort())
      .toEqual(["logging/__init__.py", "packages/net_addr/net_addr/helpers.py"]);
  });

  it("does not link a third-party import to a module nested inside a repository package", () => {
    const graph = buildImportGraph([
      codeFile("src/cataforge/__init__.py", ""),
      codeFile("src/cataforge/utils/__init__.py", ""),
      codeFile("src/cataforge/utils/docker_util.py", "import docker\nimport net_addr\n"),
      codeFile("src/cataforge/adapter/__init__.py", ""),
      codeFile("src/cataforge/adapter/penpot/__init__.py", ""),
      codeFile("src/cataforge/adapter/penpot/docker.py", "x = 1\n"),
      codeFile("src/cataforge/adapter/penpot/client.py", "from . import docker\n"),
      codeFile("src/cataforge/cli.py", "from cataforge.adapter.penpot import client\n"),
      codeFile("packages/net_addr/net_addr/__init__.py", "")
    ]);
    // penpot/ is used as a package (relative imports, cataforge.adapter.penpot), so its docker.py is
    // not the top-level docker: `import docker` is the third-party library. packages/net_addr is an
    // import root (no __init__.py above it), so `import net_addr` resolves.
    expect([...(graph.imports.get("src/cataforge/utils/docker_util.py") ?? [])])
      .toEqual(["packages/net_addr/net_addr/__init__.py"]);
  });

  it("treats a folder the code never imports through as a source root, even with an __init__.py", () => {
    // xcash: Django apps live under xcash/ (which has an __init__.py) and are imported as top-level
    // packages, with xcash/ put on sys.path at runtime.
    const graph = buildImportGraph([
      codeFile("xcash/__init__.py", ""),
      codeFile("xcash/aml/__init__.py", ""),
      codeFile("xcash/aml/service.py", "from deposits.models import Deposit\nfrom aml.models import Risk\n"),
      codeFile("xcash/aml/models.py", "class Risk: pass\n"),
      codeFile("xcash/deposits/__init__.py", ""),
      codeFile("xcash/deposits/models.py", "class Deposit: pass\n")
    ]);
    expect([...(graph.imports.get("xcash/aml/service.py") ?? [])].sort())
      .toEqual(["xcash/aml/models.py", "xcash/deposits/models.py"]);
  });

  it("follows Python's precedence: a package beats a same-named module, and stubs only stand in", () => {
    const graph = buildImportGraph([
      codeFile("library/fake_data.py", "from snpdb.models import Lab\nfrom snpdb import types\n"),
      codeFile("snpdb/__init__.py", ""),
      codeFile("snpdb/models.py", "class Lab: pass\n"),
      codeFile("snpdb/models/__init__.py", "class Lab: pass\n"),
      codeFile("snpdb/types.pyi", "x: int\n")
    ]);
    expect([...(graph.imports.get("library/fake_data.py") ?? [])].sort())
      .toEqual(["snpdb/models/__init__.py", "snpdb/types.pyi"]);
  });

  it("resolves a Python absolute import to the package copy beside the importer", () => {
    const graph = buildImportGraph([
      codeFile("skills/docx/scripts/comment.py", "from office.helpers import rezip\n"),
      codeFile("skills/docx/scripts/office/__init__.py", ""),
      codeFile("skills/docx/scripts/office/helpers/__init__.py", "def rezip(): pass\n"),
      codeFile("skills/pptx/scripts/office/__init__.py", ""),
      codeFile("skills/pptx/scripts/office/helpers/__init__.py", "def rezip(): pass\n"),
      codeFile("skills/xlsx/scripts/office/__init__.py", ""),
      codeFile("skills/xlsx/scripts/office/helpers/__init__.py", "def rezip(): pass\n")
    ]);
    expect([...(graph.imports.get("skills/docx/scripts/comment.py") ?? [])])
      .toEqual(["skills/docx/scripts/office/helpers/__init__.py"]);
  });

  it("reads path aliases from a tsconfig with comments and trailing commas", () => {
    const tsconfig = [
      "{",
      "  // App aliases",
      "  \"compilerOptions\": {",
      "    \"paths\": {",
      "      \"#/*\": [\"./src/*\"],",
      "      \"@/*\": [\"./src/*\"], /* both point at src */",
      "    },",
      "  },",
      "}"
    ].join("\n");
    const graph = buildImportGraph([
      { ...codeFile("apps/web/tsconfig.json", tsconfig), extension: ".json", kind: "config", isSource: false },
      codeFile("apps/web/src/components/ui/aspect-ratio.tsx", "import { cn } from \"#/lib/utils.ts\";\nimport { Button } from \"@/components/ui/button\";\n"),
      codeFile("apps/web/src/lib/utils.ts", "export const cn = 1;\n"),
      codeFile("apps/web/src/components/ui/button.tsx", "export const Button = 1;\n")
    ]);
    expect([...(graph.imports.get("apps/web/src/components/ui/aspect-ratio.tsx") ?? [])].sort())
      .toEqual(["apps/web/src/components/ui/button.tsx", "apps/web/src/lib/utils.ts"]);
  });
  it("ignores commented-out JavaScript imports but keeps imports after URLs, regexes and quotes", () => {
    const graph = buildImportGraph([
      codeFile("test/logout.test.ts", [
        "// import { describe } from \"./baseFixture\"",
        "/* import { legacy } from \"./legacy\"",
        "   require(\"./alsoLegacy\") */",
        "const url = \"https://example.com//path\";",
        "const quote = /[\"']/g;",
        "const ratio = total / count; const other = 4 / 2;",
        "import { real } from \"./real\";",
        "const later = () => import(\"./lazy\");"
      ].join("\n")),
      codeFile("test/baseFixture.ts", "export const describe = 1;\n"),
      codeFile("test/legacy.ts", "export const legacy = 1;\n"),
      codeFile("test/alsoLegacy.ts", "export const x = 1;\n"),
      codeFile("test/real.ts", "export const real = 1;\n"),
      codeFile("test/lazy.ts", "export const lazy = 1;\n")
    ]);
    expect([...(graph.imports.get("test/logout.test.ts") ?? [])].sort()).toEqual(["test/lazy.ts", "test/real.ts"]);
  });

  it("does not connect Python docstring imports to existing repository modules", () => {
    const graph = buildImportGraph([
      codeFile("app/service.py", '"""\nfrom . import decoy\n"""\nfrom . import actual\n'),
      codeFile("app/decoy.py", "def example(): pass\n"),
      codeFile("app/actual.py", "def run(): pass\n")
    ]);
    expect([...(graph.imports.get("app/service.py") ?? [])]).toEqual(["app/actual.py"]);
    expect(graph.importedBy.get("app/decoy.py")).toBeUndefined();
  });

  it("resolves dotted module names, .jsx specifiers of .tsx files, *.css.ts styles and declaration-only modules", () => {
    const graph = buildImportGraph([
      codeFile("src/app.ts", [
        "import { AppModule } from \"./app.module\";",
        "import config from \"../vite.config\";",
        "export * from \"./draw-window.jsx\";",
        "import type { Api } from \"./api\";",
        "import styles from \"./theme.css\";"
      ].join("\n")),
      codeFile("src/app.module.ts", "export class AppModule {}\n"),
      codeFile("vite.config.ts", "export default {};\n"),
      codeFile("src/draw-window.tsx", "export const DrawWindow = () => null;\n"),
      codeFile("src/api.d.ts", "export type Api = {};\n"),
      codeFile("src/theme.css.ts", "export default {};\n")
    ]);
    expect([...(graph.imports.get("src/app.ts") ?? [])].sort())
      .toEqual(["src/api.d.ts", "src/app.module.ts", "src/draw-window.tsx", "src/theme.css.ts", "vite.config.ts"]);
  });

  it("resolves relative imports including compiled .js specifiers and index files", () => {
    const files = [
      codeFile("src/plan.ts", "import { rank } from \"./rank.js\";\nimport helpers from \"./helpers\";\n"),
      codeFile("src/rank.ts", "export const rank = 1;\n"),
      codeFile("src/helpers/index.ts", "export default {};\n")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("src/plan.ts") ?? [])].sort()).toEqual(["src/helpers/index.ts", "src/rank.ts"]);
    expect([...(graph.importedBy.get("src/rank.ts") ?? [])]).toEqual(["src/plan.ts"]);
  });

  it("handles parent-directory specifiers, re-exports, and require calls", () => {
    const files = [
      codeFile("src/http/server.ts", "const auth = require(\"../auth/session\");\nexport { reset } from \"../auth/reset.js\";\n"),
      codeFile("src/auth/session.ts", "export const session = 1;\n"),
      codeFile("src/auth/reset.ts", "export const reset = 1;\n")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("src/http/server.ts") ?? [])].sort()).toEqual(["src/auth/reset.ts", "src/auth/session.ts"]);
  });

  it("ignores bare package specifiers and specifiers escaping the repository root", () => {
    const files = [
      codeFile("src/a.ts", "import fs from \"node:fs\";\nimport lib from \"some-package\";\nimport up from \"../../outside.js\";\n")
    ];

    const graph = buildImportGraph(files);

    expect(graph.imports.get("src/a.ts")).toBeUndefined();
  });

  it("resolves imports through workspace package names", () => {
    const files = [
      codeFile("apps/web/page.ts", 'import { reset } from "@demo/auth";'),
      codeFile("packages/auth/package.json", JSON.stringify({ name: "@demo/auth", source: "src/index.ts" })),
      codeFile("packages/auth/src/index.ts", "export const reset = true;")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("apps/web/page.ts") ?? [])]).toEqual(["packages/auth/src/index.ts"]);
  });

  it("resolves strict-JSON tsconfig path aliases", () => {
    const files = [
      codeFile("apps/web/page.ts", 'import { reset } from "@auth/reset";'),
      codeFile("tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@auth/*": ["packages/auth/src/*"] } } })),
      codeFile("packages/auth/src/reset.ts", "export const reset = true;")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("apps/web/page.ts") ?? [])]).toEqual(["packages/auth/src/reset.ts"]);
  });

  it("resolves an alias whose wildcard captures an empty middle", () => {
    const graph = buildImportGraph([
      codeFile("app.ts", 'import { value } from "foo";'),
      codeFile("tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "*foo": ["src/prefix*"] } } })),
      codeFile("src/prefix.ts", "export const value = true;")
    ]);

    expect([...(graph.imports.get("app.ts") ?? [])]).toEqual(["src/prefix.ts"]);
  });

  it("routes multiline Python imported-module members to their exact files", () => {
    const graph = buildImportGraph([
      codeFile("app/service.py", "from . import (\n    tokens as token_api, # )\n    sessions,\n)\n"),
      codeFile("app/tokens.py", "def decode(): pass\n"),
      codeFile("app/sessions.py", "def start(): pass\n"),
      codeFile("unrelated/tokens.py", "def decoy(): pass\n")
    ]);
    expect([...(graph.imports.get("app/service.py") ?? [])].sort()).toEqual(["app/sessions.py", "app/tokens.py"]);
    expect([...(graph.importedBy.get("app/tokens.py") ?? [])]).toEqual(["app/service.py"]);
    expect(graph.importedBy.get("unrelated/tokens.py")).toBeUndefined();
  });

  it("links `from pkg import submodule` to the submodule, and to pkg/__init__.py only for package names", () => {
    const graph = buildImportGraph([
      codeFile("agent/backends/cloak.py", "from agent.runtime import state, tools\nfrom agent.runtime.result import Error\n"),
      codeFile("agent/backends/other.py", "from agent.runtime import state, VERSION\nfrom agent.runtime import *\n"),
      codeFile("agent/runtime/__init__.py", "VERSION = 1\n"),
      codeFile("agent/runtime/state.py", "x = 1\n"),
      codeFile("agent/runtime/tools.py", "x = 1\n"),
      codeFile("agent/runtime/result.py", "class Error(Exception): pass\n")
    ]);
    expect([...(graph.imports.get("agent/backends/cloak.py") ?? [])].sort())
      .toEqual(["agent/runtime/result.py", "agent/runtime/state.py", "agent/runtime/tools.py"]);
    expect([...(graph.imports.get("agent/backends/other.py") ?? [])].sort())
      .toEqual(["agent/runtime/__init__.py", "agent/runtime/state.py"]);
  });

  it("resolves Python relative, package, and imported-module relationships", () => {
    const files = [
      codeFile("services/auth/app/api/reset.py", [
        "from ..services import tokens",
        "from app.models import User",
        "import app.audit.events"
      ].join("\n")),
      codeFile("services/auth/app/services/tokens.py", "def decode_token(value): return value"),
      codeFile("services/auth/app/models/User.py", "class User: pass"),
      codeFile("services/auth/app/audit/events.py", "def record(): pass")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("services/auth/app/api/reset.py") ?? [])].sort()).toEqual([
      "services/auth/app/audit/events.py",
      "services/auth/app/models/User.py",
      "services/auth/app/services/tokens.py"
    ]);
  });

  it("resolves Java imports, static imports, and package wildcards", () => {
    const files = [
      codeFile("service/src/main/java/com/acme/auth/ResetService.java", [
        "import com.acme.accounts.User;",
        "import static com.acme.security.TokenVerifier.verify;",
        "import com.acme.events.*;"
      ].join("\n")),
      codeFile("accounts/src/main/java/com/acme/accounts/User.java", "class User {}"),
      codeFile("security/src/main/java/com/acme/security/TokenVerifier.java", "class TokenVerifier {}"),
      codeFile("events/src/main/java/com/acme/events/PasswordReset.java", "class PasswordReset {}"),
      codeFile("events/src/main/java/com/acme/events/internal/Hidden.java", "class Hidden {}")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("service/src/main/java/com/acme/auth/ResetService.java") ?? [])].sort()).toEqual([
      "accounts/src/main/java/com/acme/accounts/User.java",
      "events/src/main/java/com/acme/events/PasswordReset.java",
      "security/src/main/java/com/acme/security/TokenVerifier.java"
    ]);
  });

  it("resolves Go imports inside the nearest declared module", () => {
    const files = [
      codeFile("go.mod", "module example.com/acme\n"),
      codeFile("cmd/server/main.go", "package main\nimport \"example.com/acme/auth\""),
      codeFile("auth/token.go", "package auth\ntype Token struct {}"),
      codeFile("auth/session.go", "package auth\nfunc Session() {}"),
      codeFile("auth/token_test.go", "package auth\nfunc TestToken() {}")
    ];
    const graph = buildImportGraph(files);
    expect([...(graph.imports.get("cmd/server/main.go") ?? [])].sort()).toEqual([
      "auth/session.go",
      "auth/token.go"
    ]);
  });

  it("resolves Go cross-module imports only through an explicit workspace and longest module prefix", () => {
    const files = [
      codeFile("go.work", "go 1.24\nuse (\n ./services/api\n ./services/auth\n ./services/authv2\n)\n"),
      codeFile("services/api/go.mod", "module corp.example/api\n"),
      codeFile("services/api/main.go", [
        "package api",
        'import "corp.example/auth/token"',
        'import authv2 "corp.example/auth/v2/token"'
      ].join("\n")),
      codeFile("services/auth/go.mod", "module corp.example/auth\n"),
      codeFile("services/auth/token/token.go", "package token\ntype Token struct{}"),
      codeFile("services/authv2/go.mod", "module corp.example/auth/v2\n"),
      codeFile("services/authv2/token/token.go", "package token\ntype TokenV2 struct{}"),
      codeFile("decoy/go.mod", "module corp.example/auth\n"),
      codeFile("decoy/token/token.go", "package token\ntype Decoy struct{}")
    ];
    const graph = buildImportGraph(files);
    expect([...(graph.imports.get("services/api/main.go") ?? [])].sort()).toEqual([
      "services/auth/token/token.go",
      "services/authv2/token/token.go"
    ]);
  });

  it("does not connect independent Go modules that share a checkout without go.work evidence", () => {
    const graph = buildImportGraph([
      codeFile("api/go.mod", "module corp.example/api\n"),
      codeFile("api/main.go", 'package api\nimport "corp.example/auth"'),
      codeFile("auth/go.mod", "module corp.example/auth\n"),
      codeFile("auth/auth.go", "package auth\nfunc Login() {}")
    ]);
    expect([...(graph.imports.get("api/main.go") ?? [])]).toEqual([]);
  });

  it("resolves Go imports through the importing module's exact local replace directive", () => {
    const graph = buildImportGraph([
      codeFile("services/api/go.mod", [
        "module corp.example/api",
        "replace legacy.example/auth v1.2.0 => ../auth"
      ].join("\n")),
      codeFile("services/api/main.go", 'package api\nimport "legacy.example/auth/token"'),
      codeFile("services/auth/go.mod", "module corp.internal/auth"),
      codeFile("services/auth/token/token.go", "package token\ntype Token struct{}"),
      codeFile("services/other/go.mod", "module corp.example/other"),
      codeFile("services/other/main.go", 'package other\nimport "legacy.example/auth/token"'),
      codeFile("decoy/go.mod", "module legacy.example/auth"),
      codeFile("decoy/token/token.go", "package token\ntype Decoy struct{}")
    ]);

    expect([...(graph.imports.get("services/api/main.go") ?? [])])
      .toEqual(["services/auth/token/token.go"]);
    expect([...(graph.imports.get("services/other/main.go") ?? [])]).toEqual([]);
  });

  it("resolves Rust crate, self-module, and symbol-qualified uses", () => {
    const files = [
      codeFile("Cargo.toml", "[package]\nname = 'acme'"),
      codeFile("src/lib.rs", "pub mod auth;"),
      codeFile("src/auth.rs", "pub struct Token;"),
      codeFile("src/service.rs", "use crate::auth::Token;")
    ];
    const graph = buildImportGraph(files);
    expect([...(graph.imports.get("src/lib.rs") ?? [])]).toEqual(["src/auth.rs"]);
    expect([...(graph.imports.get("src/service.rs") ?? [])]).toEqual(["src/auth.rs"]);
  });

  it("resolves renamed Cargo path dependencies, inherited workspace dependencies, and path modules", () => {
    const files = [
      codeFile("Cargo.toml", [
        "[workspace]",
        'members = ["crates/*"]',
        "[workspace.dependencies]",
        'shared = { package = "shared-core", path = "crates/shared" }'
      ].join("\n")),
      codeFile("crates/app/Cargo.toml", [
        "[package]",
        'name = "app"',
        "[dependencies]",
        "shared = { workspace = true }",
        'renamed-util = { package = "util-core", path = "../util" }'
      ].join("\n")),
      codeFile("crates/app/src/main.rs", [
        "use shared::Account;",
        "use renamed_util::auth::Token;",
        '#[path = "generated/custom.rs"]',
        "mod custom;"
      ].join("\n")),
      codeFile("crates/app/src/generated/custom.rs", "pub fn custom() {}"),
      codeFile("crates/shared/Cargo.toml", '[package]\nname = "shared-core"'),
      codeFile("crates/shared/src/lib.rs", "pub struct Account;"),
      codeFile("crates/util/Cargo.toml", '[package]\nname = "util-core"'),
      codeFile("crates/util/src/lib.rs", "pub mod auth;"),
      codeFile("crates/util/src/auth.rs", "pub struct Token;")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("crates/app/src/main.rs") ?? [])].sort()).toEqual([
      "crates/app/src/generated/custom.rs",
      "crates/shared/src/lib.rs",
      "crates/util/src/auth.rs"
    ]);
  });

  it("resolves Ruby relative and load-path requires", () => {
    const files = [
      codeFile("app/services/reset.rb", "require_relative '../tokens'\nrequire 'auth/audit'"),
      codeFile("app/tokens.rb", "class Token; end"),
      codeFile("lib/auth/audit.rb", "module Audit; end")
    ];
    const graph = buildImportGraph(files);
    expect([...(graph.imports.get("app/services/reset.rb") ?? [])].sort()).toEqual([
      "app/tokens.rb",
      "lib/auth/audit.rb"
    ]);
  });

  it("resolves exact Rails autoload constants within the evidenced application only", () => {
    const files = [
      codeFile("Gemfile", 'gem "rails"'),
      codeFile("config/application.rb", "class Application < Rails::Application; end"),
      codeFile("app/models/user.rb", "class User; end"),
      codeFile("app/services/token_issuer.rb", "class TokenIssuer; end"),
      codeFile("app/models/unused.rb", "class Unused; end"),
      codeFile("app/controllers/sessions_controller.rb", [
        "class SessionsController",
        "  # Unused must not create an edge from comments",
        '  LABEL = "Unused"',
        "  QUERY = <<~SQL",
        "    SELECT 'Unused'",
        "  SQL",
        "  def create; TokenIssuer.call(User.new); end",
        "end"
      ].join("\n")),
      codeFile("services/other/Gemfile", 'gem "rails"'),
      codeFile("services/other/config/application.rb", "class Application < Rails::Application; end"),
      codeFile("services/other/app/models/user.rb", "class User; end")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("app/controllers/sessions_controller.rb") ?? [])].sort()).toEqual([
      "app/models/user.rb",
      "app/services/token_issuer.rb"
    ]);
    expect([...(graph.imports.get("app/controllers/sessions_controller.rb") ?? [])])
      .not.toContain("services/other/app/models/user.rb");
  });

  it("does not invent Rails autoload edges from a rails gem without an application class", () => {
    const files = [
      codeFile("Gemfile", 'gem "rails"'),
      codeFile("app/models/user.rb", "class User; end"),
      codeFile("app/controllers/sessions_controller.rb", "class SessionsController; User.new; end")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("app/controllers/sessions_controller.rb") ?? [])]).toEqual([]);
  });

  it("resolves PHP file includes and namespace symbols", () => {
    const files = [
      codeFile("src/Auth/Reset.php", "<?php\nnamespace Acme\\Auth;\nuse Acme\\Accounts\\User;\nrequire_once './Token.php';"),
      codeFile("src/Auth/Token.php", "<?php\nnamespace Acme\\Auth;\nclass Token {}"),
      codeFile("src/Accounts/User.php", "<?php\nnamespace Acme\\Accounts;\nclass User {}")
    ];
    const graph = buildImportGraph(files);
    expect([...(graph.imports.get("src/Auth/Reset.php") ?? [])].sort()).toEqual([
      "src/Accounts/User.php",
      "src/Auth/Token.php"
    ]);
  });

  it("resolves PHP symbols through Composer PSR-4 and classmap evidence", () => {
    const files = [
      codeFile("composer.json", JSON.stringify({
        autoload: {
          "psr-4": { "Acme\\": "src/" },
          classmap: ["legacy/"]
        }
      })),
      codeFile("app/Checkout.php", "<?php\nuse Acme\\Domain\\User;\nuse Legacy\\Token;\nclass Checkout {}"),
      codeFile("src/Domain/User.php", "<?php\nclass User {}"),
      codeFile("legacy/models/Token.php", "<?php\nclass Token {}")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("app/Checkout.php") ?? [])].sort()).toEqual([
      "legacy/models/Token.php",
      "src/Domain/User.php"
    ]);
  });

  it("resolves transitive PHP symbols only through declared Composer path dependencies", () => {
    const files = [
      codeFile("apps/api/composer.json", JSON.stringify({
        name: "acme/api",
        repositories: [{ type: "path", url: "../../packages/*" }],
        require: { "acme/shared": "*" }
      })),
      codeFile("apps/api/src/Checkout.php", "<?php\nuse Shared\\Domain\\User;\nuse Contracts\\Plan;\nclass Checkout {}"),
      codeFile("packages/shared/composer.json", JSON.stringify({
        name: "acme/shared",
        repositories: [{ type: "path", url: "../contracts" }],
        require: { "acme/contracts": "*" },
        autoload: { "psr-4": { "Shared\\": "src/" } }
      })),
      codeFile("packages/shared/src/Domain/User.php", "<?php\nclass User {}"),
      codeFile("packages/contracts/composer.json", JSON.stringify({
        name: "acme/contracts",
        autoload: { "psr-4": { "Contracts\\": "src/" } }
      })),
      codeFile("packages/contracts/src/Plan.php", "<?php\nclass Plan {}"),
      codeFile("decoy/composer.json", JSON.stringify({
        name: "decoy/package",
        autoload: { "psr-4": { "Shared\\": "src/" } }
      })),
      codeFile("decoy/src/Domain/User.php", "<?php\nclass User {}")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("apps/api/src/Checkout.php") ?? [])].sort()).toEqual([
      "packages/contracts/src/Plan.php",
      "packages/shared/src/Domain/User.php"
    ]);
    expect([...(graph.imports.get("apps/api/composer.json") ?? [])])
      .toEqual(["packages/shared/composer.json"]);
    expect([...(graph.imports.get("packages/shared/composer.json") ?? [])])
      .toEqual(["packages/contracts/composer.json"]);
  });

  it("resolves .NET namespace imports without matching labels across namespaces", () => {
    const files = [
      codeFile("Auth/ResetService.cs", "using Acme.Accounts;\nnamespace Acme.Auth;\nclass ResetService {}"),
      codeFile("Accounts/User.cs", "namespace Acme.Accounts;\nclass User {}"),
      codeFile("Accounts/Internal/Audit.cs", "namespace Acme.Accounts.Internal;\nclass Audit {}"),
      codeFile("Other/User.cs", "namespace Other.Accounts;\nclass User {}")
    ];
    const graph = buildImportGraph(files);
    expect([...(graph.imports.get("Auth/ResetService.cs") ?? [])]).toEqual(["Accounts/User.cs"]);
  });

  it("uses explicit .NET project references to scope namespace imports and graph projects", () => {
    const files = [
      codeFile("src/Auth/Auth.csproj", '<ProjectReference Include="..\\Accounts\\Accounts.csproj" />'),
      codeFile("src/Auth/ResetService.cs", "using Acme.Accounts;\nusing Acme.Contracts;\nnamespace Acme.Auth;\nclass ResetService {}"),
      codeFile("src/Accounts/Accounts.csproj", '<ProjectReference Include="..\\Contracts\\Contracts.csproj" />'),
      codeFile("src/Accounts/User.cs", "namespace Acme.Accounts;\nclass User {}"),
      codeFile("src/Contracts/Contracts.csproj", "<Project />"),
      codeFile("src/Contracts/Role.cs", "namespace Acme.Contracts;\nclass Role {}"),
      codeFile("src/Shadow/Shadow.csproj", "<Project />"),
      codeFile("src/Shadow/User.cs", "namespace Acme.Accounts;\nclass User {}")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("src/Auth/ResetService.cs") ?? [])].sort()).toEqual([
      "src/Accounts/User.cs",
      "src/Contracts/Role.cs"
    ]);
    expect([...(graph.imports.get("src/Auth/Auth.csproj") ?? [])]).toEqual(["src/Accounts/Accounts.csproj"]);
    expect([...(graph.imports.get("src/Accounts/Accounts.csproj") ?? [])]).toEqual(["src/Contracts/Contracts.csproj"]);
    expect([...(graph.importedBy.get("src/Accounts/Accounts.csproj") ?? [])]).toEqual(["src/Auth/Auth.csproj"]);
  });

  it("applies project and source global usings only for exact symbols in the reachable .NET project", () => {
    const files = [
      codeFile("src/App/App.csproj", [
        "<Project>",
        '  <ProjectReference Include="..\\Contracts\\Contracts.csproj" />',
        '  <Using Include="Acme.Shared" />',
        "</Project>"
      ].join("\n")),
      codeFile("src/App/GlobalUsings.cs", "global using Acme.Contracts;"),
      codeFile("src/App/Service.cs", "namespace Acme.App; public class Service { Contract contract; Shared shared; }"),
      codeFile("src/Contracts/Contracts.csproj", "<Project />"),
      codeFile("src/Contracts/Contract.cs", "namespace Acme.Contracts; public class Contract {}"),
      codeFile("src/Contracts/Shared.cs", "namespace Acme.Shared; public class Shared {}"),
      codeFile("src/Contracts/Unused.cs", "namespace Acme.Shared; public class Unused {}"),
      codeFile("src/Decoy/Decoy.csproj", "<Project />"),
      codeFile("src/Decoy/Contract.cs", "namespace Acme.Contracts; public class DecoyContract {}")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("src/App/Service.cs") ?? [])].sort()).toEqual([
      "src/Contracts/Contract.cs",
      "src/Contracts/Shared.cs"
    ]);
  });

  it("applies Directory.Build.props usings and gives linked compile items their project's edges", () => {
    const files = [
      codeFile("Directory.Build.props", '<Project><ItemGroup><Using Include="Acme.Contracts" /></ItemGroup></Project>'),
      codeFile("src/App/App.csproj", [
        "<Project>",
        '  <ProjectReference Include="..\\Contracts\\Contracts.csproj" />',
        '  <Compile Include="..\\..\\shared\\Clock.cs" />',
        "</Project>"
      ].join("\n")),
      codeFile("src/App/Service.cs", "namespace Acme.App; public class Service { Contract contract; }"),
      codeFile("shared/Clock.cs", "namespace Acme.Shared; public class Clock { Contract contract; }"),
      codeFile("src/Contracts/Contracts.csproj", "<Project />"),
      codeFile("src/Contracts/Contract.cs", "namespace Acme.Contracts; public class Contract {}")
    ];

    const graph = buildImportGraph(files);

    expect([...(graph.imports.get("src/App/Service.cs") ?? [])]).toEqual(["src/Contracts/Contract.cs"]);
    expect([...(graph.imports.get("shared/Clock.cs") ?? [])]).toEqual(["src/Contracts/Contract.cs"]);
  });

  it("reports when the graph file budget truncates parseable modules", () => {
    const files = Array.from({ length: 5_001 }, (_, index) =>
      codeFile(`src/module-${index}.ts`, `export const module${index} = ${index};`)
    );

    const graph = buildImportGraph(files);

    expect(graph.truncatedFiles).toBe(1);
  });
});

describe("findImportProximity", () => {
  const files = [
    codeFile("src/seed.ts", "import { helper } from \"./helper.js\";\n"),
    codeFile("src/helper.ts", "import { deep } from \"./deep.js\";\nexport const helper = 1;\n"),
    codeFile("src/deep.ts", "export const deep = 1;\n"),
    codeFile("src/consumer.ts", "import { seed } from \"./seed.js\";\n"),
    codeFile("src/unrelated.ts", "export const nothing = 1;\n")
  ];

  it("marks direct imports and importers at distance one and transitive files at distance two", () => {
    const graph = buildImportGraph(files);
    const proximity = findImportProximity(graph, ["src/seed.ts"]);

    expect(proximity.get("src/helper.ts")).toEqual({ distance: 1, seed: "src/seed.ts", direction: "imported-by" });
    expect(proximity.get("src/consumer.ts")).toEqual({ distance: 1, seed: "src/seed.ts", direction: "imports" });
    expect(proximity.get("src/deep.ts")?.distance).toBe(2);
    expect(proximity.has("src/seed.ts")).toBe(false);
    expect(proximity.has("src/unrelated.ts")).toBe(false);
  });

  it("returns nothing without seeds", () => {
    const graph = buildImportGraph(files);

    expect(findImportProximity(graph, []).size).toBe(0);
  });

  it("uses caller-provided seed priority when multiple seeds share a neighbor", () => {
    const graph = buildImportGraph([
      codeFile("src/a.ts", "import { shared } from './shared.js';"),
      codeFile("src/z.ts", "import { shared } from './shared.js';"),
      codeFile("src/shared.ts", "export const shared = 1;")
    ]);

    expect(findImportProximity(graph, ["src/z.ts", "src/a.ts"]).get("src/shared.ts")?.seed).toBe("src/z.ts");
  });

  it("preserves seed priority when two second-hop paths meet", () => {
    const graph = buildImportGraph([
      codeFile("src/a-low.ts", "import { aMid } from './a-mid.js';"),
      codeFile("src/a-mid.ts", "import { shared } from './shared.js';"),
      codeFile("src/z-high.ts", "import { zMid } from './z-mid.js';"),
      codeFile("src/z-mid.ts", "import { shared } from './shared.js';"),
      codeFile("src/shared.ts", "export const shared = 1;")
    ]);

    expect(findImportProximity(graph, ["src/z-high.ts", "src/a-low.ts"]).get("src/shared.ts"))
      .toEqual({ distance: 2, seed: "src/z-high.ts", direction: "imported-by" });
  });

  // `direction` describes the NEIGHBOR's relationship to the seed, which is deliberately the
  // inverse of the map the edge came from: neighbors drawn from `graph.imports` are files the
  // seed imports, so each of them is "imported-by" the seed. Reading the label against the map
  // name makes it look swapped (#409) and it is not — rank.ts renders it as a sentence about
  // the neighbor. Inverting these would reverse every proximity reason in the report.
  it("labels a neighbor by its relationship to the seed, not by the map it came from", () => {
    const graph = buildImportGraph([
      codeFile("src/a.ts", "import { b } from './b.js';"),
      codeFile("src/b.ts", "export const b = 1;"),
      codeFile("src/c.ts", "import { a } from './a.js';")
    ]);

    const proximity = findImportProximity(graph, ["src/a.ts"]);

    // a imports b, so b is imported by a.
    expect(proximity.get("src/b.ts")).toEqual({ distance: 1, seed: "src/a.ts", direction: "imported-by" });
    // c imports a, so c imports the seed.
    expect(proximity.get("src/c.ts")).toEqual({ distance: 1, seed: "src/a.ts", direction: "imports" });
  });

  it("includes single-file-component and NodeNext extensions in the graph", () => {
    const graph = buildImportGraph([
      codeFile("src/App.vue", "<script setup lang='ts'>import { reset } from './reset.mjs';</script>"),
      codeFile("src/reset.mts", "export const reset = 1;")
    ]);

    expect([...(graph.imports.get("src/App.vue") ?? [])]).toEqual(["src/reset.mts"]);
  });
});
