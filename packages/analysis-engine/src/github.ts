import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import {
  ArchiveValidationError,
  isSourceFile,
  readRepositoryArchive,
  resolveArchiveLimits,
  type ArchiveLimits,
  type ArchiveFile,
  type RepositoryArchive,
} from "./archive.js";

const GITHUB_WEB_ORIGIN = "https://github.com";
const GITHUB_API_ORIGIN = "https://api.github.com";
const GITHUB_ARCHIVE_ORIGIN = "https://codeload.github.com";
const MAX_METADATA_BYTES = 128 * 1024;
const MAX_REPOSITORY_PAGE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;

export interface GitHubRepositoryLocation {
  readonly owner: string;
  readonly name: string;
  readonly url: string;
}

export interface PinnedGitHubRepository extends GitHubRepositoryLocation {
  readonly id: number;
  readonly defaultBranch: string;
  readonly commitSha: string;
  readonly description?: string;
}

export interface GitHubImportOptions {
  readonly limits?: Partial<ArchiveLimits>;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  readonly accessToken?: string;
  readonly sourceFallback?: boolean;
}

export interface GitHubAccessibleRepository {
  readonly id: number;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly private: boolean;
  readonly defaultBranch: string | null;
  readonly url: string;
}

export interface GitHubRepositoryList {
  readonly repositories: readonly GitHubAccessibleRepository[];
  readonly truncated: boolean;
}

export interface GitHubImport {
  readonly repository: PinnedGitHubRepository;
  readonly archive: RepositoryArchive;
}

type GitHubImportErrorCode =
  | "invalid_url"
  | "repository_unavailable"
  | "not_public"
  | "invalid_response"
  | "metadata_limit"
  | "resource_limit"
  | "unsafe_redirect"
  | "rate_limited"
  | "timeout"
  | "unauthorized"
  | "forbidden"
  | "github_error";

export class GitHubImportError extends Error {
  constructor(
    readonly code: GitHubImportErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "GitHubImportError";
  }
}

export function parseGitHubRepositoryUrl(input: string): GitHubRepositoryLocation {
  const [matched, owner, name] = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/?$/i.exec(input) ?? [];
  if (matched !== input || !owner || !name) {
    throw new GitHubImportError("invalid_url", "Use a GitHub repository URL of the form https://github.com/owner/repository.");
  }

  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner) ||
    name.length > 100 ||
    name === "." ||
    name === ".." ||
    name.toLowerCase().endsWith(".git")
  ) {
    throw new GitHubImportError("invalid_url", "The GitHub owner or repository name is invalid.");
  }

  return { owner, name, url: `${GITHUB_WEB_ORIGIN}/${owner}/${name}` };
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

async function discardResponse(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

async function* responseBytes(response: Response): AsyncGenerator<Uint8Array> {
  if (!response.body) {
    throw new GitHubImportError("invalid_response", "GitHub returned an empty response.");
  }

  const reader = response.body.getReader();
  let complete = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        complete = true;
        return;
      }
      yield chunk.value;
    }
  } finally {
    if (!complete) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}

async function rejectUnexpectedEncoding(response: Response): Promise<void> {
  const encoding = response.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") {
    await discardResponse(response);
    throw new GitHubImportError("invalid_response", "GitHub returned an unexpected HTTP content encoding.");
  }
}

async function request(
  fetcher: typeof fetch,
  url: string,
  signal: AbortSignal,
  accept: string,
  accessToken?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    accept,
    "accept-encoding": "identity",
    "user-agent": "CodeScope",
  };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const response = await fetcher(url, {
    method: "GET",
    redirect: "manual",
    signal,
    headers,
  });
  if (response.redirected || (response.url && response.url !== new URL(url).href)) {
    await discardResponse(response);
    throw new GitHubImportError("unsafe_redirect", "The GitHub request followed an unexpected redirect.");
  }
  return response;
}

