import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { createSyntaxIndex, type SyntaxIndex } from "../src/analysis/syntax.js";
import { createRepositorySnapshot, type SourceReference } from "../src/evidence.js";

function indexFiles(sources: Record<string, string>): SyntaxIndex {
  return createSyntaxIndex(createRepositorySnapshot({
    owner: "example", name: "syntax", commitSha: "1".repeat(40),
  }, Object.entries(sources).map(([path, text]) => ({ path, text }))));
}

function source(index: SyntaxIndex, path: string): ts.SourceFile {
  const file = index.sources.find((item) => item.fileName === `/${path}`);
  assert.ok(file, path);
  return file;
}

function expressions(file: ts.SourceFile): ts.Expression[] {
  const result: ts.Expression[] = [];
  function walk(node: ts.Node): void {
    if (ts.isCallExpression(node)) result.push(node.expression);
    ts.forEachChild(node, walk);
  }
  walk(file);
  return result;
}

function slice(files: Record<string, string>, reference: SourceReference): string {
  const text = files[reference.path];
  assert.ok(text !== undefined, reference.path);
  return text.slice(reference.range.start.offset, reference.range.end.offset);
}

test("uses symbol identity through default imports, aliases, explicit re-exports, and export stars", () => {
  const files = {
    "app/call.ts": `import show, { exposed as local } from "@/barrel.js";
const alias = local;
alias();
show();
function shadow(local: () => void) { local(); }`,
    "lib/barrel.ts": `export * from "./forward.js";
export { default } from "./impl.js";`,
    "lib/forward.ts": `export { actual as exposed } from "./impl.js";`,
    "lib/impl.ts": `export function actual() {}
export default function show() {}
actual();`,
    "tsconfig.json": `{
      // Only snapshot files are eligible.
      "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["lib/*"] } }
    }`,
  };
  const index = indexFiles(files);
  const [nested, named, shadow] = expressions(source(index, "app/call.ts"));
  const [direct] = expressions(source(index, "lib/impl.ts"));
  assert.ok(nested && named && shadow && direct);
  const imported = index.binding(nested);
  const original = index.binding(direct);
  const unrelated = index.binding(shadow);
  assert.ok(imported && original && unrelated);
  assert.equal(imported.symbol, original.symbol);
  assert.notEqual(unrelated.symbol, original.symbol);
  assert.deepEqual(imported.evidence.map((proof) => proof.path), [
    "app/call.ts", "app/call.ts", "tsconfig.json", "lib/barrel.ts", "lib/forward.ts",
  ]);
  assert.ok(slice(files, imported.evidence[0]!).includes("alias = local"));
  assert.ok(slice(files, imported.evidence.at(-1)!).includes("actual as exposed"));
  assert.equal(index.binding(named)?.symbol, index.exported(source(index, "lib/impl.ts"), "default")?.symbol);
  assert.ok(index.exported(source(index, "lib/impl.ts"), "default")?.symbol.valueDeclaration);
});

test("resolves real external imported names through local bridges and rejects shadowed names", () => {
  const index = indexFiles({
    "bridge.ts": `export { default as factory, Router as makeRouter } from "express";`,
    "server.ts": `import { makeRouter as router, factory } from "./bridge.js";
import * as prisma from "@prisma/client";
router(); factory(); factory.Router(); prisma.PrismaClient();
function test(router: () => void) { router(); }`,
  });
  const [router, express, property, prisma, shadow] = expressions(source(index, "server.ts"));
  assert.ok(router && express && property && prisma && shadow);
  const external = index.externalImport(router);
  assert.equal(external?.module, "express");
  assert.equal(external?.name, "Router");
  assert.deepEqual(external?.evidence.map((proof) => proof.path), ["server.ts", "bridge.ts"]);
  assert.equal(index.externalImport(express)?.name, "default");
  assert.equal(index.externalImport(property)?.name, "Router");
  assert.equal(index.externalImport(prisma)?.name, "PrismaClient");
  assert.equal(index.externalImport(shadow), undefined);
});

