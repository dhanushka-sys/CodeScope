import { NextResponse } from "next/server";
import {
  analyzeRepository,
  ArchiveValidationError,
  extractRepositoryProjectProfile,
  GitHubImportError,
  importRepositoryInventory,
} from "@codescope/analysis-engine";
import { InvalidGitHubUrlError, normalizeGitHubRepositoryUrl } from "../../../src/explorer/model/github-url";
import {
  createGitHubInstallationAccessToken,
  GitHubAppConfigurationError,
  getGitHubInstallationId,
  GitHubAppRequestError,
} from "../../../src/server/github-app";

import { getGitHubAccountSession } from "../../../src/server/github-account";
import { JsonRequestBodyError, readJsonRequestBody } from "../../../src/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_ANALYZE_REQUEST_BYTES = 16 * 1024;

interface AnalyzeRequestBody {
  readonly url: string;
  readonly includeImports?: unknown;
}

function statusForGitHubError(error: GitHubImportError): number {
  switch (error.code) {
    case "invalid_url":
      return 400;
    case "repository_unavailable":
    case "not_public":
      return 404;
    case "rate_limited":
      return 429;
    case "timeout":
      return 504;
    case "metadata_limit":
    case "resource_limit":
      return 413;
    case "unauthorized":
      return 401;
    case "forbidden":
      return 403;
    case "unsafe_redirect":
    case "invalid_response":
    case "github_error":
      return 502;
  }
}

function statusForArchiveError(error: ArchiveValidationError): number {
  switch (error.code) {
    case "LIMIT_EXCEEDED":
      return 413;
    case "INVALID_ARCHIVE":
    case "UNSAFE_ENTRY":
      return 422;
  }
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await readJsonRequestBody(request, MAX_ANALYZE_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof JsonRequestBodyError && error.code === "TOO_LARGE") {
      return NextResponse.json(
        { code: "REQUEST_TOO_LARGE", error: "Analysis request body exceeds the allowed size." },
        { status: 413, headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(
      { code: "INVALID_REQUEST", error: "Request body must be valid JSON with a GitHub repository URL." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody) || typeof (rawBody as AnalyzeRequestBody).url !== "string") {
    return NextResponse.json(
      { code: "invalid_url", error: "Provide a GitHub repository URL in the `url` field." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  const body = rawBody as AnalyzeRequestBody;

  let normalizedUrl: string;
  try {
    normalizedUrl = normalizeGitHubRepositoryUrl(body.url).url;
  } catch (error) {
    const message = error instanceof InvalidGitHubUrlError
      ? error.message
      : "Enter a valid GitHub repository URL (https://github.com/owner/repo).";
    return NextResponse.json({ code: "invalid_url", error: message }, { status: 400 });
  }

  const includeImports = body.includeImports === true;

  try {
    const account = getGitHubAccountSession(request);
    const installationId = account ? undefined : getGitHubInstallationId(request);
    const accessToken = account?.accessToken ?? (installationId ? await createGitHubInstallationAccessToken(installationId) : undefined);
    const { snapshot, repositoryUrl, defaultBranch, repositoryDescription, archiveMetrics } = await importRepositoryInventory(normalizedUrl, {
      timeoutMs: 60_000,
      sourceFallback: true,
      limits: { maxCompressedBytes: 32 * 1024 * 1024 },
      ...(accessToken === undefined ? {} : { accessToken }),
    });
    const analysis = analyzeRepository(snapshot, { includeImports });
    const projectProfile = extractRepositoryProjectProfile(snapshot);

    return NextResponse.json(
      {
        repository: {
          ...snapshot.repository,
          url: repositoryUrl,
          defaultBranch,
          ...(repositoryDescription === undefined ? {} : { description: repositoryDescription }),
        },
        archive: archiveMetrics,
        files: snapshot.files.map(({ id, contentId, path }) => ({ id, contentId, path })),
        projectProfile,
        analysis,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof GitHubAppConfigurationError) {
      return NextResponse.json(
        { code: "GITHUB_APP_NOT_CONFIGURED", error: "GitHub App access is unavailable on this host." },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    if (error instanceof GitHubImportError) {
      return NextResponse.json(
        { code: error.code.toUpperCase(), error: error.message },
        { status: statusForGitHubError(error), headers: { "cache-control": "no-store" } },
      );
    }
    if (error instanceof GitHubAppRequestError) {
      return NextResponse.json(
        { code: "GITHUB_APP_ERROR", error: error.message },
        { status: error.status, headers: { "cache-control": "no-store" } },
      );
    }
    if (error instanceof ArchiveValidationError) {
      const detail = error.code === "LIMIT_EXCEEDED"
        ? " Analysis did not start. Use a repository with fewer retained source files or a smaller archive."
        : " Analysis did not start because the archive could not be validated safely.";
      return NextResponse.json(
        { code: error.code, error: error.message + detail },
        { status: statusForArchiveError(error), headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(
      { code: "ANALYSIS_FAILED", error: "CodeScope could not produce a report. Try the import again." },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
