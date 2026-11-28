import { NextResponse } from "next/server";
import {
  createGitHubInstallationSession,
  getGitHubSetupState,
  GITHUB_INSTALLATION_COOKIE,
  GITHUB_INSTALLATION_SESSION_SECONDS,
  GITHUB_SETUP_STATE_COOKIE,
  isValidGitHubSetupState,
  GitHubAppConfigurationError,
} from "../../../../src/server/github-app";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type GitHubSetupStatus = "connected" | "cancelled" | "setup-failed" | "setup-required";

function connectionPage(status: GitHubSetupStatus) {
  const response = new NextResponse(null, {
    status: 303,
    headers: { location: `/connect/github?github=${encodeURIComponent(status)}`, "cache-control": "no-store" },
  });
  response.cookies.set(GITHUB_SETUP_STATE_COOKIE, "", {
    httpOnly: true,
    maxAge: 0,
    path: "/api/github/setup",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  response.headers.set("cache-control", "no-store");
  return response;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? undefined;
  const action = url.searchParams.get("setup_action");
  const rawInstallationId = url.searchParams.get("installation_id");
  const installationId = rawInstallationId && /^\d{1,20}$/u.test(rawInstallationId)
    ? Number(rawInstallationId)
    : Number.NaN;

  if (!isValidGitHubSetupState(getGitHubSetupState(request), state)) {
    return connectionPage("setup-failed");
  }
  if (action !== "install" && action !== "update") {
    return connectionPage("cancelled");
  }
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    return connectionPage("setup-failed");
  }

  try {
    const response = connectionPage("connected");
    response.cookies.set(GITHUB_INSTALLATION_COOKIE, createGitHubInstallationSession(installationId), {
      httpOnly: true,
      maxAge: GITHUB_INSTALLATION_SESSION_SECONDS,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
    return response;
  } catch (error) {
    if (error instanceof GitHubAppConfigurationError) return connectionPage("setup-required");
    throw error;
  }
}
