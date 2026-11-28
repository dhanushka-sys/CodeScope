import { dirname } from "node:path/posix";
import ts from "typescript";
import { createSourceReference, type RepositorySnapshot, type SourceReference } from "../evidence.js";
import { callableFromSymbol, callableLabel, enclosingCallable, isConstBinding, unwrap } from "./functions.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue } from "./types.js";

interface StaticString {
  readonly value: string;
  readonly evidence: readonly SourceReference[];
}

export interface FetchFact {
  readonly source: SourceReference;
  readonly method: string | null;
  readonly destination: string | null;
  readonly evidence: readonly SourceReference[];
  readonly reason?: string;
}

interface ComponentReference {
  readonly target: ts.FunctionLikeDeclaration;
  readonly evidence: readonly SourceReference[];
}

interface NextEntry extends ComponentReference {
  readonly label: string;
  readonly source: SourceReference;
}

function nextRoots(snapshot: RepositorySnapshot, issues: AnalysisIssue[]): Set<string> {
  const roots = new Set<string>();
  for (const file of snapshot.files) {
    if (file.path.split("/").at(-1) !== "package.json") continue;
    try {
      const json = JSON.parse(file.text);
      const hasNextDependency = [json?.dependencies, json?.devDependencies, json?.peerDependencies]
        .some((dependencies: unknown) => typeof dependencies === "object" && dependencies !== null &&
          Object.hasOwn(dependencies, "next"));
      if (hasNextDependency) roots.add(dirname(file.path));
    } catch {
      issues.push({ layer: "frontend", status: "skipped", reason: "Invalid package.json prevents Next.js workspace detection.",
        evidence: [createSourceReference(file, 0, file.text.length)] });
    }
  }
  return roots;
}

function underRoot(path: string, roots: ReadonlySet<string>): string | undefined {
  for (let directory = dirname(path); ; directory = dirname(directory)) {
    if (roots.has(directory)) return directory === "." ? path : path.slice(directory.length + 1);
    if (directory === ".") return undefined;
  }
}

function entryFile(path: string): boolean {
  return /^(?:src\/)?app\/(?:.*\/)?(?:page|layout)\.[jt]sx?$/u.test(path) ||
    /^(?:src\/)?pages\/(?!api\/|_(?:app|document|error)\.[jt]sx?$)(?!.*\.d\.ts$).+\.[jt]sx?$/u.test(path);
}

function defaultComponent(source: ts.SourceFile, index: SyntaxIndex): ComponentReference | undefined {
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.body &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) {
      return { target: statement, evidence: [index.reference(statement)] };
    }
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const value = unwrap(statement.expression);
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return { target: value, evidence: [index.reference(statement)] };
      const binding = index.binding(value);
      const target = binding && callableFromSymbol(binding.symbol);
      if (binding && target) return { target, evidence: [index.reference(statement), ...binding.evidence] };
    }
  }
  const exported = index.exported(source, "default");
  const target = exported && callableFromSymbol(exported.symbol);
  return exported && target ? { target, evidence: exported.evidence } : undefined;
}

function staticString(expression: ts.Expression, index: SyntaxIndex, depth = 0): StaticString | undefined {
  if (depth > 12) return undefined;
  const value = unwrap(expression);
  if (ts.isStringLiteralLike(value)) return value.text.length <= 8192 ? { value: value.text, evidence: [] } : undefined;
  if (ts.isIdentifier(value)) {
    const binding = index.binding(value);
    const declaration = binding?.symbol.valueDeclaration;
    if (binding && declaration && isConstBinding(declaration) && declaration.initializer) {
      const resolved = staticString(declaration.initializer, index, depth + 1);
      if (resolved) return { value: resolved.value, evidence: [index.reference(declaration.parent), ...binding.evidence, ...resolved.evidence] };
    }
  }
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticString(value.left, index, depth + 1);
    const right = staticString(value.right, index, depth + 1);
    if (left && right && left.value.length + right.value.length <= 8192) {
      return { value: left.value + right.value, evidence: [...left.evidence, ...right.evidence] };
    }
  }
  if (ts.isTemplateExpression(value)) {
    let text = value.head.text;
    const evidence: SourceReference[] = [];
    for (const span of value.templateSpans) {
      const resolved = staticString(span.expression, index, depth + 1);
      if (!resolved || text.length + resolved.value.length + span.literal.text.length > 8192) return undefined;
      text += resolved.value + span.literal.text;
      evidence.push(...resolved.evidence);
    }
    return { value: text, evidence };
  }
  return undefined;
}

