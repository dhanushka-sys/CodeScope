import assert from "node:assert/strict";
import test from "node:test";
import { buildGitHubSourceLink, formatSourceCoordinates } from "../../src/explorer/model/source-links";
import { COMMIT_SHA, makeRef, SAMPLE_REPOSITORY } from "./helpers";

test("generates commit-pinned GitHub source URLs and formats exact UTF-16 coordinates", () => {
  const ref = makeRef("app/page.tsx", 2, 26, 2, 67);
  const result = buildGitHubSourceLink(SAMPLE_REPOSITORY, ref);

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(
      result.url,
      `https://github.com/codescope-fixtures/products/blob/${COMMIT_SHA}/app/page.tsx#L2`,
    );
    assert.ok(!result.url.includes("main"));
  }

  const coords = formatSourceCoordinates(ref);
  assert.equal(coords.lineRange, "Line 2");
  assert.equal(coords.columnRange, "Cols 26–67 (excl. end)");
  assert.equal(coords.utf16OffsetRange, `UTF-16 [${ref.range.start.offset}, ${ref.range.end.offset})`);
});

test("handles multi-line spans including trailing-newline exclusive end at column 1", () => {
  const ref = makeRef("prisma/schema.prisma", 10, 1, 14, 1);
  const result = buildGitHubSourceLink(SAMPLE_REPOSITORY, ref);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.ok(result.url.endsWith("#L10-L13"));
  }
});

test("rejects traversal, absolute paths, unsafe URL components, and mixed commits", () => {
  for (const unsafePath of [
    "/etc/passwd",
    "../secret.ts",
    "src/../outside.ts",
    "%2e%2e/secret.ts",
    "C:/repo/file.ts",
    "src\\file.ts",
    "src/file.ts?raw=1",
    "src/file.ts#L999",
    "src//file.ts",
  ]) {
    const link = buildGitHubSourceLink(SAMPLE_REPOSITORY, makeRef(unsafePath));
    assert.equal(link.ok, false, `Expected rejection for ${unsafePath}`);
  }

  const wrongCommit = buildGitHubSourceLink(
    SAMPLE_REPOSITORY,
    makeRef("app/page.tsx", 1, 1, 1, 5, { commitSha: "a".repeat(40) }),
  );
  assert.equal(wrongCommit.ok, false);

  const shortCommit = buildGitHubSourceLink(
    { ...SAMPLE_REPOSITORY, commitSha: "1234567" },
    makeRef("app/page.tsx"),
  );
  assert.equal(shortCommit.ok, false);
});
