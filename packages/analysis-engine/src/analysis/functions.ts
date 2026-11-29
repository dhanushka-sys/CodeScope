import ts from "typescript";
import type { SourceReference } from "../evidence.js";
import type { SyntaxIndex } from "./syntax.js";

export interface LocalCall {
  readonly target: ts.FunctionLikeDeclaration;
  readonly evidence: readonly SourceReference[];
}

interface LocalCallGap {
  readonly site: ts.CallExpression;
  readonly reason: string;
  readonly evidence: readonly SourceReference[];
}

export function enclosingCallable(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (isCallable(parent)) return parent;
  }
  return undefined;
}

function isCallable(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node);
}

export function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

export function isConstBinding(declaration: ts.Node): declaration is ts.VariableDeclaration {
  return ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent) &&
    Boolean(declaration.parent.flags & ts.NodeFlags.Const);
}

export function callableFromSymbol(symbol: ts.Symbol, index?: SyntaxIndex): ts.FunctionLikeDeclaration | undefined {
  const declaration = symbol.valueDeclaration;
  if (!declaration) return undefined;
  if ((ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) && declaration.body) return declaration;
  const expression = isConstBinding(declaration) ? declaration.initializer :
    ts.isExportAssignment(declaration) && !declaration.isExportEquals ? declaration.expression :
      ts.isPropertyAssignment(declaration) ? declaration.initializer : undefined;
  if (expression) {
    const value = unwrap(expression);
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value;
    if (index && ts.isCallExpression(value)) {
      const binding = index.externalImport(value.expression);
      const callback = value.arguments[0] && unwrap(value.arguments[0]);
      if (binding?.module === "react" && ["useCallback", "memo", "forwardRef"].includes(binding.name) &&
          callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return callback;
    }
  }
  return undefined;
}

export function callableLabel(node: ts.FunctionLikeDeclaration): string {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  const parent = ts.isCallExpression(node.parent) ? node.parent.parent : node.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  return ts.isExportAssignment(parent) ? "default" : "Anonymous callback";
}

export function indexFunctions(index: SyntaxIndex) {
  const keys = new Map<ts.FunctionLikeDeclaration, string>();
  const calls = new Map<ts.FunctionLikeDeclaration, LocalCall[]>();
  const gaps = new Map<ts.FunctionLikeDeclaration, LocalCallGap[]>();
  for (const source of index.sources) {
    const ordinals = new Map<string, number>();
    ts.forEachChild(source, function visit(node: ts.Node): void {
      if (isCallable(node)) {
        const parent = enclosingCallable(node);
        const base = JSON.stringify([parent ? keys.get(parent) : null, callableLabel(node)]);
        const ordinal = (ordinals.get(base) ?? 0) + 1;
        ordinals.set(base, ordinal);
        keys.set(node, `${base}:${ordinal}`);
      }
      if (ts.isCallExpression(node)) {
        const owner = enclosingCallable(node);
        const callee = unwrap(node.expression);
        // Property calls can resolve via a proven namespace binding. Arbitrary receivers stay opaque.
        if (owner && (ts.isIdentifier(callee) || ts.isPropertyAccessExpression(callee))) {
          const binding = index.binding(callee);
          const target = binding && callableFromSymbol(binding.symbol, index);
          if (target && binding) {
            const list = calls.get(owner) ?? [];
            list.push({ target, evidence: [index.reference(node), ...binding.evidence,
              ...(ts.isCallExpression(target.parent) ? [index.reference(target.parent)] : [])] });
            calls.set(owner, list);
          } else if (ts.isIdentifier(callee) && index.checker.getSymbolAtLocation(callee) && !index.externalImport(callee)) {
            const list = gaps.get(owner) ?? [];
            list.push({ site: node, reason: "Call target does not resolve to a supported, statically bound local function.",
              evidence: [index.reference(node), ...binding?.evidence ?? []] });
            gaps.set(owner, list);
          }
        }
      }
      ts.forEachChild(node, visit);
    });
  }
  return { keys, calls, gaps };
}