async function requireSuccess(response: Response, repositoryLookup?: "connected" | "public"): Promise<void> {
  if (response.status === 200) {
    await rejectUnexpectedEncoding(response);
    return;
  }

  await discardResponse(response);
  const rateLimited = response.status === 429 || (
    response.status === 403 &&
    (response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0")
  );
  if (rateLimited) {
    throw new GitHubImportError("rate_limited", "GitHub rate-limited the import. Try again later.");
  }
  if (response.status === 401) {
    throw new GitHubImportError("unauthorized", "GitHub rejected the repository authorization. Reconnect and try again.");
  }
  if (response.status === 403) {
    throw new GitHubImportError("forbidden", "GitHub denied access. Check that the app installation can read this repository.");
  }
  if (repositoryLookup && response.status === 404) {
    if (repositoryLookup === "connected") {
      throw new GitHubImportError("repository_unavailable", "GitHub could not find this repository with the current connection. Check the URL or connect the GitHub account that has access.");
    }
    throw new GitHubImportError("not_public", "Check the repository URL. For a private repository, connect the GitHub account where CodeScope is installed.");
  }
  if (response.status >= 300 && response.status < 400) {
    throw new GitHubImportError("unsafe_redirect", "GitHub returned an unexpected redirect.");
  }
  throw new GitHubImportError("github_error", `GitHub returned HTTP ${response.status} during import.`);
}

async function readJson(
  response: Response,
  maxBytes = MAX_METADATA_BYTES,
  limitError: () => Error = () => new GitHubImportError("invalid_response", "GitHub metadata exceeded the response limit."),
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of responseBytes(response)) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw limitError();
    }
    chunks.push(Buffer.from(chunk));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch (error) {
    throw new GitHubImportError("invalid_response", "GitHub returned invalid JSON metadata.", { cause: error });
  }
  return parsed;
}

async function readMetadata(response: Response): Promise<Record<string, unknown>> {
  const metadata = asObject(await readJson(response));
  if (!metadata) {
    throw new GitHubImportError("invalid_response", "GitHub returned unexpected metadata.");
  }
  return metadata;
}

export function isGitHubAccessToken(value: unknown): value is string {
  // Installation tokens are opaque bearer credentials and can change format.
  return typeof value === "string" && value.length > 0 && value.length <= 8192 &&
    /^[A-Za-z0-9._~+/-]+=*$/u.test(value) && !/\s/u.test(value);
}

function validateAccessToken(accessToken: string | undefined): string | undefined {
  if (accessToken === undefined) return undefined;
  if (!isGitHubAccessToken(accessToken)) {
    throw new GitHubImportError("unauthorized", "The GitHub repository authorization is invalid.");
  }
  return accessToken;
}

function encodeBranch(branch: string): string {
  const segments = branch.split("/");
  if (
    branch.length > 1_024 ||
    segments.some((part) => !part || part === "." || part === "..")
  ) {
    throw new GitHubImportError("invalid_response", "GitHub returned an invalid default branch.");
  }
  try {
    return segments.map(encodeURIComponent).join("/");
  } catch (error) {
    throw new GitHubImportError("invalid_response", "GitHub returned an invalid default branch.", { cause: error });
  }
}

async function resolveRepository(
  fetcher: typeof fetch,
  location: GitHubRepositoryLocation,
  signal: AbortSignal,
  accessToken?: string,
): Promise<PinnedGitHubRepository & { estimatedSizeKiB: number | undefined }> {
  const repositoryResponse = await request(
    fetcher,
    `${GITHUB_API_ORIGIN}/repos/${location.owner}/${location.name}`,
    signal,
    "application/vnd.github+json",
    accessToken,
  );
  await requireSuccess(repositoryResponse, accessToken ? "connected" : "public");
  const metadata = await readMetadata(repositoryResponse);
  if (metadata.private === true) {
    if (!accessToken) {
      throw new GitHubImportError("not_public", "Connect the CodeScope GitHub App to import private repositories.");
    }
  } else if (metadata.private !== false || metadata.visibility !== "public") {
    throw new GitHubImportError("not_public", "GitHub did not expose this repository to the current account.");
  }

  const owner = asObject(metadata.owner)?.login;
  const { id, name, default_branch: defaultBranch } = metadata;
  if (
    typeof owner !== "string" ||
    owner.toLowerCase() !== location.owner.toLowerCase() ||
    typeof name !== "string" ||
    name.toLowerCase() !== location.name.toLowerCase() ||
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof defaultBranch !== "string"
  ) {
    throw new GitHubImportError("invalid_response", "GitHub metadata did not identify the requested repository.");
  }

  const refResponse = await request(
    fetcher,
    `${GITHUB_API_ORIGIN}/repos/${owner}/${name}/git/ref/heads/${encodeBranch(defaultBranch)}`,
    signal,
    "application/vnd.github+json",
    accessToken,
  );
  await requireSuccess(refResponse);
  const ref = await readMetadata(refResponse);
  const commit = asObject(ref.object);
  if (
    ref.ref !== `refs/heads/${defaultBranch}` ||
    commit?.type !== "commit" ||
    typeof commit.sha !== "string" ||
    commit.sha.length !== 40 ||
    !/^[a-f0-9]{40}$/i.test(commit.sha)
  ) {
    throw new GitHubImportError("invalid_response", "GitHub did not resolve the default branch to a full commit SHA.");
  }

  const description = typeof metadata.description === "string" && metadata.description.trim().length > 0
    ? metadata.description.trim().slice(0, 600)
    : undefined;

  return {
    id,
    owner,
    name,
    url: `${GITHUB_WEB_ORIGIN}/${owner}/${name}`,
    defaultBranch,
    commitSha: commit.sha.toLowerCase(),
    ...(description ? { description } : {}),
    estimatedSizeKiB: typeof metadata.size === "number" ? metadata.size : undefined,
  };
}

