import { tokenizePath } from "./signals.js";

// Every test path carries one of these, so counting them made any test look related to any
// source that lived under a `test`-named folder.
const GENERIC_TEST_TOKENS = new Set(["test", "tests", "spec", "specs"]);

export function relationTokens(path: string): Set<string> {
  return new Set([...tokenizePath(path)].filter((token) => !GENERIC_TEST_TOKENS.has(token)));
}

/**
 * Name and folder overlap between one test and one source file. Comparing a test against
 * the pooled tokens of every context path let `test/auth/reset-password.test.ts` outscore
 * `billing/invoice.test.ts` for an invoice task just because an auth file ranked second
 * (#693). A test relates to a source only through tokens the two actually share.
 */
export function testSourceOverlap(testPath: string, sourcePath: string): number {
  const source = relationTokens(sourcePath);
  return [...relationTokens(testPath)].filter((token) => source.has(token)).length;
}
