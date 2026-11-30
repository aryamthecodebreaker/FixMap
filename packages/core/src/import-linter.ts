/**
 * Translates an import-linter configuration (.importlinter, setup.cfg or pyproject.toml) into
 * FixMap architecture-policy boundary rules, so a Python project that already states its
 * architecture for import-linter gets the same rules in Plan and Verify without writing them twice.
 *
 * FixMap boundaries check direct imports. import-linter also checks indirect chains by default;
 * those are not translated, and the result says so. Contract types:
 *   forbidden     source modules may not import forbidden modules
 *   layers        a lower layer may not import a higher one; `a | b` siblings are independent of
 *                 each other, `a : b` siblings are not constrained; `(a)` marks an optional layer
 *   independence  no listed module may import another
 * Other contract types, and forbidden modules outside the repository (external packages), are
 * reported as skipped. ignore_imports become reviewed `allow` exceptions on the generated rules.
 */
import type { RepoFile } from "./types.js";

export type ImportLinterContract = {
  id: string;
  name: string;
  type: string;
  options: Record<string, string | string[] | boolean>;
};

export type ImportLinterConfig = {
  source: string;
  rootPackages: string[];
  /** import-linter's exclude_type_checking_imports: imports under `if TYPE_CHECKING:` do not count. */
  excludeTypeCheckingImports: boolean;
  contracts: ImportLinterContract[];
};

export type TranslatedBoundary = {
  id: string;
  from: string[];
  deny: string[];
  reason: string;
  severity: "error";
  allow?: Array<{ from: string[]; to: string[]; reason: string }>;
  ignoreTypeOnlyImports?: true;
};

export type ImportLinterTranslation = {
  source: string;
  boundaries: TranslatedBoundary[];
  skipped: string[];
  notes: string[];
};

const CONFIG_PATHS = [".importlinter", "setup.cfg", "pyproject.toml"] as const;

/** Finds and parses the first import-linter configuration, in import-linter's own lookup order. */
export function findImportLinterConfig(files: ReadonlyArray<Pick<RepoFile, "path" | "textSample">>): ImportLinterConfig | undefined {
  for (const path of CONFIG_PATHS) {
    const file = files.find((candidate) => candidate.path === path);
    if (!file) continue;
    const config = parseImportLinterConfig(path, file.textSample);
    if (config) return config;
  }
  return undefined;
}

export function parseImportLinterConfig(path: string, text: string): ImportLinterConfig | undefined {
  return path.endsWith(".toml") ? parseToml(path, text) : parseIni(path, text);
}