async function fetchArchive(
  fetcher: typeof fetch,
  { owner, name, commitSha }: PinnedGitHubRepository,
  signal: AbortSignal,
  accessToken?: string,
): Promise<Response> {
  const response = await request(
    fetcher,
    `${GITHUB_API_ORIGIN}/repos/${owner}/${name}/tarball/${commitSha}`,
    signal,
    "application/vnd.github+json",
    accessToken,
  );
  if (response.status !== 302) {
    await requireSuccess(response);
    return response;
  }

  const location = response.headers.get("location");
  await discardResponse(response);
  const target = location ? URL.parse(location) : null;
  const permittedPaths = ["legacy.tar.gz", "tar.gz"].map(
    (format) => `/${owner}/${name}/${format}/${commitSha}`.toLowerCase(),
  );
  const signedDownload = accessToken && target && /^\?token=[A-Za-z0-9._~%+/-]+={0,2}$/u.test(target.search);
  if (
    !target || target.origin !== GITHUB_ARCHIVE_ORIGIN || target.username || target.password || target.hash ||
    !permittedPaths.includes(target.pathname.toLowerCase()) || (target.search && !signedDownload)
  ) {
    throw new GitHubImportError("unsafe_redirect", "The archive redirect did not identify the same GitHub repository and commit.");
  }

  const archive = await request(fetcher, target.href, signal, "application/octet-stream");
  await requireSuccess(archive);
  return archive;
}

