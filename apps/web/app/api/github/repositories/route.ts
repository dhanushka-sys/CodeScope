import { NextResponse } from "next/server";
import { GitHubImportError, listGitHubInstallationRepositories, listGitHubRepositories } from "@codescope/analysis-engine";
import {
  createGitHubInstallationAccessToken,
  getGitHubInstallationId,
  GITHUB_INSTALLATION_COOKIE,
  GitHubAppConfigurationError,
  GitHubAppRequestError,
} from "../../../../src/server/github-app";

import { getGitHubAccountSession, GITHUB_ACCOUNT_COOKIE } from "../../../../src/server/github-account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function statusFor(error: GitHubImportError | GitHubAppRequestError): number {
  if (error instanceof GitHubAppRequestError) return error.status;
  switch (error.code) {
    case "unauthorized":
      return 401;
    case "forbidden":
      return 403;
    case "rate_limited":
      return 429;
    case "timeout":
      return 504;
    case "metadata_limit":
    case "resource_limit":
      return 413;
    case "unsafe_redirect":
    case "invalid_response":
    case "github_error":
    case "invalid_url":
    case "repository_unavailable":
    case "not_public":
      return 502;
  }
}

export async function GET(request: Request) {
  const installationId = getGitHubInstallationId(request);
  const account = getGitHubAccountSession(request);
  if (!account && !installationId) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", error: "Connect your GitHub account to browse its repositories." },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const listing = account
      ? await listGitHubRepositories(account.accessToken)
      : await listGitHubInstallationRepositories(await createGitHubInstallationAccessToken(installationId!));
    return NextResponse.json(listing, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof GitHubImportError || error instanceof GitHubAppRequestError) {
      const code = error instanceof GitHubImportError ? error.code.toUpperCase() : "GITHUB_APP_ERROR";
      const response = NextResponse.json(
        { code, error: error.message },
        { status: statusFor(error), headers: { "cache-control": "no-store" } },
      );
      if (error instanceof GitHubAppRequestError && error.status === 401) {
        response.cookies.delete(GITHUB_INSTALLATION_COOKIE);
      }
      if (account && error instanceof GitHubImportError && error.code === "unauthorized") {
        response.cookies.delete(GITHUB_ACCOUNT_COOKIE);
      }
      return response;
    }
    if (error instanceof GitHubAppConfigurationError) {
      return NextResponse.json(
        { code: "GITHUB_APP_NOT_CONFIGURED", error: "GitHub App access is unavailable on this host." },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(
      { code: "GITHUB_ERROR", error: "Could not load repositories for this GitHub installation." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
