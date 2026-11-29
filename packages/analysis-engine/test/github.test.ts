import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import {
  importGitHubRepository,
  listGitHubInstallationRepositories,
  listGitHubRepositories,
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

function authenticatedTransport(
  token: string,
  ...responses: Response[]
): { fetch: typeof fetch; requests: string[] } {
  const requests: string[] = [];
  const fixtureFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), new URL(url).hostname === "api.github.com" ? `Bearer ${token}` : null);
    assert.equal(init?.redirect, "manual");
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

test("imports an authorized private repository without changing the pinned archive checks", async () => {
  const token = `github_pat_${"a".repeat(40)}`;
  const signedArchive = `${codeload}?token=temporary-download-token`;
  const transport = authenticatedTransport(
    token,
    Response.json({ ...repositoryMetadata, private: true, visibility: "private" }),
    refResponse(),
    archiveRedirect(signedArchive),
    await archiveResponse(),
  );

  const result = await importGitHubRepository("https://github.com/Octo/Notes", {
    accessToken: token,
    fetch: transport.fetch,
  });

  assert.equal(result.repository.commitSha, commit);
  assert.equal(result.archive.files[0]?.path, "src/index.ts");
  assert.deepEqual(transport.requests, [
    api,
    `${api}/git/ref/heads/release/v1`,
    `${api}/tarball/${commit}`,
    signedArchive,
  ]);
});

test("lists accessible repositories with bounded pagination and rejects unsafe next links", async () => {
  const token = `github_pat_${"b".repeat(40)}`;
  const firstPage = authenticatedTransport(
    token,
    Response.json(
      [{
        id: 8,
        name: "private-notes",
        full_name: "Octo/private-notes",
        private: true,
        default_branch: "main",
        owner: { login: "Octo" },
      }],
      { headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' } },
    ),
    Response.json([{
      id: 9,
      name: "public-site",
      full_name: "Octo/public-site",
      private: false,
      default_branch: "main",
      owner: { login: "Octo" },
    }]),
  );
  const listing = await listGitHubRepositories(token, { fetch: firstPage.fetch });

  assert.deepEqual(listing.repositories.map((repository) => [repository.fullName, repository.private]), [
    ["Octo/private-notes", true],
    ["Octo/public-site", false],
  ]);
  assert.equal(listing.truncated, false);
  assert.deepEqual(firstPage.requests, [
    "https://api.github.com/user/repos?visibility=all&sort=updated&per_page=100&page=1",
    "https://api.github.com/user/repos?page=2",
  ]);

  const unsafePage = authenticatedTransport(
    token,
    Response.json([], {
      headers: { link: '<https://attacker.example/user/repos?page=2>; rel="next"' },
    }),
  );
  await assert.rejects(listGitHubRepositories(token, { fetch: unsafePage.fetch }), { code: "unsafe_redirect" });
  assert.equal(unsafePage.requests.length, 1);
});

test("lists repositories granted to a GitHub App installation", async () => {
  const token = `ghs_1.${"d".repeat(640)}.test`;
  const transport = authenticatedTransport(
    token,
    Response.json({
      total_count: 2,
      repositories: [{
        id: 21,
        name: "private-service",
        private: true,
        default_branch: "main",
        owner: { login: "Acme" },
      }],
    }, {
      headers: { link: '<https://api.github.com/installation/repositories?page=2>; rel="next"' },
    }),
    Response.json({
      total_count: 2,
      repositories: [{
        id: 22,
        name: "public-site",
        private: false,
        default_branch: "trunk",
        owner: { login: "Acme" },
      }],
    }),
  );

  const listing = await listGitHubInstallationRepositories(token, { fetch: transport.fetch });

  assert.deepEqual(listing.repositories.map((repository) => repository.fullName), [
    "Acme/private-service",
    "Acme/public-site",
  ]);
  assert.equal(listing.truncated, false);
  assert.deepEqual(transport.requests, [
    "https://api.github.com/installation/repositories?per_page=100&page=1",
    "https://api.github.com/installation/repositories?page=2",
  ]);
});

test("accepts bounded repository-list pages larger than single-repository metadata", async () => {
  const token = `github_pat_${"c".repeat(40)}`;
  const response = Response.json([{
    id: 8,
    name: "private-notes",
    private: true,
    default_branch: "main",
    owner: { login: "Octo" },
    description: "x".repeat(140 * 1024),
  }]);
  const transport = authenticatedTransport(token, response);

  const listing = await listGitHubRepositories(token, { fetch: transport.fetch });

  assert.equal(listing.repositories[0]?.fullName, "Octo/private-notes");
});

test("rejects malformed access tokens before making GitHub requests", async () => {
  let requests = 0;
  const fetcher: typeof fetch = async () => {
    requests += 1;
    return Response.json({});
  };
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { accessToken: "bad token", fetch: fetcher }),
    { code: "unauthorized" },
  );
  assert.equal(requests, 0);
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

test("imports pinned source blobs when an archive exceeds its download limit", async () => {
  const token = "test-account-authorization";
  const treeSha = "c4".repeat(20);
  const source = "export const count = 1;\n";
  const sha = createHash("sha1").update(`blob ${Buffer.byteLength(source)}\0`).update(source).digest("hex");
  const regularFile = { type: "blob", mode: "100644", sha, size: Buffer.byteLength(source) };
  const transport = authenticatedTransport(
    token,
    Response.json(repositoryMetadata),
    refResponse(),
    archiveRedirect(`${codeload}?token=temporary-download-token`),
    new Response(null, { headers: { "content-length": "21000000" } }),
    Response.json({ sha: commit, tree: { sha: treeSha } }),
    Response.json({
      sha: treeSha,
      truncated: false,
      tree: [
        { ...regularFile, path: "src/index.ts" },
        { ...regularFile, path: "node_modules/example.js" },
        { ...regularFile, path: "data/export.sql", size: 3 * 1024 * 1024 },
      ],
    }),
    Response.json({ ...regularFile, encoding: "base64", content: Buffer.from(source).toString("base64") }),
  );
  const result = await importGitHubRepository("https://github.com/Octo/Notes", {
    accessToken: token,
    fetch: transport.fetch,
    sourceFallback: true,
  });
  assert.equal(result.repository.commitSha, commit);
  assert.deepEqual(result.archive.files.map((file) => file.path), ["src/index.ts"]);
  assert.equal(result.archive.metrics.source, "git-tree");
  assert.equal(result.archive.metrics.skippedFileCount, 2);
  assert.equal(transport.requests.at(-1), `${api}/git/blobs/${sha}`);
});

test("reports oversized GitHub tree metadata as an import limit before fetching source blobs", async () => {
  const treeSha = "c4".repeat(20);
  const transport = fakeTransport(
    Response.json({ ...repositoryMetadata, size: 50_000 }),
    refResponse(),
    Response.json({ sha: commit, tree: { sha: treeSha } }),
    new Response(" ".repeat(8 * 1024 * 1024 + 1)),
  );
  await assert.rejects(importGitHubRepository("https://github.com/Octo/Notes", {
    fetch: transport.fetch, sourceFallback: true,
  }), {
    code: "metadata_limit",
    message: /exceeds CodeScope's supported Git-tree metadata limit \(8 MiB\)/u,
  });
  assert.deepEqual(transport.requests, [api, `${api}/git/ref/heads/release/v1`,
    `${api}/git/commits/${commit}`, `${api}/git/trees/${treeSha}?recursive=1`]);
});

test("enforces the entry limit against the complete recursive Git tree", async () => {
  const treeSha = "c4".repeat(20);
  const treeEntry = { type: "tree", mode: "040000", sha: "d5".repeat(20), path: "src" };
  const transport = fakeTransport(
    Response.json(repositoryMetadata),
    refResponse(),
    archiveRedirect(),
    new Response(null, { headers: { "content-length": "21000000" } }),
    Response.json({ sha: commit, tree: { sha: treeSha } }),
    Response.json({ sha: treeSha, truncated: false, tree: [treeEntry, { ...treeEntry, path: "test" }] }),
  );

  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", {
      fetch: transport.fetch,
      sourceFallback: true,
      limits: { maxEntries: 1 },
    }),
    { code: "resource_limit", message: /retained Git-tree entry limit/u },
  );
  assert.equal(transport.requests.length, 6);
});

