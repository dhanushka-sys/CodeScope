import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { accountConnectionResult, githubOAuthConfig, linkLocalGitHubAccount } from "../../../../src/server/github-account";

export const runtime = "nodejs";

export async function GET() {
  const config = githubOAuthConfig();
  if (!config) return accountConnectionResult("account-setup-required");
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    scope: "repo",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  const response = NextResponse.redirect(url, 302);
  response.headers.set("cache-control", "no-store");
  response.cookies.set("codescope_github_oauth", `${state}.${verifier}`, {
    httpOnly: true, sameSite: "lax", maxAge: 600, path: "/api/github/account/callback",
    secure: config.callbackUrl.startsWith("https:"),
  });
  return response;
}

export const POST = linkLocalGitHubAccount;
