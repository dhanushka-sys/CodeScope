import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isGitHubAccessToken } from "@codescope/analysis-engine";
import { NextResponse } from "next/server";
import { type GitHubInstallationProfile } from "./github-app";

export const GITHUB_ACCOUNT_COOKIE = "codescope_github_account";
const sessionSeconds = 12 * 60 * 60;
const execute = promisify(execFile);

export function githubOAuthConfig() {
  const { GITHUB_OAUTH_CLIENT_ID: clientId, GITHUB_OAUTH_CLIENT_SECRET: clientSecret,
    GITHUB_OAUTH_CALLBACK_URL: callbackUrl, GITHUB_SESSION_SECRET: sessionSecret } = process.env;
  if (!clientId || !clientSecret || !callbackUrl || !sessionSecret || Buffer.byteLength(sessionSecret) < 32) return null;
  const url = URL.parse(callbackUrl);
  if (!url || url.pathname !== "/api/github/account/callback" || url.search || url.hash || url.username || url.password ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))) return null;
  return { clientId, clientSecret, callbackUrl };
}

export function githubLocalCliOrigin() {
  const origin = process.env.GITHUB_LOCAL_CLI_ORIGIN;
  return origin && /^http:\/\/127\.0\.0\.1:\d{1,5}$/u.test(origin) ? origin : undefined;
}

export function accountConnectionResult(result: string) {
  return new NextResponse(null, {
    status: 303,
    headers: { location: `/connect/github?github=${result}`, "cache-control": "no-store" },
  });
}

function encryptionKey() {
  const secret = process.env.GITHUB_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error("GitHub session encryption is unavailable.");
  return createHash("sha256").update("codescope:github-account:").update(secret).digest();
}

interface AccountSession {
  readonly accessToken: string;
  readonly profile: GitHubInstallationProfile;
  readonly expiresAt: number;
}

export function getGitHubAccountSession(request: Request): AccountSession | undefined {
  const value = request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${GITHUB_ACCOUNT_COOKIE}=`))?.slice(GITHUB_ACCOUNT_COOKIE.length + 1);
  if (!value || value.length > 4096) return undefined;
  try {
    const bytes = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const decoded = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    const session = JSON.parse(decoded.toString("utf8")) as AccountSession;
    return session.expiresAt > Date.now() && isGitHubAccessToken(session.accessToken) ? session : undefined;
  } catch {
    return undefined;
  }
}

export async function finishGitHubAccountConnection(accessToken: unknown, secure: boolean) {
  if (!isGitHubAccessToken(accessToken) || accessToken.length > 2048) return accountConnectionResult("account-failed");
  const response = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/vnd.github+json" },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return accountConnectionResult("account-failed");
  const user = await response.json();
  if (typeof user?.login !== "string" || typeof user.avatar_url !== "string" || typeof user.html_url !== "string") {
    return accountConnectionResult("account-failed");
  }
  const session: AccountSession = {
    accessToken,
    profile: { login: user.login, avatarUrl: user.avatar_url, htmlUrl: user.html_url },
    expiresAt: Date.now() + sessionSeconds * 1000,
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(session)), cipher.final()]);
  const cookie = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  if (cookie.length > 3900) return accountConnectionResult("account-failed");
  const result = accountConnectionResult("connected");
  result.cookies.set(GITHUB_ACCOUNT_COOKIE, cookie, { httpOnly: true, sameSite: "lax", maxAge: sessionSeconds, path: "/", secure });
  return result;
}

export async function linkLocalGitHubAccount(request: Request) {
  const origin = githubLocalCliOrigin();
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (
    !origin || request.headers.get("origin") !== origin || request.headers.get("host") !== new URL(origin).host ||
    (forwardedFor && !["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(forwardedFor))
  ) {
    return new NextResponse(null, { status: 403 });
  }
  try {
    const { stdout } = await execute("gh", ["auth", "token", "--hostname", "github.com"], {
      timeout: 5000, maxBuffer: 8192, windowsHide: true,
    });
    return await finishGitHubAccountConnection(stdout.trim(), false);
  } catch {
    return accountConnectionResult("account-failed");
  }
}
