import ts from "typescript";
import type { SourceReference } from "../evidence.js";
import { unwrap } from "./functions.js";
import { staticString } from "./static-values.js";
import type { SyntaxIndex } from "./syntax.js";

export interface ViteProxyRule {
  readonly prefix: string;
  readonly origin: string;
  readonly evidence: readonly SourceReference[];
}

function literalProperties(node: ts.Expression | undefined) {
  if (!node) return undefined;
  const value = unwrap(node);
  if (!ts.isObjectLiteralExpression(value)) return undefined;
  const properties = new Map<string, ts.PropertyAssignment>();
  for (const property of value.properties) {
    if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ||
        properties.has(property.name.text)) return undefined;
    properties.set(property.name.text, property);
  }
  return properties;
}

export function extractViteProxy(source: ts.SourceFile, index: SyntaxIndex): readonly ViteProxyRule[] | undefined {
  const exported = source.statements.find(ts.isExportAssignment);
  if (!exported || exported.isExportEquals) return undefined;
  const expression = unwrap(exported.expression);
  const binding = ts.isCallExpression(expression) && index.externalImport(expression.expression);
  const options = ts.isCallExpression(expression)
    ? binding && binding.module === "vite" && binding.name === "defineConfig" ? expression.arguments[0] : undefined : expression;
  const config = literalProperties(options);
  if (!config) return undefined;
  const server = config.get("server");
  if (!server) return [];
  const settings = literalProperties(server.initializer);
  if (!settings) return undefined;
  const proxy = settings.get("proxy");
  if (!proxy) return [];
  const rules = literalProperties(proxy.initializer);
  if (!rules) return undefined;
  const result: ViteProxyRule[] = [];
  for (const [prefix, property] of rules) {
    if (!/^\/(?:[A-Za-z\d._~-]+\/)*[A-Za-z\d._~-]+$/u.test(prefix)) return undefined;
    const options = literalProperties(property.initializer);
    if (options && [...options.keys()].some((key) => !["target", "changeOrigin", "secure", "ws"].includes(key))) return undefined;
    const target = options ? options.get("target")?.initializer : property.initializer;
    const value = target && staticString(target, index);
    if (!value) return undefined;
    const url = URL.parse(value.value);
    if (!url || !["http:", "https:"].includes(url.protocol) || url.href !== `${url.origin}/`) return undefined;
    result.push({ prefix, origin: url.origin, evidence: [index.reference(property), ...value.evidence,
      ...(binding ? binding.evidence : [])] });
  }
  return result;
}
