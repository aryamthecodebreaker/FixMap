import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAction } from "../src/runner.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function repoWith(files: Record<string, string>): Promise<string> {
  const job = await mkdtemp(join(tmpdir(), "fixmap-action-evidence-"));
  roots.push(job);
  const root = join(job, "repo");
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=FixMap Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  return root;
}

async function run(root: string, env: NodeJS.ProcessEnv): Promise<{ summary: string; stdout: string }> {
  let stdout = "";
  const writes = new Map<string, string>();
  await runAction({
    INPUT_ISSUE: "Upgrade lodash to fix the prototype pollution advisory",
    INPUT_NO_CACHE: "true",
    GITHUB_STEP_SUMMARY: "summary.md",
    GITHUB_OUTPUT: "output.txt",
    GITHUB_WORKSPACE: dirname(root),
    ...env
  }, {
    appendFile: (path, contents) => writes.set(path, (writes.get(path) ?? "") + contents),
    cwd: () => root,
    fileSize: () => 0,
    now: () => "2026-11-30T00:00:00.000Z",
    stdout: (text) => { stdout += text; },
    uuid: () => "stable"
  });
  return { summary: writes.get("summary.md") ?? "", stdout };
}

const files = {
  "package.json": JSON.stringify({ name: "shop", dependencies: { lodash: "4.17.20" } }),
  "package-lock.json": JSON.stringify({ name: "shop", lockfileVersion: 3, packages: { "": { dependencies: { lodash: "4.17.20" } }, "node_modules/lodash": { version: "4.17.20" } } }),
  "src/cart.js": "import merge from 'lodash/merge';\nexport const cart = (a, b) => merge(a, b);\n"
};

describe("Action imported evidence (preview)", { timeout: 60_000 }, () => {
  it("adds osv-scanner findings to the plan the same way fixmap plan --supply-chain does", async () => {
    const root = await repoWith(files);
    const osv = {
      results: [{
        source: { path: join(root, "package-lock.json"), type: "lockfile" },
        packages: [{
          package: { name: "lodash", version: "4.17.20", ecosystem: "npm" },
          vulnerabilities: [{ id: "GHSA-35jh-r3h4-6jhm", aliases: ["CVE-2021-23337"], summary: "Command Injection in lodash", database_specific: { severity: "HIGH" } }],
          groups: [{ ids: ["GHSA-35jh-r3h4-6jhm", "CVE-2021-23337"], max_severity: "7.2" }]
        }]
      }]
    };
    const reportPath = join(dirname(root), "osv.json");
    await writeFile(reportPath, JSON.stringify(osv));
    const result = await run(root, { INPUT_SUPPLY_CHAIN: "../osv.json" });
    expect(result.summary).toContain("GHSA-35jh-r3h4-6jhm");
    expect(result.summary).toContain("package-lock.json");
  });

  it("refuses scanner reports and bundles outside the job workspace or given as URLs", async () => {
    const root = await repoWith(files);
    await expect(run(root, { INPUT_SUPPLY_CHAIN: "https://example.invalid/osv.json" })).rejects.toThrow(/not a URL/);
    await expect(run(root, { INPUT_SUPPLY_CHAIN: "../../outside.json" })).rejects.toThrow(/inside the job workspace/);
    await expect(run(root, { INPUT_EVIDENCE: "../missing.json" })).rejects.toThrow(/Could not read evidence bundle/);
    await expect(run(root, { INPUT_MODE: "verify", INPUT_SUPPLY_CHAIN: "../osv.json" })).rejects.toThrow(/supply-chain/);
  });
});

describe("Action ask (preview)", { timeout: 60_000 }, () => {
  it("answers a question from the plan's own evidence and adds an Answer section", async () => {
    const root = await repoWith({ ...files, "test/cart.test.js": "import { cart } from '../src/cart.js';\ntest('cart', () => cart({}, {}));\n" });
    const result = await run(root, { INPUT_ASK: "Which tests cover the cart change?" });
    expect(result.summary).toContain("## Answer (preview)");
    expect(result.summary).toContain("Question: Which tests cover the cart change?");
    expect(result.summary).toContain("### Evidence");
    expect(result.summary).toContain("Claims verified: no.");
    await expect(run(root, { INPUT_MODE: "verify", INPUT_ASK: "anything" })).rejects.toThrow(/ask/);
  });
});
