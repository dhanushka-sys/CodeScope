import assert from "node:assert/strict";
import test from "node:test";
import { loadExplorerDataset } from "../../src/explorer/data/adapter";
import { createGitHubRepositoryDataSource, GitHubAnalysisRequestError } from "../../src/explorer/data/loader";
import { InvalidGitHubUrlError, normalizeGitHubRepositoryUrl } from "../../src/explorer/model/github-url";
import { loadControlledFixtureEnvelope } from "./helpers";

test("normalizes canonical and shorthand GitHub repository URLs", () => {
  assert.deepEqual(normalizeGitHubRepositoryUrl("  https://github.com/expressjs/express/  "), {
    owner: "expressjs",
    name: "express",
    url: "https://github.com/expressjs/express",
  });

  assert.deepEqual(normalizeGitHubRepositoryUrl("https://github.com/Octo/.github.git"), {
    owner: "Octo",
    name: ".github",
    url: "https://github.com/Octo/.github",
  });

  assert.deepEqual(normalizeGitHubRepositoryUrl("github.com/honojs/hono"), {
    owner: "honojs",
    name: "hono",
    url: "https://github.com/honojs/hono",
  });
});

test("rejects non-GitHub URLs, local JSON filenames, queries, and unsafe segments", () => {
  for (const invalid of [
    "",
    "   ",
    "analysis.json",
    "http://github.com/owner/repo",
    "https://gitlab.com/owner/repo",
    "https://github.com/owner/repo?tab=readme",
    "https://github.com/owner/repo#readme",
    "https://github.com/owner/repo/tree/main",
    "https://user@github.com/owner/repo",
    "https://github.com/owner/..",
  ]) {
    assert.throws(
      () => normalizeGitHubRepositoryUrl(invalid),
      (err: unknown) => err instanceof InvalidGitHubUrlError && err.code === "invalid_url",
      invalid,
    );
  }
});

test("createGitHubRepositoryDataSource posts normalized URL to /api/analyze and adapts response", async () => {
  const sample = loadControlledFixtureEnvelope();
  let capturedUrl = "";
  let capturedBody = "";
  let capturedAuthorization: string | null = null;
  let capturedCredentials: RequestCredentials | undefined;

  const fetcher: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedBody = String(init?.body ?? "");
    capturedAuthorization = new Headers(init?.headers).get("authorization");
    capturedCredentials = init?.credentials;
    return Response.json(sample);
  };

  const source = createGitHubRepositoryDataSource("https://github.com/codescope-fixtures/products/", {
    includeImports: true,
    fetcher,
  });

  const dataset = await loadExplorerDataset(source);
  assert.equal(capturedUrl, "/api/analyze");
  assert.deepEqual(JSON.parse(capturedBody), {
    url: "https://github.com/codescope-fixtures/products",
    includeImports: true,
  });
  assert.equal(capturedAuthorization, null);
  assert.equal(capturedCredentials, "same-origin");
  assert.equal(dataset.sourceKind, "remote-api");
  assert.equal(dataset.repository.owner, "codescope-fixtures");
});

test("createGitHubRepositoryDataSource surfaces API errors cleanly", async () => {
  const fetcher: typeof fetch = async () =>
    Response.json({ code: "NOT_PUBLIC", error: "Only public repositories can be analyzed." }, { status: 404 });

  const source = createGitHubRepositoryDataSource("https://github.com/owner/private-repo", { fetcher });
  await assert.rejects(
    loadExplorerDataset(source),
    (err: unknown) =>
      err instanceof GitHubAnalysisRequestError &&
      err.code === "NOT_PUBLIC" &&
      err.status === 404 &&
      /public repositories/i.test(err.message),
  );
});

test("createGitHubRepositoryDataSource preserves Git-tree metadata-limit diagnostics", async () => {
  const fetcher: typeof fetch = async () =>
    Response.json({
      code: "METADATA_LIMIT",
      error: "This repository exceeds CodeScope's supported Git-tree metadata limit (8 MiB).",
    }, { status: 413 });

  const source = createGitHubRepositoryDataSource("https://github.com/owner/large-repo", { fetcher });
  await assert.rejects(
    loadExplorerDataset(source),
    (err: unknown) =>
      err instanceof GitHubAnalysisRequestError &&
      err.code === "METADATA_LIMIT" &&
      err.status === 413 &&
      /Git-tree metadata limit \(8 MiB\)/i.test(err.message),
  );
});
