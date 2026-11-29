import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { parseHistoryLog, scanRepo, summarizeSkippedScope } from "../src/repo-scan.js";
import { createLanguageRegistry } from "../src/language-registry.js";

const exec = promisify(execFile);
const HEAVY_GIT_TEST_TIMEOUT = process.platform === "win32" ? 60_000 : 30_000;

it('isolates custom source sampling from default and versioned scan caches', { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'fixmap-custom-scan-'));
  const cache = await mkdtemp(join(tmpdir(), 'fixmap-custom-cache-'));
  const previous = process.env.FIXMAP_CACHE_DIR;
  process.env.FIXMAP_CACHE_DIR = cache;
  const registry = (version: string) => createLanguageRegistry([{
    id: 'custom:example', contractVersion: 1, version, extensions: ['.example'],
    extractImports: () => [], extractDefinitions: () => [], isTestPath: () => false, resolveImport: () => []
  }]);
  try {
    await writeFile(join(root, 'a.example'), 'actual custom source');
    // Exercise the filesystem fallback before creating a Git checkout.
    const walked = await scanRepo({ repoRoot: root, languageRegistry: registry('1') });
    expect(walked.files[0]).toMatchObject({ isSource: true, kind: 'code', textSample: 'actual custom source' });
    await exec('git', ['init'], { cwd: root });
    await exec('git', ['add', '.'], { cwd: root });
    await exec('git', ['-c', 'user.name=FixMap Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture'], { cwd: root });
    const defaults = await scanRepo({ repoRoot: root, useCache: true });
    expect(defaults.files[0]).toMatchObject({ isSource: false, textSample: '' });
    const custom = await scanRepo({ repoRoot: root, useCache: true, languageRegistry: registry('1') });
    expect(custom.files[0]).toMatchObject({ isSource: true, kind: 'code', textSample: 'actual custom source' });
    const warm = await scanRepo({ repoRoot: root, useCache: true, languageRegistry: registry('1') });
    expect(warm.files).toEqual(custom.files);
    expect(warm.diagnostics.some((entry) => entry.code === 'cache-hit')).toBe(true);
    const upgraded = await scanRepo({ repoRoot: root, useCache: true, languageRegistry: registry('2') });
    expect(upgraded.files).toEqual(custom.files);
    expect(upgraded.diagnostics.some((entry) => entry.code === 'cache-hit' || entry.code === 'incremental-index-hit')).toBe(false);
    expect((await scanRepo({ repoRoot: root, useCache: true })).files).toEqual(defaults.files);
  } finally {
    if (previous === undefined) delete process.env.FIXMAP_CACHE_DIR;
    else process.env.FIXMAP_CACHE_DIR = previous;
    await rm(root, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  }
});

async function exactScanCachePath(cacheRoot: string): Promise<string> {
  const name = (await readdir(cacheRoot)).find((entry) =>
    /^[a-f0-9]{24}-[a-f0-9]{24}\.json$/.test(entry)
  );
  if (!name) throw new Error(`No exact-state scan cache found in ${cacheRoot}`);
  return join(cacheRoot, name);
}

describe("summarizeSkippedScope", () => {
  it("names the busiest unread directories so a truncated scan is inspectable", () => {
    const skipped = [
      ...Array.from({ length: 40 }, (_, index) => `services/api/mod${index}.ts`),
      ...Array.from({ length: 12 }, (_, index) => `web/app/page${index}.tsx`),
      ...Array.from({ length: 3 }, (_, index) => `tooling/script${index}.mjs`)
    ];

    expect(summarizeSkippedScope(skipped)).toBe("services/ (40), web/ (12), tooling/ (3)");
  });

  it("reports root-level files separately and keeps only the busiest three scopes", () => {
    const skipped = [
      "README.md",
      ...Array.from({ length: 5 }, (_, index) => `a/one${index}.ts`),
      ...Array.from({ length: 4 }, (_, index) => `b/two${index}.ts`),
      ...Array.from({ length: 3 }, (_, index) => `c/three${index}.ts`),
      ...Array.from({ length: 2 }, (_, index) => `d/four${index}.ts`)
    ];

    const summary = summarizeSkippedScope(skipped);

    expect(summary).toBe("a/ (5), b/ (4), c/ (3)");
    expect(summary).not.toContain("d/");
  });

  it("describes an unread root-level file without inventing a directory", () => {
    expect(summarizeSkippedScope(["CHANGELOG.md"])).toBe("the repository root (1)");
  });
});

