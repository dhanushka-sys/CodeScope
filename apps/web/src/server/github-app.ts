import { isGitHubAccessToken } from "@codescope/analysis-engine";
import {
  createHmac,
  createPrivateKey,
  createSign,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";

export const GITHUB_INSTALLATION_COOKIE = "codescope_github_installation";
export const GITHUB_SETUP_STATE_COOKIE = "codescope_github_setup_state";
export const GITHUB_INSTALLATION_SESSION_SECONDS = 12 * 60 * 60;

const GITHUB_API_ORIGIN = "https://api.github.com";
const MAX_GITHUB_RESPONSE_BYTES = 32 * 1024;

interface GitHubAppConfiguration {
  readonly appId: string;
  readonly slug: string;
  readonly privateKey: KeyObject;
  readonly sessionSecret: Buffer;
}

export class GitHubAppConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubAppConfigurationError";
  }
}

export class GitHubAppRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "GitHubAppRequestError";
  }
}

function sessionSecret(): Buffer {
  const secret = process.env.GITHUB_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new GitHubAppConfigurationError("Set GITHUB_SESSION_SECRET to a random value of at least 32 characters.");
  }
  return Buffer.from(secret, "utf8");
}

function configuration(): GitHubAppConfiguration {
  const appId = process.env.GITHUB_APP_ID;
  const slug = process.env.GITHUB_APP_SLUG;
  const rawPrivateKey = process.env.GITHUB_APP_PRIVATE_KEY;
  if (!appId || !/^\d+$/u.test(appId) || !slug || !/^[a-z0-9-]+$/u.test(slug) || !rawPrivateKey) {
    throw new GitHubAppConfigurationError(
      "Set GITHUB_APP_ID, GITHUB_APP_SLUG, and GITHUB_APP_PRIVATE_KEY for GitHub App access.",
    );
  }

  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(rawPrivateKey.replace(/\\n/gu, "\n"));
  } catch (error) {
    throw new GitHubAppConfigurationError(
      `GITHUB_APP_PRIVATE_KEY is not a valid PEM private key: ${error instanceof Error ? error.message : "invalid key"}`,
    );
  }

  return { appId, slug, privateKey, sessionSecret: sessionSecret() };
}

export function createGitHubSetupState(): string {
  return randomBytes(32).toString("base64url");
}

export function isValidGitHubSetupState(expected: string | undefined, received: string | undefined): boolean {
  if (
    !expected ||
    !received ||
    !/^[A-Za-z0-9_-]{43}$/u.test(expected) ||
    !/^[A-Za-z0-9_-]{43}$/u.test(received) ||
    expected.length !== received.length
  ) {
    return false;
  }
  return timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}

export function getGitHubAppInstallUrl(state: string): string {
  const { slug } = configuration();
  const url = new URL(`https://github.com/apps/${slug}/installations/new`);
  url.searchParams.set("state", state);
  return url.href;
}

function cookieValue(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 0 || pair.slice(0, separator).trim() !== name) continue;
    return pair.slice(separator + 1).trim();
  }
  return undefined;
}

export function getGitHubSetupState(request: Request): string | undefined {
  return cookieValue(request, GITHUB_SETUP_STATE_COOKIE);
}

export function createGitHubInstallationSession(installationId: number): string {
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    throw new RangeError("GitHub installation ID must be a positive safe integer.");
  }
  const payload = Buffer.from(JSON.stringify({
    installationId,
    expiresAt: Math.floor(Date.now() / 1000) + GITHUB_INSTALLATION_SESSION_SECONDS,
  })).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function getGitHubInstallationId(request: Request): number | undefined {
  let secret: Buffer;
  try {
    secret = sessionSecret();
  } catch {
    return undefined;
  }

  const value = cookieValue(request, GITHUB_INSTALLATION_COOKIE);
  if (!value || value.length > 2_048) return undefined;
  const [payload, signature, extra] = value.split(".");
  if (!payload || !signature || extra !== undefined) return undefined;

  const expected = createHmac("sha256", secret).update(payload).digest();
  let received: Buffer;
  try {
    received = Buffer.from(signature, "base64url");
  } catch {
    return undefined;
  }
  if (received.length !== expected.length || !timingSafeEqual(expected, received)) return undefined;

  try {
    const session: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (session === null || typeof session !== "object" || Array.isArray(session)) return undefined;
    const record = session as Record<string, unknown>;
    if (
      typeof record.installationId !== "number" ||
      !Number.isSafeInteger(record.installationId) ||
      record.installationId <= 0 ||
      typeof record.expiresAt !== "number" ||
      record.expiresAt <= Math.floor(Date.now() / 1000)
    ) {
      return undefined;
    }
    return record.installationId;
  } catch {
    return undefined;
  }
}

