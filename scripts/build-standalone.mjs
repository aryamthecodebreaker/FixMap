#!/usr/bin/env node
// Builds a standalone FixMap executable for the current platform with Node's single executable
// application support: the CLI and its dependencies are bundled into one CommonJS file, embedded
// as a SEA blob, and injected into a copy of this Node binary with postject.
//
// Usage: node scripts/build-standalone.mjs [--bundle-only]
//   --bundle-only  stop after writing dist-standalone/fixmap.cjs (no Node binary is copied).
// Output: dist-standalone/fixmap (fixmap.exe on Windows). Run after `npm run build:core`.
// Release tooling only; the npm package is unchanged.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "dist-standalone");
const version = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).version;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const bundle = join(out, "fixmap.cjs");
await build({
  // CommonJS has no top-level await, so the entry calls main() instead of importing cli.ts.
  stdin: { contents: "require(\"./main.ts\").main().catch((error) => { process.exitCode = 1; throw error; });", resolveDir: join(root, "packages/cli/src"), loader: "js" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  outfile: bundle,
  // The npm package reads its version from package.json; the executable has none beside it.
  define: { __FIXMAP_VERSION__: JSON.stringify(version), "import.meta.url": "__fixmapImportMetaUrl" },
  banner: { js: "const __fixmapImportMetaUrl = require(\"node:url\").pathToFileURL(__filename).href;" },
  logLevel: "warning"
});
// A SEA main script must not start with a shebang line; strip one if a dependency left it.
writeFileSync(bundle, readFileSync(bundle, "utf8").replace(/^#!.*\n/, ""));
console.log(`Bundled ${bundle}`);
if (process.argv.includes("--bundle-only")) process.exit(0);

const config = join(out, "sea-config.json");
const blob = join(out, "fixmap.blob");
writeFileSync(config, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false }));
execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });

const executable = join(out, process.platform === "win32" ? "fixmap.exe" : "fixmap");
copyFileSync(process.execPath, executable);
if (process.platform === "darwin") execFileSync("codesign", ["--remove-signature", executable], { stdio: "inherit" });
const postject = ["--yes", "postject@1.0.0-alpha.6", executable, "NODE_SEA_BLOB", blob,
  "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  ...(process.platform === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : [])];
execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", postject, { stdio: "inherit", shell: process.platform === "win32" });
if (process.platform === "darwin") execFileSync("codesign", ["--sign", "-", executable], { stdio: "inherit" });
console.log(`Built ${executable}`);
