import { NextResponse } from "next/server";
import {
  getGitHubInstallationId,
  getGitHubInstallationProfile,
  GITHUB_INSTALLATION_COOKIE,
} from "../../../../src/server/github-app";

import { getGitHubAccountSession, GITHUB_ACCOUNT_COOKIE } from "../../../../src/server/github-account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const account = getGitHubAccountSession(request);
  if (account) {
    return NextResponse.json({ connected: true, profile: account.profile, access: "account" }, {
      headers: { "cache-control": "no-store" },
    });
  }
  const installationId = getGitHubInstallationId(request);
  if (!installationId) {
    return NextResponse.json(
      { connected: false, profile: null },
      { headers: { "cache-control": "no-store" } },
    );
  }

  const profile = await getGitHubInstallationProfile(installationId);
  return NextResponse.json(
    { connected: true, profile: profile ?? null },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function DELETE() {
  const response = NextResponse.json({ connected: false, profile: null }, { headers: { "cache-control": "no-store" } });
  response.cookies.set(GITHUB_INSTALLATION_COOKIE, "", {
    httpOnly: true,
    maxAge: 0,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  response.cookies.delete(GITHUB_ACCOUNT_COOKIE);
  return response;
}