test("classifies a truncated Git tree as metadata exhaustion but malformed tree metadata as invalid response", async () => {
  const treeSha = "c4".repeat(20);
  const truncated = fakeTransport(
    Response.json({ ...repositoryMetadata, size: 50_000 }),
    refResponse(),
    Response.json({ sha: commit, tree: { sha: treeSha } }),
    Response.json({ sha: treeSha, truncated: true, tree: [] }),
  );
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: truncated.fetch, sourceFallback: true }),
    { code: "metadata_limit", message: /truncated.*supported metadata limit/iu },
  );

  const malformed = fakeTransport(
    Response.json({ ...repositoryMetadata, size: 50_000 }),
    refResponse(),
    Response.json({ sha: commit, tree: { sha: treeSha } }),
    Response.json({ sha: treeSha, truncated: false, tree: "not-an-array" }),
  );
  await assert.rejects(
    importGitHubRepository("https://github.com/Octo/Notes", { fetch: malformed.fetch, sourceFallback: true }),
    { code: "invalid_response", message: /invalid repository tree/u },
  );
});

test("rejects unsafe, cross-repository, and unpinned archive redirects before following them", async () => {
  for (const location of [
    `https://codeload.github.com.evil.test/Octo/Notes/legacy.tar.gz/${commit}`,
    `https://evil.test@codeload.github.com/Octo/Notes/legacy.tar.gz/${commit}`,
    `https://codeload.github.com/Other/Notes/legacy.tar.gz/${commit}`,
    "https://codeload.github.com/Octo/Notes/legacy.tar.gz/main",
    `${codeload}?ref=main`,
    `${codeload}?token=unexpected-public-token`,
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
