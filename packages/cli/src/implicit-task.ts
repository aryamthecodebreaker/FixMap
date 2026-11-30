import type { Readable } from "node:stream";

/** No first byte within this long: the pipe is open but silent, so there is no implicit task. */
export const FIRST_BYTE_TIMEOUT_MS = 5_000;
/** Once a task started arriving, this much silence ends it. */
export const IDLE_TIMEOUT_MS = 30_000;

type StdinLike = Readable & { isTTY?: boolean };

/**
 * Reads a task piped on stdin (`echo "reset fails" | fixmap`) when no task flag was given.
 * Static commands never wait on stdin, and an open pipe that nobody writes to (a spawn that
 * forgot stdin.end(), `docker run -i`, some agent runners) cannot hang the CLI (#724).
 */
export async function readImplicitTask(
  args: string[],
  stdin: StdinLike,
  timeouts: { firstByteMs?: number; idleMs?: number } = {}
): Promise<{ args: string[]; contents?: Buffer }> {
  if (stdin.isTTY === true || !acceptsImplicitTask(args)) return { args };
  const contents = await readWithTimeouts(stdin, timeouts.firstByteMs ?? FIRST_BYTE_TIMEOUT_MS, timeouts.idleMs ?? IDLE_TIMEOUT_MS);
  return contents.length > 0
    ? { args: args.length === 0 ? ["plan", "--issue-file", "-"] : [...args, "--issue-file", "-"], contents }
    : { args };
}

export function acceptsImplicitTask(args: string[]): boolean {
  if (args.some((arg) => arg === "--help" || arg === "-h" || arg === "--version" || arg === "-v")) return false;
  if (args.length === 0) return true;
  if (args[0] !== "plan") return false;
  return !args.some((arg) =>
    arg === "--issue" || arg.startsWith("--issue=") ||
    arg === "--issue-file" || arg.startsWith("--issue-file=") ||
    arg === "--diff" || arg.startsWith("--diff=") ||
    arg === "--base" || arg.startsWith("--base=") ||
    arg === "--working-tree"
  );
}

function readWithTimeouts(stdin: StdinLike, firstByteMs: number, idleMs: number): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let timer: NodeJS.Timeout | undefined;
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      stdin.off("data", onData);
      stdin.off("end", finish);
      stdin.off("error", finish);
      // Stop reading so an open pipe no longer keeps the process alive.
      stdin.pause();
      stdin.destroy();
      resolve(Buffer.concat(chunks));
    };
    const arm = (ms: number): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(finish, ms);
    };
    const onData = (chunk: Buffer | string): void => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      arm(idleMs);
    };
    stdin.on("data", onData);
    stdin.once("end", finish);
    stdin.once("error", finish);
    arm(firstByteMs);
  });
}