async function fetchGitTreeSource(
  fetcher: typeof fetch,
  repository: PinnedGitHubRepository,
  limits: ArchiveLimits,
  signal: AbortSignal,
  accessToken?: string,
): Promise<RepositoryArchive> {
  const base = `${GITHUB_API_ORIGIN}/repos/${repository.owner}/${repository.name}/git`;
  const get = async (path: string) => {
    const response = await request(fetcher, `${base}/${path}`, signal, "application/vnd.github+json", accessToken);
    await requireSuccess(response);
    return response;
  };
  const commit = asObject(await readJson(await get(`commits/${repository.commitSha}`)));
  const treeSha = asObject(commit?.tree)?.sha;
  if (commit?.sha !== repository.commitSha || typeof treeSha !== "string" || !/^[a-f0-9]{40}$/u.test(treeSha)) {
    throw new GitHubImportError("invalid_response", "GitHub did not return the pinned commit’s source tree.");
  }
  const maxTreeBytes = 8 * 1024 * 1024;
  const tree = asObject(await readJson(await get(`trees/${treeSha}?recursive=1`), maxTreeBytes,
    () => new GitHubImportError(
      "metadata_limit",
      "This repository exceeds CodeScope's supported Git-tree metadata limit (8 MiB). Import analysis could not start; use a smaller repository.",
    )));
  if (tree?.truncated === true) {
    throw new GitHubImportError(
      "metadata_limit",
      "GitHub truncated this repository's source tree because it exceeded the supported metadata limit. CodeScope could not safely analyze the repository.",
    );
  }
  if (tree?.sha !== treeSha || !Array.isArray(tree.tree) || tree.truncated !== false) {
    throw new GitHubImportError("invalid_response", "GitHub returned an invalid repository tree.");
  }
  if (tree.tree.length > limits.maxEntries) {
    throw new GitHubImportError(
      "resource_limit",
      `This repository exceeds CodeScope's retained Git-tree entry limit of ${limits.maxEntries} entries.`,
    );
  }

  const selected: { path: string; sha: string; size: number }[] = [];
  let filesSeen = 0;
  let bytes = 0;
  for (const value of tree.tree) {
    const entry = asObject(value);
    if (entry?.type !== "blob") continue;
    filesSeen += 1;
    const { path, sha, size, mode } = entry;
    if (typeof path !== "string" || typeof sha !== "string" || !/^[a-f0-9]{40}$/u.test(sha) ||
      typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
      throw new GitHubImportError("invalid_response", "GitHub returned an invalid repository file entry.");
    }
    if ((mode !== "100644" && mode !== "100755") || !isSourceFile(path) || size > limits.maxFileBytes) continue;
    bytes += size;
    if (selected.length === limits.maxFiles) {
      throw new GitHubImportError(
        "resource_limit",
        `This repository exceeds CodeScope's retained file limit of ${limits.maxFiles} source files.`,
      );
    }
    if (bytes > limits.maxCompressedBytes) {
      throw new GitHubImportError(
        "resource_limit",
        `This repository exceeds CodeScope's selected Git source limit of ${limits.maxCompressedBytes} bytes.`,
      );
    }
    selected.push({ path, sha, size });
  }

  const files: ArchiveFile[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  // Use a bounded number of concurrent requests for the selected blobs.
  const pending = selected.values();
  await Promise.all(Array.from({ length: Math.min(6, selected.length) }, async () => {
    for (const { path, sha, size } of pending) {
      const blob = asObject(await readJson(await get(`blobs/${sha}`), size * 2 + 4096));
      if (blob?.sha !== sha || blob.size !== size || blob.encoding !== "base64" || typeof blob.content !== "string") {
        throw new GitHubImportError("invalid_response", "GitHub returned an invalid source blob.");
      }
      const content = Buffer.from(blob.content, "base64");
      const digest = createHash("sha1").update(`blob ${size}\0`).update(content).digest("hex");
      if (content.length !== size || digest !== sha) {
        throw new GitHubImportError("invalid_response", "GitHub returned source that did not match the pinned commit.");
      }
      try {
        const text = decoder.decode(content);
        if (!text.includes("\0")) files.push({ path, text, byteLength: size });
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
  }));
  files.sort((left, right) => (left.path < right.path ? -1 : Number(left.path > right.path)));
  return {
    files,
    metrics: {
      source: "git-tree",
      compressedBytes: 0,
      expandedBytes: files.reduce((total, file) => total + file.byteLength, 0),
      entryCount: tree.tree.length,
      retainedFileCount: files.length,
      skippedFileCount: filesSeen - files.length,
    },
  };
}

export async function importGitHubRepository(
  input: string,
  options: GitHubImportOptions = {},
): Promise<GitHubImport> {
  const location = parseGitHubRepositoryUrl(input);
  const limits = resolveArchiveLimits(options.limits);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new RangeError("GitHub import timeout must be between 1 and 300,000 milliseconds.");
  }

  const fetcher = options.fetch ?? fetch;
  const accessToken = validateAccessToken(options.accessToken);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { estimatedSizeKiB, ...repository } = await resolveRepository(fetcher, location, controller.signal, accessToken);
    let archive: RepositoryArchive;
    // GitHub's repository size includes history, so only preempt clearly large downloads.
    if (options.sourceFallback && (estimatedSizeKiB ?? 0) * 1024 > 2 * limits.maxCompressedBytes) {
      archive = await fetchGitTreeSource(fetcher, repository, limits, controller.signal, accessToken);
    } else {
      try {
        const response = await fetchArchive(fetcher, repository, controller.signal, accessToken);
        const declaredSize = response.headers.get("content-length");
        if (declaredSize !== null && Number(declaredSize) > limits.maxCompressedBytes) {
          await discardResponse(response);
          throw new ArchiveValidationError("LIMIT_EXCEEDED", "The compressed download exceeds the configured byte limit.");
        }
        const source = Readable.from(responseBytes(response), { objectMode: false, signal: controller.signal });
        archive = await readRepositoryArchive(source, limits, options.sourceFallback);
      } catch (error) {
        if (!options.sourceFallback || !(error instanceof ArchiveValidationError) || error.code !== "LIMIT_EXCEEDED") throw error;
        archive = await fetchGitTreeSource(fetcher, repository, limits, controller.signal, accessToken);
      }
    }
    controller.signal.throwIfAborted();
    return { repository, archive };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new GitHubImportError("timeout", "The GitHub import exceeded its configured timeout.", { cause: error });
    }
    if (error instanceof GitHubImportError || error instanceof ArchiveValidationError) {
      throw error;
    }
    throw new GitHubImportError("github_error", "The GitHub import could not be completed.", { cause: error });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

const MAX_REPOSITORY_PAGES = 5;

function nextRepositoryPage(linkHeader: string | null, endpoint: "/user/repos" | "/installation/repositories"): string | undefined {
  const match = /<([^>]+)>;\s*rel="next"/u.exec(linkHeader ?? "");
  const link = match?.[1];
  if (!link) return undefined;

  let url: URL;
  try {
    url = new URL(link);
  } catch (error) {
    throw new GitHubImportError("invalid_response", "GitHub returned an invalid repository pagination link.", { cause: error });
  }
  if (
    url.origin !== GITHUB_API_ORIGIN ||
    url.pathname !== endpoint ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new GitHubImportError("unsafe_redirect", "GitHub returned an unsafe repository pagination link.");
  }
  return url.href;
}

function parseAccessibleRepository(value: unknown): GitHubAccessibleRepository {
  const item = asObject(value);
  const owner = asObject(item?.owner);
  const id = item?.id;
  const name = item?.name;
  const ownerLogin = owner?.login;
  const isPrivate = item?.private;
  const defaultBranch = item?.default_branch;
  if (
    !item ||
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof ownerLogin !== "string" ||
    typeof name !== "string" ||
    typeof isPrivate !== "boolean" ||
    !(typeof defaultBranch === "string" || defaultBranch === null)
  ) {
    throw new GitHubImportError("invalid_response", "GitHub returned an invalid repository listing.");
  }
  return {
    id,
    owner: ownerLogin,
    name,
    fullName: `${ownerLogin}/${name}`,
    private: isPrivate,
    defaultBranch,
    url: `${GITHUB_WEB_ORIGIN}/${ownerLogin}/${name}`,
  };
}

async function listRepositories(
  tokenInput: string,
  endpoint: "/user/repos" | "/installation/repositories",
  options: { readonly timeoutMs?: number; readonly fetch?: typeof fetch } = {},
): Promise<GitHubRepositoryList> {
  const accessToken = validateAccessToken(tokenInput);
  if (!accessToken) {
    throw new GitHubImportError("unauthorized", "A GitHub authorization is required.");
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new RangeError("GitHub import timeout must be between 1 and 300,000 milliseconds.");
  }

  const fetcher = options.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const repositories: GitHubAccessibleRepository[] = [];
  const query = endpoint === "/user/repos" ? "visibility=all&sort=updated&" : "";
  let url: string | undefined = `${GITHUB_API_ORIGIN}${endpoint}?${query}per_page=100&page=1`;
  let pages = 0;
  try {
    while (url && pages < MAX_REPOSITORY_PAGES) {
      const response = await request(fetcher, url, controller.signal, "application/vnd.github+json", accessToken);
      await requireSuccess(response);
      const value = await readJson(response, MAX_REPOSITORY_PAGE_BYTES);
      const payload = endpoint === "/installation/repositories"
        ? asObject(value)?.repositories
        : value;
      if (!Array.isArray(payload)) {
        throw new GitHubImportError("invalid_response", "GitHub returned an invalid repository listing.");
      }
      repositories.push(...payload.map(parseAccessibleRepository));
      url = nextRepositoryPage(response.headers.get("link"), endpoint);
      pages += 1;
    }
    return { repositories, truncated: url !== undefined };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new GitHubImportError("timeout", "The GitHub repository listing exceeded its configured timeout.", { cause: error });
    }
    if (error instanceof GitHubImportError) throw error;
    throw new GitHubImportError("github_error", "Could not list repositories for this GitHub connection.", { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

export async function listGitHubRepositories(
  tokenInput: string,
  options: { readonly timeoutMs?: number; readonly fetch?: typeof fetch } = {},
): Promise<GitHubRepositoryList> {
  return listRepositories(tokenInput, "/user/repos", options);
}

export async function listGitHubInstallationRepositories(
  tokenInput: string,
  options: { readonly timeoutMs?: number; readonly fetch?: typeof fetch } = {},
): Promise<GitHubRepositoryList> {
  return listRepositories(tokenInput, "/installation/repositories", options);
}
