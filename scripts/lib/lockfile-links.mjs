// Workspace links as recorded by the package manager itself, for feature bench 9. Reads a root
// pnpm-lock.yaml (importers, `link:` versions, lockfile formats 5 to 9) or a root package-lock.json
// (lockfileVersion 3, `"link": true` entries). Returns workspace folders (repository-relative,
// root excluded) and consumer -> provider links between them, across all dependency kinds the
// lockfile records. Bench tooling only: it is not part of FixMap.
import { posix } from "node:path";

const DEPENDENCY_SECTIONS = new Set(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]);

export function workspaceLinks(lockfile, text) {
  return lockfile.endsWith(".yaml") ? pnpmLinks(text) : npmLinks(JSON.parse(text));
}

function unquote(value) {
  return value.trim().replace(/^['"]|['"]$/g, "");
}

// pnpm 11+ can write pnpm-lock.yaml as several YAML documents (pnpm's own environment lockfile
// first, then the project lockfile), each with its own importers section; read them all.
function pnpmLinks(text) {
  const documents = text.replace(/\r\n/g, "\n").split(/^---[ \t]*$/m);
  const importers = new Map();
  let found = false;
  for (const document of documents) {
    const lines = document.split("\n");
    const start = lines.findIndex((line) => /^importers:\s*$/.test(line));
    if (start === -1) continue;
    found = true;
    readImporters(lines, start, importers);
  }
  if (!found) throw new Error("no importers");
  return linksFromImporters(importers);
}

function readImporters(lines, start, importers) {
  let importer, section, pkg;
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) break;
    const body = line.trim();
    if (indent === 2) {
      // `packages/a:` or, for an importer without dependencies, `packages/config: {}`.
      importer = unquote((body.match(/^('[^']+'|"[^"]+"|[^:]+):/) ?? [body, body])[1]);
      if (!importers.has(importer)) importers.set(importer, new Set());
      section = pkg = undefined;
    } else if (indent === 4) {
      section = body.replace(/:\s*$/, "");
      pkg = undefined;
    } else if (indent === 6 && section && DEPENDENCY_SECTIONS.has(section)) {
      const match = body.match(/^('[^']+'|"[^"]+"|[^:]+):\s*(.*)$/);
      if (!match) continue;
      pkg = unquote(match[1]);
      const inline = match[2]?.trim();
      // Format 5: `name: link:../other`.
      if (inline && inline.startsWith("link:")) importers.get(importer)?.add(inline.slice(5));
    } else if (indent === 8 && pkg && section && DEPENDENCY_SECTIONS.has(section)) {
      const match = body.match(/^version:\s*(.*)$/);
      // Formats 6 to 9: `version: link:../other`.
      if (match && unquote(match[1]).startsWith("link:")) importers.get(importer)?.add(unquote(match[1]).slice(5));
    }
  }
}

function linksFromImporters(importers) {
  const workspaces =[...importers.keys()].filter((key) => key !== ".");
  const known = new Set(workspaces);
  const edges = new Set();
  for (const [consumer, targets] of importers) {
    if (consumer === ".") continue;
    for (const target of targets) {
      const provider = posix.normalize(posix.join(consumer, target)).replace(/\/$/, "");
      if (provider !== consumer && known.has(provider)) edges.add(`${consumer}\t${provider}`);
    }
  }
  return { workspaces: workspaces.sort(), edges: [...edges].sort() };
}

function npmLinks(lock) {
  if (lock.lockfileVersion !== 3 || typeof lock.packages !== "object") throw new Error("not lockfileVersion 3");
  const packages = lock.packages;
  // node_modules/<name> (or <workspace>/node_modules/<name>) -> linked workspace folder.
  const linkByName = new Map();
  const workspaces = new Set();
  for (const [key, entry] of Object.entries(packages)) {
    if (!entry?.link || typeof entry.resolved !== "string") continue;
    const at = key.lastIndexOf("node_modules/");
    if (at === -1) continue;
    const name = key.slice(at + "node_modules/".length);
    const scope = key.slice(0, Math.max(0, at - 1));
    const target = posix.normalize(entry.resolved).replace(/\/$/, "");
    if (target === "." || target.startsWith("..")) continue;
    workspaces.add(target);
    linkByName.set(`${scope}\u0000${name}`, target);
  }
  const edges = new Set();
  for (const workspace of workspaces) {
    const entry = packages[workspace] ?? {};
    const names = new Set();
    for (const section of DEPENDENCY_SECTIONS) for (const name of Object.keys(entry[section] ?? {})) names.add(name);
    for (const name of names) {
      const provider = linkByName.get(`${workspace}\u0000${name}`) ?? linkByName.get(`\u0000${name}`);
      if (provider && provider !== workspace) edges.add(`${workspace}\t${provider}`);
    }
  }
  return { workspaces: [...workspaces].sort(), edges: [...edges].sort() };
}
