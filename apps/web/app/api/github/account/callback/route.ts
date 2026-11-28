import { type NextRequest } from "next/server";
import {
  accountConnectionResult,
  finishGitHubAccountConnection,
  githubOAuthConfig,
} from "../../../../../src/server/github-account";
import { isValidGitHubSetupState } from "../../../../../src/server/github-app";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const config = githubOAuthConfig();
  if (!config) return accountConnectionResult("account-setup-required");

  const cookie = "codescope_github_oauth";
  const [expected, verifier] = request.cookies.get(cookie)?.value.split(".") ?? [];
  const params = request.nextUrl.searchParams;
  const state = params.get("state") ?? undefined;
  const code = params.get("code");
  const secure = config.callbackUrl.startsWith("https:");
  let response = accountConnectionResult("account-failed");
  if (isValidGitHubSetupState(expected, state) && /^[\w-]{43}$/u.test(verifier ?? "")) {
    if (params.get("error") === "access_denied") {
      response = accountConnectionResult("cancelled");
    } else if (code && code.length <= 1024) {
      try {
        const exchange = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: { accept: "application/json" },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            redirect_uri: config.callbackUrl,
            code,
            code_verifier: verifier!,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        if (exchange.ok) {
          const credentials = await exchange.json();
          if (typeof credentials?.scope === "string" && credentials.scope.split(/[ ,]+/u).includes("repo")) {
            response = await finishGitHubAccountConnection(credentials.access_token, secure);
          }
        }
      } catch {
        // Return to the connection page when GitHub cannot complete authorization.
      }
    }
  }
  response.cookies.set(cookie, "", {
    httpOnly: true, sameSite: "lax", maxAge: 0, path: "/api/github/account/callback", secure,
  });
  return response;
}
