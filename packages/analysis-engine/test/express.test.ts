import assert from "node:assert/strict";
import test from "node:test";
import { createRepositorySnapshot, type SourceReference } from "../src/evidence.js";
import { extractExpress } from "../src/analysis/express.js";
import { resolveExpress } from "../src/analysis/express-resolution.js";
import { createSyntaxIndex } from "../src/analysis/syntax.js";

const metadata = { owner: "codescope", name: "express-fixtures", commitSha: "a".repeat(40) };

function check(files: Record<string, string>) {
  const snapshot = createRepositorySnapshot(metadata, Object.entries(files).map(([path, text]) => ({ path, text })));
  return resolveExpress(extractExpress(createSyntaxIndex(snapshot)));
}

function snippet(files: Record<string, string>, reference: SourceReference): string {
  return files[reference.path]!.slice(reference.range.start.offset, reference.range.end.offset);
}

test("preserves normal app and nested-router middleware order under each mount prefix", () => {
  const files = { "api.ts": `
    import express, { Router as createRouter } from 'express';
    const app = express();
    const group = createRouter();
    const child = express.Router();
    function global(req, res, next) { next(); }
    function alphaOnly(req, res, next) { next(); }
    function between(req, res, next) { next(); }
    function groupMiddleware(req, res, next) { next(); }
    function childMiddleware(req, res, next) { next(); }
    function routeFirst(req, res, next) { next(); }
    function handler(req, res) { res.end(); }
    function after(req, res, next) { next(); }
    app.use(global, express.json());
    group.use(groupMiddleware);
    group.use('/items', child);
    child.use(childMiddleware);
    child.get('/:id', [routeFirst, handler]);
    child.use(after);
    app.use('/alpha', alphaOnly, group);
    app.use(between);
    app.use('/beta', group);
    app.listen(4100, '127.0.0.1');
  ` };
  const result = check(files);
  assert.deepEqual(result.routes.map(({ method, path }) => [method, path]), [
    ["GET", "/alpha/items/:id"], ["GET", "/beta/items/:id"],
  ]);
  const [alpha, beta] = result.routes;
  assert.ok(alpha && beta);
  assert.deepEqual(alpha.steps.map(({ label }) => label), [
    "global", "express.json()", "alphaOnly", "groupMiddleware", "childMiddleware", "routeFirst", "handler",
  ]);
  assert.deepEqual(beta.steps.map(({ label }) => label), [
    "global", "express.json()", "between", "groupMiddleware", "childMiddleware", "routeFirst", "handler",
  ]);
  assert.deepEqual(alpha.steps.map(({ kind }) => kind), [
    "middleware", "middleware", "middleware", "middleware", "middleware", "middleware", "handler",
  ]);
  assert.notEqual(alpha.mountKey, beta.mountKey);
  assert.equal(alpha.registrationKey, beta.registrationKey);
  assert.equal(alpha.complete && beta.complete, true);
  assert.equal(alpha.origins[0]?.origin, "http://127.0.0.1:4100");
  assert.ok(alpha.evidence.some((reference) => snippet(files, reference).includes("group.use('/items', child)")));
  assert.ok(alpha.evidence.some((reference) => snippet(files, reference).includes("app.use('/alpha', alphaOnly, group)")));
  assert.ok(alpha.origins[0]?.evidence.some((reference) => snippet(files, reference).includes("app.listen")));
});