function createAppJwt(appId: string, privateKey: KeyObject): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  return `${unsigned}.${signer.sign(privateKey).toString("base64url")}`;
}

export async function createGitHubInstallationAccessToken(
  installationId: number,
  options: { readonly fetcher?: typeof fetch } = {},
): Promise<string> {
  const { appId, privateKey } = configuration();
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    throw new GitHubAppRequestError(401, "Connect a GitHub App installation before accessing repositories.");
  }

  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)(`${GITHUB_API_ORIGIN}/app/installations/${installationId}/access_tokens`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${createAppJwt(appId, privateKey)}`,
        "content-type": "application/json",
        "x-github-api-version": "2026-03-10",
        "user-agent": "CodeScope",
      },
      body: JSON.stringify({ permissions: { contents: "read", metadata: "read" } }),
    });
  } catch (error) {
    throw new GitHubAppRequestError(502, "Could not request a temporary GitHub installation credential.", { cause: error });
  }

  if (response.status !== 201) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) {
      throw new GitHubAppRequestError(502, "GitHub rejected the app credentials. Verify the App ID and private key.");
    }
    if (response.status === 404) {
      throw new GitHubAppRequestError(401, "The GitHub App installation is no longer available. Connect GitHub again.");
    }
    if (response.status === 403) {
      throw new GitHubAppRequestError(403, "GitHub denied this app installation. Check its repository access.");
    }
    if (response.status === 429) {
      throw new GitHubAppRequestError(429, "GitHub rate-limited the app connection. Try again later.");
    }
    throw new GitHubAppRequestError(502, `GitHub could not issue an installation credential (HTTP ${response.status}).`);
  }

  let body: unknown;
  try {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("response body is empty");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > MAX_GITHUB_RESPONSE_BYTES) {
          await reader.cancel();
          throw new Error("response exceeded size limit");
        }
        chunks.push(chunk.value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), size);
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new GitHubAppRequestError(502, "GitHub returned an invalid installation credential response.", { cause: error });
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new GitHubAppRequestError(502, "GitHub returned an invalid installation credential response.");
  }
  const record = body as Record<string, unknown>;
  const token = record.token;
  const permissions = record.permissions;
  if (
    !isGitHubAccessToken(token) ||
    permissions === null ||
    typeof permissions !== "object" ||
    (permissions as Record<string, unknown>).contents !== "read" ||
    typeof record.expires_at !== "string" ||
    !Number.isFinite(Date.parse(record.expires_at)) ||
    Date.parse(record.expires_at) <= Date.now()
  ) {
    throw new GitHubAppRequestError(502, "GitHub returned an invalid installation credential.");
  }
  return token;
}

export interface GitHubInstallationProfile {
  readonly login: string;
  readonly avatarUrl: string;
  readonly htmlUrl: string;
}

export async function getGitHubInstallationProfile(
  installationId: number,
  options: { readonly fetcher?: typeof fetch } = {},
): Promise<GitHubInstallationProfile | undefined> {
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return undefined;

  try {
    const { appId, privateKey } = configuration();
    const response = await (options.fetcher ?? fetch)(`${GITHUB_API_ORIGIN}/app/installations/${installationId}`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${createAppJwt(appId, privateKey)}`,
        "x-github-api-version": "2026-03-10",
        "user-agent": "CodeScope",
      },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    const body = (await response.json()) as {
      account?: { login?: unknown; avatar_url?: unknown; html_url?: unknown };
    };
    const account = body?.account;
    if (
      account &&
      typeof account.login === "string" &&
      typeof account.avatar_url === "string" &&
      typeof account.html_url === "string"
    ) {
      return {
        login: account.login,
        avatarUrl: account.avatar_url,
        htmlUrl: account.html_url,
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}