// ---------- INI (.importlinter, setup.cfg) ----------
function parseIni(source: string, text: string): ImportLinterConfig | undefined {
  const sections = new Map<string, Record<string, string>>();
  let current: Record<string, string> | undefined;
  let lastKey: string | undefined;
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    // Comments and blank lines are skipped; a blank line does not end a multi-line value.
    if (/^\s*[#;]/.test(raw) || !raw.trim()) continue;
    const header = raw.match(/^\[([^\]]+)\]\s*$/);
    if (header) {
      current = {};
      sections.set(header[1]!.trim(), current);
      lastKey = undefined;
      continue;
    }
    if (!current) continue;
    if (/^\s/.test(raw) && lastKey) {
      current[lastKey] = `${current[lastKey]}\n${raw.trim()}`;
      continue;
    }
    const pair = raw.match(/^([^=:]+?)\s*[=:]\s*(.*)$/);
    if (!pair) continue;
    lastKey = pair[1]!.trim();
    current[lastKey] = pair[2]!.trim();
  }
  const main = sections.get("importlinter");
  if (!main) return undefined;
  const list = (value: string | undefined): string[] =>
    (value ?? "").split("\n").flatMap((line) => line.split(",")).map((entry) => entry.replace(/\s+#.*$/, "").trim()).filter(Boolean);
  const contracts: ImportLinterContract[] = [];
  for (const [name, values] of sections) {
    const match = name.match(/^importlinter:contract:(.+)$/);
    if (!match) continue;
    const options: ImportLinterContract["options"] = {};
    for (const [key, value] of Object.entries(values)) {
      if (key === "name" || key === "type") continue;
      options[key] = /^(?:true|false)$/i.test(value) ? value.toLowerCase() === "true" : value.includes("\n") || LIST_KEYS.has(key) ? list(value) : value;
    }
    contracts.push({ id: match[1]!.trim(), name: values.name ?? match[1]!.trim(), type: (values.type ?? "").trim(), options });
  }
  return {
    source,
    rootPackages: [...list(main.root_packages), ...list(main.root_package)],
    excludeTypeCheckingImports: /^true$/i.test((main.exclude_type_checking_imports ?? "").trim()),
    contracts
  };
}

const LIST_KEYS = new Set(["source_modules", "forbidden_modules", "layers", "containers", "modules", "ignore_imports", "root_packages"]);

// ---------- TOML subset (pyproject.toml [tool.importlinter]) ----------
function parseToml(source: string, text: string): ImportLinterConfig | undefined {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let table: Record<string, unknown> | undefined;
  let main: Record<string, unknown> | undefined;
  const contracts: Array<Record<string, unknown>> = [];
  for (let index = 0; index < lines.length; index++) {
    const line = stripTomlComment(lines[index]!).trim();
    if (!line) continue;
    if (/^\[\[\s*tool\.importlinter\.contracts\s*\]\]$/.test(line)) {
      table = {};
      contracts.push(table);
      continue;
    }
    if (/^\[\s*tool\.importlinter\s*\]$/.test(line)) {
      main = {};
      table = main;
      continue;
    }
    if (/^\[/.test(line)) {
      table = undefined;
      continue;
    }
    if (!table) continue;
    const pair = line.match(/^([A-Za-z0-9_\-"']+)\s*=\s*(.*)$/);
    if (!pair) continue;
    let value = pair[2]!;
    // Arrays may span lines: gather until the brackets balance outside strings.
    while (value.trimStart().startsWith("[") && !bracketsBalanced(value) && index + 1 < lines.length) {
      value += `\n${stripTomlComment(lines[++index]!)}`;
    }
    table[pair[1]!.replace(/^["']|["']$/g, "")] = tomlValue(value.trim());
  }
  if (!main && contracts.length === 0) return undefined;
  const asList = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : typeof value === "string" ? [value] : [];
  return {
    source,
    rootPackages: [...asList(main?.root_packages), ...asList(main?.root_package)],
    excludeTypeCheckingImports: main?.exclude_type_checking_imports === true,
    contracts: contracts.map((entry, position) => {
      const options: ImportLinterContract["options"] = {};
      for (const [key, value] of Object.entries(entry)) {
        if (key === "name" || key === "type" || key === "id") continue;
        if (typeof value === "boolean" || typeof value === "string") options[key] = LIST_KEYS.has(key) && typeof value === "string" ? [value] : value;
        else if (Array.isArray(value)) options[key] = asList(value);
      }
      const id = typeof entry.id === "string" ? entry.id : String(position + 1);
      return { id, name: typeof entry.name === "string" ? entry.name : id, type: typeof entry.type === "string" ? entry.type : "", options };
    })
  };
}

function stripTomlComment(line: string): string {
  let quote: string | undefined;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quote) {
      if (char === "\\" && quote === "\"") index++;
      else if (char === quote) quote = undefined;
    } else if (char === "\"" || char === "'") quote = char;
    else if (char === "#") return line.slice(0, index);
  }
  return line;
}

function bracketsBalanced(value: string): boolean {
  let depth = 0;
  let quote: string | undefined;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quote) {
      if (char === "\\" && quote === "\"") index++;
      else if (char === quote) quote = undefined;
    } else if (char === "\"" || char === "'") quote = char;
    else if (char === "[") depth++;
    else if (char === "]") depth--;
  }
  return depth === 0;
}

function tomlValue(value: string): unknown {
  if (value === "true" || value === "false") return value === "true";
  if (value.startsWith("[")) {
    const items: string[] = [];
    for (const match of value.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)) items.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, "$1") : match[2]!);
    return items;
  }
  const string = value.match(/^"((?:[^"\\]|\\.)*)"$|^'([^']*)'$/);
  if (string) return string[1] !== undefined ? string[1].replace(/\\(.)/g, "$1") : string[2];
  return value;
}

// ---------- translation ----------
/**
 * Where each top-level package lives: the shallowest folder holding `<name>/__init__.py` (or a
 * single `<name>.py`), searched at the root, in src/ and anywhere else in the repository.
 */
function packageBases(rootPackages: string[], paths: string[]): Map<string, string> {
  const bases = new Map<string, string>();
  const sorted = [...paths].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  for (const name of rootPackages.map((entry) => entry.split(".")[0]!)) {
    if (bases.has(name)) continue;
    const hit = sorted.find((path) => path.endsWith(`/${name}/__init__.py`) || path === `${name}/__init__.py` ||
      path === `${name}.py` || path.endsWith(`/${name}.py`));
    if (!hit) continue;
    const folder = hit.endsWith("__init__.py") ? hit.slice(0, -`${name}/__init__.py`.length) : hit.slice(0, -`${name}.py`.length);
    bases.set(name, folder.replace(/\/$/, ""));
  }
  return bases;
}

