import { parseYamlSubset } from "./yaml-subset.js";
import type { YamlValue } from "./yaml-subset.js";
import type { RepoMap } from "./types.js";

/** An entity a repository declares in a Backstage catalog file (catalog-info.yaml). */
export type WorkspaceServiceEntity = {
  /** Normalized entity reference: kind:namespace/name, lowercase. */
  ref: string;
  repository: string;
  path: string;
};

/** A repository using another repository's API or entity, as their catalog files declare it. */
export type WorkspaceServiceLink = {
  consumerRepository: string;
  providerRepository: string;
  /** The API or entity the consumer uses, as a normalized reference. */
  entity: string;
  relation: "consumes-api" | "depends-on";
  evidence: Array<{ path: string; detail: string }>;
};

export type WorkspaceServices = {
  entities: WorkspaceServiceEntity[];
  links: WorkspaceServiceLink[];
  diagnostics: Array<{ code: "catalog-unparseable" | "catalog-ref-ambiguous"; message: string; repositories: string[] }>;
};

const CATALOG_FILE = /(?:^|\/)catalog-info\.ya?ml$/i;
const MAX_CATALOG_FILES = 200;
const MAX_DOCUMENTS = 500;

type Declared = { repository: string; path: string; kind: string; name: string; ref: string; spec: Record<string, YamlValue> };

/**
 * Service discovery from Backstage catalog files each repository commits. Only what the files
 * declare is used: an API defined (kind: API) or provided (spec.providesApis) in one repository and
 * consumed (spec.consumesApis) in another links them, and so does spec.dependsOn naming an entity
 * another repository defines. Names alone never link: a reference must resolve to exactly one
 * repository, otherwise it is reported as ambiguous. Nothing is fetched from a Backstage server.
 */
export function discoverWorkspaceServices(inputs: ReadonlyArray<{ id: string; repo: Pick<RepoMap, "files"> }>): WorkspaceServices | undefined {
  const declared: Declared[] = [];
  const diagnostics: WorkspaceServices["diagnostics"] = [];
  for (const input of inputs) {
    const files = input.repo.files.filter((file) => CATALOG_FILE.test(file.path)).slice(0, MAX_CATALOG_FILES);
    for (const file of files) {
      if (!file.textSampleComplete) {
        diagnostics.push({ code: "catalog-unparseable", message: `${input.id}: ${file.path} was not read completely, so its entities are not used.`, repositories: [input.id] });
        continue;
      }
      for (const [index, text] of splitDocuments(file.textSample).entries()) {
        let document: YamlValue;
        try {
          document = parseYamlSubset(text);
        } catch (error) {
          diagnostics.push({
            code: "catalog-unparseable",
            message: `${input.id}: ${file.path} document ${index + 1} could not be read: ${error instanceof Error ? error.message : String(error)}`,
            repositories: [input.id]
          });
          continue;
        }
        const entity = asEntity(document);
        if (entity) declared.push({ repository: input.id, path: file.path, ...entity });
      }
    }
  }
  if (declared.length === 0 && diagnostics.length === 0) return undefined;

  // Where each reference lives: the repository defining the entity, or providing the API.
  const owners = new Map<string, Map<string, string>>();
  const own = (ref: string, repository: string, path: string) => {
    const byRepository = owners.get(ref) ?? new Map<string, string>();
    if (!byRepository.has(repository)) byRepository.set(repository, path);
    owners.set(ref, byRepository);
  };
  for (const entity of declared) {
    own(entity.ref, entity.repository, entity.path);
    for (const api of refs(entity.spec.providesApis, "api")) own(api, entity.repository, entity.path);
  }

  const links = new Map<string, WorkspaceServiceLink>();
  const ambiguous = new Set<string>();
  for (const entity of declared) {
    const uses: Array<[string, WorkspaceServiceLink["relation"], string]> = [
      ...refs(entity.spec.consumesApis, "api").map((ref): [string, WorkspaceServiceLink["relation"], string] => [ref, "consumes-api", "consumesApis"]),
      ...refs(entity.spec.dependsOn, "component").map((ref): [string, WorkspaceServiceLink["relation"], string] => [ref, "depends-on", "dependsOn"])
    ];
    for (const [ref, relation, field] of uses) {
      const providers = [...(owners.get(ref) ?? new Map<string, string>())].filter(([repository]) => repository !== entity.repository);
      if (providers.length === 0 || (owners.get(ref)?.has(entity.repository) ?? false)) continue;
      if (providers.length > 1) {
        if (!ambiguous.has(ref)) diagnostics.push({
          code: "catalog-ref-ambiguous",
          message: `${ref} is declared by ${providers.map(([repository]) => repository).sort().join(", ")}; FixMap links no repository to it.`,
          repositories: providers.map(([repository]) => repository).sort()
        });
        ambiguous.add(ref);
        continue;
      }
      const [providerRepository, providerPath] = providers[0]!;
      const key = `${entity.repository}\0${providerRepository}\0${ref}\0${relation}`;
      const link = links.get(key) ?? { consumerRepository: entity.repository, providerRepository, entity: ref, relation, evidence: [] };
      link.evidence.push({ path: entity.path, detail: `${entity.ref} lists ${ref} in spec.${field}.` });
      const declaration = { path: providerPath, detail: `${providerRepository} declares ${ref}.` };
      if (!link.evidence.some((entry) => entry.path === declaration.path && entry.detail === declaration.detail)) link.evidence.push(declaration);
      links.set(key, link);
    }
  }
  return {
    entities: declared.map(({ ref, repository, path }) => ({ ref, repository, path }))
      .sort((a, b) => a.ref.localeCompare(b.ref) || a.repository.localeCompare(b.repository)),
    links: [...links.values()].sort((a, b) =>
      a.consumerRepository.localeCompare(b.consumerRepository) || a.providerRepository.localeCompare(b.providerRepository) || a.entity.localeCompare(b.entity)),
    diagnostics
  };
}

/** YAML documents separated by `---` lines; the subset parser reads one document at a time. */
function splitDocuments(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/^---[ \t]*$/m).map((part) => part.replace(/^\.\.\.[ \t]*$/m, "")).filter((part) => part.trim()).slice(0, MAX_DOCUMENTS);
}

function asEntity(value: YamlValue): Omit<Declared, "repository" | "path"> | undefined {
  if (!isRecord(value) || typeof value.apiVersion !== "string" || !/^backstage\.io\//i.test(value.apiVersion)) return undefined;
  if (typeof value.kind !== "string" || !isRecord(value.metadata) || typeof value.metadata.name !== "string") return undefined;
  const kind = value.kind.toLowerCase();
  const namespace = typeof value.metadata.namespace === "string" ? value.metadata.namespace.toLowerCase() : "default";
  const name = value.metadata.name.toLowerCase();
  return { kind, name, ref: `${kind}:${namespace}/${name}`, spec: isRecord(value.spec) ? value.spec : {} };
}

/** Backstage entity references, [kind:][namespace/]name, normalized with the field's default kind. */
function refs(value: YamlValue | undefined, defaultKind: string): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return [...new Set(list.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).map((entry) => {
    const match = entry.trim().toLowerCase().match(/^(?:([a-z0-9-]+):)?(?:([^/]+)\/)?(.+)$/)!;
    return `${match[1] ?? defaultKind}:${match[2] ?? "default"}/${match[3]}`;
  }))];
}

function isRecord(value: unknown): value is Record<string, YamlValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
