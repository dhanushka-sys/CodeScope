import assert from "node:assert/strict";
import test from "node:test";
import { analyzeRepository, createRepositorySnapshot, type AnalysisResult, type RepositorySnapshot, type SourceReference } from "../src/index.js";

function input(files: Record<string, string>): RepositorySnapshot {
  return createRepositorySnapshot({ owner: "codescope", name: "analysis-fixtures", commitSha: "1".repeat(40) },
    Object.entries({ "package.json": '{"dependencies":{"next":"16","express":"5"}}', ...files })
      .map(([path, text]) => ({ path, text })));
}

function httpEdges(result: AnalysisResult) {
  return result.edges.filter(({ sourceId, targetId }) => result.nodes.some((node) => node.id === sourceId && node.kind === "api-call") &&
    result.nodes.some((node) => node.id === targetId && node.kind === "route"));
}

test("optionally indexes static module dependencies with declaration evidence and keeps imports outside request flow", () => {
  const snapshot = input({
    "tsconfig.json": '{"compilerOptions":{"paths":{"@core":["./core"]}}}',
    "core.ts": 'export type Product = string; export const name = "product";',
    "bridge.ts": 'export type { Product } from "@core"; export { name } from "@core";',
    "init.ts": 'import "./bridge"; import "./missing"; import "express";',
  });
  assert.equal(analyzeRepository(snapshot).edges.length, 0);
  const result = analyzeRepository(snapshot, { includeImports: true });
  assert.equal(result.nodes.length, 3);
  assert.equal(result.edges.length, 2);
  assert.equal(result.coverage.resolvedEdges, 2);
  assert.ok(result.edges.every(edge => edge.resolution === "resolved" && edge.relationship === "imports"));
  const alias = result.edges.find(edge => edge.evidence.some(ref => ref.path === "tsconfig.json"));
  assert.ok(alias);
  assert.equal(alias.evidence.filter(ref => snippets(snapshot, [ref]) === '"@core"').length, 2);
  assert.ok(result.coverage.issues.some(issue => issue.status === "unresolved" && snippets(snapshot, issue.evidence).includes("./missing")));
});

test("discovers optional catch-all Pages Router components and excludes API and declaration files", () => {
  const source = 'export default function Page() { return fetch("/dynamic"); }';
  const result = analyzeRepository(input({
    "pages/docs/[[...parts]].tsx": source,
    "pages/api/docs.ts": source,
    "pages/types.d.ts": "export default function Types(): void;",
  }));
  assert.deepEqual(result.nodes.filter(node => node.kind === "api-call").map(node => node.source.path), ["pages/docs/[[...parts]].tsx"]);
  assert.equal(result.unresolved.length, 1);
});

function snippets(snapshot: RepositorySnapshot, evidence: readonly SourceReference[]) {
  return evidence.map(({ path, range }) => {
    const file = snapshot.files.find((candidate) => candidate.path === path);
    assert.ok(file);
    return file.text.slice(range.start.offset, range.end.offset);
  }).join("\n");
}

