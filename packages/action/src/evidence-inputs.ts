import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import {
  readEvidenceProviderBundle,
  stripByteOrderMark,
  supplyChainBundleFromReport,
  validateSupplyChainEvidenceBundle,
  type ReportEvidenceSource,
  type SupplyChainEvidenceBundle
} from "@aryam/fixmap-core";

/** The largest scanner report the Action reads; an SBOM for a large monorepo stays well under it. */
const MAX_SUPPLY_CHAIN_BYTES = 64 * 1024 * 1024;

/**
 * A file input must name a file inside the job workspace (typically written by an earlier step,
 * such as osv-scanner or a CycloneDX generator). URLs are refused: the Action never fetches.
 */
export function resolveJobFile(name: string, raw: string, repoRoot: string, jobRoot: string): string {
  const value = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) throw new Error(`${name} must be a path to a file in the job workspace, not a URL.`);
  const path = resolve(repoRoot, value);
  const offset = relative(resolve(jobRoot), path);
  if (offset === "" || offset.startsWith("..") || isAbsolute(offset)) throw new Error(`${name} must name a file inside the job workspace.`);
  return path;
}

/** The same conversion as `fixmap plan --supply-chain`: osv-scanner JSON, CycloneDX, or a FixMap bundle. */
export function readSupplyChainInput(path: string, repoRoot: string): { bundle: SupplyChainEvidenceBundle; documentSha256: string } {
  try {
    if (statSync(path).size > MAX_SUPPLY_CHAIN_BYTES) throw new Error(`larger than ${MAX_SUPPLY_CHAIN_BYTES / 1024 / 1024} MB`);
    const bytes = readFileSync(path);
    const documentSha256 = createHash("sha256").update(bytes).digest("hex");
    const converted = supplyChainBundleFromReport(JSON.parse(stripByteOrderMark(bytes.toString("utf8"))) as unknown, {
      documentFingerprint: `sha256:${documentSha256}`,
      generatedAt: statSync(path).mtime.toISOString(),
      pathBase: repoRoot
    });
    return { bundle: validateSupplyChainEvidenceBundle(converted), documentSha256 };
  } catch (error) {
    throw new Error(`Could not import supply-chain evidence from ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The same bounded, no-execution bundle reader as `fixmap plan --evidence`. */
export async function readEvidenceInputs(paths: readonly string[]): Promise<ReportEvidenceSource[]> {
  const sources: ReportEvidenceSource[] = [];
  for (const path of paths) {
    try {
      const bundle = await readEvidenceProviderBundle(path);
      sources.push({ provider: bundle.provider, documentSha256: bundle.documentSha256 });
    } catch (error) {
      throw new Error(`Could not read evidence bundle ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return sources;
}
