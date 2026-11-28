import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import {
  importGitHubRepository,
  parseGitHubRepositoryUrl,
} from "../src/github.js";

const commit = "a3".repeat(20);
const api = "https://api.github.com/repos/Octo/Notes";
const codeload = `https://codeload.github.com/Octo/Notes/legacy.tar.gz/${commit}`;
const repositoryMetadata = {
  id: 712_345,
  private: false,
  visibility: "public",
  owner: { login: "Octo" },
  name: "Notes",
  default_branch: "release/v1",
};

function refResponse(sha = commit): Response {
  return Response.json({ ref: "refs/heads/release/v1", object: { type: "commit", sha } });
}

function archiveRedirect(location = codeload): Response {
  return new Response(null, { status: 302, headers: { location } });
}

function fakeTransport(...responses: Response[]): { fetch: typeof fetch; requests: string[] } {
  const requests: string[] = [];
  const fixtureFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    assert.equal(init?.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), null);
    assert.equal(headers.get("accept-encoding"), "identity");
    assert.equal(headers.get("accept"), url.startsWith("https://api.github.com/")
      ? "application/vnd.github+json"
      : "application/octet-stream");
    const response = responses.shift();
    assert.ok(response, `Unexpected request to ${url}`);
    return response;
  };
  return { fetch: fixtureFetch, requests };
}

async function archiveResponse(): Promise<Response> {
  const tar = pack();
  const fixtureRoot = `Octo-Notes-${commit.slice(0, 7)}`;
  tar.entry({ name: `${fixtureRoot}/src/index.ts` }, "export const note = 'local';\n");
  tar.finalize();

  const chunks: Buffer[] = [];
  for await (const chunk of tar) {
    assert.ok(Buffer.isBuffer(chunk));
    chunks.push(chunk);
  }
  return new Response(Uint8Array.from(gzipSync(Buffer.concat(chunks))));
}

test("accepts a canonical GitHub repository URL and normalizes its final slash", () => {
  assert.deepEqual(parseGitHubRepositoryUrl("https://github.com/Octo/.github/"), {
    owner: "Octo",
    name: ".github",
    url: "https://github.com/Octo/.github",
  });
});

test("rejects URLs that do not identify a repository on GitHub", () => {
  for (const url of [
    "http://github.com/Octo/Notes",
    "https://github.com:443/Octo/Notes",
    "https://github.com.evil.test/Octo/Notes",
    "https://github.com@evil.test/Octo/Notes",
    "https://evil.test@github.com/Octo/Notes",
    "https://github.com/Octo/Notes/extra",
    "https://github.com/Octo/Notes?ref=main",
    "https://github.com/Octo/Notes#main",
    "https://github.com/Octo/%2e%2e",
    "https://github.com/Octo/..",
    "https://github.com/Octo/Notes\n",
  ]) {
    assert.throws(() => parseGitHubRepositoryUrl(url), { code: "invalid_url" }, url);
  }
});

test("resolves the exact default branch and imports the public archive at its full SHA", async () => {
  const transport = fakeTransport(
    Response.json(repositoryMetadata),
    refResponse(commit.toUpperCase()),
    archiveRedirect(),
    await archiveResponse(),
  );

  const result = await importGitHubRepository("https://github.com/octo/notes", { fetch: transport.fetch });

  assert.deepEqual(result.repository, {
    id: repositoryMetadata.id,
    owner: "Octo",
    name: "Notes",
    defaultBranch: "release/v1",
    commitSha: commit,
    url: "https://github.com/Octo/Notes",
  });
  assert.equal(result.archive.files[0]?.path, "src/index.ts");
  assert.equal(result.archive.files[0]?.text, "export const note = 'local';\n");
  assert.deepEqual(transport.requests, [
    "https://api.github.com/repos/octo/notes",
    `${api}/git/ref/heads/release/v1`,
    `${api}/tarball/${commit}`,
    codeload,
  ]);
});

test("rejects a private or mismatched repository before resolving its branch", async () => {
  const privateRepo = fakeTransport(Response.json({ ...repositoryMetadata, private: true, visibility: "private" }));
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: privateRepo.fetch }),
    { code: "not_public" },
  );
  assert.deepEqual(privateRepo.requests, [api]);

  const mismatch = fakeTransport(Response.json({ ...repositoryMetadata, name: "Other" }));
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: mismatch.fetch }),
    { code: "invalid_response" },
  );
  assert.deepEqual(mismatch.requests, [api]);
});

test("rejects a default branch that cannot be resolved to a full commit SHA", async () => {
  for (const sha of ["a3", `${commit}\n`]) {
    const transport = fakeTransport(Response.json(repositoryMetadata), refResponse(sha));
    await assert.rejects(
      importGitHubRepository("https://github.com/Octo/Notes", { fetch: transport.fetch }),
      { code: "invalid_response" },
    );
    assert.deepEqual(transport.requests, [api, `${api}/git/ref/heads/release/v1`]);
  }
});

test("rejects unsafe, cross-repository, and unpinned archive redirects before following them", async () => {
  for (const location of [
    `https://codeload.github.com.evil.test/Octo/Notes/legacy.tar.gz/${commit}`,
    `https://evil.test@codeload.github.com/Octo/Notes/legacy.tar.gz/${commit}`,
    `https://codeload.github.com/Other/Notes/legacy.tar.gz/${commit}`,
    "https://codeload.github.com/Octo/Notes/legacy.tar.gz/main",
    `${codeload}?ref=main`,
  ]) {
    const transport = fakeTransport(Response.json(repositoryMetadata), refResponse(), archiveRedirect(location));
    await assert.rejects(
      importGitHubRepository("https://github.com/Octo/Notes", { fetch: transport.fetch }),
      { code: "unsafe_redirect" },
    );
    assert.equal(transport.requests.length, 3);
  }
});

test("refuses a second archive redirect", async () => {
  const transport = fakeTransport(Response.json(repositoryMetadata), refResponse(), archiveRedirect(), archiveRedirect());
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: transport.fetch }),
    { code: "unsafe_redirect" },
  );
  assert.equal(transport.requests.length, 4);
});

test("honors metadata and compressed download bounds", async () => {
  const metadata = fakeTransport(new Response("x".repeat(128 * 1024 + 1)));
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: metadata.fetch }),
    { code: "invalid_response" },
  );

  const archive = fakeTransport(
    Response.json(repositoryMetadata),
    refResponse(),
    archiveRedirect(),
    new Response(null, { headers: { "content-length": "65" } }),
  );
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", {
      fetch: archive.fetch,
      limits: { maxCompressedBytes: 64 },
    }),
    { code: "LIMIT_EXCEEDED" },
  );
});

test("propagates the total timeout to the GET transport", async () => {
  const stalledFetch: typeof fetch = (_input, init) => new Promise((_resolve, reject) => {
    const signal = init?.signal;
    assert.ok(signal);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: stalledFetch, timeoutMs: 25 }),
    { code: "timeout" },
  );
});
