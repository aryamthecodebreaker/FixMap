import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { acceptsImplicitTask, readImplicitTask } from "../src/implicit-task.js";

describe("implicit stdin task (#724)", () => {
  it("never waits on stdin for help or version", () => {
    for (const args of [["plan", "--help"], ["--help"], ["-h"], ["--version"], ["plan", "-v"]]) {
      expect(acceptsImplicitTask(args)).toBe(false);
    }
    expect(acceptsImplicitTask([])).toBe(true);
    expect(acceptsImplicitTask(["plan", "--format", "json"])).toBe(true);
    expect(acceptsImplicitTask(["plan", "--issue", "x"])).toBe(false);
  });

  it("gives up on an open pipe that never sends a byte", async () => {
    const stdin = new PassThrough();
    const started = Date.now();
    const result = await readImplicitTask(["plan", "--format", "json"], stdin, { firstByteMs: 50, idleMs: 1_000 });
    expect(result).toEqual({ args: ["plan", "--format", "json"] });
    expect(Date.now() - started).toBeLessThan(900);
  });

  it("still reads a piped task to its end, and stops after silence once data arrived", async () => {
    const closed = new PassThrough();
    const reading = readImplicitTask([], closed, { firstByteMs: 1_000, idleMs: 1_000 });
    closed.end("reset fails\n");
    expect(await reading).toEqual({ args: ["plan", "--issue-file", "-"], contents: Buffer.from("reset fails\n") });

    const open = new PassThrough();
    const partial = readImplicitTask(["plan"], open, { firstByteMs: 1_000, idleMs: 50 });
    open.write("login breaks");
    expect(await partial).toEqual({ args: ["plan", "--issue-file", "-"], contents: Buffer.from("login breaks") });
  });

  it("prints plan --help promptly when spawned with an open, silent stdin pipe", async () => {
    const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
    const child = spawn(process.execPath, [cli, "plan", "--help"], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += String(chunk); });
    const code = await new Promise<number | null>((resolve) => {
      const kill = setTimeout(() => { child.kill(); resolve(null); }, 15_000);
      child.on("exit", (exitCode) => { clearTimeout(kill); resolve(exitCode); });
    });
    expect(code).toBe(0);
    expect(output).toContain("Usage");
  }, 20_000);
});