/**
 * A module name or import-linter pattern as path globs. `*` stands for one module level and `**`
 * for any number, as in import-linter: `pkg.*.models` -> pkg/<any>/models, `pkg.vg.**` -> every
 * module under pkg/vg, and a bare `**` -> every module.
 */
function moduleGlobs(module: string, bases: Map<string, string>, asPackage = true): string[] | undefined {
  const parts = module.trim().split(".");
  if (parts.length === 1 && parts[0] === "**") return ["**"];
  // A pattern that starts with a wildcard (`**.tests`, `*.models`) may name a module in any root
  // package, so it is placed under every root package's folder.
  const leadingWildcard = parts[0] === "*" || parts[0] === "**";
  const roots = leadingWildcard ? [...new Set(bases.values())] : [bases.get(parts[0]!)];
  if (roots.some((base) => base === undefined) || roots.length === 0) return undefined;
  return [...new Set(roots.flatMap((base) => {
    // Anchored at the repository root: an unanchored tools.py would also match core/detections/tools.py.
    const path = `/${[base, ...parts].filter(Boolean).join("/")}`;
    if (parts[parts.length - 1] === "**") return [path];
    return asPackage ? [`${path}.py`, `${path}/**`] : [`${path}.py`, `${path}/__init__.py`];
  }))];
}

/** Whether `inner` is `outer` or one of its descendants (plain module names only). */
function isWithin(inner: string, outer: string): boolean {
  return inner === outer || inner.startsWith(`${outer}.`);
}

function ignoreEntries(contract: ImportLinterContract, bases: Map<string, string>, reason: string): NonNullable<TranslatedBoundary["allow"]> {
  const entries = contract.options.ignore_imports;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const [importer, imported] = entry.split("->").map((part) => part.trim());
    if (!importer || !imported) return [];
    const from = moduleGlobs(importer, bases, false);
    const to = moduleGlobs(imported, bases, false);
    return from && to ? [{ from, to, reason: `import-linter ignore_imports in "${reason}": ${importer} -> ${imported}` }] : [];
  });
}

