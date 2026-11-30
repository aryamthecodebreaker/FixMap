import { runCli } from "./cli-runner.js";
import { readImplicitTask } from "./implicit-task.js";
import { RepositorySourceError } from "./repository-source.js";

// Anything reaching here escaped a handler, and Node's default is to print a stack trace
// carrying internal file paths — which PowerShell then re-wraps as a NativeCommandError. A
// RepositorySourceError's message is already the complete, actionable explanation, so the
// stack is pure noise. Other errors keep theirs: those are bugs, and the frames are evidence.
export async function main(): Promise<void> {
  try {
    const implicit = await readImplicitTask(process.argv.slice(2), process.stdin);
    process.exitCode = await runCli(implicit.args, implicit.contents
      ? { readIssueFile: (path) => path === 0 ? implicit.contents! : Buffer.alloc(0) }
      : {});
  } catch (error) {
    if (error instanceof RepositorySourceError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    } else {
      throw error;
    }
  }
}
