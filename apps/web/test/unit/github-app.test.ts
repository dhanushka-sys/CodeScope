import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import {
  createGitHubInstallationAccessToken,
  createGitHubInstallationSession,
  createGitHubSetupState,
  GITHUB_INSTALLATION_COOKIE,
  getGitHubInstallationId,
  isValidGitHubSetupState,
} from "../../src/server/github-app";

test("installation sessions are integrity-protected and expire with their cookie", () => {
  const previousSecret = process.env.GITHUB_SESSION_SECRET;
  process.env.GITHUB_SESSION_SECRET = "test-session-secret-with-at-least-32-characters";
  try {
    const cookie = createGitHubInstallationSession(9182);
    const request = new Request("https://codescope.test", {
      headers: { cookie: `${GITHUB_INSTALLATION_COOKIE}=${cookie}` },
    });
    assert.equal(getGitHubInstallationId(request), 9182);

    const signatureStart = cookie.indexOf(".") + 1;
    const changedCharacter = cookie[signatureStart] === "a" ? "b" : "a";
    const forged = `${cookie.slice(0, signatureStart)}${changedCharacter}${cookie.slice(signatureStart + 1)}`;
    const tampered = new Request("https://codescope.test", {
      headers: { cookie: `${GITHUB_INSTALLATION_COOKIE}=${forged}` },
    });
    assert.equal(getGitHubInstallationId(tampered), undefined);
  } finally {
    if (previousSecret === undefined) delete process.env.GITHUB_SESSION_SECRET;
    else process.env.GITHUB_SESSION_SECRET = previousSecret;
  }
});

test("GitHub installation state is random and must match its callback value", () => {
  const state = createGitHubSetupState();
  assert.notEqual(state, createGitHubSetupState());
  assert.equal(isValidGitHubSetupState(state, state), true);
  assert.equal(isValidGitHubSetupState(state, `${state}x`), false);
  assert.equal(isValidGitHubSetupState(state, `${"a".repeat(42)}é`), false);
  assert.equal(isValidGitHubSetupState(state, undefined), false);
});

test("installation credentials are server-minted with a signed app JWT and read-only permissions", async () => {
  const previous = {
    appId: process.env.GITHUB_APP_ID,
    slug: process.env.GITHUB_APP_SLUG,
    privateKey: process.env.GITHUB_APP_PRIVATE_KEY,
    sessionSecret: process.env.GITHUB_SESSION_SECRET,
  };
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.GITHUB_APP_ID = "123456";
  process.env.GITHUB_APP_SLUG = "codescope-test";
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  process.env.GITHUB_SESSION_SECRET = "test-session-secret-with-at-least-32-characters";
  try {
    const fetcher: typeof fetch = async (input, init) => {
      assert.equal(String(input), "https://api.github.com/app/installations/9182/access_tokens");
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "manual");
      assert.equal(new Headers(init?.headers).get("x-github-api-version"), "2026-03-10");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        permissions: { contents: "read", metadata: "read" },
      });

      const authorization = new Headers(init?.headers).get("authorization");
      if (!authorization?.startsWith("Bearer ")) throw new Error("Missing GitHub App bearer JWT.");
      const jwt = authorization.slice("Bearer ".length).split(".");
      assert.equal(jwt.length, 3);
      assert.equal(verify(
        "RSA-SHA256",
        Buffer.from(`${jwt[0]}.${jwt[1]}`),
        publicKey,
        Buffer.from(jwt[2]!, "base64url"),
      ), true);
      assert.equal(JSON.parse(Buffer.from(jwt[1]!, "base64url").toString("utf8")).iss, "123456");

      return Response.json({
        token: `ghs_1.${"z".repeat(640)}.test`,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        permissions: { contents: "read", metadata: "read" },
      }, { status: 201 });
    };

    assert.equal(
      await createGitHubInstallationAccessToken(9182, { fetcher }),
      `ghs_1.${"z".repeat(640)}.test`,
    );
  } finally {
    if (previous.appId === undefined) delete process.env.GITHUB_APP_ID;
    else process.env.GITHUB_APP_ID = previous.appId;
    if (previous.slug === undefined) delete process.env.GITHUB_APP_SLUG;
    else process.env.GITHUB_APP_SLUG = previous.slug;
    if (previous.privateKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
    else process.env.GITHUB_APP_PRIVATE_KEY = previous.privateKey;
    if (previous.sessionSecret === undefined) delete process.env.GITHUB_SESSION_SECRET;
    else process.env.GITHUB_SESSION_SECRET = previous.sessionSecret;
  }
});
