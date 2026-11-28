import type { RepositoryRevision, SourceReference } from "@codescope/analysis-engine";

export type GitHubSourceLinkResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: string };

export interface FormattedSourceCoordinates {
  readonly lineRange: string;
  readonly columnRange: string;
  readonly utf16OffsetRange: string;
  readonly summary: string;
}

const VALID_OWNER = /^[A-Za-z0-9-]+$/;
const VALID_REPO_NAME = /^[A-Za-z0-9_.-]+$/;
const VALID_COMMIT_SHA = /^[a-f0-9]{40}$/i;
// oxlint-disable-next-line no-control-regex -- reject control characters in repository paths
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f\\:?#<>|"*]/;

export function isSafeRepositoryRelativePath(filePath: string): boolean {
  if (!filePath || filePath.startsWith("/") || filePath.endsWith("/") || UNSAFE_PATH_CHARS.test(filePath)) {
    return false;
  }
  const segments = filePath.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      return false;
    }
    try {
      const decoded = decodeURIComponent(segment);
      if (decoded === "." || decoded === ".." || /[/\\]/.test(decoded)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function hasValidSourceRange(reference: SourceReference): boolean {
  const { start, end } = reference.range;
  if (
    !Number.isSafeInteger(start.offset) ||
    !Number.isSafeInteger(start.line) ||
    !Number.isSafeInteger(start.column) ||
    !Number.isSafeInteger(end.offset) ||
    !Number.isSafeInteger(end.line) ||
    !Number.isSafeInteger(end.column)
  ) {
    return false;
  }
  if (start.offset < 0 || start.line < 1 || start.column < 1) return false;
  if (end.offset < start.offset || end.line < start.line || end.column < 1) return false;
  if (end.line === start.line && end.column < start.column) return false;
  return true;
}

/**
 * Generates a commit-pinned GitHub source URL only after strictly validating
 * repository metadata, full 40-char commit SHA, repository-relative path, and source coordinates.
 */
export function buildGitHubSourceLink(
  repository: RepositoryRevision,
  reference: SourceReference,
): GitHubSourceLinkResult {
  if (!VALID_OWNER.test(repository.owner)) {
    return { ok: false, reason: "Repository owner contains unsafe or invalid characters." };
  }
  if (!VALID_REPO_NAME.test(repository.name) || repository.name === "." || repository.name === "..") {
    return { ok: false, reason: "Repository name is invalid." };
  }
  if (!VALID_COMMIT_SHA.test(repository.commitSha)) {
    return { ok: false, reason: "Repository requires a full 40-character commit SHA." };
  }
  if (reference.repositoryId !== repository.id) {
    return { ok: false, reason: "Source reference belongs to a different repository ID." };
  }
  if (!VALID_COMMIT_SHA.test(reference.commitSha) || reference.commitSha.toLowerCase() !== repository.commitSha.toLowerCase()) {
    return { ok: false, reason: "Source reference commit SHA does not match the pinned repository commit." };
  }
  if (!isSafeRepositoryRelativePath(reference.path)) {
    return { ok: false, reason: "Source reference path failed repository-relative path validation." };
  }
  if (!hasValidSourceRange(reference)) {
    return { ok: false, reason: "Source reference coordinates are invalid." };
  }

  const commitSha = repository.commitSha.toLowerCase();
  const encodedPath = reference.path.split("/").map(encodeURIComponent).join("/");
  const { start, end } = reference.range;
  const inclusiveEndLine = end.line > start.line && end.column === 1 ? end.line - 1 : end.line;
  const lineAnchor = inclusiveEndLine > start.line ? `L${start.line}-L${inclusiveEndLine}` : `L${start.line}`;

  return {
    ok: true,
    url: `https://github.com/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/blob/${commitSha}/${encodedPath}#${lineAnchor}`,
  };
}

/**
 * Formats exact source coordinates preserving 1-based lines, 1-based columns,
 * 0-based UTF-16 offsets, and exclusive end positions.
 */
export function formatSourceCoordinates(reference: SourceReference): FormattedSourceCoordinates {
  const { start, end } = reference.range;
  const lineRange = start.line === end.line ? `Line ${start.line}` : `Lines ${start.line}–${end.line}`;
  const columnRange = start.line === end.line
    ? `Cols ${start.column}–${end.column} (excl. end)`
    : `${start.line}:${start.column} → ${end.line}:${end.column} (excl. end)`;
  const utf16OffsetRange = `UTF-16 [${start.offset}, ${end.offset})`;
  return {
    lineRange,
    columnRange,
    utf16OffsetRange,
    summary: `${reference.path} · ${start.line}:${start.column}–${end.line}:${end.column} · ${utf16OffsetRange}`,
  };
}
