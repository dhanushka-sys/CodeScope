import ts from "typescript";
import type { SourceReference } from "../evidence.js";
import { isConstBinding, unwrap } from "./functions.js";
import { staticString } from "./static-values.js";
import type { SyntaxIndex } from "./syntax.js";

export interface NextRewrite {
  readonly path: string;
  readonly destination: string;
  readonly parameter?: string;
  readonly evidence: readonly SourceReference[];
}

export function extractNextRewrites(source: ts.SourceFile, index: SyntaxIndex): readonly NextRewrite[] | undefined {
  const assignment = source.statements.find(ts.isExportAssignment);
  if (!assignment || assignment.isExportEquals) return undefined;
  let config = unwrap(assignment.expression);
  const declaration = index.binding(config)?.symbol.valueDeclaration;
  if (declaration && isConstBinding(declaration) && declaration.initializer) config = unwrap(declaration.initializer);
  if (!ts.isObjectLiteralExpression(config) || config.properties.some((property) =>
    !property.name || ts.isComputedPropertyName(property.name))) return undefined;
  const property = config.properties.findLast((item) => item.name?.getText() === "rewrites");
  if (!property) return [];
  if (!ts.isMethodDeclaration(property) || property.body?.statements.length !== 1) return undefined;
  const [statement] = property.body.statements;
  if (!statement || !ts.isReturnStatement(statement) || !statement.expression ||
      !ts.isArrayLiteralExpression(statement.expression)) return undefined;
  const rewrites: NextRewrite[] = [];
  for (const element of statement.expression.elements) {
    if (!ts.isObjectLiteralExpression(element) || element.properties.length !== 2) return undefined;
    const from = element.properties.find((item) => item.name?.getText() === "source");
    const to = element.properties.find((item) => item.name?.getText() === "destination");
    if (!from || !to || !ts.isPropertyAssignment(from) || !ts.isPropertyAssignment(to)) return undefined;
    const path = staticString(from.initializer, index);
    const destination = staticString(to.initializer, index);
    if (!path || path.conditional || !destination) return undefined;
    const match = /^(\/(?:[\w.-]+\/)*[\w.-]*)(?:\/:(\w+)\*)?$/u.exec(path.value);
    const url = URL.parse(destination.value);
    if (!match || !url || !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.search || url.hash || (match[2] && !url.pathname.endsWith(`/:${match[2]}*`)) ||
        (!match[2] && url.pathname.includes("*"))) return undefined;
    rewrites.push({ path: match[1]!, destination: url.href, ...(match[2] ? { parameter: match[2] } : {}),
      evidence: [index.reference(element), index.reference(assignment), ...path.evidence, ...destination.evidence] });
  }
  return rewrites;
}

export function applyNextRewrite(path: URL, rewrites: readonly NextRewrite[]) {
  const matches = rewrites.flatMap((rewrite) => {
    const prefix = rewrite.path.replace(/\/$/u, "");
    if (path.pathname === rewrite.path && !rewrite.parameter) return [{ rewrite, destination: rewrite.destination }];
    if (!rewrite.parameter || (path.pathname !== prefix && !path.pathname.startsWith(`${prefix}/`))) return [];
    return [{ rewrite, destination: rewrite.destination.slice(0, -rewrite.parameter.length - 3) + path.pathname.slice(prefix.length) }];
  });
  // Overlapping rewrites, application-local routes and runtime overrides require care.
  return matches.length === 1 ? matches[0] : undefined;
}
