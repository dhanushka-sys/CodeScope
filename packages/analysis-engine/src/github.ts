import { Readable } from "node:stream";
import {
  ArchiveValidationError,
  readRepositoryArchive,
  resolveArchiveLimits,
  type ArchiveLimits,
  type RepositoryArchive,
} from "./archive.js";

const GITHUB_WEB_ORIGIN = "https://github.com";
const GITHUB_API_ORIGIN = "https://api.github.com";
const GITHUB_ARCHIVE_ORIGIN = "https://codeload.github.com";
const MAX_METADATA_BYTES = 128 * 1024;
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
}

export interface GitHubImportOptions {
  readonly limits?: Partial<ArchiveLimits>;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

export interface GitHubImport {
  readonly repository: PinnedGitHubRepository;
  readonly archive: RepositoryArchive;
}

type GitHubImportErrorCode =
  | "invalid_url"
  | "not_public"
  | "invalid_response"
  | "unsafe_redirect"
  | "rate_limited"
  | "timeout"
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
): Promise<Response> {
  const response = await fetcher(url, {
    method: "GET",
    redirect: "manual",
    signal,
    headers: {
      accept,
      "accept-encoding": "identity",
      "user-agent": "CodeScope",
    },
  });
  if (response.redirected || (response.url && response.url !== new URL(url).href)) {
    await discardResponse(response);
    throw new GitHubImportError("unsafe_redirect", "The GitHub request followed an unexpected redirect.");
  }
  return response;
}

async function requireSuccess(response: Response, repositoryLookup = false): Promise<void> {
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
  if (repositoryLookup && response.status === 404) {
    throw new GitHubImportError("not_public", "GitHub did not expose this repository as a public repository.");
  }
  if (response.status >= 300 && response.status < 400) {
    throw new GitHubImportError("unsafe_redirect", "GitHub returned an unexpected redirect.");
  }
  throw new GitHubImportError("github_error", `GitHub returned HTTP ${response.status} during import.`);
}

async function readMetadata(response: Response): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of responseBytes(response)) {
    size += chunk.byteLength;
    if (size > MAX_METADATA_BYTES) {
      throw new GitHubImportError("invalid_response", "GitHub metadata exceeded the response limit.");
    }
    chunks.push(Buffer.from(chunk));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch (error) {
    throw new GitHubImportError("invalid_response", "GitHub returned invalid JSON metadata.", { cause: error });
  }
  const metadata = asObject(parsed);
  if (!metadata) {
    throw new GitHubImportError("invalid_response", "GitHub returned unexpected metadata.");
  }
  return metadata;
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
): Promise<PinnedGitHubRepository> {
  const repositoryResponse = await request(
    fetcher,
    `${GITHUB_API_ORIGIN}/repos/${location.owner}/${location.name}`,
    signal,
    "application/vnd.github+json",
  );
  await requireSuccess(repositoryResponse, true);
  const metadata = await readMetadata(repositoryResponse);
  if (metadata.private !== false || metadata.visibility !== "public") {
    throw new GitHubImportError("not_public", "Only public GitHub repositories can be imported.");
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

  return {
    id,
    owner,
    name,
    url: `${GITHUB_WEB_ORIGIN}/${owner}/${name}`,
    defaultBranch,
    commitSha: commit.sha.toLowerCase(),
  };
}

async function fetchArchive(
  fetcher: typeof fetch,
  { owner, name, commitSha }: PinnedGitHubRepository,
  signal: AbortSignal,
): Promise<Response> {
  const response = await request(
    fetcher,
    `${GITHUB_API_ORIGIN}/repos/${owner}/${name}/tarball/${commitSha}`,
    signal,
    "application/vnd.github+json",
  );
  if (response.status !== 302) {
    await requireSuccess(response);
    return response;
  }

  const location = response.headers.get("location");
  await discardResponse(response);
  const permittedLocations = ["legacy.tar.gz", "tar.gz"].map(
    (format) => `${GITHUB_ARCHIVE_ORIGIN}/${owner}/${name}/${format}/${commitSha}`.toLowerCase(),
  );
  if (!location || !permittedLocations.includes(location.toLowerCase())) {
    throw new GitHubImportError("unsafe_redirect", "The archive redirect did not identify the same GitHub repository and commit.");
  }

  const archive = await request(fetcher, location, signal, "application/octet-stream");
  await requireSuccess(archive);
  return archive;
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const repository = await resolveRepository(fetcher, location, controller.signal);
    const response = await fetchArchive(fetcher, repository, controller.signal);
    const declaredSize = response.headers.get("content-length");
    if (declaredSize !== null && Number(declaredSize) > limits.maxCompressedBytes) {
      await discardResponse(response);
      throw new ArchiveValidationError("LIMIT_EXCEEDED", "The compressed download exceeds the configured byte limit.");
    }

    const source = Readable.from(responseBytes(response), { objectMode: false, signal: controller.signal });
    const archive = await readRepositoryArchive(source, limits);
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
  }
}
