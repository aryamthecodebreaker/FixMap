import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  buildFixMapReport,
  createLocalTransformersEmbeddingProvider,
  readEvidenceProviderBundle,
  withPersistentEmbeddingCache,
  type FixMapReport,
  type ReportEvidenceSource,
  type ScanDiagnostic
} from "@aryam/fixmap-core";
import { readSupplyChainBundleFile } from "./supply-chain-command.js";

const exec = promisify(execFile);
const GIT_MAX_BUFFER = 10 * 1024 * 1024;
const CLONE_TIMEOUT_MS = 120_000;
const ISSUE_FETCH_TIMEOUT_MS = 15_000;
const MAX_GITHUB_API_RESPONSE_CHARS = 1_000_000;
const MAX_GITHUB_ISSUE_BODY_CHARS = 20_000;
const URL_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;
const SCP_STYLE_REMOTE = /^[^\\/@\s]+@[^:]+:/;
const GITHUB_NAME = /^[a-z\d._-]+$/i;

export type RepositoryPlanInput = {
  repo?: string | undefined;
  issueText?: string | undefined;
  diffSpec?: string | undefined;
  baseRef?: string | undefined;
  headRef?: string | undefined;
  checkoutRef?: string | undefined;
  /** Preview: rank against this local committed ref without checking it out. */
  atRef?: string | undefined;
  workingTree?: boolean | undefined;
  includeUntracked?: boolean | undefined;
  useCache?: boolean | undefined;
  limit?: number | undefined;
  exclude?: string[] | undefined;
  internalExclude?: string[] | undefined;
  semanticModelPath?: string | undefined;
  /** Local evidence bundle files (data only, version-1 envelope). */
  evidencePaths?: string[] | undefined;
  /** Attach local lexical sensitive-data flows (locations and kinds only). */
  sensitiveData?: boolean | undefined;
  /** Local normalized supply-chain bundle file (data only). */
  supplyChainPath?: string | undefined;
};

export type ClonedRepository = {
  ref: string;
  revision: string;
};

/**
 * A cold `--repo https://github.com/...` sits silent for thirty to ninety seconds while it
 * clones, which reads as hung — in CI logs and agent transcripts especially, where there is
 * no cursor to suggest anything is happening. Agents kill the process and retry.
 *
 * Phases go to stderr so stdout stays a clean pipe for JSON and markdown, and only when
 * someone is watching: a TTY, or FIXMAP_PROGRESS=1 for CI logs that want them.
 */
export function reportProgress(phase: string): void {
  if (progressSuppressed(process.env.FIXMAP_PROGRESS)) return;
  if (progressRequested(process.env.FIXMAP_PROGRESS) || process.stderr.isTTY) {
    process.stderr.write(`fixmap: ${phase}\n`);
  }
}

/**
 * `FIXMAP_PROGRESS=true` reads as enabled to anyone who writes it, and silently did nothing.
 * An explicit falsey value also has to turn progress off even on a TTY, or there is no way
 * to silence it in a terminal.
 */