function fetchMethod(init: ts.Expression | undefined, index: SyntaxIndex): StaticString | undefined {
  if (!init) return { value: "GET", evidence: [] };
  const value = unwrap(init);
  if (!ts.isObjectLiteralExpression(value)) return undefined;
  let result: StaticString | undefined = { value: "GET", evidence: [] };
  for (const property of value.properties) {
    if (!property.name || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) return undefined;
    if (property.name.text !== "method") continue;
    if (!ts.isPropertyAssignment(property)) return undefined;
    const method = staticString(property.initializer, index);
    result = method && /^[A-Za-z]+$/u.test(method.value) ? { ...method, value: method.value.toUpperCase() } : undefined;
  }
  return result;
}

function fetchFact(call: ts.CallExpression, index: SyntaxIndex): FetchFact {
  const [url, init] = call.arguments;
  const destination = url && staticString(url, index);
  const method = fetchMethod(init, index);
  const source = index.reference(call);
  const reason = !destination ? "Fetch destination is dynamic or uses an unsupported expression." :
    !method ? "Fetch method is dynamic or uses unsupported request options." : undefined;
  return { source, method: method?.value ?? null, destination: destination?.value ?? null,
    evidence: [source, ...destination?.evidence ?? [], ...method?.evidence ?? []], ...(reason ? { reason } : {}) };
}

export function extractFrontend(snapshot: RepositorySnapshot, index: SyntaxIndex) {
  const issues: AnalysisIssue[] = [];
  const roots = nextRoots(snapshot, issues);
  const entries: NextEntry[] = [];
  const fetches = new Map<ts.FunctionLikeDeclaration, FetchFact[]>();
  const renders = new Map<ts.FunctionLikeDeclaration, ComponentReference[]>();
  const eligibleSources = new Set<ts.SourceFile>();
  const componentRoots = new Set<ts.FunctionLikeDeclaration>();

  for (const source of index.sources) {
    const reference = index.reference(source);
    const relative = underRoot(reference.path, roots);
    if (relative === undefined) {
      if (entryFile(reference.path)) issues.push({ layer: "frontend", status: "skipped",
        reason: "A next-style entry path is outside any detected Next.js project.", evidence: [reference] });
      continue;
    }
    eligibleSources.add(source);
    if (entryFile(relative)) {
      const entry = defaultComponent(source, index);
      if (entry) {
        const label = callableLabel(entry.target);
        entries.push({ ...entry, label: ["Anonymous callback", "default"].includes(label) ? relative : label, source: reference });
        componentRoots.add(entry.target);
      } else {
        issues.push({ layer: "frontend", status: "unresolved", reason: "Next.js file has no statically resolvable default component.", evidence: [reference] });
      }
    }
    if (/^(?:src\/)?app\/(?:.*\/)?route\.[jt]sx?$/u.test(relative) || /^(?:src\/)?pages\/api\//u.test(relative)) {
      issues.push({ layer: "frontend", status: "skipped", reason: "Next.js API handlers are outside Express route resolution.", evidence: [reference] });
    }
    if (/^next\.config\.[cm]?[jt]s$/u.test(relative)) {
      issues.push({ layer: "frontend", status: "skipped", reason: "Next.js runtime configuration and rewrites are outside static destination resolution.", evidence: [reference] });
    }
  }

  // Scan all imported code for wrapper facts; only facts reachable from Next entry components become frontend calls.
  for (const source of index.sources) {
    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const callee = unwrap(node.expression);
        if (ts.isIdentifier(callee) && callee.text === "fetch" && !index.checker.getSymbolAtLocation(callee)) {
          const owner = enclosingCallable(node);
          if (owner) {
            const list = fetches.get(owner) ?? [];
            list.push(fetchFact(node, index));
            fetches.set(owner, list);
          } else if (eligibleSources.has(source)) {
            issues.push({ layer: "frontend", status: "skipped", reason: "Module-level fetch is outside the component-to-API trace.", evidence: [index.reference(node)] });
          }
        }
      }
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const name = node.tagName;
        const binding = ts.isIdentifier(name) && /^[A-Z]/u.test(name.text) ? index.binding(name) : undefined;
        const target = binding && callableFromSymbol(binding.symbol);
        const owner = enclosingCallable(node);
        if (target && binding && owner) {
          const list = renders.get(owner) ?? [];
          list.push({ target, evidence: [index.reference(name), ...binding.evidence] });
          renders.set(owner, list);
          componentRoots.add(target);
        } else if (owner && eligibleSources.has(source) && ts.isIdentifier(name) && /^[A-Z]/u.test(name.text)) {
          issues.push({ layer: "frontend", status: "unresolved", reason: "JSX component does not resolve to a supported local function.", evidence: [index.reference(name)] });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { entries, fetches, renders, componentRoots, issues };
}
