import { execFile } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { runCapabilitiesCommand, runCapabilityCommand } from "../src/capability-command.js";

const exec = promisify(execFile);

async function fixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "fixmap-capability-"));
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "checkout.js"), "export const checkout = true;\n");
  await writeFile(join(root, "src", "cart.js"), "import { checkout } from './checkout.js'; export { checkout };\n");
  return root;
}

function capture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { stdout, stderr, io: { stdout: (value: string) => stdout.push(value), stderr: (value: string) => stderr.push(value), now: () => "2026-08-26T00:00:00.000Z" } };
}

describe("fixmap capability", () => {
  it("creates, lists, shows, updates, and removes a persistent capability", { timeout: 30_000 }, async () => {
    const root = await fixture();
    const created = capture();
    expect(await runCapabilityCommand([
      "create", "checkout",
      "--name", "Checkout",
      "--touch", "src/checkout.js",
      "--direction", "dependents",
      "--repo", root,
      "--workspace", "shop",
      "--repository", "store"
    ], created.io)).toBe(0);
    expect(created.stdout.join("")).toContain("Created capability checkout");

    const stored = JSON.parse(await readFile(join(root, ".fixmap", "capabilities.json"), "utf8"));
    expect(stored).toMatchObject({
      capabilityStoreVersion: 1,
      workspace: "shop",
      repository: "store",
      capabilities: [{ id: "checkout", name: "Checkout" }]
    });
    expect(stored.capabilities[0]).not.toHaveProperty("affected");
    expect(stored.capabilities[0]).not.toHaveProperty("discoveredFiles");

    const listed = capture();
    expect(await runCapabilitiesCommand(["--repo", root], listed.io)).toBe(0);
    expect(listed.stdout.join("")).toContain("**Checkout** (`checkout`)");
    expect(listed.stdout.join("")).toContain("Source: `.fixmap/capabilities.json`");

    const shown = capture();
    expect(await runCapabilityCommand(["checkout", "--repo", root, "--format", "json", "--no-cache"], shown.io)).toBe(0);
    const map = JSON.parse(shown.stdout.join(""));
    expect(map.scope.selected.map((entry: { path: string }) => entry.path)).toEqual(["src/checkout.js"]);
    expect(map.scope.affected.map((entry: { path: string }) => entry.path)).toEqual(["src/cart.js"]);

    const outputPath = join(root, "capability-map.json");
    expect(await runCapabilityCommand(["checkout", "--repo", root, "--format", "json", "--output", outputPath, "--no-cache"], capture().io)).toBe(0);
    expect(await runCapabilityCommand(["checkout", "--repo", root, "--format", "json", "--output", outputPath, "--no-cache"], capture().io)).toBe(0);

    const updated = capture();
    expect(await runCapabilityCommand([
      "update", "checkout", "--name", "Checkout flow", "--depth", "4", "--repo", root
    ], updated.io)).toBe(0);
    const updatedStore = JSON.parse(await readFile(join(root, ".fixmap", "capabilities.json"), "utf8"));
    expect(updatedStore.capabilities[0]).toMatchObject({
      name: "Checkout flow",
      anchors: [{ operation: "touch", path: "src/checkout.js" }],
      traversal: { direction: "dependents", maxDepth: 4 }
    });

    const removed = capture();
    expect(await runCapabilityCommand(["remove", "checkout", "--repo", root], removed.io)).toBe(0);
    expect(JSON.parse(await readFile(join(root, ".fixmap", "capabilities.json"), "utf8")).capabilities).toEqual([]);
  });

  it("follows anchors Git renamed since the definition was committed and says the definition is stale", { timeout: 60_000 }, async () => {
    const root = await fixture();
    await mkdir(join(root, "src", "billing"), { recursive: true });
    await writeFile(join(root, "src", "billing", "invoice.js"), "import { checkout } from '../checkout.js';\nexport const invoice = checkout;\n");
    await writeFile(join(root, "src", "billing", "tax.js"), "export const tax = (cents) => Math.round(cents * 0.2);\n");
    const git = (...args: string[]) => exec("git", ["-c", "user.name=FixMap Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root });
    await git("init", "-q");
    for (const [id, anchor] of [["checkout", "src/checkout.js"], ["billing", "src/billing"]]) {
      expect(await runCapabilityCommand(["create", id, "--name", id, "--touch", anchor, "--repo", root], capture().io)).toBe(0);
    }
    await git("add", "-A");
    await git("commit", "-q", "-m", "define capabilities");
    // checkout.js -> payment.js -> pay.js across two commits; src/billing -> src/invoicing.
    await git("mv", "src/checkout.js", "src/payment.js");
    await writeFile(join(root, "src", "cart.js"), "import { checkout } from './payment.js'; export { checkout };\n");
    await git("commit", "-qam", "rename once");
    await git("mv", "src/payment.js", "src/pay.js");
    await git("mv", "src/billing", "src/invoicing");
    await writeFile(join(root, "src", "cart.js"), "import { checkout } from './pay.js'; export { checkout };\n");
    await writeFile(join(root, "src", "invoicing", "invoice.js"), "import { checkout } from '../pay.js';\nexport const invoice = checkout;\n");
    await git("add", "-A");

    const checkout = capture();
    expect(await runCapabilityCommand(["checkout", "--repo", root, "--format", "json", "--no-cache"], checkout.io), checkout.stderr.join("")).toBe(0);
    const map = JSON.parse(checkout.stdout.join(""));
    expect(map.followedRenames).toEqual([{ operation: "touch", from: "src/checkout.js", to: "src/pay.js" }]);
    expect(map.scope.selected.map((entry: { path: string }) => entry.path)).toEqual(["src/pay.js"]);
    expect(map.capability.anchors).toEqual([{ operation: "touch", path: "src/checkout.js" }]);

    const billing = capture();
    expect(await runCapabilityCommand(["billing", "--repo", root, "--no-cache"], billing.io)).toBe(0);
    expect(billing.stdout.join("")).toContain("Anchor `src/billing` was renamed to `src/invoicing`");
    expect(billing.stdout.join("")).toContain("fixmap capability update");
  });

  it("refuses duplicates, unknown updates, active locks, and unsafe stores", async () => {
    const root = await fixture();
    const first = capture();
    expect(await runCapabilityCommand(["create", "checkout", "--touch", "src/checkout.js", "--repo", root], first.io)).toBe(0);

    const duplicate = capture();
    expect(await runCapabilityCommand(["create", "checkout", "--touch", "src/checkout.js", "--repo", root], duplicate.io)).toBe(1);
    expect(duplicate.stderr.join("")).toContain("already exists");

    const missing = capture();
    expect(await runCapabilityCommand(["update", "search", "--name", "Search", "--repo", root], missing.io)).toBe(1);
    expect(missing.stderr.join("")).toContain("does not exist");

    const noChange = capture();
    expect(await runCapabilityCommand(["update", "checkout", "--repo", root], noChange.io)).toBe(1);
    expect(noChange.stderr.join("")).toContain("requires a name, anchor, direction, depth, or node-bound change");

    await writeFile(join(root, ".fixmap", "capabilities.lock"), "busy\n");
    const locked = capture();
    expect(await runCapabilityCommand(["update", "checkout", "--name", "Locked", "--repo", root], locked.io)).toBe(1);
    expect(locked.stderr.join("")).toContain("update is in progress");
  });

  it("refuses to overwrite an ordinary repository file with capability output", async () => {
    const root = await fixture();
    expect(await runCapabilityCommand(["create", "checkout", "--touch", "src/checkout.js", "--repo", root], capture().io)).toBe(0);
    const output = capture();
    expect(await runCapabilityCommand([
      "checkout", "--repo", root, "--output", join(root, "src", "checkout.js"), "--no-cache"
    ], output.io)).toBe(1);
    expect(output.stderr.join("")).toContain("refuses to overwrite repository file src/checkout.js");
  });

  it("refuses a capability directory that resolves outside the repository", async () => {
    const root = await fixture();
    const outside = await mkdtemp(join(tmpdir(), "fixmap-capability-outside-"));
    await symlink(outside, join(root, ".fixmap"), process.platform === "win32" ? "junction" : "dir");
    const output = capture();

    expect(await runCapabilityCommand(["create", "checkout", "--touch", "src/checkout.js", "--repo", root], output.io)).toBe(1);
    expect(output.stderr.join("")).toContain("resolves outside the repository");
    await expect(readFile(join(outside, "capabilities.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses to overwrite a hard-linked capability store", async () => {
    const root = await fixture();
    const first = capture();
    expect(await runCapabilityCommand(["create", "checkout", "--touch", "src/checkout.js", "--repo", root], first.io)).toBe(0);
    await link(join(root, ".fixmap", "capabilities.json"), join(root, "capabilities-copy.json"));
    const output = capture();

    expect(await runCapabilityCommand(["update", "checkout", "--name", "Changed", "--repo", root], output.io)).toBe(1);
    expect(output.stderr.join("")).toContain("hard-linked");
  });

  it("diffs a capability across exact refs without changing the checkout", { timeout: 30_000 }, async () => {
    const root = await fixture();
    await exec("git", ["init", "--quiet"], { cwd: root });
    await exec("git", ["config", "user.email", "fixmap@example.test"], { cwd: root });
    await exec("git", ["config", "user.name", "FixMap Test"], { cwd: root });
    expect(await runCapabilityCommand([
      "create", "checkout", "--touch", "src/checkout.js", "--direction", "both", "--repo", root
    ], capture().io)).toBe(0);
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "--quiet", "-m", "before"], { cwd: root });
    const before = (await exec("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    await writeFile(join(root, "src", "checkout.js"), "export const checkout = 'v2';\n");
    await writeFile(join(root, "src", "retry.js"), "import { checkout } from './checkout.js'; export { checkout };\n");
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "--quiet", "-m", "after"], { cwd: root });
    const after = (await exec("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    const statusBefore = (await exec("git", ["status", "--porcelain=v1"], { cwd: root })).stdout;
    const output = capture();

    expect(await runCapabilityCommand([
      "diff", "checkout", `${before}..${after}`, "--repo", root, "--format", "json"
    ], output.io)).toBe(0);
    const diff = JSON.parse(output.stdout.join(""));
    expect(diff).toMatchObject({ capabilityHistoryVersion: 1, id: "checkout" });
    expect(diff.selected.modified).toEqual(["src/checkout.js"]);
    expect(diff.affected.added).toContain("src/retry.js");
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim()).toBe(after);
    expect((await exec("git", ["status", "--porcelain=v1"], { cwd: root })).stdout).toBe(statusBefore);

    const outputPath = join(root, "capability-diff.json");
    expect(await runCapabilityCommand([
      "diff", "checkout", "--from", before, "--to", after, "--repo", root, "--format", "json", "--output", outputPath
    ], capture().io)).toBe(0);
    expect(await runCapabilityCommand([
      "diff", "checkout", `${before}..${after}`, "--repo", root, "--format", "json", "--output", outputPath
    ], capture().io)).toBe(0);
  });
});
