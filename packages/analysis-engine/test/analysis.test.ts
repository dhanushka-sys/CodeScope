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

test("discovers a conventional React application and preserves unresolved relative fetches", () => {
  const snapshot = input({
    "package.json": '{"dependencies":{"react":"18","react-dom":"18"},"devDependencies":{"vite":"5"}}',
    "src/App.tsx": 'import Products from "./Products"; export default function App() { return <Products />; }',
    "src/Products.tsx": 'export default function Products() { fetch("/api/products"); return <div />; }',
  });
  const result = analyzeRepository(snapshot);
  assert.ok(result.nodes.some(node => node.kind === "component" && node.label === "App"));
  assert.ok(result.nodes.some(node => node.kind === "component" && node.label === "Products"));
  assert.ok(result.nodes.some(node => node.kind === "api-call" && node.destination === "/api/products"));
  assert.ok(result.unresolved.some(item => item.explanation.includes("Relative")));
  assert.ok(result.edges.some(edge => edge.relationship === "renders" && edge.resolution === "resolved"));
});

test("finds React entry components from main and records imported Axios requests", () => {
  const result = analyzeRepository(input({
    "package.json": '{"dependencies":{"react":"18","react-dom":"18","axios":"1"}}',
    "src/main.tsx": 'import { createRoot } from "react-dom/client"; import Dashboard from "./Dashboard"; createRoot(document.getElementById("root")).render(<Dashboard />);',
    "src/Dashboard.tsx": 'import axios from "axios"; export default function Dashboard() { axios.get("/api/items"); return <div/>; }',
  }));
  assert.ok(result.nodes.some(node => node.kind === "component" && node.label === "Dashboard"));
  assert.ok(result.nodes.some(node => node.kind === "api-call" && node.destination === "/api/items" && node.method === "GET"));
  assert.ok(result.unresolved.some(item => item.explanation.includes("Relative")));
});