describe("scanRepo", () => {
  it("gets tracked paths from the existing index read without a second enumeration", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-tracked-enumeration-"));
    const traceRoot = await mkdtemp(join(tmpdir(), "fixmap-git-trace-"));
    const tracePath = join(traceRoot, "git.log");
    const previousTrace = process.env.GIT_TRACE;
    try {
      await exec("git", ["init", "--quiet"], { cwd: root });
      for (const path of ["index.ts", "deleted.ts", "report.json"]) {
        await writeFile(join(root, path), "export const value = 1;\n");
      }
      await exec("git", ["add", "."], { cwd: root });
      await rm(join(root, "deleted.ts"));
      await writeFile(join(root, "untracked.ts"), "export const untracked = true;\n");
      process.env.GIT_TRACE = tracePath.replaceAll("\\", "/");
      const repo = await scanRepo({ repoRoot: root, useCache: false, internalExclude: [join(root, "report.json")] });
      expect(repo.trackedFiles).toEqual(["deleted.ts", "index.ts"]);
      expect(repo.files.map((file) => file.path)).toEqual(["index.ts", "untracked.ts"]);
      const trace = await readFile(tracePath, "utf8");
      expect(trace).toContain("ls-files --stage -z");
      expect(trace).not.toContain("ls-files --cached -z");
    } finally {
      if (previousTrace === undefined) delete process.env.GIT_TRACE;
      else process.env.GIT_TRACE = previousTrace;
      await rm(root, { recursive: true, force: true });
      await rm(traceRoot, { recursive: true, force: true });
    }
  });

  it("records an absolute repository root so absolute explain paths can be contained safely", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-root-"));
    const repo = await scanRepo({ repoRoot: root });

    expect(repo.root).toBe(resolve(root));
  });
  it("discovers source files, test files, and package scripts", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-scan-"));
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "test"), { recursive: true });
    await writeFile(join(root, "package.json"), JSON.stringify({
      scripts: {
        test: "vitest run",
        typecheck: "tsc --noEmit"
      }
    }));
    await writeFile(join(root, "src", "login.ts"), "export const login = () => true;\n");
    await writeFile(join(root, "test", "login.test.ts"), "import '../src/login';\n");

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.map((file) => file.path).sort()).toEqual([
      "package.json",
      "src/login.ts",
      "test/login.test.ts"
    ]);
    expect(repo.files.find((file) => file.path === "test/login.test.ts")?.isTest).toBe(true);
    expect(repo.files.find((file) => file.path === "src/login.ts")?.kind).toBe("code");
    expect(repo.files.find((file) => file.path === "src/login.ts")?.textSample).toContain("login");
    expect(repo.packageScripts).toEqual([
      { name: "test", command: "vitest run", packageDir: "" },
      { name: "typecheck", command: "tsc --noEmit", packageDir: "" }
    ]);
  });

  it("samples and classifies conventional extensionless documents and build files", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-conventional-text-"));
    await writeFile(join(root, "README"), "Hello from the project documentation\n");
    await writeFile(join(root, "Dockerfile"), "FROM node:24\n");

    const repo = await scanRepo({ repoRoot: root });
    const readme = repo.files.find((file) => file.path === "README");
    const dockerfile = repo.files.find((file) => file.path === "Dockerfile");

    expect(readme).toMatchObject({ isSource: true, kind: "documentation" });
    expect(readme?.textSample).toContain("project documentation");
    expect(dockerfile).toMatchObject({ isSource: true, kind: "config" });
    expect(dockerfile?.textSample).toContain("FROM node:24");
  });

  it("samples Python and Java runner configuration used for exact test routing", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-runner-config-"));
    await writeFile(join(root, "pyproject.toml"), "[tool.pytest.ini_options]\naddopts = '-q'\n");
    await writeFile(join(root, "gradlew"), "#!/bin/sh\n");

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.find((file) => file.path === "pyproject.toml")).toMatchObject({
      isSource: true,
      kind: "config",
      textSample: "[tool.pytest.ini_options]\naddopts = '-q'\n"
    });
    expect(repo.files.find((file) => file.path === "gradlew")).toMatchObject({
      isSource: true,
      kind: "config"
    });
  });

  it("samples Cargo, Go, and .NET project/workspace manifests used by resolution", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-language-manifests-"));
    await writeFile(join(root, "Cargo.toml"), '[package]\nname = "app"\n');
    await writeFile(join(root, "go.mod"), "module corp.example/app\n");
    await writeFile(join(root, "go.work"), "go 1.24\nuse ./services/api\n");
    await writeFile(join(root, "App.sln"), 'Project("{TYPE}") = "App", "App.csproj", "{APP}"\n');

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.find((file) => file.path === "Cargo.toml")).toMatchObject({
      isSource: true,
      kind: "config",
      textSample: '[package]\nname = "app"\n'
    });
    expect(repo.files.find((file) => file.path === "go.mod")?.textSample).toBe("module corp.example/app\n");
    expect(repo.files.find((file) => file.path === "go.work")?.textSample).toBe("go 1.24\nuse ./services/api\n");
    expect(repo.files.find((file) => file.path === "App.sln")).toMatchObject({
      isSource: true,
      kind: "config",
      textSample: 'Project("{TYPE}") = "App", "App.csproj", "{APP}"\n'
    });
  });

  it("classifies Pest bootstrap files as test configuration, not executable tests", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-pest-config-"));
    await mkdir(join(root, "tests"), { recursive: true });
    await writeFile(join(root, "tests", "Pest.php"), "<?php\npest()->extend(TestCase::class);\n");

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.find((file) => file.path === "tests/Pest.php")).toMatchObject({
      isSource: true,
      isTest: true,
      kind: "config",
      textSample: "<?php\npest()->extend(TestCase::class);\n"
    });
  });

  it("recognizes Go, Python, Ruby, Java, C#, PHP, and TypeScript test naming conventions", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-test-patterns-"));
    await mkdir(join(root, "spec"), { recursive: true });
    for (const path of [
      "handler_test.go", "test_reset.py", "reset_test.py", "types.test-d.ts",
      "account_spec.rb", "spec/session.rb", "AccountTest.java", "AccountTests.cs", "AccountTest.php"
    ]) {
      await writeFile(join(root, path), "test reset handler\n");
    }

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.filter((file) => file.isTest).map((file) => file.path).sort()).toEqual([
      "handler_test.go",
      "AccountTest.java",
      "AccountTest.php",
      "AccountTests.cs",
      "account_spec.rb",
      "reset_test.py",
      "spec/session.rb",
      "test_reset.py",
      "types.test-d.ts"
    ].sort());
  });

  it("normalizes uppercase extensions before source classification", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-uppercase-extension-"));
    await writeFile(join(root, "B.TS"), "export const uppercaseSource = true;\n");
    await writeFile(join(root, "README.MD"), "Uppercase documentation\n");

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.find((file) => file.path === "B.TS")).toMatchObject({ extension: ".ts", isSource: true, kind: "code" });
    expect(repo.files.find((file) => file.path === "README.MD")).toMatchObject({ extension: ".md", isSource: true, kind: "documentation" });
  });

  it("discovers workspace scripts and the package manager", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-workspace-"));
    await mkdir(join(root, "apps", "api"), { recursive: true });
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    await writeFile(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    await writeFile(join(root, "apps", "api", "package.json"), JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }));

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.packageManager).toBe("pnpm");
    expect(repo.packageScripts).toContainEqual({ name: "typecheck", command: "tsc --noEmit", packageDir: "apps/api" });
  });

  it("detects a pnpm workspace before a lockfile exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-pnpm-workspace-"));
    await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    await writeFile(join(root, "index.ts"), "export const value = 1;\n");
    const repo = await scanRepo({ repoRoot: root });
    expect(repo.packageManager).toBe("pnpm");
  });

  it("reports a missing repository root as an error instead of an empty success", async () => {
    const missingRoot = join(tmpdir(), "fixmap-missing-root-does-not-exist");

    const repo = await scanRepo({ repoRoot: missingRoot });

    expect(repo.files).toEqual([]);
    expect(repo.diagnostics[0]?.code).toBe("repo-root-missing");
    expect(repo.diagnostics[0]?.severity).toBe("error");
    expect(repo.diagnostics[0]?.message).toContain(missingRoot);
  });

  it("respects .gitignore in git repositories", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-gitignore-"));
    await mkdir(join(root, ".vercel", "output"), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, ".gitignore"), ".vercel\n");
    await writeFile(join(root, ".vercel", "output", "builds.json"), '{ "target": "production" }');
    await writeFile(join(root, "vercel.json"), '{ "functions": {} }');
    await writeFile(join(root, "src", "index.js"), "export const app = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });

    const paths = repo.files.map((file) => file.path);
    expect(paths).toContain("vercel.json");
    expect(paths).toContain("src/index.js");
    expect(paths).not.toContain(".vercel/output/builds.json");
  });

  it("reports an unresolved diff instead of silently returning no changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-invalid-diff-"));
    await writeFile(join(root, "package.json"), "{}");

    const repo = await scanRepo({ repoRoot: root, diffSpec: "missing...HEAD" });

    expect(repo.changedFiles).toEqual([]);
    expect(repo.diagnostics[0]?.code).toBe("diff-unavailable");
  });

  it("keeps untracked files out of an explicit single-ref diff", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-untracked-"));
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "api"), { recursive: true });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => true;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => false;\n");
    await writeFile(join(root, "api", "index.ts"), "export default function handler() {}\n");

    const repo = await scanRepo({ repoRoot: root, diffSpec: "HEAD" });

    expect(repo.changedFiles).toContain("src/login.ts");
    expect(repo.changedFiles).not.toContain("api/index.ts");
  });

  it("maps tracked edits in working-tree mode and leaves untracked files out", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-worktree-"));
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, ".claude"), { recursive: true });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => true;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => false;\n");
    // Agent metadata: exactly what --diff HEAD swept in and what nobody is editing.
    await writeFile(join(root, ".claude", "notes.ts"), "export const scratch = 1;\n");

    const repo = await scanRepo({ repoRoot: root, workingTree: true });

    expect(repo.changedFiles).toEqual(["src/login.ts"]);
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "working-tree-diff");
    expect(diagnostic?.message).toContain("1 changed path");
    expect(diagnostic?.paths).toEqual(["src/login.ts"]);
  });

  it("keeps non-ASCII changed paths intact in working-tree and diff modes (#725)", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-unicode-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "日-greet.js"), "export const greet = 1;\n");
    await writeFile(join(root, "src", "ascii.js"), "export const a = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["config", "core.quotepath", "true"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "src", "日-greet.js"), "export const greet = 2;\n");
    await writeFile(join(root, "src", "ascii.js"), "export const a = 2;\n");

    const working = await scanRepo({ repoRoot: root, workingTree: true });
    expect(working.changedFiles).toEqual(["src/ascii.js", "src/日-greet.js"]);
    await exec("git", ["commit", "-am", "edit"], { cwd: root });
    const diff = await scanRepo({ repoRoot: root, diffSpec: "HEAD~1..HEAD" });
    expect(diff.changedFiles).toEqual(["src/ascii.js", "src/日-greet.js"]);
  });

  it("adds untracked files to working-tree mode only when asked", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-worktree-untracked-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => true;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "src", "signup.ts"), "export const signup = () => true;\n");

    const repo = await scanRepo({ repoRoot: root, workingTree: true, includeUntracked: true });

    expect(repo.changedFiles).toContain("src/signup.ts");
  });

  it("discovers changed files from a git diff spec", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-diff-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => true;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await exec("git", ["checkout", "-b", "change-login"], { cwd: root });
    await writeFile(join(root, "src", "login.ts"), "export const login = () => false;\n");
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "change login"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root, diffSpec: "main...HEAD" });

    expect(repo.changedFiles).toEqual(["src/login.ts"]);
    expect(repo.diffText).toContain("login = () => false");
  });

  it("samples complete added lines from every file when a diff exceeds the signal budget", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-large-diff-"));
    await mkdir(join(root, "src"), { recursive: true });
    for (const name of ["alpha.ts", "middle.ts", "omega.ts"]) {
      await writeFile(join(root, "src", name), "export const original = true;\n");
    }
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });

    for (const name of ["alpha.ts", "middle.ts", "omega.ts"]) {
      const marker = name.replace(".ts", "Signal");
      const body = [`export const ${marker} = true;`, ...Array.from({ length: 5_000 }, (_, index) => `export const ${marker}${index} = ${index};`)].join("\n");
      await writeFile(join(root, "src", name), `${body}\n`);
    }

    const repo = await scanRepo({ repoRoot: root, diffSpec: "HEAD" });

    expect(repo.diagnostics).toContainEqual(expect.objectContaining({ code: "diff-text-truncated", severity: "warning" }));
    expect(repo.diffText.length).toBeLessThanOrEqual(200_000);
    expect(repo.diffText).toContain("alphaSignal");
    expect(repo.diffText).toContain("middleSignal");
    expect(repo.diffText).toContain("omegaSignal");
    expect(repo.diffText.split("\n").every((line) => line.startsWith("+"))).toBe(true);
  });

  it("uses the scanned subdirectory as the path base for diff results", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-subdirectory-diff-"));
    const packageRoot = join(root, "packages", "core");
    await mkdir(join(packageRoot, "src"), { recursive: true });
    await writeFile(join(root, "package.json"), JSON.stringify({ private: true }));
    await writeFile(join(packageRoot, "package.json"), JSON.stringify({ name: "@example/core" }));
    await writeFile(join(packageRoot, "src", "plan.ts"), "export const plan = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await exec("git", ["checkout", "-b", "change-plan"], { cwd: root });
    await writeFile(join(root, "package.json"), JSON.stringify({ private: true, changed: true }));
    await writeFile(join(packageRoot, "src", "plan.ts"), "export const plan = 2;\n");
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "change plan"], { cwd: root });

    const repo = await scanRepo({ repoRoot: packageRoot, diffSpec: "main...HEAD" });

    expect(repo.files.map((file) => file.path)).toContain("src/plan.ts");
    expect(repo.changedFiles).toEqual(["src/plan.ts"]);
    expect(repo.changedFiles.every((path) => repo.files.some((file) => file.path === path))).toBe(true);
    expect(repo.diffText).toContain("plan = 2");
    expect(repo.diffText).not.toContain("package.json");
  });

  it("scans first-party source that git tracks inside a conventionally generated directory", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-vendored-source-"));
    await mkdir(join(root, "source", "vendor", "supports-color"), { recursive: true });
    await mkdir(join(root, "dist"), { recursive: true });
    await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    await writeFile(join(root, ".gitignore"), "dist/\n");
    await writeFile(join(root, "source", "index.js"), "export const chalk = 1;\n");
    await writeFile(
      join(root, "source", "vendor", "supports-color", "index.js"),
      "export function supportsColor() { return process.platform === 'win32'; }\n"
    );
    await writeFile(join(root, "dist", "bundle.js"), "export const bundled = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });
    const paths = repo.files.map((file) => file.path);

    expect(paths).toContain("source/vendor/supports-color/index.js");
    expect(paths).not.toContain("dist/bundle.js");
  });

  it("still excludes conventionally generated directories outside a git checkout", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-nogit-generated-"));
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "dist"), { recursive: true });
    await mkdir(join(root, "node_modules", "left-pad"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "export const app = 1;\n");
    await writeFile(join(root, "dist", "bundle.js"), "export const bundled = 1;\n");
    await writeFile(join(root, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");

    const repo = await scanRepo({ repoRoot: root });
    const paths = repo.files.map((file) => file.path);

    expect(paths).toContain("src/index.ts");
    expect(paths).not.toContain("dist/bundle.js");
    expect(paths).not.toContain("node_modules/left-pad/index.js");
  });

  it("never scans dependency directories even when git reports them as untracked", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-untracked-modules-"));
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "node_modules", "left-pad"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "export const app = 1;\n");
    await writeFile(join(root, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });
    const paths = repo.files.map((file) => file.path);

    expect(paths).toContain("src/index.ts");
    expect(paths).not.toContain("node_modules/left-pad/index.js");
  });

  // `Set-Content -Encoding utf8` writes a BOM and JSON.parse rejects one, so a valid
  // manifest reported as invalid and every script in it was skipped.
  it.each([
    ["a UTF-8 byte order mark", (json: string) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json, "utf8")])],
    ["UTF-16LE", (json: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")])],
    ["UTF-16BE", (json: string) => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(json, "utf16le").swap16()])]
  ])("reads package scripts from a manifest saved with %s", async (_label, encode) => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-manifest-encoding-"));
    await writeFile(join(root, "package.json"), encode(JSON.stringify({ name: "app", scripts: { test: "vitest run" } })));

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.packageScripts).toContainEqual(
      expect.objectContaining({ name: "test", command: "vitest run", packageDir: "" })
    );
    expect(repo.diagnostics.map((entry) => entry.code)).not.toContain("package-json-invalid");
  });

  it("rules encoding out of the diagnostic when the JSON itself is broken", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-manifest-broken-"));
    const broken = '{"name":"x","scripts":{"test":"vitest",}}';
    await writeFile(join(root, "package.json"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(broken, "utf16le")]));

    const repo = await scanRepo({ repoRoot: root });
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "package-json-invalid");

    expect(diagnostic?.message).toContain("decoded as UTF-16LE");
    expect(diagnostic?.message).toContain("not the encoding");
  });

  // A NUL byte never appears in real source. Sampling such a file as text produced a garbled
  // sample whose stray identifiers still scored.
  it("does not sample a source-named file containing NUL bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-binary-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(
      join(root, "src", "weird.ts"),
      Buffer.concat([Buffer.from("export const applyDiscount = "), Buffer.from([0x00, 0x01, 0xff]), Buffer.from(" junk")])
    );

    const repo = await scanRepo({ repoRoot: root });
    const weird = repo.files.find((file) => file.path === "src/weird.ts");

    expect(weird?.textSample).toBe("");
    expect(weird?.textSampleComplete).toBe(false);
    expect(weird?.textSampleSkipReason).toBe("not-text");
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "content-not-utf8");
    expect(diagnostic?.message).toContain("not UTF-8 text");
    expect(diagnostic?.message).not.toContain("Files over");
    expect(diagnostic?.paths).toContain("src/weird.ts");
  });

  it("uses one decimal unit and rounds oversized samples up at the boundary", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-size-unit-"));
    await writeFile(join(root, "history.ts"), "x".repeat(64_001));

    const repo = await scanRepo({ repoRoot: root });
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "content-too-large");

    expect(diagnostic?.message).toContain("history.ts (65 kB)");
    expect(diagnostic?.message).toContain("Files over 64 kB");
  });

  it("keeps large source rankable through bounded distributed retrieval windows", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-large-search-sample-"));
    const path = join(root, "routing.py");
    await writeFile(path, `${"# ordinary route\n".repeat(12_000)}\ndef server_sent_event_disconnect():\n    return True\n`);

    const repo = await scanRepo({ repoRoot: root });
    const routing = repo.files.find((file) => file.path === "routing.py");

    expect(routing?.textSampleComplete).toBe(false);
    expect(routing?.textSample.length).toBeGreaterThan(0);
    expect(routing?.textSample).not.toContain("server_sent_event_disconnect");
    expect(routing?.searchTextSample).toContain("server_sent_event_disconnect");
    expect(repo.diagnostics.find((entry) => entry.code === "content-too-large")?.message)
      .toContain("distributed retrieval samples");
  });

  // A sparse checkout lists paths in the index that are not on disk. Dropping them silently
  // let a partial scan read as a complete one, and --explain blamed .gitignore for a path
  // git tracks.
  it("diagnoses tracked paths that are not present on disk", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-sparse-"));
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "present.ts"), "export const present = 1;\n");
    await writeFile(join(root, "src", "absent.ts"), "export const absent = 2;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await rm(join(root, "src", "absent.ts"));

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.map((file) => file.path)).toEqual(["src/present.ts"]);
    expect(repo.trackedFiles).toContain("src/absent.ts");
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "tracked-paths-absent");
    expect(diagnostic?.message).toContain("1 tracked path is not present on disk");
  });

  // A symlink beside its target is two tracked paths and one file. `stat` follows the link,
  // so both used to rank at an identical score and one module filled two rows.
  it("ranks a symlinked file once and names the path it collapsed", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-symlink-"));
    await mkdir(join(root, "real-src"), { recursive: true });
    await writeFile(join(root, "real-src", "reset.ts"), "export const alphaValue = 1;\n");
    try {
      await symlink(join(root, "real-src", "reset.ts"), join(root, "link.ts"), "file");
    } catch {
      // An unprivileged Windows session cannot create symlinks. The Linux CI run covers it.
      return;
    }
    // Keep the alias and real target more than one scanner I/O batch apart. The concurrent
    // preparation stage must still reduce in Git order and replace the early alias with the
    // canonical path deterministically.
    await mkdir(join(root, "middle"), { recursive: true });
    await Promise.all(Array.from({ length: 40 }, (_, index) =>
      writeFile(join(root, "middle", `filler-${String(index).padStart(2, "0")}.ts`), `export const filler${index} = ${index};\n`)
    ));
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "-A"], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.filter((file) => file.path.endsWith("reset.ts")).map((file) => file.path))
      .toEqual(["real-src/reset.ts"]);
    expect(repo.files.map((file) => file.path)).toEqual(
      repo.files.map((file) => file.path).slice().sort((left, right) => left.localeCompare(right))
    );
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "duplicate-real-path");
    expect(diagnostic?.message).toContain("link.ts -> real-src/reset.ts");
  });

  it("collapses files reached through a Windows junction ancestor", { timeout: 30_000 }, async () => {
    if (process.platform !== "win32") return;
    const root = await mkdtemp(join(tmpdir(), "fixmap-junction-"));
    await mkdir(join(root, "real-src"), { recursive: true });
    await writeFile(join(root, "real-src", "reset.ts"), "export const resetPassword = 1;\n");
    await symlink(join(root, "real-src"), join(root, "alias-src"), "junction");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "-A"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.filter((file) => file.path.endsWith("reset.ts"))).toHaveLength(1);
    expect(repo.diagnostics.find((entry) => entry.code === "duplicate-real-path")?.message)
      .toContain("alias-src/reset.ts -> real-src/reset.ts");
  });

  it("never scans a tracked file symlink that resolves outside the repository", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-external-file-link-"));
    const outside = await mkdtemp(join(tmpdir(), "fixmap-external-file-target-"));
    await writeFile(join(outside, "secret.ts"), "export const shouldNeverBeScanned = true;\n");
    try {
      await symlink(join(outside, "secret.ts"), join(root, "external.ts"), "file");
    } catch {
      return;
    }
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "-A"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.map((file) => file.path)).not.toContain("external.ts");
    expect(repo.files.some((file) => file.textSample.includes("shouldNeverBeScanned"))).toBe(false);
    expect(repo.diagnostics.find((entry) => entry.code === "linked-paths-skipped")?.paths)
      .toEqual(["external.ts"]);
  });

  it("never traverses a Windows junction that resolves outside the repository", { timeout: 30_000 }, async () => {
    if (process.platform !== "win32") return;
    const root = await mkdtemp(join(tmpdir(), "fixmap-external-junction-"));
    const outside = await mkdtemp(join(tmpdir(), "fixmap-external-junction-target-"));
    await writeFile(join(outside, "secret.ts"), "export const shouldNeverBeScanned = true;\n");
    await symlink(outside, join(root, "linked-outside"), "junction");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.some((file) => file.textSample.includes("shouldNeverBeScanned"))).toBe(false);
    expect(repo.diagnostics.find((entry) => entry.code === "linked-paths-skipped")?.paths)
      .toContain("linked-outside/secret.ts");
  });

  it("diagnoses linked directories skipped by a non-git filesystem scan", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-linked-directory-"));
    const outside = await mkdtemp(join(tmpdir(), "fixmap-linked-target-"));
    await writeFile(join(outside, "outside.ts"), "export const outside = true;\n");
    try {
      await symlink(outside, join(root, "linked-src"), process.platform === "win32" ? "junction" : "dir");
    } catch {
      // Windows developer mode/permissions can prohibit creating links; CI covers it.
      return;
    }

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.files.map((file) => file.path)).not.toContain("linked-src/outside.ts");
    expect(repo.diagnostics.find((entry) => entry.code === "linked-paths-skipped")).toMatchObject({
      severity: "info",
      paths: ["linked-src"]
    });
  });

  it("turns a truncated UTF-16BE manifest into a diagnostic instead of throwing", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-manifest-odd-be-"));
    await writeFile(join(root, "package.json"), Buffer.from([0xfe, 0xff, 0x00]));

    const repo = await scanRepo({ repoRoot: root });

    expect(repo.packageScripts).toEqual([]);
    expect(repo.diagnostics.find((entry) => entry.code === "package-json-invalid")?.message)
      .toContain("Could not parse package.json");
  });

  it("reports a successfully resolved empty diff", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-empty-diff-"));
    await writeFile(join(root, "index.ts"), "export const value = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root, diffSpec: "HEAD...HEAD", includeHistory: true });

    expect(repo.changedFiles).toEqual([]);
    expect(repo.diagnostics.find((entry) => entry.code === "diff-resolved")?.message)
      .toContain("resolved to zero changed files");
    expect(repo.history?.commits[0]?.author).toBe("Test User");
  });

  it("distinguishes an unborn repository from a non-repository", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-unborn-"));
    await writeFile(join(root, "index.ts"), "export const value = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root, workingTree: true });

    expect(repo.diagnostics.find((entry) => entry.code === "diff-unavailable")?.message)
      .toContain("no commits yet");
  });

  it("reports when Git is unavailable instead of calling the directory a non-repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-no-git-"));
    await writeFile(join(root, "index.ts"), "export const value = 1;\n");
    const previousPath = process.env.PATH;
    process.env.PATH = join(root, "missing-bin");
    try {
      const repo = await scanRepo({ repoRoot: root, diffSpec: "HEAD~1...HEAD" });
      const message = repo.diagnostics.find((entry) => entry.code === "diff-unavailable")?.message;
      expect(message).toContain("Git is not installed or is not available on PATH");
      expect(message).not.toContain("not a git checkout");
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }
  });

  it("does not reuse a shallow-history scan after git fetch --unshallow (#726)", { timeout: 60_000 }, async () => {
    const origin = await mkdtemp(join(tmpdir(), "fixmap-shallow-origin-"));
    const clone = await mkdtemp(join(tmpdir(), "fixmap-shallow-clone-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-shallow-cache-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await exec("git", ["init", "-b", "main"], { cwd: origin });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: origin });
      await exec("git", ["config", "user.name", "Test User"], { cwd: origin });
      for (const value of ["one", "two", "three"]) {
        await writeFile(join(origin, "login.ts"), `export const value = '${value}';\n`);
        await exec("git", ["add", "."], { cwd: origin });
        await exec("git", ["commit", "-m", value], { cwd: origin });
      }
      await exec("git", ["clone", "--quiet", "--depth", "1", `file://${origin.replaceAll("\\", "/")}`, clone]);

      const shallow = await scanRepo({ repoRoot: clone, useCache: true, includeHistory: true });
      expect(shallow.history?.shallow).toBe(true);
      await exec("git", ["fetch", "--quiet", "--unshallow", "origin"], { cwd: clone });

      const full = await scanRepo({ repoRoot: clone, useCache: true, includeHistory: true });
      expect(full.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      expect(full.history?.shallow).toBe(false);
      expect((await scanRepo({ repoRoot: clone, useCache: true, includeHistory: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it("reuses an exact clean or dirty scan but invalidates when tracked contents change", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    const previousTrace = process.env.GIT_TRACE;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 'one';\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      const tracePath = join(cacheRoot, "git-trace.log");
      process.env.GIT_TRACE = tracePath.replaceAll("\\", "/");
      await scanRepo({ repoRoot: root, useCache: true });
      const cleanHit = await scanRepo({ repoRoot: root, useCache: true });
      expect(cleanHit.diagnostics.map((entry) => entry.code)).toContain("cache-hit");
      expect(await readFile(tracePath, "utf8")).not.toContain("rev-parse HEAD");
      expect(cleanHit.diagnostics.find((entry) => entry.code === "cache-hit")?.message)
        .toContain("scanned just now");

      const bypassed = await scanRepo({ repoRoot: root, useCache: false });
      expect(bypassed.diagnostics.find((entry) => entry.code === "cache-bypass")?.message)
        .toContain("fresh scan");

      await writeFile(join(root, "index.ts"), "export const value = 'two';\n");
      const firstDirty = await scanRepo({ repoRoot: root, useCache: true });
      expect(firstDirty.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      expect(firstDirty.files[0]?.textSample).toContain("two");
      expect((await scanRepo({ repoRoot: root, useCache: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");

      await writeFile(join(root, "index.ts"), "export const value = 'three';\n");
      const secondDirty = await scanRepo({ repoRoot: root, useCache: true });
      expect(secondDirty.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      expect(secondDirty.files[0]?.textSample).toContain("three");
    } finally {
      if (previousTrace === undefined) delete process.env.GIT_TRACE;
      else process.env.GIT_TRACE = previousTrace;
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it("reuses unchanged file records while refreshing a same-size untracked edit", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-incremental-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-incremental-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "a.ts"), "export const a = 'one';\n");
      await writeFile(join(root, "b.ts"), "export const b = 'stable';\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await scanRepo({ repoRoot: root, useCache: true });
      await writeFile(join(root, "untracked.ts"), "export const value = 'one';\n");
      const added = await scanRepo({ repoRoot: root, useCache: true });
      expect(added.diagnostics.find((entry) => entry.code === "incremental-index-hit")?.message)
        .toContain("Reused 2 unchanged file records");
      expect(added.files.find((file) => file.path === "untracked.ts")?.textSample).toContain("one");
      const originalFingerprint = added.files.find((file) => file.path === "untracked.ts")?.contentFingerprint;
      expect(originalFingerprint).toMatch(/^worktree:[a-f0-9]{64}$/);
      expect(added.files.find((file) => file.path === "b.ts")?.contentFingerprint).toMatch(/^git:[a-f0-9]{40,64}$/);

      // The replacement has exactly the same byte length. A size/mtime-only index can serve
      // stale text on coarse filesystems; the worktree content fingerprint must not.
      await writeFile(join(root, "untracked.ts"), "export const value = 'two';\n");
      const changed = await scanRepo({ repoRoot: root, useCache: true });
      expect(changed.diagnostics.find((entry) => entry.code === "incremental-index-hit")?.message)
        .toContain("Reused 2 unchanged file records");
      expect(changed.files.find((file) => file.path === "untracked.ts")?.textSample).toContain("two");
      expect(changed.files.find((file) => file.path === "untracked.ts")?.contentFingerprint).not.toBe(originalFingerprint);
      await exec("git", ["mv", "a.ts", "renamed.ts"], { cwd: root });
      await rm(join(root, "untracked.ts"));
      const renamed = await scanRepo({ repoRoot: root, useCache: true });
      const fresh = await scanRepo({ repoRoot: root, useCache: false });
      expect(renamed.files).toEqual(fresh.files);
      expect(renamed.changedFiles).toEqual(fresh.changedFiles);
      expect(renamed.diffText).toBe(fresh.diffText);
      expect(renamed.files.map((file) => file.path)).toEqual(["b.ts", "renamed.ts"]);
      expect(renamed.diagnostics.find((entry) => entry.code === "incremental-index-hit")?.message)
        .toContain("Reused 1 unchanged file record");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not reuse worktree text under a different staged blob identity", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-index-identity-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-index-identity-cache-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    const original = "export const value = 'one';\n";
    const staged = "export const value = 'two';\n";
    try {
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await writeFile(join(root, "index.ts"), original);
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "original"], { cwd: root });
      await writeFile(join(root, "index.ts"), staged);
      await exec("git", ["add", "."], { cwd: root });
      // HEAD and worktree agree, but the index contains different bytes.
      await writeFile(join(root, "index.ts"), original);
      const before = await scanRepo({ repoRoot: root, useCache: true });
      expect(before.files[0]?.textSample).toBe(original);
      await exec("git", ["commit", "-m", "commit staged contents"], { cwd: root });
      await writeFile(join(root, "index.ts"), staged);
      const cached = await scanRepo({ repoRoot: root, useCache: true });
      const fresh = await scanRepo({ repoRoot: root, useCache: false });
      expect(cached.files).toEqual(fresh.files);
      expect(cached.files[0]?.textSample).toBe(staged);
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(["truncated", "legacy-version"])("heals a %s persistent file index before reusing records", { timeout: 30_000 }, async (damage) => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-incremental-corrupt-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-incremental-corrupt-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "a.ts"), "export const a = 1;\n");
      await writeFile(join(root, "b.ts"), "export const b = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await scanRepo({ repoRoot: root, useCache: true });
      const indexName = (await readdir(cacheRoot)).find((entry) => entry.endsWith("-index-v2.json"));
      expect(indexName).toBeDefined();
      if (damage === "truncated") {
        await writeFile(join(cacheRoot, indexName!), "{truncated");
      } else {
        const legacy = JSON.parse(await readFile(join(cacheRoot, indexName!), "utf8")) as {
          version: number; files: Array<{ file: { textSample: string } }>;
        };
        legacy.version = 2;
        for (const entry of legacy.files) entry.file.textSample = "stale legacy contents";
        await writeFile(join(cacheRoot, indexName!), JSON.stringify(legacy));
      }
      await writeFile(join(root, "a.ts"), "export const a = 2;\n");

      const repaired = await scanRepo({ repoRoot: root, useCache: true });
      expect(repaired.files.find((file) => file.path === "a.ts")?.textSample).toContain("2");
      expect(repaired.files.find((file) => file.path === "b.ts")?.textSample).toBe("export const b = 1;\n");
      expect(repaired.diagnostics.map((entry) => entry.code)).not.toContain("incremental-index-hit");
      const repairedIndex = await readFile(join(cacheRoot, indexName!), "utf8");
      expect(() => JSON.parse(repairedIndex)).not.toThrow();
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("never scans a configured cache directory inside the repository", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-inside-repo-"));
    const cacheRoot = join(root, ".fixmap-cache");
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await mkdir(cacheRoot, { recursive: true });
      await writeFile(join(root, "index.ts"), "export const passwordReset = true;\n");
      await writeFile(
        join(cacheRoot, "aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.json"),
        JSON.stringify({ repeated: "password reset password reset password reset" })
      );
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "index.ts"], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      const cached = await scanRepo({ repoRoot: root, useCache: true });
      expect(cached.files.map((file) => file.path)).toEqual(["index.ts"]);
      expect(cached.diagnostics.find((entry) => entry.code === "cache-skip")?.message)
        .toContain("FIXMAP_CACHE_DIR is inside");

      const bypassed = await scanRepo({ repoRoot: root, useCache: false });
      expect(bypassed.files.map((file) => file.path)).toEqual(["index.ts"]);
      expect(bypassed.diagnostics.map((entry) => entry.code)).toContain("cache-bypass");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps exact workflow artifacts out of files, diffs, and cache invalidation", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-internal-artifacts-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-internal-artifact-cache-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      const sourcePath = join(root, "index.ts");
      const issuePath = join(root, "task.md");
      const reportPath = join(root, "plan.json");
      await writeFile(sourcePath, "export const passwordReset = 'one';\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "index.ts"], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });
      await writeFile(issuePath, "password reset password reset\n");
      await writeFile(reportPath, JSON.stringify({ repeated: "password reset password reset" }));

      const internalExclude = process.platform === "win32"
        ? [issuePath, reportPath].map((path) => path.toUpperCase())
        : [issuePath, reportPath];
      const first = await scanRepo({ repoRoot: root, useCache: true, internalExclude });
      expect(first.files.map((file) => file.path)).toEqual(["index.ts"]);
      expect(first.diagnostics.map((entry) => entry.code)).not.toContain("cache-skip");
      expect((await scanRepo({ repoRoot: root, useCache: true, internalExclude })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");

      await writeFile(sourcePath, "export const passwordReset = 'two';\n");
      await writeFile(reportPath, JSON.stringify({ repeated: "changed report contents" }));
      const working = await scanRepo({
        repoRoot: root,
        workingTree: true,
        includeUntracked: true,
        useCache: true,
        internalExclude
      });
      expect(working.files.map((file) => file.path)).toEqual(["index.ts"]);
      expect(working.changedFiles).toEqual(["index.ts"]);
      expect(working.diffText).not.toContain("changed report contents");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not reuse a staged scan after the same edit becomes unstaged", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-stage-state-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-stage-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 'one';\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await writeFile(join(root, "index.ts"), "export const value = 'changed';\n");
      await exec("git", ["add", "index.ts"], { cwd: root });
      await scanRepo({ repoRoot: root, useCache: true });
      expect((await scanRepo({ repoRoot: root, useCache: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");

      await exec("git", ["reset", "HEAD", "--", "index.ts"], { cwd: root });
      const unstaged = await scanRepo({ repoRoot: root, useCache: true });
      expect(unstaged.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      const freshUnstaged = await scanRepo({ repoRoot: root, useCache: false });
      expect(unstaged.files).toEqual(freshUnstaged.files);
      expect(unstaged.diffText).toBe(freshUnstaged.diffText);
      await exec("git", ["add", "index.ts"], { cwd: root });
      await writeFile(join(root, "index.ts"), "export const value = 'working';\n");
      const mixed = await scanRepo({ repoRoot: root, useCache: true, workingTree: true });
      const freshMixed = await scanRepo({ repoRoot: root, useCache: false, workingTree: true });
      expect(mixed.files).toEqual(freshMixed.files);
      expect(mixed.changedFiles).toEqual(freshMixed.changedFiles);
      expect(mixed.changedFiles).toEqual(["index.ts"]);
      expect(mixed.diffText).toBe(freshMixed.diffText);
      expect(mixed.diffText).toContain("working");
      expect(mixed.files[0]?.textSample).toContain("working");
      expect(mixed.files[0]?.contentFingerprint).not.toBe(unstaged.files[0]?.contentFingerprint);
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it("expires scan-cache entries older than seven days", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-expiry-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-expiry-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await scanRepo({ repoRoot: root, useCache: true });
      const cachePath = await exactScanCachePath(cacheRoot);
      const cached = JSON.parse(await readFile(cachePath, "utf8")) as Record<string, unknown>;
      cached.createdAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      await writeFile(cachePath, `${JSON.stringify(cached)}\n`);

      const expired = await scanRepo({ repoRoot: root, useCache: true });
      expect(expired.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      expect((await scanRepo({ repoRoot: root, useCache: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it("prunes abandoned atomic cache writes but preserves recent writers", { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-temp-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-temp-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      const prefix = "aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.json";
      const stale = `${prefix}.123-00000000-0000-4000-8000-000000000001.tmp`;
      const recent = `${prefix}.124-00000000-0000-4000-8000-000000000002.tmp`;
      await writeFile(join(cacheRoot, stale), "partial");
      await writeFile(join(cacheRoot, recent), "partial");
      const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      await utimes(join(cacheRoot, stale), old, old);

      await scanRepo({ repoRoot: root, useCache: true });
      const entries = await readdir(cacheRoot);
      expect(entries).not.toContain(stale);
      expect(entries).toContain(recent);
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("heals a corrupt exact-state cache and never serves partial JSON", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-corrupt-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-corrupt-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await scanRepo({ repoRoot: root, useCache: true });
      const cachePath = await exactScanCachePath(cacheRoot);
      await writeFile(cachePath, "{truncated");

      const repaired = await scanRepo({ repoRoot: root, useCache: true });
      expect(repaired.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      const repairedJson = await readFile(cachePath, "utf8");
      expect(() => JSON.parse(repairedJson)).not.toThrow();
      expect((await scanRepo({ repoRoot: root, useCache: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it("heals a parseable cache whose nested scan data is structurally damaged", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-shape-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-shape-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await scanRepo({ repoRoot: root, useCache: true });
      const cachePath = await exactScanCachePath(cacheRoot);
      const cached = JSON.parse(await readFile(cachePath, "utf8")) as Record<string, unknown>;
      cached.files = [null];
      await writeFile(cachePath, `${JSON.stringify(cached)}\n`);

      const repaired = await scanRepo({ repoRoot: root, useCache: true });
      expect(repaired.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
      expect(repaired.files.map((file) => file.path)).toEqual(["index.ts"]);
      expect((await scanRepo({ repoRoot: root, useCache: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rebuilds typed cache data with unsafe paths, impossible sampling state, or a future timestamp", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-integrity-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-integrity-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await scanRepo({ repoRoot: root, useCache: true });
      const cachePath = await exactScanCachePath(cacheRoot);
      type MutableCachedScan = Record<string, unknown> & {
        createdAt: string;
        files: Array<{ path: string; textSampleComplete: boolean; textSampleSkipReason?: string }>;
        trackedFiles: string[];
      };
      const mutations: Array<(cached: MutableCachedScan) => void> = [
        (cached) => { cached.files[0].path = "../outside.ts"; },
        (cached) => { cached.files[0].path = "..\\outside.ts"; },
        (cached) => { cached.files[0].path = "\\\\server\\share\\outside.ts"; },
        (cached) => { cached.trackedFiles = ["C:/outside.ts"]; },
        (cached) => { cached.trackedFiles = ["C:outside.ts"]; },
        (cached) => {
          cached.packageScripts = [{ name: "test", command: "npm test", packageDir: "../outside" }];
        },
        (cached) => {
          cached.diagnostics = [{ code: "content-unread", message: "Unread", severity: "warning", paths: ["../outside.ts"] }];
        },
        (cached) => {
          cached.files[0].textSampleComplete = true;
          cached.files[0].textSampleSkipReason = "too-large";
        },
        (cached) => { cached.createdAt = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString(); }
      ];

      for (const mutate of mutations) {
        const cached = JSON.parse(await readFile(cachePath, "utf8")) as MutableCachedScan;
        mutate(cached);
        await writeFile(cachePath, `${JSON.stringify(cached)}\n`);

        const repaired = await scanRepo({ repoRoot: root, useCache: true });
        expect(repaired.diagnostics.map((entry) => entry.code)).not.toContain("cache-hit");
        expect(repaired.files.map((file) => file.path)).toEqual(["index.ts"]);
      }
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps the exact-state cache valid across concurrent first scans", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-cache-concurrent-repo-"));
    const cacheRoot = await mkdtemp(join(tmpdir(), "fixmap-cache-concurrent-store-"));
    const previousCache = process.env.FIXMAP_CACHE_DIR;
    process.env.FIXMAP_CACHE_DIR = cacheRoot;
    try {
      await writeFile(join(root, "index.ts"), "export const value = 1;\n");
      await exec("git", ["init", "-b", "main"], { cwd: root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
      await exec("git", ["config", "user.name", "Test User"], { cwd: root });
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "initial"], { cwd: root });

      await Promise.all(Array.from({ length: 4 }, () => scanRepo({ repoRoot: root, useCache: true })));
      const entries = (await readdir(cacheRoot)).filter((entry) => entry.endsWith(".json"));
      expect(entries).toHaveLength(2);
      for (const entry of entries) {
        const concurrentJson = await readFile(join(cacheRoot, entry), "utf8");
        expect(() => JSON.parse(concurrentJson)).not.toThrow();
      }
      expect((await scanRepo({ repoRoot: root, useCache: true })).diagnostics.map((entry) => entry.code))
        .toContain("cache-hit");
    } finally {
      if (previousCache === undefined) delete process.env.FIXMAP_CACHE_DIR;
      else process.env.FIXMAP_CACHE_DIR = previousCache;
      await rm(cacheRoot, { recursive: true, force: true });
    }
  });

  it("names skipped git submodules and leaves their contents to the nested repository", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const child = await mkdtemp(join(tmpdir(), "fixmap-submodule-child-"));
    const root = await mkdtemp(join(tmpdir(), "fixmap-submodule-parent-"));
    await writeFile(join(child, "helper.ts"), "export const helper = 1;\n");
    await exec("git", ["init", "-b", "main"], { cwd: child });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: child });
    await exec("git", ["config", "user.name", "Test User"], { cwd: child });
    await exec("git", ["add", "."], { cwd: child });
    await exec("git", ["commit", "-m", "child"], { cwd: child });
    await exec("git", ["init", "-b", "main"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test User"], { cwd: root });
    await exec("git", ["-c", "protocol.file.allow=always", "submodule", "add", child, "packages/shared"], { cwd: root });
    await exec("git", ["commit", "-am", "submodule"], { cwd: root });

    const repo = await scanRepo({ repoRoot: root });
    const diagnostic = repo.diagnostics.find((entry) => entry.code === "submodules-skipped");

    expect(repo.files.map((file) => file.path)).not.toContain("packages/shared/helper.ts");
    expect(diagnostic?.paths).toEqual(["packages/shared"]);
  });
});

describe("repository impact history", () => {
  it("accepts exact SHA-1 and SHA-256 commit identities", () => {
    const sha1 = "a".repeat(40);
    const sha256 = "b".repeat(64);
    const parsed = parseHistoryLog(
      `\x1e${sha1}\x1f1700000000\x1fAlice\0src/a.ts` +
      `\x1e${sha256}\x1f1700000001\x1fBob\0src/b.ts`,
      new Set(["src/a.ts", "src/b.ts"])
    );

    expect(parsed.commits.map((commit) => commit.hash)).toEqual([sha1, sha256]);
    expect(parsed.inspectedCommits).toBe(2);
  });

  it("scopes history and file identities to a scanned repository subdirectory", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-nested-history-"));
    const app = join(root, "app");
    try {
      await exec("git", ["init"], { cwd: root });
      await exec("git", ["config", "user.name", "FixMap Test"], { cwd: root });
      await exec("git", ["config", "user.email", "fixmap@example.invalid"], { cwd: root });
      await mkdir(join(app, "src"), { recursive: true });
      await writeFile(join(app, "src", "seed.ts"), "export const nestedSeed = 1;\n");
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "add nested app"], { cwd: root });

      await mkdir(join(root, "src"), { recursive: true });
      await writeFile(join(root, "src", "seed.ts"), "export const parentSeed = 1;\n");
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "add unrelated parent source"], { cwd: root });
      await writeFile(join(root, "src", "seed.ts"), "export const parentSeed = 2;\n");
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "update unrelated parent source"], { cwd: root });

      const repo = await scanRepo({ repoRoot: app, includeHistory: true });

      expect(repo.history).toMatchObject({ inspectedCommits: 1, skippedLargeCommits: 0, truncated: false });
      expect(repo.history?.commits).toHaveLength(1);
      expect(repo.history?.commits[0]?.files).toEqual(["src/seed.ts"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads bounded pre-HEAD co-change evidence and excludes oversized commits", { timeout: HEAVY_GIT_TEST_TIMEOUT }, async () => {
    const root = await mkdtemp(join(tmpdir(), "fixmap-history-"));
    try {
      await exec("git", ["init"], { cwd: root });
      await exec("git", ["config", "user.name", "FixMap Test"], { cwd: root });
      await exec("git", ["config", "user.email", "fixmap@example.invalid"], { cwd: root });
      await mkdir(join(root, "src"), { recursive: true });
      await writeFile(join(root, "src", "seed.ts"), "export const seed = 1;\n");
      await writeFile(join(root, "src", "peer.ts"), "export const peer = 1;\n");
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "add seed and peer"], { cwd: root });

      await writeFile(join(root, "src", "seed.ts"), "export const seed = 2;\n");
      await writeFile(join(root, "src", "peer.ts"), "export const peer = 2;\n");
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "update seed and peer"], { cwd: root });

      await mkdir(join(root, "bulk"), { recursive: true });
      await Promise.all(Array.from({ length: 31 }, (_, index) =>
        writeFile(join(root, "bulk", `file-${index}.ts`), `export const value${index} = ${index};\n`)
      ));
      await writeFile(join(root, "src", "seed.ts"), "export const seed = 3;\n");
      await exec("git", ["add", "."], { cwd: root });
      await exec("git", ["commit", "-m", "large generated sweep"], { cwd: root });

      const repo = await scanRepo({ repoRoot: root, includeHistory: true });

      expect(repo.history).toMatchObject({
        inspectedCommits: 3,
        skippedLargeCommits: 1,
        shallow: false,
        truncated: false
      });
      expect(repo.history?.commits).toHaveLength(2);
      expect(repo.history?.commits.every((commit) =>
        commit.files.includes("src/seed.ts") && commit.files.includes("src/peer.ts")
      )).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