test("walks matching earlier mounts in registration order and flags overlapping route handlers", () => {
  const result = check({ "api.ts": `
    import express, { Router } from 'express';
    const app = express();
    const prep = Router();
    const final = Router();
    function first(req, res, next) { next(); }
    function fromPrep(req, res, next) { next(); }
    function later(req, res, next) { next(); }
    function ending(req, res) { res.end(); }
    function errorOnly(err, req, res, next) { next(err); }
    prep.use(fromPrep, errorOnly);
    prep.get('/blocked', ending);
    final.get('/safe', ending);
    final.get('/blocked', ending);
    app.use(first);
    app.use('/api', prep);
    app.use('/ap', ending);
    app.use(later);
    app.use('/api', final);
  ` });
  const safe = result.routes.find(({ path }) => path === "/api/safe");
  const blocked = result.routes.filter(({ path }) => path === "/api/blocked").at(-1);
  assert.ok(safe && blocked);
  assert.deepEqual(safe.steps.map(({ label }) => label), ["first", "fromPrep", "later", "ending"]);
  assert.equal(safe.complete, true);
  assert.equal(blocked.complete, false);
  assert.ok(result.issues.some(({ status, reason }) => status === "ambiguous" && reason.includes("earlier overlapping")));
  assert.ok(result.issues.some(({ status, reason }) => status === "skipped" && reason.includes("Error-handling")));
});

test("preserves alias evidence and uses the imported handler even when a same-named function exists", () => {
  const files = {
    "app.ts": `import express from 'express'; import mounted from './routes/index.js';
      const app = express(); app.use('/api', mounted);`,
    "routes/index.ts": `export { route as default } from './route.js';`,
    "routes/route.ts": `import { Router } from 'express'; import { run as selected } from '../handlers/index.js';
      export const route = Router();
      function run(req, res) { res.end('wrong'); }
      route.get('/products', selected);`,
    "handlers/index.ts": `export { default as run } from './correct.js';`,
    "handlers/correct.ts": `export default function run(req, res) { res.end('correct'); }`,
  };
  const { routes } = check(files);
  const [route] = routes;
  assert.equal(route?.path, "/api/products");
  assert.ok(route?.evidence.some(({ path }) => path === "routes/index.ts"));
  const callback = route?.steps[0];
  assert.ok(callback?.callback?.getText().includes("correct"));
  assert.ok(callback?.evidence.some(({ path }) => path === "handlers/index.ts"));
  assert.ok(callback?.evidence.some(({ path }) => path === "handlers/correct.ts"));
});

test("reports dynamic registrations, impossible mounts, and custom matching without guessing paths", () => {
  const results = check({ "api.ts": `
    import express, { Router } from 'express';
    const app = express();
    const detached = Router();
    function next(req, res, done) { done(); }
    const settings = loadSettings();
    app.enable('strict routing');
    app.use(settings.prefix, detached);
    app.use(/runtime/, next);
    app.get('/known', next);
    if (settings.enabled) app.get('/conditional', next);
    detached.get('/hidden', next);
    app.listen(settings.port);
  ` });
  assert.deepEqual(results.routes.map(({ path, complete, pathCertain }) => [path, complete, pathCertain]), [["/known", false, false]]);
  assert.ok(results.issues.some(({ reason }) => reason.includes("dynamic mount path")));
  assert.ok(results.issues.some(({ reason }) => reason.includes("conditionally")));
  assert.ok(results.issues.some(({ reason }) => reason.includes("host and port")));
  assert.ok(results.issues.some(({ reason }) => reason.includes("no resolvable mount")));
});

test("uses actual function arity, retains the final normal handler, and reports computed methods", () => {
  const { routes, issues } = check({ "api.ts": `
    import express from 'express';
    const app = express();
    function accepted(req, res, next, value = 0) { next(); }
    function receive(req, res) { res.end(); }
    function fail(err, req, res, next) { next(err); }
    const member = loadMethod();
    app[member]('/unknown', receive);
    app.use(accepted);
    app['get']('/known', receive, fail);
    app.get('/only-errors', fail);
  ` });
  assert.deepEqual(routes.map(({ path }) => path), ["/known"]);
  const [route] = routes;
  assert.equal(route?.complete, false);
  assert.deepEqual(route?.steps.map(({ kind, label }) => [kind, label]), [
    ["middleware", "accepted"], ["handler", "receive"],
  ]);
  assert.ok(issues.some(({ status, reason }) => status === "unsupported" && reason.includes("computed Express")));
  assert.ok(issues.some(({ status, reason }) => status === "skipped" && reason.includes("no normal request callback")));
});
