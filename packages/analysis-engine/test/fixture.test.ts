import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import { analyzeRepository, createGraphEdge, createGraphNode, createSourceReference, importRepositoryInventory } from "../src/index.js";

const fixtureRoot = fileURLToPath(new URL("../../../../fixtures/next-express-prisma", import.meta.url));
const commitSha = "4d79b991d3ed33b49ddba6e765de56a23b57e81d";
const repositoryUrl = "https://github.com/codescope-fixtures/products";
const apiUrl = "https://api.github.com/repos/codescope-fixtures/products";
const downloadUrl = `https://codeload.github.com/codescope-fixtures/products/legacy.tar.gz/${commitSha}`;

async function fixtureEntries() {
  const entries = await readdir(fixtureRoot, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isFile()).map(async (entry) => {
    const relativeParent = relative(fixtureRoot, entry.parentPath);
    const path = relativeParent ? `${relativeParent.split(sep).join("/")}/${entry.name}` : entry.name;
    const bytes = await readFile(join(entry.parentPath, entry.name));
    return { path, bytes };
  }));
}

async function makeFixtureArchive(entries: Awaited<ReturnType<typeof fixtureEntries>>) {
  const archive = pack();
  const data = Readable.from(archive as AsyncIterable<Uint8Array>).toArray();
  for (const { path, bytes } of entries) {
    archive.entry({ name: `codescope-fixtures-products-a123456/${path}`, mtime: new Date(0) }, bytes);
  }
  archive.finalize();
  return new Uint8Array(gzipSync(Buffer.concat(await data)));
}

function fixtureTransport(archive: Uint8Array<ArrayBuffer>): typeof fetch {
  return async (input) => {
    switch (String(input)) {
      case apiUrl:
        return Response.json({
          id: 85421, owner: { login: "codescope-fixtures" }, name: "products",
          private: false, visibility: "public", default_branch: "main",
        });
      case `${apiUrl}/git/ref/heads/main`:
        return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: commitSha } });
      case `${apiUrl}/tarball/${commitSha}`:
        return new Response(null, { status: 302, headers: { location: downloadUrl } });
      case downloadUrl:
        return new Response(archive);
      default:
        assert.fail(`Unexpected fixture request: ${String(input)}`);
    }
  };
}

async function importFixture(entries: Awaited<ReturnType<typeof fixtureEntries>>) {
  return importRepositoryInventory(repositoryUrl, { fetch: fixtureTransport(await makeFixtureArchive(entries)) });
}

test("the CLI writes a loadable UTF-8 envelope and preserves an existing output file", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codescope-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const transport = fixtureTransport(await makeFixtureArchive(await fixtureEntries()));
  const replies = [];
  for (const url of [apiUrl, `${apiUrl}/git/ref/heads/main`, `${apiUrl}/tarball/${commitSha}`, downloadUrl]) {
    const response = await transport(url);
    replies.push([url, {
      body: Buffer.from(await response.arrayBuffer()).toString("base64"),
      status: response.status, headers: Object.fromEntries(response.headers),
    }]);
  }
  const preload = join(directory, "transport.mjs");
  await writeFile(preload, `const replies = new Map(${JSON.stringify(replies)});
    globalThis.fetch = async url => {
      const { body, status, headers } = replies.get(String(url));
      return new Response(Buffer.from(body, "base64"), { status, headers });
    };`);
  const args = ["--import", "./transport.mjs", fileURLToPath(new URL("../src/cli.js", import.meta.url)),
    repositoryUrl, "--include-imports", "--output", "report.json"];
  const run = () => promisify(execFile)(process.execPath, args, { cwd: directory });
  const { stdout } = await run();
  assert.equal(stdout, "");
  const output = join(directory, "report.json");
  const original = await readFile(output, "utf8");
  const payload = JSON.parse(original);
  const { snapshot } = await importFixture(await fixtureEntries());
  assert.deepEqual(payload.analysis, analyzeRepository(snapshot, { includeImports: true }));
  assert.equal(payload.files.length, 5);
  await assert.rejects(run(), /Output file already exists/);
  assert.equal(await readFile(output, "utf8"), original);
});

test("indexes the pinned fixture consistently with different archive entry ordering", async () => {
  const entries = await fixtureEntries();
  const first = await importFixture(entries);
  const second = await importFixture([...entries].reverse());

  assert.deepEqual(first.snapshot, second.snapshot);
  assert.equal(first.snapshot.repository.commitSha, commitSha);
  assert.deepEqual(first.snapshot.files.map((file) => file.path), [
    "app/page.tsx", "package.json", "prisma/schema.prisma", "server/app.ts", "server/services/products.ts",
  ]);
  assert.equal(first.archiveMetrics.retainedFileCount, 5);
});

