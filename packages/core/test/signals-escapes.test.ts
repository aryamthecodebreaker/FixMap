import { describe, expect, it } from "vitest";
import { extractTaskSignals } from "../src/signals.js";

// #713: chalk/chalk#624 pastes `console.log("...", "\tsupportsColor:", supportsColor)`. The `\t`
// is a tab inside a string literal, but it was read as the letter t glued onto the name.
const CHALK_624 = [
  "supportsColor wrong when FORCE_COLOR is set",
  "",
  "```console",
  "> cat test.mjs",
  "import { supportsColor } from 'chalk';",
  'console.log("FORCE_COLOR:", process.env.FORCE_COLOR, "\\tsupportsColor:", supportsColor);\r',
  "```"
].join("\n");

describe("string escapes in pasted code", () => {
  it("reads \\t after a quote as a separator, not part of the next identifier", () => {
    const signals = extractTaskSignals({ issueText: CHALK_624 });
    expect([...signals.identifiers]).toContain("supportsColor");
    expect([...signals.identifiers]).not.toContain("tsupportsColor");
    expect([...signals.tokens]).not.toContain("tsupportscolor");
  });

  it("handles chained escapes", () => {
    const signals = extractTaskSignals({ issueText: 'Crash:\n```\nprint("\\n\\treadConfigFile failed")\n```' });
    expect([...signals.identifiers]).toContain("readConfigFile");
    expect([...signals.identifiers]).not.toContain("treadConfigFile");
    expect([...signals.identifiers]).not.toContain("ntreadConfigFile");
  });

  it("leaves Windows paths alone", () => {
    const signals = extractTaskSignals({ issueText: "The build fails in C:\\temp\\nodeModules\\loadConfig.ts when loadConfig runs" });
    expect([...signals.identifiers]).toContain("nodeModules");
    expect([...signals.identifiers]).toContain("loadConfig");
  });
});