export function progressRequested(value: string | undefined): boolean {
  return value !== undefined && ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function progressSuppressed(value: string | undefined): boolean {
  return value !== undefined && ["0", "false", "no", "off"].includes(value.trim().toLowerCase());
}

export type RepositorySourceDependencies = {
  clonePublicRepository?: (
    url: string,
    destination: string,
    hooksDirectory: string,
    ref?: string
  ) => Promise<ClonedRepository>;
  fetchPublicIssue?: (source: ParsedGitHubIssueSource) => Promise<PublicGitHubIssue>;
  makeTemporaryDirectory?: (prefix: string) => Promise<string>;
  removeTemporaryDirectory?: (path: string) => Promise<void>;
};

export type ParsedRepositorySource =
  | { kind: "local"; repoRoot: string }
  | { kind: "github"; cloneUrl: string; displayUrl: string };

export type ParsedGitHubIssueSource = {
  owner: string;
  repository: string;
  number: number;
  displayUrl: string;
  repositoryUrl: string;
  /** True for a /pull/N URL. The fetch is identical; only the wording differs. */
  isPullRequest?: boolean;
};

/** Conservative synchronous validation for a branch or tag passed to `git clone --branch`.
 * It mirrors Git's forbidden refname forms without invoking a repository or a shell. */
export function isSafeGitRefName(value: string): boolean {
  return value.length > 0 && value.length <= 255 &&
    value !== "@" &&
    !/^[.\/-]|[./]$|[\s\u0000-\u001f\u007f~^:?*\[\\]|\.\.|\/\/|@\{|(?:^|\/)\.|(?:^|\/)[^/]*\.lock(?:\/|$)/i.test(value);
}

export type PublicGitHubIssue = {
  title: string;
  body: string;
};

type ResolvedRepositorySource = {
  kind: "local" | "github";
  repoRoot: string;
  diagnostic?: ScanDiagnostic | undefined;
};

export class RepositorySourceError extends Error {
  override name = "RepositorySourceError";
}

/**
 * The same helper is used to parse a task URL and to ask "is this a task URL at all?" — and
 * in the second position throwing was wrong twice over: it made every probe site wrap itself
 * in try/catch, and one that forgot printed a Node stack instead of a one-line error.
 * Callers that only need the boolean use this; callers that need the diagnosis parse.
 */
export function tryParseGitHubIssueSource(input: string): ParsedGitHubIssueSource | undefined {
  try {
    return parseGitHubIssueSource(input);
  } catch {
    return undefined;
  }
}

/**
 * Hosts and decorations a browser or API client adds that carry no meaning for us: `www.`
 * is the same site, `api.` is the same issue behind a different path shape, and `?plain=1`
 * or `#issuecomment-123` are viewer state. Rejecting these sent people to hand-edit a URL
 * they had just copied, so they are rewritten to the canonical form instead. Everything
 * genuinely ambiguous — other hosts, credentials, ports — still fails.
 */
function canonicalizeGitHubTaskUrl(url: URL): URL | undefined {
  const canonical = new URL(url.href);
  // Viewer state, never part of the identity of an issue.
  canonical.search = "";
  canonical.hash = "";

  const hostname = canonical.hostname.toLowerCase();
  if (hostname === "api.github.com") {
    // https://api.github.com/repos/owner/repo/issues/123 -> the page it represents.
    const segments = canonical.pathname.split("/").filter(Boolean);
    if (segments.length !== 5 || segments[0] !== "repos") return undefined;
    const kind = (segments[3] ?? "").toLowerCase();
    if (kind !== "issues" && kind !== "pulls") return undefined;
    return new URL(
      `https://github.com/${segments[1]}/${segments[2]}/${kind === "pulls" ? "pull" : "issues"}/${segments[4]}`
    );
  }
  if (hostname === "www.github.com") {
    canonical.hostname = "github.com";
  }
  return canonical;
}

export function parseGitHubIssueSource(input: string): ParsedGitHubIssueSource | undefined {
  const trimmed = input.trim();
  const looksLikeStandaloneGitHubUrl =
    /^https?:\/\/(?:[^/@\s]+@)?(?:www\.|api\.)?github\.com[\\/]\S+$/i.test(trimmed);
  // Pull request URLs are accepted alongside issue URLs. Agents and humans paste them
  // constantly — "map what this PR is about" is a more common starting point than an issue
  // link — and GitHub serves a PR's title and body from the same /issues/N endpoint, so
  // this costs one path segment. Compare, tree, discussion and file URLs stay rejected:
  // they carry no task text to rank against.
  const looksLikeGitHubTask =
    /^https?:\/\/(?:[^/@\s]+@)?(?:www\.|api\.)?github\.com[\\/]/i.test(trimmed) &&
    /[\\/](?:issues|pulls?)(?:[\\/]|%(?:2f|5c))/i.test(trimmed);
  if (!looksLikeGitHubTask) {
    if (looksLikeStandaloneGitHubUrl) {
      throw new RepositorySourceError(
        "Only canonical public GitHub issue and pull request URLs are supported as --issue input. " +
        "Discussion, compare, tree, and file URLs are not fetched; use --diff on a local checkout or paste the task text."
      );
    }
    return undefined;
  }
  if (
    /[\u0000-\u001f\u007f]/.test(input) ||
    trimmed.includes("\\") ||
    /%(?:2f|5c)/i.test(trimmed)
  ) {
    throw new RepositorySourceError(
      'GitHub issue and pull request URLs must use canonical forms such as "https://github.com/owner/repository/issues/123" or "/pull/123".'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RepositorySourceError(
      'GitHub issue and pull request URLs must use canonical forms such as "https://github.com/owner/repository/issues/123" or "/pull/123".'
    );
  }

  const url = canonicalizeGitHubTaskUrl(parsed);
  if (
    !url ||
    parsed.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password
  ) {
    throw new RepositorySourceError(
      'Only canonical public GitHub issue and pull request URLs are supported: "https://github.com/owner/repository/issues/123" or "/pull/123".'
    );
  }

  const segments = url.pathname.split("/").filter(Boolean);
  const owner = segments[0] ?? "";
  const rawRepository = segments[1] ?? "";
  const repository = rawRepository.toLowerCase().endsWith(".git") ? rawRepository.slice(0, -4) : rawRepository;
  const kindSegment = (segments[2] ?? "").toLowerCase();
  const rawNumber = segments[3] ?? "";
  const number = Number(rawNumber);
  if (
    segments.length !== 4 ||
    (kindSegment !== "issues" && kindSegment !== "pull") ||
    !GITHUB_NAME.test(owner) ||
    !GITHUB_NAME.test(repository) ||
    !/^[1-9]\d*$/.test(rawNumber) ||
    !Number.isSafeInteger(number)
  ) {
    throw new RepositorySourceError(
      'GitHub issue URLs must use the form "https://github.com/owner/repository/issues/123", ' +
      'and pull request URLs "https://github.com/owner/repository/pull/123".'
    );
  }

  const repositoryUrl = `https://github.com/${owner}/${repository}`;
  const isPullRequest = kindSegment === "pull";
  return {
    owner,
    repository,
    number,
    isPullRequest,
    displayUrl: `${repositoryUrl}/${isPullRequest ? "pull" : "issues"}/${number}`,
    repositoryUrl
  };
}

export async function fetchPublicGitHubIssue(
  source: ParsedGitHubIssueSource,
  fetchImplementation: typeof fetch = fetch
): Promise<PublicGitHubIssue> {
  const apiUrl =
    `https://api.github.com/repos/${encodeURIComponent(source.owner)}/` +
    `${encodeURIComponent(source.repository)}/issues/${source.number}`;
  let response: Response;
  try {
    response = await fetchImplementation(apiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "fixmap-cli",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      redirect: "error",
      signal: AbortSignal.timeout(ISSUE_FETCH_TIMEOUT_MS)
    });
  } catch (error) {
    const timedOut =
      (error as { name?: unknown }).name === "AbortError" ||
      (error as { name?: unknown }).name === "TimeoutError";
    throw new RepositorySourceError(
      `Could not fetch public GitHub issue "${source.displayUrl}": ` +
      (timedOut
        ? `the request exceeded the ${ISSUE_FETCH_TIMEOUT_MS / 1000}-second timeout.`
        : "the GitHub API request failed.")
    );
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new RepositorySourceError(
        `Could not fetch public GitHub issue "${source.displayUrl}": ` +
        "issue was not found or is not publicly accessible."
      );
    }
    if (
      response.status === 403 &&
      response.headers.get("x-ratelimit-remaining") === "0"
    ) {
      throw new RepositorySourceError(
        `Could not fetch public GitHub issue "${source.displayUrl}": ` +
        "GitHub's anonymous API rate limit is exhausted; retry later or paste the issue text directly."
      );
    }
    throw new RepositorySourceError(
      `Could not fetch public GitHub issue "${source.displayUrl}": ` +
      `GitHub API returned HTTP ${response.status}.`
    );
  }

  const rawPayload = await response.text();
  if (rawPayload.length > MAX_GITHUB_API_RESPONSE_CHARS) {
    throw new RepositorySourceError(
      `Could not fetch public GitHub issue "${source.displayUrl}": ` +
      "GitHub API response exceeded the safe size limit."
    );
  }

  let payload: {
    title?: unknown;
    body?: unknown;
    pull_request?: unknown;
  };
  try {
    payload = JSON.parse(rawPayload) as typeof payload;
  } catch {
    throw new RepositorySourceError(
      `Could not fetch public GitHub issue "${source.displayUrl}": ` +
      "GitHub API returned an invalid response."
    );
  }
  // A /pull/N URL is expected to come back as a pull request; an /issues/N URL that does
  // is a number collision GitHub resolves to the pull request, and the caller should know
  // they got something other than what they typed.
  if (payload.pull_request && !source.isPullRequest) {
    throw new RepositorySourceError(
      `"${source.displayUrl}" resolves to a pull request, not an issue. ` +
      `Use "${source.repositoryUrl}/pull/${source.number}" to plan from it.`
    );
  }
  if (typeof payload.title !== "string" || !payload.title.trim()) {
    throw new RepositorySourceError(
      `Could not fetch public GitHub issue "${source.displayUrl}": ` +
      "GitHub API response did not include an issue title."
    );
  }

  return {
    title: payload.title.trim(),
    body: typeof payload.body === "string" ? payload.body.trim() : ""
  };
}

export function buildIsolatedGitEnvironment(
  inheritedEnvironment: NodeJS.ProcessEnv,
  homeDirectory: string,
  gitConfigPath: string
): NodeJS.ProcessEnv {
  const blockedEnvironmentNames = new Set([
    "GCM_INTERACTIVE",
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "HOME",
    "SSH_ASKPASS",
    "SSH_ASKPASS_REQUIRE",
    "SUDO_ASKPASS",
    "USERPROFILE",
    "XDG_CONFIG_HOME"
  ]);
  const sanitizedEnvironment = Object.fromEntries(
    Object.entries(inheritedEnvironment).filter(([name]) => {
      const uppercaseName = name.toUpperCase();
      return !uppercaseName.startsWith("GIT_") &&
        !blockedEnvironmentNames.has(uppercaseName);
    })
  );

  return {
    ...sanitizedEnvironment,
    GCM_INTERACTIVE: "Never",
    GIT_CONFIG_GLOBAL: gitConfigPath,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_TERMINAL_PROMPT: "0",
    HOME: homeDirectory,
    USERPROFILE: homeDirectory,
    XDG_CONFIG_HOME: homeDirectory
  };
}

export function parseRepositorySource(input: string): ParsedRepositorySource {
  let trimmed = input.trim();

  // A `file:` URL names a directory that is already on disk, and agents emit them routinely.
  // Rejecting it as "not a public HTTPS GitHub URL" described the wrong problem entirely.
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return { kind: "local", repoRoot: resolve(fileURLToPath(trimmed)) };
    } catch {
      throw new RepositorySourceError(
        `"${trimmed}" is not a usable file URL. Pass the directory path directly instead.`
      );
    }
  }

  // `git@github.com:owner/repository.git` is what GitHub's own clone box offers, and it
  // identifies exactly the repository the HTTPS URL does. FixMap only ever reads public
  // repositories over HTTPS, so this is a rewrite, not added SSH support.
  const scpStyle = trimmed.match(/^git@github\.com:([^/\s]+)\/(\S+?)(?:\.git)?\/?$/i);
  if (scpStyle) {
    trimmed = `https://github.com/${scpStyle[1]}/${scpStyle[2]}`;
  } else if (/^ssh:\/\/git@github\.com\//i.test(trimmed)) {
    trimmed = trimmed.replace(/^ssh:\/\/git@github\.com\//i, "https://github.com/").replace(/\.git\/?$/i, "");
  }

  const looksLikeUrl = URL_SCHEME.test(trimmed) || SCP_STYLE_REMOTE.test(trimmed);

  if (!looksLikeUrl) {
    if (/^github\.com[\\/]/i.test(trimmed)) {
      throw new RepositorySourceError(
        `GitHub repository URLs must start with "https://". Try "https://${trimmed.replaceAll("\\", "/")}".`
      );
    }
    return { kind: "local", repoRoot: resolve(input) };
  }
  if (
    /[\u0000-\u001f\u007f]/.test(input) ||
    trimmed.includes("\\") ||
    /%(?:2f|5c)/i.test(trimmed)
  ) {
    throw new RepositorySourceError(
      'Repository URLs must use the canonical form "https://github.com/owner/repository".'
    );
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new RepositorySourceError(
      'Repository URLs must use the form "https://github.com/owner/repository".'
    );
  }

  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || url.port) {
    throw new RepositorySourceError(
      'Only public HTTPS GitHub URLs are supported: "https://github.com/owner/repository".'
    );
  }
  if (url.username || url.password) {
    throw new RepositorySourceError(
      "GitHub repository URLs must not contain credentials. Use the public HTTPS URL instead."
    );
  }
  if (url.search || url.hash) {
    throw new RepositorySourceError(
      "GitHub repository URLs must not contain query parameters or fragments."
    );
  }

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 2) {
    throw new RepositorySourceError(
      "The GitHub URL must identify one repository. Branch, file, and subdirectory URLs are not supported."
    );
  }

  const owner = segments[0] ?? "";
  const rawRepository = segments[1] ?? "";
  const repository = rawRepository.toLowerCase().endsWith(".git")
    ? rawRepository.slice(0, -4)
    : rawRepository;
  if (!GITHUB_NAME.test(owner) || !GITHUB_NAME.test(repository)) {
    throw new RepositorySourceError(
      'Repository URLs must use the form "https://github.com/owner/repository".'
    );
  }

  const displayUrl = `https://github.com/${owner}/${repository}`;
  return {
    kind: "github",
    displayUrl,
    cloneUrl: `${displayUrl}.git`
  };
}

