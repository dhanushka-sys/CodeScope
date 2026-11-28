import { NextResponse } from "next/server";
import {
  analyzeRepository,
  ArchiveValidationError,
  GitHubImportError,
  importRepositoryInventory,
} from "@codescope/analysis-engine";
import { InvalidGitHubUrlError, normalizeGitHubRepositoryUrl } from "../../../src/explorer/model/github-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface AnalyzeRequestBody {
  readonly url?: unknown;
  readonly includeImports?: unknown;
}

function statusForGitHubError(error: GitHubImportError): number {
  switch (error.code) {
    case "invalid_url":
      return 400;
    case "not_public":
      return 404;
    case "rate_limited":
      return 429;
    case "timeout":
      return 504;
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
  let body: AnalyzeRequestBody;
  try {
    body = (await request.json()) as AnalyzeRequestBody;
  } catch {
    return NextResponse.json(
      { code: "INVALID_REQUEST", error: "Request body must be valid JSON with a GitHub repository URL." },
      { status: 400 },
    );
  }

  if (!body || typeof body !== "object" || typeof body.url !== "string") {
    return NextResponse.json(
      { code: "invalid_url", error: "Provide a public GitHub repository URL in the `url` field." },
      { status: 400 },
    );
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = normalizeGitHubRepositoryUrl(body.url).url;
  } catch (error) {
    const message = error instanceof InvalidGitHubUrlError
      ? error.message
      : "Enter a valid public GitHub repository URL (https://github.com/owner/repo).";
    return NextResponse.json({ code: "invalid_url", error: message }, { status: 400 });
  }

  const includeImports = body.includeImports === true;

  try {
    const { snapshot, repositoryUrl, defaultBranch, archiveMetrics } = await importRepositoryInventory(normalizedUrl, {
      timeoutMs: 60_000,
    });
    const analysis = analyzeRepository(snapshot, { includeImports });

    return NextResponse.json({
      repository: { ...snapshot.repository, url: repositoryUrl, defaultBranch },
      archive: archiveMetrics,
      files: snapshot.files.map(({ id, contentId, path }) => ({ id, contentId, path })),
      analysis,
    });
  } catch (error) {
    if (error instanceof GitHubImportError) {
      return NextResponse.json(
        { code: error.code.toUpperCase(), error: error.message },
        { status: statusForGitHubError(error) },
      );
    }
    if (error instanceof ArchiveValidationError) {
      return NextResponse.json(
        { code: error.code, error: error.message },
        { status: statusForArchiveError(error) },
      );
    }
    const message = error instanceof Error ? error.message : "Failed to analyze the GitHub repository.";
    return NextResponse.json({ code: "ANALYSIS_FAILED", error: message }, { status: 500 });
  }
}