const MAX_PATTERNS = 100;
const ruleIdFor = (contract: ImportLinterContract, part: number): string =>
  (`il-${contract.id}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56) || "il") + (part > 0 ? `-${part}` : "");

export function translateImportLinter(config: ImportLinterConfig, files: ReadonlyArray<Pick<RepoFile, "path">>): ImportLinterTranslation {
  const paths = files.map((file) => file.path);
  const rootPackages = config.rootPackages.length > 0 ? config.rootPackages : [];
  const bases = packageBases(rootPackages, paths);
  const modules = repositoryModules(bases, paths);
  const boundaries: TranslatedBoundary[] = [];
  const skipped: string[] = [];
  const notes = [
    "FixMap checks direct imports. import-linter also checks indirect chains by default; those are not translated."
  ];
  for (const root of rootPackages) {
    if (!bases.has(root.split(".")[0]!)) skipped.push(`Root package ${root}: no ${root.split(".")[0]}/__init__.py found in the repository.`);
  }
  for (const contract of config.contracts) {
    const reason = `import-linter contract "${contract.name}"`.slice(0, 1_000);
    const allow = ignoreEntries(contract, bases, contract.name);
    const asPackages = contract.options.as_packages !== false;
    const resolve = (names: string[], label: string): string[] => names.flatMap((module) => {
      const globs = moduleGlobs(module, bases, asPackages);
      if (!globs) skipped.push(`${contract.name}: ${label} ${module} is not a package in this repository (external packages are not checked).`);
      return globs ?? [];
    });
    // Each (sources, forbidden) pair is collected first; pairs with the same forbidden list merge
    // into one rule, which keeps large contracts within the policy's 500-rule bound.
    const pending: Array<{ from: string[]; deny: string[] }> = [];
    const add = (from: string[], deny: string[]): void => {
      if (from.length > 0 && deny.length > 0) pending.push({ from, deny });
    };
    const list = (key: string): string[] => {
      const value = contract.options[key];
      return Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
    };
    if (contract.type === "forbidden") {
      // Wildcards are expanded to the repository's modules, as import-linter does, so a forbidden
      // module that contains a source (evo_agents.hub.* as source, evo_agents.hub.server forbidden)
      // can be left out for that source only.
      const sources = expandModules(list("source_modules"), modules);
      const forbidden = expandModules(list("forbidden_modules"), modules);
      const overlaps = (source: string, module: string): boolean => isWithin(source, module) || isWithin(module, source);
      if (sources.some((source) => forbidden.some((module) => overlaps(source, module)))) {
        const bySet = new Map<string, string[]>();
        for (const source of sources) {
          const deny = forbidden.filter((module) => !overlaps(source, module));
          const key = deny.join("\0");
          bySet.set(key, [...(bySet.get(key) ?? []), source]);
        }
        for (const [key, group] of bySet) add(resolve(group, "source module"), resolve(key ? key.split("\0") : [], "forbidden module"));
      } else {
        add(resolve(sources, "source module"), resolve(forbidden, "forbidden module"));
      }
    } else if (contract.type === "independence") {
      const members = list("modules");
      for (const module of members) add(resolve([module], "module"), resolve(members.filter((other) => other !== module), "module"));
    } else if (contract.type === "layers") {
      const containers = list("containers");
      const layers = list("layers").map((layer) => layer.replace(/^((.*))$/, "$1").trim());
      for (const container of containers.length > 0 ? containers : [""]) {
        const qualify = (name: string): string => container ? `${container}.${name}` : name;
        const groups = layers.map((layer) => ({ independent: layer.includes("|"), members: layer.split(/[|:]/).map((member) => qualify(member.trim())).filter(Boolean) }));
        groups.forEach((group, position) => {
          const higher = groups.slice(0, position).flatMap((above) => above.members);
          for (const member of group.members) {
            const siblings = group.independent ? group.members.filter((other) => other !== member) : [];
            add(resolve([member], "layer"), resolve([...higher, ...siblings], "layer"));
          }
        });
      }
    } else {
      skipped.push(`${contract.name}: contract type "${contract.type || "(none)"}" is not translated.`);
    }
    const merged = new Map<string, { from: Set<string>; deny: string[] }>();
    for (const entry of pending) {
      const deny = [...new Set(entry.deny)];
      const key = deny.join("\0");
      const target = merged.get(key) ?? { from: new Set<string>(), deny };
      for (const pattern of entry.from) target.from.add(pattern);
      merged.set(key, target);
    }
    let part = 0;
    for (const { from, deny } of merged.values()) {
      const sources = [...from];
      // A rule holds at most 100 patterns per list; larger sets become several rules.
      for (let start = 0; start < deny.length; start += MAX_PATTERNS) {
        for (let fromStart = 0; fromStart < sources.length; fromStart += MAX_PATTERNS) {
          boundaries.push({
            id: ruleIdFor(contract, part++), from: sources.slice(fromStart, fromStart + MAX_PATTERNS),
            deny: deny.slice(start, start + MAX_PATTERNS), reason, severity: "error",
            ...(allow.length > 0 ? { allow: allow.slice(0, 200) } : {}),
            ...(config.excludeTypeCheckingImports ? { ignoreTypeOnlyImports: true as const } : {})
          });
        }
      }
    }
  }
  return { source: config.source, boundaries, skipped: [...new Set(skipped)], notes };
}

/** Dotted names of every module and package under the root packages, from repository file paths. */
function repositoryModules(bases: Map<string, string>, paths: string[]): string[] {
  const names = new Set<string>();
  for (const [root, base] of bases) {
    const prefix = base ? `${base}/` : "";
    for (const path of paths) {
      if (!path.startsWith(`${prefix}${root}`) || !path.endsWith(".py")) continue;
      const relative = path.slice(prefix.length).replace(/(?:\/__init__)?\.py$/, "");
      if (relative === root || relative.startsWith(`${root}/`)) names.add(relative.replace(/\//g, "."));
    }
  }
  return [...names].sort();
}

/** Expands import-linter wildcards (`*` one level, `**` any depth) to the repository's modules. */
function expandModules(patterns: string[], modules: string[]): string[] {
  return [...new Set(patterns.flatMap((pattern) => {
    if (!pattern.includes("*")) return [pattern];
    const segment = (part: string): string =>
      part === "**" ? "[^.]+(?:[.][^.]+)*" : part === "*" ? "[^.]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const expression = new RegExp(`^${pattern.split(".").map(segment).join("[.]")}$`);
    const matches = modules.filter((module) => expression.test(module));
    return matches.length > 0 ? matches : [pattern];
  }))];
}