export async function buildReportForRepository(
  input: RepositoryPlanInput,
  dependencies: RepositorySourceDependencies = {}
): Promise<FixMapReport> {
  const issueSource = input.issueText
    ? parseGitHubIssueSource(input.issueText)
    : undefined;
  const repoInput = input.repo ?? issueSource?.repositoryUrl ?? process.cwd();
  const source = parseRepositorySource(repoInput);
  const localRepositoryUrl = issueSource && source.kind === "local"
    ? await findLocalGitHubRepositoryUrl(source.repoRoot)
    : undefined;
  if (
    issueSource &&
    ((source.kind === "github" &&
      source.displayUrl.toLowerCase() !== issueSource.repositoryUrl.toLowerCase()) ||
      (source.kind === "local" && localRepositoryUrl &&
        localRepositoryUrl.toLowerCase() !== issueSource.repositoryUrl.toLowerCase()))
  ) {
    const actualRepository = source.kind === "github" ? source.displayUrl : localRepositoryUrl;
    throw new RepositorySourceError(
      `GitHub issue "${issueSource.displayUrl}" belongs to ${issueSource.repositoryUrl}, ` +
      `but the scanned repository is ${actualRepository}. Remove --repo or use the matching repository.`
    );
  }
  if (
    source.kind === "github" &&
    (input.diffSpec !== undefined || input.baseRef !== undefined || input.headRef !== undefined || input.workingTree || input.includeUntracked)
  ) {
    // The clone is `--depth 1`, so there is no history for a range to resolve against. This
    // fails early and says why, rather than cloning for a minute and then reporting
    // `diff-unavailable` on refs that plainly exist upstream.
    throw new RepositorySourceError(
      "Git diff and working-tree options need a local checkout. A GitHub URL is fetched as a " +
      "single-commit shallow clone of the default branch, so it has no history for a diff range " +
      "to resolve against and no working tree to compare. Clone the repository and pass --repo " +
      "with a local path, or use --issue alone to rank against the default branch tip."
    );
  }

  let issueText = input.issueText;
  let issueDiagnostic: ScanDiagnostic | undefined;
  if (issueSource) {
    const fetchPublicIssue = dependencies.fetchPublicIssue ?? fetchPublicGitHubIssue;
    reportProgress(`fetching ${issueSource.displayUrl}`);
    const issue = await fetchPublicIssue(issueSource);
    const truncated = issue.body.length > MAX_GITHUB_ISSUE_BODY_CHARS;
    const body = issue.body.slice(0, MAX_GITHUB_ISSUE_BODY_CHARS);
    issueText = [issue.title, body].filter(Boolean).join("\n\n");
    issueDiagnostic = {
      code: issueSource.isPullRequest ? "remote-pull-fetched" : "remote-issue-fetched",
      severity: "info",
      message:
        `Fetched ${issueSource.displayUrl} anonymously and used its title` +
        (body ? " and body" : "") +
        " as task context" +
        (truncated
          ? `; the body was truncated to ${MAX_GITHUB_ISSUE_BODY_CHARS.toLocaleString("en-US")} characters.`
          : ".")
    };
  }

  // Read bundles before any checkout so a bad file fails fast and paths resolve from the caller.
  const evidenceSources: ReportEvidenceSource[] = [];
  for (const path of input.evidencePaths ?? []) {
    const bundle = await readEvidenceProviderBundle(path);
    evidenceSources.push({ provider: bundle.provider, documentSha256: bundle.documentSha256 });
  }
  const supplyChain = input.supplyChainPath ? readSupplyChainBundleFile(input.supplyChainPath, source.kind === "local" ? source.repoRoot : undefined) : undefined;

  return withRepositorySource(
    source,
    async (resolvedSource) => {
      reportProgress(`scanning ${resolvedSource.repoRoot}`);
      const embeddingProvider = input.semanticModelPath
        ? await withPersistentEmbeddingCache(
          await createLocalTransformersEmbeddingProvider({ modelPath: input.semanticModelPath }),
          { repositoryRoot: resolvedSource.repoRoot }
        )
        : undefined;
      const report = await buildFixMapReport({
        repoRoot: resolvedSource.repoRoot,
        issueText,
        diffSpec: input.diffSpec,
        baseRef: input.baseRef,
        headRef: input.headRef,
        workingTree: input.workingTree,
        includeUntracked: input.includeUntracked,
        useCache: input.useCache,
        limit: input.limit,
        exclude: input.exclude,
        internalExclude: input.internalExclude,
        embeddingProvider,
        ...(evidenceSources.length > 0 ? { evidenceSources } : {}),
        ...(input.sensitiveData ? { sensitiveData: true } : {}),
        ...(supplyChain ? { supplyChain } : {}),
        ...(input.atRef ? { atRef: input.atRef } : {})
      });
      reportProgress(`ranked ${report.contextFiles.length} context files`);
      const sourceDiagnostics = [issueDiagnostic, resolvedSource.diagnostic].filter(
        (diagnostic): diagnostic is ScanDiagnostic => diagnostic !== undefined
      );
      report.diagnostics.unshift(...sourceDiagnostics);
      return report;
    },
    dependencies,
    (report, cleanupError, temporaryRoot) => {
      report.diagnostics.push({
        code: "remote-checkout-cleanup-failed",
        severity: "warning",
        message:
          `The report completed, but FixMap could not remove temporary checkout "${temporaryRoot}": ` +
          `${errorDetail(cleanupError)}. Delete that directory manually when it is no longer locked.`
      });
    },
    input.checkoutRef
  );
}

