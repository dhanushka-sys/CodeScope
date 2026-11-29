import { posix } from "node:path";
import ts from "typescript";
import type { RepositorySnapshot, SourceReference } from "../evidence.js";
import { callableFromSymbol, unwrap } from "./functions.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue } from "./types.js";

export interface OpenClawEventHook {
  readonly eventName: string;
  readonly registrationKey: string;
  readonly source: SourceReference;
  readonly callback?: ts.FunctionLikeDeclaration;
  readonly evidence: readonly SourceReference[];
}

function pluginRoots(snapshot: RepositorySnapshot): Set<string> {
  const roots = new Set<string>();
  for (const file of snapshot.files) {
    if (file.path.split("/").at(-1) !== "package.json") continue;
    try {
      const extensions = JSON.parse(file.text)?.openclaw?.extensions;
      if (Array.isArray(extensions) && extensions.some((extension: unknown) =>
        typeof extension === "string" && extension.startsWith("./") &&
        extension.split("/").slice(1).every((part: string) => part && part !== "." && part !== ".."))) {
        roots.add(posix.dirname(file.path));
      }
    } catch {
      // Invalid manifests have their own diagnostic.
    }
  }
  return roots;
}

function belongsToPlugin(path: string, roots: ReadonlySet<string>): boolean {
  for (const root of roots) {
    if (root === "." || path === root || path.startsWith(`${root}/`)) return true;
  }
  return false;
}

function importsPluginApi(source: ts.SourceFile): boolean {
  return source.statements.some((statement) => ts.isImportDeclaration(statement) &&
    ts.isStringLiteralLike(statement.moduleSpecifier) && statement.moduleSpecifier.text === "openclaw/plugin-sdk" &&
    statement.importClause?.namedBindings && ts.isNamedImports(statement.importClause.namedBindings) &&
    statement.importClause.namedBindings.elements.some(({ propertyName, name }) =>
      (propertyName ?? name).text === "OpenClawPluginApi"));
}

function isPluginApiReceiver(expression: ts.Expression): boolean {
  return ts.isIdentifier(expression) && expression.text === "api" ||
    ts.isPropertyAccessExpression(expression) && expression.name.text === "api";
}

function callbackFromExpression(expression: ts.Expression | undefined, index: SyntaxIndex) {
  if (!expression) return undefined;
  const value = unwrap(expression);
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value;
  const binding = index.binding(value);
  return binding ? callableFromSymbol(binding.symbol, index) : undefined;
}

export function extractOpenClawEventHooks(snapshot: RepositorySnapshot, index: SyntaxIndex) {
  const roots = pluginRoots(snapshot);
  const hooks: OpenClawEventHook[] = [];
  const issues: AnalysisIssue[] = [];
  for (const source of index.sources) {
    if (!belongsToPlugin(index.reference(source).path, roots) || !importsPluginApi(source)) continue;
    ts.forEachChild(source, function visit(node): void {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "on" && isPluginApiReceiver(node.expression.expression)) {
        const [event, callbackExpression] = node.arguments;
        if (event && ts.isStringLiteralLike(event) && event.text.trim()) {
          const sourceReference = index.reference(node);
          const callback = callbackFromExpression(callbackExpression, index);
          hooks.push({
            eventName: event.text,
            registrationKey: `${sourceReference.path}:${sourceReference.range.start.offset}`,
            source: sourceReference,
            ...(callback ? { callback } : {}),
            evidence: [sourceReference, ...(callback ? [index.reference(callback)] : [])],
          });
        } else {
          const sourceReference = index.reference(node);
          issues.push({
            layer: "index",
            status: "unresolved",
            reason: "OpenClaw event registration uses a dynamic or missing event name; its lifecycle trigger cannot be identified statically.",
            evidence: [sourceReference, ...(event ? [index.reference(event)] : [])],
          });
        }
      }
      ts.forEachChild(node, visit);
    });
  }
  return { hooks, issues };
}
