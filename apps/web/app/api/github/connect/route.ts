import { NextResponse } from "next/server";
import {
  createGitHubSetupState,
  getGitHubAppInstallUrl,
  GITHUB_SETUP_STATE_COOKIE,
  GitHubAppConfigurationError,
} from "../../../../src/server/github-app";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let installUrl: string;
  try {
    installUrl = getGitHubAppInstallUrl(createGitHubSetupState());
  } catch (error) {
    if (!(error instanceof GitHubAppConfigurationError)) throw error;
    const response = new NextResponse(null, {
      status: 303,
      headers: { location: "/connect/github?github=setup-required", "cache-control": "no-store" },
    });
    return response;
  }

  const response = NextResponse.redirect(installUrl, { status: 302 });
  const state = new URL(installUrl).searchParams.get("state");
  if (!state) throw new Error("GitHub App installation URL did not include state.");
  response.cookies.set(GITHUB_SETUP_STATE_COOKIE, state, {
    httpOnly: true,
    maxAge: 10 * 60,
    path: "/api/github/setup",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  response.headers.set("cache-control", "no-store");
  return response;
}