test("resolves Pages Router components and HTTP wrappers through aliases, defaults and re-exports", () => {
  const snapshot = input({
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./*"]}}}',
    "pages/products.tsx": `import request from "@/request";
      import Cards from "@/view";
      export default async function ProductsPage() { await request(); return <Cards />; }`,
    "view.tsx": "export default () => <ul />;",
    "request.ts": 'export { load as default } from "./lib/http";',
    "lib/http.ts": `import { ORIGIN as base } from "./config";
      export function load() { return fetch(\`\${base}/two/products\`); }`,
    "lib/config.ts": 'export const ORIGIN = "http://127.0.0.1:4100";',
    "server/router.ts": `import { Router } from "express";
      const router = Router();
      router.get("/products", () => {});
      export default router;`,
    "server/app.ts": `import express from "express";
      import router from "./router";
      const app = express();
      app.use("/one", router);
      app.use("/two", router);
      app.listen(4100, "127.0.0.1");`,
  });
  const result = analyzeRepository(snapshot);
  const page = result.nodes.find(({ label, kind }) => label === "ProductsPage" && kind === "component");
  const wrapper = result.nodes.find(({ label, kind }) => label === "load" && kind === "service");
  assert.ok(page && wrapper);
  const wrapperEdge = result.edges.find(({ sourceId, targetId }) => sourceId === page.id && targetId === wrapper.id);
  assert.ok(wrapperEdge);
  assert.deepEqual(new Set(wrapperEdge.evidence.map(({ path }) => path)),
    new Set(["pages/products.tsx", "request.ts", "lib/http.ts", "tsconfig.json"]));
  assert.ok(result.edges.some(({ sourceId, relationship, evidence }) => sourceId === page.id && relationship === "renders" &&
    evidence.some(({ path }) => path === "view.tsx")));

  const [link, ...others] = httpEdges(result);
  assert.ok(link && link.resolution === "resolved");
  assert.equal(others.length, 0);
  const target = result.nodes.find(({ id }) => id === link.targetId);
  assert.ok(target?.kind === "route" && target.routePath === "/two/products");
  const proof = snippets(snapshot, link.evidence);
  assert.match(proof, /const ORIGIN = "http:\/\/127\.0\.0\.1:4100"/u);
  assert.match(proof, /import \{ ORIGIN as base \}/u);
  assert.match(proof, /app\.use\("\/two", router\)/u);
  assert.match(proof, /app\.listen\(4100, "127\.0\.0\.1"\)/u);
  assert.match(proof, /router\.get\("\/products"/u);
  assert.deepEqual(result.nodes.flatMap((node) => node.kind === "route" ? [node.routePath] : []), ["/one/products", "/two/products"]);
});

test("separates ambiguous registrations, wrong origins, dynamic and shadowed fetch calls", () => {
  const result = analyzeRepository(input({
    "app/page.tsx": `export default async function Page() {
      const tenant = process.env.TENANT;
      await fetch("http://127.0.0.1:4100/known");
      await fetch("http://127.0.0.1:4200/known");
      await fetch("http://127.0.0.1:4100/known", {method: "DELETE"});
      await fetch(\`http://127.0.0.1:4100/\${tenant}\`);
      await fetch("/known");
      { const fetch = (url: string) => url; fetch("http://127.0.0.1:4100/shadow"); }
      return null;
    }`,
    "next.config.ts": 'export default { rewrites: async () => [] };',
    "server.ts": `import express from "express";
      const app = express();
      app.get("/known", () => {});
      app.get("/known", () => {});
      app.get(process.env.ROUTE, () => {});
      app.listen(4100, "127.0.0.1");`,
  }));
  const candidates = httpEdges(result);
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every(({ resolution }) => resolution === "candidate"));
  assert.ok(candidates.every((edge) => edge.resolution === "candidate" && edge.candidateReason === "multiple-route-matches"));
  assert.equal(result.nodes.filter(({ kind }) => kind === "api-call").length, 5);
  assert.equal(result.unresolved.length, 4);
  assert.equal(result.coverage.candidateEdges, 2);
  assert.equal(result.coverage.unresolvedConnections, 4);
  assert.ok(result.coverage.issueCounts.connections.ambiguous > 0);
  assert.ok(result.coverage.issueCounts.express.unsupported > 0);
  assert.ok(result.coverage.issueCounts.frontend.skipped > 0);
  assert.ok(result.unresolved.some(({ explanation }) => /dynamic/u.test(explanation)));
  assert.ok(result.unresolved.some(({ explanation }) => /relative URLs/iu.test(explanation)));
});

test("keeps higher-order call targets unresolved even when a same-named module function exists", () => {
  const result = analyzeRepository(input({
    "app/page.tsx": "function fallback() {}\nexport default function Page(fallback: () => void) { fallback(); return null; }",
  }));
  assert.equal(result.edges.length, 0);
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0]!.explanation, /statically bound local function/u);
});

test("a nested export star outside the snapshot cannot prove a unique local call target", () => {
  const base = {
    "app/page.tsx": 'import { load } from "../barrel"; export default function Page() { return load(); }',
    "known.ts": 'export function load() { return fetch("/products"); }',
    "unknown.ts": 'export * from "outside";',
  };
  for (const barrel of ['export * from "./known"; export * from "./unknown";',
    'export * from "./unknown"; export * from "./known";']) {
    const result = analyzeRepository(input({ ...base, "barrel.ts": barrel }));
    assert.equal(result.edges.length, 0);
    assert.equal(result.unresolved.length, 1);
  }
  const explicit = analyzeRepository(input({ ...base, "barrel.ts": 'export * from "./unknown"; export {load} from "./known";' }));
  assert.ok(explicit.nodes.some(node => node.kind === "api-call"));
});

test("makes a sole origin match a candidate when an earlier Express registration is opaque", () => {
  const result = analyzeRepository(input({
    "app/page.tsx": 'export default function Page() { fetch("http://127.0.0.1:4100/known"); return null; }',
    "server.ts": `import express from "express";
      const app = express();
      app.use(process.env.PREFIX, (_req, _res, next) => next());
      app.get("/known", () => {});
      app.listen(4100, "127.0.0.1");`,
  }));
  assert.deepEqual(httpEdges(result).map(({ resolution }) => resolution), ["candidate"]);
  assert.deepEqual(
    httpEdges(result).map((edge) => (edge.resolution === "candidate" ? edge.candidateReason : undefined)),
    ["incomplete-dispatch"],
  );
  assert.equal(result.expressRoutes[0]?.complete, false);
  assert.ok(result.coverage.issues.some(({ status, reason }) => status === "ambiguous" && /chain is incomplete/u.test(reason)));
});