export async function findLocalGitHubRepositoryUrl(repoRoot: string): Promise<string | undefined> {
  try {
    const { stdout } = await exec(
      "git",
      ["-C", repoRoot, "remote", "get-url", "origin"],
      { maxBuffer: GIT_MAX_BUFFER, windowsHide: true }
    );
    const remote = stdout.trim().replace(/\.git$/i, "");
    const match = remote.match(/(?:https?:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/\s]+)\/([^/\s]+)$/i);
    return match?.[1] && match[2]
      ? `https://github.com/${match[1]}/${match[2]}`
      : undefined;
  } catch {
    return undefined;
  }
}

export async function withRepositorySource<T>(
  source: ParsedRepositorySource,
  work: (source: ResolvedRepositorySource) => Promise<T>,
  dependencies: RepositorySourceDependencies = {},
  onCleanupFailure?: (result: T, cleanupError: unknown, temporaryRoot: string) => void,
  checkoutRef?: string
): Promise<T> {
  if (source.kind === "local") {
    if (!(await isDirectory(source.repoRoot))) {
      throw new RepositorySourceError(
        `Repository root "${source.repoRoot}" does not exist or is not a directory.`
      );
    }
    return work({ kind: "local", repoRoot: source.repoRoot });
  }

  const makeTemporaryDirectory = dependencies.makeTemporaryDirectory ?? mkdtemp;
  const removeTemporaryDirectory = dependencies.removeTemporaryDirectory ??
    ((path: string) => rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const clonePublicRepository = dependencies.clonePublicRepository ?? defaultClonePublicRepository;
  await sweepStaleTemporaryRepositories();
  const temporaryRoot = await makeTemporaryDirectory(join(tmpdir(), "fixmap-github-"));
  const checkoutRoot = join(temporaryRoot, "repository");
  const hooksDirectory = join(temporaryRoot, "disabled-hooks");
  let primaryError: unknown;
  let result: T | undefined;
  let completed = false;

  try {
    await mkdir(hooksDirectory, { recursive: true });

    let cloned: ClonedRepository;
    try {
      reportProgress(`cloning ${source.displayUrl}`);
      cloned = await clonePublicRepository(source.cloneUrl, checkoutRoot, hooksDirectory, checkoutRef);
      reportProgress(`cloned ${cloned.ref}@${cloned.revision}`);
    } catch (error) {
      throw new RepositorySourceError(
        `Could not fetch public GitHub repository "${source.displayUrl}": ${errorDetail(error)}.`
      );
    }

    const diagnostic: ScanDiagnostic = {
      code: "remote-repo-fetched",
      severity: "info",
      message:
        `Fetched ${source.displayUrl} at ${cloned.ref}@${cloned.revision} into an isolated ` +
        "temporary checkout; no repository hooks or scripts were run, and the checkout was removed after analysis."
    };

    result = await work({
      kind: "github",
      repoRoot: checkoutRoot,
      diagnostic
    });
    completed = true;
    return result;
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    try {
      await removeTemporaryDirectory(temporaryRoot);
    } catch (cleanupError) {
      if (completed) {
        onCleanupFailure?.(result as T, cleanupError, temporaryRoot);
      } else if (primaryError instanceof Error) {
        attachCleanupCause(primaryError, cleanupError);
      }
    }
  }
}

function attachCleanupCause(primaryError: Error, cleanupError: unknown): void {
  const existingCause = (primaryError as Error & { cause?: unknown }).cause;
  const cause = existingCause === undefined
    ? cleanupError
    : new AggregateError([existingCause, cleanupError], "Multiple cleanup failures followed the primary error.");
  try {
    Object.defineProperty(primaryError, "cause", {
      configurable: true,
      value: cause
    });
  } catch {
    // Preserve the original error even when a frozen error object cannot accept a cause.
  }
}

async function defaultClonePublicRepository(
  url: string,
  destination: string,
  hooksDirectory: string,
  checkoutRef?: string
): Promise<ClonedRepository> {
  const isolationRoot = dirname(hooksDirectory);
  const homeDirectory = join(isolationRoot, "isolated-home");
  const templateDirectory = join(isolationRoot, "empty-template");
  const gitConfigPath = join(isolationRoot, "empty-gitconfig");
  await Promise.all([
    mkdir(homeDirectory, { recursive: true }),
    mkdir(templateDirectory, { recursive: true }),
    writeFile(gitConfigPath, "", "utf8")
  ]);

  const gitEnvironment = buildIsolatedGitEnvironment(
    process.env,
    homeDirectory,
    gitConfigPath
  );
  const commonOptions = {
    env: gitEnvironment,
    maxBuffer: GIT_MAX_BUFFER,
    timeout: CLONE_TIMEOUT_MS,
    windowsHide: true
  };

  await exec(
    "git",
    [
      "-c", "credential.helper=",
      "-c", "http.extraHeader=",
      "-c", "http.sslVerify=true",
      "-c", `core.hooksPath=${hooksDirectory}`,
      "-c", "protocol.allow=never",
      "-c", "protocol.https.allow=always",
      "clone",
      "--quiet",
      "--depth", "1",
      "--single-branch",
      ...(checkoutRef ? ["--branch", checkoutRef] : []),
      "--no-tags",
      "--no-recurse-submodules",
      `--template=${templateDirectory}`,
      "--config", "credential.helper=",
      "--config", "http.extraHeader=",
      "--config", `core.hooksPath=${hooksDirectory}`,
      "--config", "core.fsmonitor=false",
      "--config", "core.symlinks=false",
      "--config", "filter.lfs.smudge=",
      "--config", "filter.lfs.required=false",
      "--",
      url,
      destination
    ],
    commonOptions
  );

  const { stdout: revisionOutput } = await exec(
    "git",
    ["-C", destination, "rev-parse", "--verify", "HEAD"],
    commonOptions
  );
  let ref = "HEAD";
  try {
    const { stdout: refOutput } = await exec(
      "git",
      ["-C", destination, "symbolic-ref", "--short", "HEAD"],
      commonOptions
    );
    ref = refOutput.trim() || ref;
  } catch {
    // Detached default branches are valid; the commit still identifies the fetched source.
  }

  return {
    ref,
    revision: revisionOutput.trim()
  };
}

const STALE_TEMPORARY_REPOSITORY_MS = 24 * 60 * 60 * 1000;

async function sweepStaleTemporaryRepositories(): Promise<void> {
  const temporaryDirectory = resolve(tmpdir());
  try {
    const entries = await readdir(temporaryDirectory, { withFileTypes: true });
    await Promise.all(entries
      .filter((entry) => entry.isDirectory() && /^fixmap-github-[A-Za-z0-9_-]+$/.test(entry.name))
      .map(async (entry) => {
        const target = resolve(temporaryDirectory, entry.name);
        if (dirname(target) !== temporaryDirectory) return;
        try {
          const metadata = await stat(target);
          if (Date.now() - metadata.mtimeMs > STALE_TEMPORARY_REPOSITORY_MS) {
            await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
          }
        } catch { /* Cleanup is best effort. */ }
      }));
  } catch { /* A locked temp directory must not block a report. */ }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function errorDetail(error: unknown): string {
  const candidate = error as {
    code?: unknown;
    killed?: unknown;
    message?: unknown;
    stderr?: unknown;
  };
  if (candidate.code === "ENOENT") {
    return "Git is not installed or is not available on PATH";
  }
  if (candidate.killed === true || candidate.code === "ETIMEDOUT") {
    return `the clone exceeded the ${CLONE_TIMEOUT_MS / 1000}-second timeout`;
  }

  const stderr = typeof candidate.stderr === "string" ? candidate.stderr : "";
  const message = typeof candidate.message === "string" ? candidate.message : String(error);
  const detail = stderr.split(/\r?\n/).find((line) => line.trim()) ?? message.split(/\r?\n/)[0] ?? "unknown error";
  const normalized = detail.trim().replace(/\s+/g, " ");
  if (
    /repository not found/i.test(normalized) ||
    /authentication failed/i.test(normalized) ||
    /terminal prompts disabled/i.test(normalized)
  ) {
    return "repository was not found or is not publicly accessible";
  }
  if (/needed a single revision/i.test(normalized) || /unknown revision.*head/i.test(normalized)) {
    return "repository has no default-branch commit to analyze";
  }
  return normalized;
}
