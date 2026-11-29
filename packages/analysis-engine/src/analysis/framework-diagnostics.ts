import { posix } from "node:path";
import ts from "typescript";
import { createSourceReference, type RepositorySnapshot, type SourceReference } from "../evidence.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue } from "./types.js";

export function inspectUnsupportedFrameworks(snapshot: RepositorySnapshot, index: SyntaxIndex, openClawHookCount = 0) {
  const issues: AnalysisIssue[] = [];
  const entries: SourceReference[] = [];
  const files = new Map(snapshot.files.map((file) => [file.path, file]));

  function report(reason: string, evidence: SourceReference[]) {
    issues.push({ layer: "index", status: "unsupported", reason, evidence });
  }

  for (const source of index.sources) {
    if (!source.statements.some((statement) => ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier) && statement.moduleSpecifier.text.startsWith("@nestjs/"))) continue;
    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const imported = index.externalImport(node.expression);
        const factory = ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "create" &&
          index.externalImport(node.expression.expression);
        if (factory && factory.module === "@nestjs/core" && factory.name === "NestFactory") {
          const reference = index.reference(node);
          entries.push(reference);
          report("NestJS bootstrap detected. NestJS routing, controller dispatch, and downstream calls are outside this analyzer's coverage.",
            [reference, ...factory.evidence]);
        }
        if (node.parent && ts.isDecorator(node.parent) && imported?.module === "@nestjs/common" &&
            /^(?:Controller|Get|Post|Put|Patch|Delete|Head|Options|All)$/u.test(imported.name)) {
          report("NestJS controller or HTTP decorator detected. Decorator-based routes are unsupported.",
            [index.reference(node.parent), ...imported.evidence]);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }

  for (const file of snapshot.files) {
    if (file.path.split("/").at(-1) !== "package.json") continue;
    try {
      const manifest = JSON.parse(file.text);
      const extensions = manifest?.openclaw?.extensions;
      if (Array.isArray(extensions)) {
        for (const extension of extensions) {
          if (typeof extension !== "string" || !extension.startsWith("./") ||
              extension.split("/").slice(1).some((part: string) => !part || part === "." || part === "..")) continue;
          const entry = files.get(posix.normalize(posix.join(posix.dirname(file.path), extension)));
          if (!entry) continue;
          const manifestEvidence = createSourceReference(file, 0, file.text.length);
          const entryEvidence = createSourceReference(entry, 0, entry.text.length);
          entries.push(entryEvidence);
          if (openClawHookCount === 0) {
            report(
              "OpenClaw plugin detected. No statically named event-hook registrations were found; dynamic event names or unsupported callback bindings cannot be traced.",
              [manifestEvidence, entryEvidence],
            );
          }
        }
      }
      if (manifest?.dependencies && Object.hasOwn(manifest.dependencies, "mongoose")) {
        report("Mongoose dependency detected. Database operations through Mongoose are outside the static Prisma adapter.",
          [createSourceReference(file, 0, file.text.length)]);
      }
    } catch {
      // Invalid manifests have their own frontend diagnostic.
    }
  }

  for (const file of snapshot.files) {
    if (!file.path.endsWith(".py")) continue;
    // Python is inventoried only. These line-level matches provide diagnostics and never produce graph edges.
    const imported = [...file.text.matchAll(/^from fastapi import ([\w ,]+)$/gmu)];
    const constructors = new Map<string, string>();
    for (const declaration of imported) {
      for (const item of declaration[1]!.split(",")) {
        const [name, alias] = item.trim().split(/\s+as\s+/u);
        if (name === "FastAPI" || name === "APIRouter") constructors.set(alias ?? name, name);
      }
    }
    if (!constructors.size) continue;
    const routerBindings = new Set<string>();
    for (const match of file.text.matchAll(/^(\w+)\s*=\s*(\w+)\s*\(/gmu)) {
      const kind = constructors.get(match[2]!);
      if (!kind) continue;
      const reference = createSourceReference(file, match.index, match.index + match[0].length);
      routerBindings.add(match[1]!);
      if (kind === "FastAPI") entries.push(reference);
      report(kind === "FastAPI"
        ? "FastAPI application detected. Python source is inventoried, and FastAPI routing, handlers and downstream calls are unsupported."
        : "FastAPI APIRouter detected. Router mounts and decorator-based routes are unsupported.", [reference]);
    }
    for (const match of file.text.matchAll(/^@(\w+)\.(?:get|post|put|patch|delete|head|options|api_route)\s*\(|^(\w+)\.include_router\s*\(/gmu)) {
      if (!routerBindings.has((match[1] ?? match[2])!)) continue;
      report("FastAPI route decorator or router mount detected. Its request relationships are unsupported.",
        [createSourceReference(file, match.index, match.index + match[0].length)]);
    }
  }

  return { issues, entries };
}
