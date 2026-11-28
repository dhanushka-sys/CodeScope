import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { createRepositorySnapshot, type RepositorySnapshot, type SourceReference } from "../src/evidence.js";
import { extractPrisma, resolvePrisma } from "../src/analysis/prisma.js";
import { createSyntaxIndex } from "../src/analysis/syntax.js";

const schema = `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
}

// model Bogus { shouldNotExist String }
model User {
  id Int @id
  posts Post[] @relation("Author")
  @@map("app_users")
}

model Post {
  id Int @id
  authorId Int
  author User @relation("Author", fields: [authorId], references: [id])
  reviewers User[]
  description String @default("model Ghost { }")
}
`;

const sha = "ad78b991d3ed33b49ddba6e765de56a23b57e81d";

function snapshot(files: Record<string, string>) {
  return createRepositorySnapshot({ owner: "codescope", name: "prisma-fixture", commitSha: sha },
    Object.entries(files).map(([path, text]) => ({ path, text })));
}

function analyze(files: Record<string, string>) {
  const repo = snapshot(files);
  return { repo, result: resolvePrisma(extractPrisma(repo, createSyntaxIndex(repo))) };
}

function excerpt(repo: RepositorySnapshot, reference: SourceReference): string {
  const file = repo.files.find((entry) => entry.path === reference.path);
  assert.ok(file);
  assert.equal(reference.commitSha, sha);
  return file.text.slice(reference.range.start.offset, reference.range.end.offset);
}

test("extracts PostgreSQL Prisma models, table mapping and relation fields with exact source spans", () => {
  const { repo, result } = analyze({ "prisma/schema.prisma": schema });

  assert.deepEqual(result.models.map(({ modelName, mappedTable }) => ({ modelName, mappedTable })), [
    { modelName: "User", mappedTable: "app_users" }, { modelName: "Post", mappedTable: undefined },
  ]);
  const [source] = result.models;
  assert.ok(source);
  assert.match(excerpt(repo, source.source), /^model User \{[\s\S]+@@map\("app_users"\)\n\}$/u);
  assert.deepEqual(source.schemaFields?.map(({ name, type, optional, list, isId, isUnique, isRelation }) =>
    ({ name, type, optional, list, isId, isUnique, isRelation })), [
    { name: "id", type: "Int", optional: false, list: false, isId: true, isUnique: false, isRelation: false },
    { name: "posts", type: "Post", optional: false, list: true, isId: false, isUnique: false, isRelation: true },
  ]);
  assert.equal(source.schemaFields?.[0]?.source.path, "prisma/schema.prisma");
  assert.equal(result.models[1]?.schemaFields?.find(({ name }) => name === "author")?.relationModel, "User");
  assert.deepEqual(result.relations.map(({ source: from, target: to }) => [from.modelName, to.modelName]), [
    ["User", "Post"], ["Post", "User"],
  ]);
  const reverse = result.relations[1];
  assert.ok(reverse);
  assert.deepEqual(reverse.evidence.slice(1, -1).map((reference) => excerpt(repo, reference)), [
    'author User @relation("Author", fields: [authorId], references: [id])', "reviewers User[]",
  ]);
  assert.deepEqual(result.issues, []);
});

test("records optional fields, field-level unique keys, and ignored schema fields", () => {
  const { result } = analyze({
    "prisma/schema.prisma": schema.replace(
      "id Int @id",
      "id Int @id\n  email String? @unique\n  legacyCode String @ignore",
    ),
  });
  const user = result.models.find(({ modelName }) => modelName === "User");
  assert.deepEqual(user?.schemaFields?.map(({ name, optional, isUnique, ignored }) =>
    ({ name, optional, isUnique, ignored })), [
    { name: "id", optional: false, isUnique: false, ignored: false },
    { name: "email", optional: true, isUnique: true, ignored: false },
    { name: "legacyCode", optional: false, isUnique: false, ignored: true },
    { name: "posts", optional: false, isUnique: false, ignored: false },
  ]);
});