test("records conflicting star exports and keeps explicit export precedence", () => {
  const index = indexFiles({
    "a.ts": `export function pick() { return "a"; }`,
    "b.ts": `export function pick() { return "b"; }`,
    "ambiguous.ts": `export * from "./a"; export * from "./b";`,
    "explicit.ts": `export * from "./ambiguous"; export { pick } from "./b";`,
    "caller.ts": `import { pick as conflicting } from "./ambiguous";
import { pick } from "./explicit";
conflicting(); pick();`,
  });
  const [conflicting, explicit] = expressions(source(index, "caller.ts"));
  assert.ok(conflicting && explicit);
  assert.equal(index.binding(conflicting), undefined);
  assert.equal(index.binding(explicit)?.symbol.valueDeclaration?.getSourceFile().fileName, "/b.ts");
  assert.ok(index.issues.some((issue) => issue.status === "ambiguous" && issue.evidence[0]?.path === "caller.ts"));
});

test("confines resolution to snapshot files and reports skipped compiler extensions", () => {
  const index = indexFiles({
    "tsconfig.json": `{"extends":"../outside.json", "compilerOptions":{"plugins":[{"name":"untrusted"}],"paths":{"private":["../host.ts"]}}}`,
    "input.ts": `import outside from "./../host";
import hostAbsolute from "C:/Users/host";
import fake from "express";
outside(); hostAbsolute(); fake();`,
    "node_modules/express/index.ts": `export default function express() { throw new Error("should never read or run"); }`,
  });
  const [outside, hostAbsolute, fake] = expressions(source(index, "input.ts"));
  assert.ok(outside && hostAbsolute && fake);
  assert.equal(index.binding(outside), undefined);
  assert.equal(index.binding(hostAbsolute), undefined);
  assert.equal(index.binding(fake), undefined);
  assert.equal(index.externalImport(fake)?.module, "express");
  assert.equal(index.sources.length, 1);
  assert.equal(index.issues.filter((issue) => issue.status === "unresolved").length, 2);
  assert.ok(index.issues.some((issue) => issue.status === "skipped" && issue.reason.includes("extends")));
  assert.ok(index.issues.some((issue) => issue.status === "skipped" && issue.reason.includes("plugins")));
  assert.ok(index.issues.some((issue) => issue.status === "unsupported" && issue.reason.includes("alias pattern")));
});

test("does not treat type-only imports as runtime values and honors a configured package alias", () => {
  const index = indexFiles({
    "tsconfig.json": `{"compilerOptions":{"paths":{"express":["local.ts"]}}}`,
    "local.ts": `export default function custom() {}; export function fn() {}`,
    "caller.ts": `import factory from "express";
import { type fn } from "./local";
factory(); fn();`,
  });
  const [factory, typeOnly] = expressions(source(index, "caller.ts"));
  assert.ok(factory && typeOnly);
  assert.equal(index.externalImport(factory), undefined);
  assert.equal(index.binding(factory)?.symbol.valueDeclaration?.getSourceFile().fileName, "/local.ts");
  assert.equal(index.binding(typeOnly), undefined);
});

test("skips files with syntax errors without binding their partial exports or treating a sibling as fallback", () => {
  const index = indexFiles({
    "broken.ts": `export function candidate() {}; const x = ;`,
    "broken.js": `export function candidate() { return "unselected"; }`,
    "caller.ts": `import { candidate } from "./broken.js"; candidate();`,
  });
  assert.equal(index.sources.some((file) => file.fileName === "/broken.ts"), false);
  const [call] = expressions(source(index, "caller.ts"));
  assert.ok(call);
  assert.equal(index.binding(call), undefined);
  assert.ok(index.issues.some((issue) => issue.status === "unsupported" && issue.evidence[0]?.path === "broken.ts"));
  assert.ok(index.issues.some((issue) => issue.status === "unresolved" && issue.evidence[0]?.path === "caller.ts"));
});
