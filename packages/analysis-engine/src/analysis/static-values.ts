import ts from "typescript";
import type { SourceReference } from "../evidence.js";
import { isConstBinding, unwrap } from "./functions.js";
import type { SyntaxIndex } from "./syntax.js";

export interface StaticString {
  readonly value: string;
  readonly evidence: readonly SourceReference[];
  readonly conditional?: boolean;
}

export function staticString(expression: ts.Expression, index: SyntaxIndex, depth = 0): StaticString | undefined {
  if (depth > 12) return undefined;
  const value = unwrap(expression);
  if (ts.isStringLiteralLike(value)) return value.text.length <= 8192 ? { value: value.text, evidence: [] } : undefined;
  if (ts.isIdentifier(value)) {
    const binding = index.binding(value);
    const declaration = binding?.symbol.valueDeclaration;
    if (binding && declaration && isConstBinding(declaration) && declaration.initializer) {
      const resolved = staticString(declaration.initializer, index, depth + 1);
      if (resolved) return { ...resolved, evidence: [index.reference(declaration.parent), ...binding.evidence, ...resolved.evidence] };
    }
  }
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticString(value.left, index, depth + 1);
    const right = staticString(value.right, index, depth + 1);
    if (left && right && left.value.length + right.value.length <= 8192) {
      return { value: left.value + right.value, evidence: [...left.evidence, ...right.evidence],
        ...(left.conditional || right.conditional ? { conditional: true } : {}) };
    }
  }
  if (ts.isBinaryExpression(value) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(value.operatorToken.kind) &&
      isEnvironmentReference(value.left, index, depth)) {
    const fallback = staticString(value.right, index, depth + 1);
    if (fallback) return { ...fallback, conditional: true, evidence: [index.reference(value), ...fallback.evidence] };
  }
  if (ts.isTemplateExpression(value)) {
    let text = value.head.text;
    let conditional = false;
    const evidence: SourceReference[] = [];
    for (const span of value.templateSpans) {
      const resolved = staticString(span.expression, index, depth + 1);
      if (!resolved || text.length + resolved.value.length + span.literal.text.length > 8192) return undefined;
      text += resolved.value + span.literal.text;
      conditional ||= Boolean(resolved.conditional);
      evidence.push(...resolved.evidence);
    }
    return { value: text, evidence, ...(conditional ? { conditional } : {}) };
  }
  return undefined;
}

export function isEnvironmentReference(expression: ts.Expression, index: SyntaxIndex, depth = 0): boolean {
  const value = unwrap(expression);
  if (depth > 12) return false;
  if (ts.isIdentifier(value)) {
    const declaration = index.binding(value)?.symbol.valueDeclaration;
    return !!declaration && isConstBinding(declaration) && !!declaration.initializer &&
      isEnvironmentReference(declaration.initializer, index, depth + 1);
  }
  if (!ts.isPropertyAccessExpression(value) || !ts.isPropertyAccessExpression(value.expression) ||
      value.expression.name.text !== "env") return false;
  const root = value.expression.expression;
  return ts.isMetaProperty(root) && root.keywordToken === ts.SyntaxKind.ImportKeyword ||
    ts.isIdentifier(root) && root.text === "process" && !index.checker.getSymbolAtLocation(root);
}

export function staticObjectProperty(expression: ts.PropertyAccessExpression, index: SyntaxIndex) {
  if (expression.questionDotToken) return undefined;
  const binding = index.binding(expression.expression);
  const declaration = binding?.symbol.valueDeclaration;
  if (!binding || !declaration || !isConstBinding(declaration) || !declaration.initializer) return undefined;
  const object = unwrap(declaration.initializer);
  if (!ts.isObjectLiteralExpression(object) ||
      object.properties.some((property) => !property.name || ts.isComputedPropertyName(property.name))) return undefined;
  const property = object.properties.findLast((item) => item.name &&
    (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === expression.name.text);
  if (!property || !ts.isPropertyAssignment(property)) return undefined;
  return { value: property.initializer, evidence: [index.reference(property), ...binding.evidence] };
}