test("resolves canonical Prisma constructor aliases, re-exported clients and static delegates with evidence", () => {
  const { repo, result } = analyze({
    "prisma/schema.prisma": schema.replaceAll("\n", "\r\n"),
    "server/client.ts": 'import { PrismaClient as CanonicalClient } from "@prisma/client";\nexport const db = new CanonicalClient();',
    "server/bridge.ts": 'export { db as orm } from "./client.js";',
    "server/service.ts": 'import { orm as query } from "./bridge.js";\nexport const findUsers = () => query["user"].findMany();',
  });

  const [operation] = result.operations;
  assert.equal(result.operations.length, 1);
  assert.ok(operation?.owner && ts.isArrowFunction(operation.owner));
  assert.equal(operation.operation, "findMany");
  assert.equal(operation.model.modelName, "User");
  assert.deepEqual(new Set(operation.evidence.map(({ path }) => path)), new Set([
    "server/service.ts", "server/bridge.ts", "server/client.ts", "prisma/schema.prisma",
  ]));
  const excerpts = operation.evidence.map((reference) => excerpt(repo, reference));
  assert.ok(excerpts.includes('query["user"].findMany()'));
  assert.ok(excerpts.some((text) => text.includes("new CanonicalClient()")));
  assert.ok(excerpts.some((text) => text.includes('from "@prisma/client"')));
  assert.ok(excerpts.some((text) => text.includes('provider = "postgresql"')));
});

test("never links lookalike or shadowed Prisma client bindings", () => {
  const { result } = analyze({
    "prisma/schema.prisma": schema,
    "server/service.ts": `import { PrismaClient } from "@prisma/client";
      const real = new PrismaClient();
      const lookalike = { user: { findMany: () => [] } };
      export const fromReal = () => real.user.findMany();
      export const fromFake = () => lookalike.user.findMany();
      export function shadowed(PrismaClient: new () => typeof lookalike) {
        const other = new PrismaClient();
        return other.user.findMany();
      }
      export const shadowedReceiver = (real: typeof lookalike) => real.user.findMany();`,
  });

  assert.deepEqual(result.operations.map(({ call }) => call.getText()), ["real.user.findMany()"]);
});

test("reports dynamic delegate and unknown model operations without fabricating model connections", () => {
  const { result } = analyze({
    "prisma/schema.prisma": schema,
    "server/service.ts": `import { PrismaClient } from "@prisma/client";
      const client = new PrismaClient();
      export function run(model: "user", method: "findMany") {
        client[model].findMany();
        client.user[method]();
        client.user?.findMany();
        client.ghost.findMany();
        client.$transaction([]);
        client.user.unknownMethod();
      }`,
  });

  assert.deepEqual(result.operations, []);
  assert.deepEqual(result.issues.map(({ status }) => status), [
    "unsupported", "unsupported", "unsupported", "unsupported", "unsupported", "unresolved",
  ]);
  assert.ok(result.issues.every(({ evidence, reason }) => evidence.length > 0 && reason.length > 0));
});

test("reports schema ownership ambiguity, dynamic providers and custom client output", () => {
  const source = 'import { PrismaClient } from "@prisma/client";\nconst db = new PrismaClient();\nconst users = db.user.findMany();';
  const multiple = analyze({ "schema.prisma": schema, "other.prisma": schema, "server.ts": source }).result;
  assert.equal(multiple.models.length, 0);
  assert.equal(multiple.operations.length, 0);
  assert.ok(multiple.issues.some(({ status, reason }) => status === "ambiguous" && /multiple/i.test(reason)));

  const nonPostgres = analyze({
    "schema.prisma": schema.replace('provider = "postgresql"', 'provider = env("DATABASE_PROVIDER")'), "server.ts": source,
  }).result;
  assert.equal(nonPostgres.operations.length, 0);
  assert.ok(nonPostgres.issues.some(({ status, reason }) => status === "unsupported" && /literal postgresql/i.test(reason)));

  const custom = analyze({
    "schema.prisma": schema.replace('provider = "prisma-client-js"', 'provider = "prisma-client-js"\n  output = "./generated"'), "server.ts": source,
  }).result;
  assert.equal(custom.models.length, 2);
  assert.equal(custom.operations.length, 0);
  assert.ok(custom.issues.some(({ status, reason }) => status === "unsupported" && /output/i.test(reason)));
});

test("keeps ignored model declarations visible but excludes their delegates", () => {
  const { result } = analyze({
    "schema.prisma": schema.replace('@@map("app_users")', '@@map("app_users")\n  @@ignore'),
    "server.ts": 'import { PrismaClient } from "@prisma/client";\nconst db = new PrismaClient();\ndb.user.findMany();',
  });
  assert.equal(result.models.length, 2);
  assert.deepEqual(result.operations, []);
  assert.ok(result.issues.some(({ status, reason }) => status === "skipped" && /unavailable/i.test(reason)));
  assert.ok(result.issues.some(({ status }) => status === "unresolved"));
});
