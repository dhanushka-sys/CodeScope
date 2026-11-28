export interface NormalizedGitHubRepo {
  readonly owner: string;
  readonly name: string;
  readonly url: string;
}

const VALID_OWNER = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const VALID_REPO_NAME = /^[a-z0-9_.-]{1,100}$/i;

export class InvalidGitHubUrlError extends Error {
  readonly code = "invalid_url" as const;

  constructor(message: string) {
    super(message);
    this.name = "InvalidGitHubUrlError";
  }
}

function hasDisallowedUrlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /[?#@\s]/.test(value);
}

/**
 * Normalizes and strictly validates a public GitHub repository URL.
 * Accepts canonical `https://github.com/owner/repo` URLs (with optional trailing `/` or `.git`).
 */
export function normalizeGitHubRepositoryUrl(input: string): NormalizedGitHubRepo {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new InvalidGitHubUrlError("Enter a public GitHub repository URL (e.g. https://github.com/owner/repo).");
  }

  if (hasDisallowedUrlChar(trimmed)) {
    throw new InvalidGitHubUrlError("Use a clean GitHub repository URL like https://github.com/owner/repo.");
  }

  const candidate = /^github\.com\//i.test(trimmed) ? `https://${trimmed}` : trimmed;
  const match = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(candidate);

  if (!match) {
    throw new InvalidGitHubUrlError("Only public GitHub repository URLs (https://github.com/owner/repo) are supported.");
  }

  const [, owner, name] = match;
  if (
    !owner ||
    !name ||
    !VALID_OWNER.test(owner) ||
    !VALID_REPO_NAME.test(name) ||
    name === "." ||
    name === ".." ||
    name.toLowerCase().endsWith(".git")
  ) {
    throw new InvalidGitHubUrlError("The GitHub owner or repository name is invalid.");
  }

  return {
    owner,
    name,
    url: `https://github.com/${owner}/${name}`,
  };
}