test("the fixture supplies commit-pinned source ranges for both endpoints of an example edge", async () => {
  const { snapshot } = await importFixture(await fixtureEntries());
  const page = snapshot.files.find((file) => file.path === "app/page.tsx");
  const server = snapshot.files.find((file) => file.path === "server/app.ts");
  assert.ok(page && server);

  const callText = 'fetch("http://127.0.0.1:4100/api/products")';
  const routeText = 'productsRouter.get("/products"';
  const mountText = 'app.use("/api", productsRouter);';
  const listenText = 'app.listen(4100, "127.0.0.1");';
  const reference = (file: typeof page, text: string) => {
    const offset = file.text.indexOf(text);
    assert.ok(offset >= 0);
    return createSourceReference(file, offset, offset + text.length);
  };
  const call = reference(page, callText);
  const route = reference(server, routeText);
  const mount = reference(server, mountText);
  const listen = reference(server, listenText);

  assert.equal(call.range.start.line, 2);
  assert.equal(call.range.start.column, 26);
  assert.equal(route.range.start.line, 7);
  assert.equal(route.range.start.column, 1);

  const edge = createGraphEdge({
    source: createGraphNode({
      kind: "api-call", label: "Load products", source: call, enclosingSymbol: "ProductsPage",
      callKey: "load-products", method: "GET", destination: "http://127.0.0.1:4100/api/products",
    }),
    target: createGraphNode({
      kind: "route", label: "GET /api/products", source: route, method: "GET",
      routePath: "/api/products", mountContext: "/api", registrationKey: "productsRouter.get",
    }),
    relationship: "calls",
    evidence: [call, route, mount, listen],
    explanation: "The fixture fetch targets the Express app listening on port 4100 and its products router mounted at /api.",
    resolution: "resolved",
    confidence: "high",
  });

  assert.equal(edge.commitSha, commitSha);
  assert.deepEqual(edge.evidence.map(({ path }) => path), [page.path, server.path, server.path, server.path]);
  assert.equal(page.text.slice(call.range.start.offset, call.range.end.offset), callText);
  assert.equal(server.text.slice(route.range.start.offset, route.range.end.offset), routeText);
});

test("automatically discovers the complete fixture trace with exact commit-pinned evidence", async () => {
  const entries = await fixtureEntries();
  const { snapshot } = await importFixture(entries);
  const result = analyzeRepository(snapshot);
  const reordered = await importFixture([...entries].reverse());
  assert.deepEqual(result, analyzeRepository(reordered.snapshot));
  assert.equal(result.repository.commitSha, commitSha);

  const component = result.nodes.find((node) => node.kind === "component" && node.label === "ProductsPage");
  const call = result.nodes.find((node) => node.kind === "api-call");
  const route = result.nodes.find((node) => node.kind === "route" && node.routePath === "/api/products");
  const handler = result.nodes.find((node) => node.kind === "handler");
  const service = result.nodes.find((node) => node.kind === "service" && node.label === "listProducts");
  const product = result.nodes.find((node) => node.kind === "prisma-model" && node.modelName === "Product");
  assert.ok(component && call && route && handler && service && product);
  const trace = [component, call, route, handler, service, product];
  const connections = trace.slice(1).map((target, i) => {
    const edge = result.edges.find((item) => item.sourceId === trace[i]?.id && item.targetId === target.id);
    assert.ok(edge && edge.resolution === "resolved" && edge.confidence === "high");
    assert.ok(edge.evidence.some((reference) => reference.path === trace[i]?.source.path));
    assert.ok(edge.evidence.some((reference) => reference.path === target.source.path));
    return edge;
  });
  assert.deepEqual(connections.map(({ relationship }) => relationship), ["calls", "calls", "handles", "calls", "queries"]);

  function snippet(reference: (typeof connections)[number]["evidence"][number]) {
    const file = snapshot.files.find(({ path }) => path === reference.path);
    assert.ok(file);
    const { start, end } = reference.range;
    assert.ok(start.offset < end.offset);
    assert.deepEqual(reference, createSourceReference(file, start.offset, end.offset));
    return file.text.slice(start.offset, end.offset);
  }
  const proof = connections.map(({ evidence }) => evidence.map(snippet).join("\n"));
  assert.match(proof[1]!, /app\.use\("\/api", productsRouter\)/u);
  assert.match(proof[1]!, /app\.listen\(4100, "127\.0\.0\.1"\)/u);
  assert.match(proof[3]!, /import \{ listProducts \} from "\.\/services\/products"/u);
  assert.match(proof[4]!, /import \{ PrismaClient \} from "@prisma\/client"/u);
  assert.match(proof[4]!, /provider = "postgresql"/u);

  assert.equal(result.coverage.resolvedEdges, 5);
  assert.equal(result.coverage.candidateEdges, 0);
  assert.equal(result.coverage.unresolvedConnections, 0);
  assert.deepEqual(result.expressRoutes.map(({ complete, steps }) => [complete, steps.map(({ kind }) => kind)]), [[true, ["handler"]]]);
});