test("follows CRA JavaScript entry, nested React Router declarations, then extracts CommonJS Express dispatch", () => {
  const snapshot = input({
    "package.json": '{"dependencies":{"express":"4","mongoose":"6"}}',
    "frontend/package.json": '{"proxy":"http://localhost:5000","dependencies":{"react":"17","react-dom":"17","react-scripts":"5"}}',
    "frontend/src/index.js": `import { render } from "react-dom";
      import App from "./App";
      render(<App />, document.getElementById("root"));`,
    "frontend/src/App.js": `import { BrowserRouter as Router, Routes, Route as PageRoute } from "react-router-dom";
      import { Goals } from "./Goals";
      const section = "/dashboard";
      export default function App() {
        return <Router><Routes><PageRoute path={section}><PageRoute path="goals" element={<Goals />} /></PageRoute></Routes></Router>;
      }`,
    "frontend/src/Goals.jsx": `import { useEffect } from "react";
      import { useDispatch } from "react-redux";
      import { loadGoals } from "./goal.slice";
      import GoalRow from "./GoalRow";
      export function Goals({ goals }) { const dispatch = useDispatch(); useEffect(() => { dispatch(loadGoals()); }, []);
        return <main>{goals.map(goal => <GoalRow goal={goal} />)}</main>;
      }`,
    "frontend/src/GoalRow.jsx": "export default function GoalRow({ goal }) { return <div>{goal.name}</div>; }",
    "frontend/src/goal.slice.js": `import { createAsyncThunk } from "@reduxjs/toolkit";
      import goalService from "./goal.service";
      export const loadGoals = createAsyncThunk("goals/load", async () => goalService.list());`,
    "frontend/src/goal.service.js": `import axios from "axios";
      const list = () => axios.get("/api/goals/");
      export default { list };`,
    "frontend/src/Detached.jsx": "export default function Detached() { return <div />; }",
    "backend/server.js": `const express = require("express");
      const app = express();
      const API = "/api";
      app.use(API + "/goals", require("./goal.routes"));
      const port = process.env.PORT || 5000;
      app.listen(port);`,
    "backend/goal.routes.js": `const { Router } = require("express");
      const router = Router();
      const { readGoals: read, writeGoals } = require("./goal.controller");
      const auth = require("./auth");
      router.route("/").get(auth, read).post(auth, writeGoals);
      module.exports = router;`,
    "backend/goal.controller.js": `const asyncHandler = require("express-async-handler");
      const readGoals = asyncHandler(async (_req, res) => { res.json([]); });
      async function writeGoals(_req, res) { res.end(); }
      module.exports = { readGoals, writeGoals };`,
    "backend/auth.js": "module.exports = authorize; function authorize(_req, _res, next) { next(); }",
    "backend/decoy.js": 'function decoy(require) { const express = require("express"); const wrong = express(); wrong.get("/wrong", () => 0); }',
  });
  const result = analyzeRepository(snapshot);
  assert.deepEqual(result.coverage.entryPoints?.frontend.map(({ path }) => path), ["frontend/src/App.js", "frontend/src/index.js"]);
  assert.equal(result.nodes.filter(({ kind }) => kind === "component").length, 3);
  const render = result.edges.find(({ relationship }) => relationship === "renders");
  assert.match(render?.explanation ?? "", /\/dashboard\/goals/u);
  assert.match(snippets(snapshot, render!.evidence), /Route as PageRoute/u);
  assert.ok(result.edges.some(({ explanation, evidence }) => /Redux dispatch/u.test(explanation) &&
    /dispatch\(loadGoals\(\)\)/u.test(snippets(snapshot, evidence)) &&
    /createAsyncThunk\("goals\/load"/u.test(snippets(snapshot, evidence))));
  assert.deepEqual(result.nodes.filter(({ kind }) => kind === "route").map(({ label }) => label), ["GET /api/goals", "POST /api/goals"]);
  assert.deepEqual(result.expressRoutes.map(({ steps }) => steps.map(({ label }) => label)),
    [["authorize", "readGoals"], ["authorize", "writeGoals"]]);
  const [edge] = httpEdges(result);
  assert.ok(edge?.resolution === "candidate");
  assert.equal(edge.candidateReason, "conditional-origin");
  const quote = snippets(snapshot, edge.evidence);
  assert.match(quote, /axios.get\("\/api\/goals\/"\)/u);
  assert.match(quote, /router.route\("\/"\)/u);
  assert.match(quote, /"proxy":"http:\/\/localhost:5000"/u);
  assert.match(quote, /app.listen\(port\)/u);
  assert.equal(edge.evidence.find(({ path }) => path.endsWith("goal.service.js"))?.range.start.line, 2);
});

test("follows Vite callbacks and imported Axios clients while separating configured and unresolved destinations", () => {
  const result = analyzeRepository(input({
    "package.json": "{}",
    "web/package.json": '{"dependencies":{"react":"19","react-dom":"19","axios":"1"},"devDependencies":{"vite":"7"}}',
    "web/src/main.tsx": `import { createRoot as makeRoot } from "react-dom/client";
      import { Catalog } from "./Catalog";
      const root = makeRoot(document.getElementById("root")!); root.render(<Catalog />);`,
    "web/src/Catalog.tsx": `import { useEffect, useCallback } from "react";
      import { load } from "./api/products.client";
      export function Catalog() {
        const run = useCallback(() => load(), []);
        useEffect(() => { run(); }, [run]);
        return <main />;
      }`,
    "web/src/api/products.client.ts": `import api from "./http.client";
      import { get as request } from "axios";
      export function load() {
        api.get("/items");
        request("/relative");
        api.delete(import.meta.env.VITE_ITEM);
      }`,
    "web/src/api/http.client.ts": `import { create } from "axios";
      export default create({ baseURL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:5000/api" });`,
    "web/vite.config.ts": `import { defineConfig } from "vite";
      export default defineConfig({ server: { proxy: { "/dev": { target: "http://localhost:5000", changeOrigin: true } } } });`,
    "web/src/bootstrap.ts": 'fetch("/dev/status");',
    "server/app.ts": `import express from "express";
      const app = express(); app.get("/api/items", (_req, res) => res.json([]));
      app.get("/dev/status", (_req, res) => res.json({}));
      app.listen(5000, "localhost");`,
  }));
  assert.deepEqual(result.nodes.filter((node) => node.kind === "api-call").map((node) => node.destination),
    ["http://localhost:5000/api/items", "/relative", null, "/dev/status"]);
  assert.deepEqual(httpEdges(result).map((edge) => [edge.resolution, edge.resolution === "candidate" && edge.candidateReason]),
    [["candidate", "conditional-origin"], ["candidate", "conditional-origin"]]);
  assert.ok(httpEdges(result)[1]?.evidence.some(({ path, range }) => path === "web/vite.config.ts" && range.start.line === 2));
  assert.ok(result.unresolved.some(({ explanation }) => /Relative URLs/u.test(explanation)));
  assert.ok(result.unresolved.some(({ explanation }) => /Axios destination/u.test(explanation)));
  assert.ok(result.edges.some(({ explanation, evidence }) => /React hook/u.test(explanation) &&
    evidence.some(({ path }) => path === "web/src/Catalog.tsx")));
});

test("connects Next.js components, Axios wrappers and fully evidenced Express routes, with a candidate rewrite", () => {
  const snapshot = input({
    "app/page.tsx": 'import Cards from "./Cards"; export default function Home() { return <Cards />; }',
    "app/Cards.tsx": 'import { list } from "./list.service"; export default function Cards() { list(); return <ul />; }',
    "app/list.service.ts": `import axios from "axios";
      const absolute = axios.create({ baseURL: "http://localhost:5000/api" });
      export function list() { absolute.get("/items"); fetch("/api/items"); }`,
    "next.config.ts": `const remote = process.env.BACKEND_URL || "http://localhost:5000";
      export default { async rewrites() { return [{ source: "/api/:path*", destination: \`\${remote}/api/:path*\` }]; } };`,
    "server.ts": `import express from "express";
      import catalog from "./catalog.router";
      const app = express(); app.use("/api", catalog); app.listen(5000, "localhost");`,
    "catalog.router.ts": `import { Router } from "express";
      import { authorize, items } from "./catalog.controller";
      const key = "/items";
      export default Router().get(key, authorize, items);`,
    "catalog.controller.ts": `export function authorize(_req, _res, next) { next(); }
      export function items(_req, res) { res.json([]); }`,
  });
  const result = analyzeRepository(snapshot);
  assert.ok(result.edges.some(({ relationship }) => relationship === "renders"));
  assert.deepEqual(httpEdges(result).map(({ resolution }) => resolution), ["resolved", "candidate"]);
  const candidate = httpEdges(result)[1]!;
  assert.match(snippets(snapshot, candidate.evidence), /async rewrites|source: "\/api\/:path\*"/u);
  assert.equal(result.expressRoutes[0]?.complete, true);
  assert.deepEqual(result.expressRoutes[0]?.steps.map(({ kind, label }) => [kind, label]),
    [["middleware", "authorize"], ["handler", "items"]]);
  assert.ok(result.nodes.some(({ kind, source }) => kind === "handler" && source.path === "catalog.controller.ts" && source.range.start.line === 2));
});

test("retains backend-only nested routes from fluent routers, including opaque middleware registration", () => {
  const result = analyzeRepository(input({
    "package.json": '{"dependencies":{"express":"5"}}',
    "server.ts": `import express from "express"; import api from "./api";
      const app = express(); app.use(express.json()); app.use(api);`,
    "api.ts": `import { Router } from "express"; import items from "./items";
      const routes = Router().use("/:id", items); export default Router().use("/api", routes);`,
    "items.ts": `import { Router } from "express"; import compression from "compression";
      export default Router().use(compression()).get("/items", (_req, res) => res.json([]));`,
  }));
  assert.ok(result.nodes.some((node) => node.kind === "route" && node.routePath === "/api/:id/items"));
  assert.ok(!result.nodes.some(({ kind }) => kind === "component" || kind === "api-call"));
  assert.deepEqual(result.expressRoutes[0]?.steps.map(({ kind, resolution }) => [kind, resolution]),
    [["middleware", "resolved"], ["middleware", "unresolved"], ["handler", undefined]]);
});

test("identifies NestJS and FastAPI patterns, reports syntax failures, and leaves an empty snapshot distinct", () => {
  const snapshot = input({
    "package.json": '{"dependencies":{"@nestjs/core":"11","@nestjs/common":"11"}}',
    "main.ts": 'import { NestFactory as Factory } from "@nestjs/core";\nFactory.create(AppModule);',
    "report.controller.ts": 'import { Controller, Get } from "@nestjs/common";\n@Controller("reports")\nclass Reports { @Get() list() {} }',
    "api/main.py": 'from fastapi import FastAPI\n\napp = FastAPI()\napp.include_router(api_router)\n@app.get("/health")\ndef health(): pass\n',
    "broken.ts": "const broken = {",
  });
  const result = analyzeRepository(snapshot);
  assert.equal(result.coverage.parsedCodeFiles, 2);
  assert.deepEqual(result.coverage.entryPoints?.backend.map(({ path, range }) => [path, range.start.line]),
    [["main.ts", 2], ["api/main.py", 3]]);
  assert.ok(result.coverage.issues.some(({ reason, evidence }) => reason.startsWith("NestJS controller") && evidence[0]?.path === "report.controller.ts"));
  assert.ok(result.coverage.issues.some(({ reason, evidence }) => reason.startsWith("FastAPI route") && evidence[0]?.range.start.line === 5));
  assert.ok(result.coverage.issues.some(({ reason, evidence }) => reason.includes("syntax error") && evidence[0]?.path === "broken.ts"));
  assert.equal(result.nodes.length, 0);
  const empty = analyzeRepository(createRepositorySnapshot(snapshot.repository, []));
  assert.equal(empty.coverage.parsedCodeFiles, 0);
  assert.deepEqual(empty.coverage.entryPoints, { frontend: [], backend: [] });
  assert.equal(empty.coverage.issueCounts.index.unsupported, 0);
});

test("traces statically registered OpenClaw events through local callbacks", () => {
  const result = analyzeRepository(input({
    "package.json": JSON.stringify({ openclaw: { extensions: ["./index.ts"] } }),
    "index.ts": `import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
      import { registerHooks } from "./hooks.js";
      export default { register(api: OpenClawPluginApi) { registerHooks({ api }); } };`,
    "hooks.ts": `import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
      interface Dependencies { api: OpenClawPluginApi }
      function recordPrompt() {}
      export function registerHooks(deps: Dependencies) {
        deps.api.on("llm_input", async () => recordPrompt());
      }`,
  }));
  const event = result.nodes.find((node) => node.kind === "event-hook");
  assert.ok(event);
  if (event.kind !== "event-hook") throw new Error("Expected an OpenClaw event-hook node.");
  assert.equal(event.eventName, "llm_input");
  assert.ok(result.edges.some(({ sourceId, relationship }) => sourceId === event.id && relationship === "handles"));
  const callback = result.nodes.find(({ kind, label }) => kind === "handler" && label === "llm_input callback");
  const localFunction = result.nodes.find(({ kind, label }) => kind === "service" && label === "recordPrompt");
  assert.ok(callback && localFunction);
  assert.ok(result.edges.some(({ sourceId, targetId, relationship }) =>
    sourceId === callback.id && targetId === localFunction.id && relationship === "calls"));
  assert.ok(!result.coverage.issues.some(({ reason }) => reason.startsWith("OpenClaw plugin detected.")));
});

test("reports OpenClaw event registrations with dynamic names instead of inventing event flows", () => {
  const result = analyzeRepository(input({
    "package.json": JSON.stringify({ openclaw: { extensions: ["./index.ts"] } }),
    "index.ts": `import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
      export default { register(api: OpenClawPluginApi, eventName: string) { api.on(eventName, () => {}); } };`,
  }));
  assert.equal(result.nodes.filter(({ kind }) => kind === "event-hook").length, 0);
  const diagnostic = result.coverage.issues.find(({ reason }) => reason.startsWith("OpenClaw plugin detected."));
  assert.ok(diagnostic);
  assert.deepEqual(diagnostic.evidence.map(({ path }) => path), ["package.json", "index.ts"]);
});
