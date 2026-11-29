import { METHODS } from "node:http";
import ts from "typescript";
import type { SourceReference } from "../evidence.js";
import { callableFromSymbol, enclosingCallable, isConstBinding, unwrap } from "./functions.js";
import { isEnvironmentReference, staticObjectProperty, staticString } from "./static-values.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue } from "./types.js";

export interface ExpressExecutionStep {
  readonly kind: "middleware" | "handler";
  readonly label: string;
  readonly callback?: ts.FunctionLikeDeclaration;
  readonly evidence: readonly SourceReference[];
  readonly source: SourceReference;
  readonly resolved: boolean;
}

export interface ExpressOrigin {
  readonly origin: string;
  readonly conditional: boolean;
  readonly evidence: readonly SourceReference[];
}

interface Registration {
  readonly key: string;
  readonly path: string;
  readonly source: SourceReference;
  readonly evidence: readonly SourceReference[];
}

export interface ExpressRouteRegistration extends Registration {
  readonly kind: "route";
  readonly method: string;
  readonly steps: readonly ExpressExecutionStep[];
  readonly complete: boolean;
}

export type ExpressLayer = ExpressRouteRegistration | (Registration & (
  | { readonly kind: "mount"; readonly target: ExpressInstance }
  | { readonly kind: "middleware"; readonly step: ExpressExecutionStep; readonly complete: boolean }
));

export interface ExpressInstance {
  readonly kind: "app" | "router";
  readonly source: SourceReference;
  readonly key: string;
  readonly evidence: readonly SourceReference[];
  readonly layers: ExpressLayer[];
  readonly origins: ExpressOrigin[];
  dynamicRegistration: boolean;
  customMatching: boolean;
  listens: boolean;
}

export interface ExpressFacts {
  readonly instances: readonly ExpressInstance[];
  readonly issues: readonly AnalysisIssue[];
}

type TypeScriptCallback = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration;
interface ParsedCallback {
  readonly callback?: TypeScriptCallback;
  readonly label: string;
  readonly evidence: readonly SourceReference[];
  readonly complete: boolean;
}

const routeMethods = new Set([...METHODS.map((method) => method.toLowerCase()), "all"]);
const expressMiddlewareFactories = new Set(["json", "raw", "static", "text", "urlencoded"]);

function stringLiteral(node: ts.Node | undefined): string | undefined {
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
}

function staticPath(value: string | undefined): string | undefined {
  if (!value?.startsWith("/")) return undefined;
  const segments = value.split("/").slice(1);
  if (segments.at(-1) === "") segments.pop();
  if (segments.some((segment) => !/^[A-Za-z0-9._~%+-]+$/.test(segment) && !/^:[A-Za-z_]\w*$/.test(segment))) {
    return undefined;
  }
  // '+' and '%' may be interpreted by path-to-regexp or decoded by a proxy.
  if (segments.some((segment) => /[+%]/.test(segment) || segment === "." || segment === "..")) return undefined;
  return `/${segments.join("/")}`;
}

function findCallback(declaration: ts.Declaration | undefined): TypeScriptCallback | undefined {
  if (!declaration) return undefined;
  if (ts.isFunctionDeclaration(declaration) || ts.isFunctionExpression(declaration) ||
      ts.isArrowFunction(declaration) || ts.isMethodDeclaration(declaration)) {
    return declaration.body ? declaration : undefined;
  }
  if (ts.isVariableDeclaration(declaration) && declaration.initializer &&
      (declaration.parent.flags & ts.NodeFlags.Const) !== 0) {
    const initializer = declaration.initializer;
    return ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) ? initializer : undefined;
  }
  if (ts.isExportAssignment(declaration)) {
    const expression = declaration.expression;
    return ts.isArrowFunction(expression) || ts.isFunctionExpression(expression) ? expression : undefined;
  }
  if (ts.isPropertyAssignment(declaration) &&
      (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) return declaration.initializer;
  return undefined;
}

function requestCallbackArity(callback: TypeScriptCallback | undefined): number {
  if (!callback) return 0;
  let arity = 0;
  for (const parameter of callback.parameters) {
    if (ts.isIdentifier(parameter.name) && parameter.name.text === "this") continue;
    if (parameter.initializer || parameter.dotDotDotToken) break;
    arity += 1;
  }
  return arity;
}

function flattenCallbacks(arguments_: readonly ts.Expression[]): ts.Expression[] {
  return arguments_.flatMap((argument) =>
    ts.isArrayLiteralExpression(argument) ? flattenCallbacks(argument.elements) : [argument]);
}

function topLevelStatement(node: ts.Node): boolean {
  return ts.isExpressionStatement(node.parent) && ts.isSourceFile(node.parent.parent);
}

function supportedRouterOptions(arguments_: readonly ts.Expression[]): boolean {
  if (arguments_.length === 0) return true;
  const [argument] = arguments_;
  return arguments_.length === 1 && argument !== undefined && ts.isObjectLiteralExpression(argument) &&
    argument.properties.every((property) => ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      (property.name.text === "mergeParams" ||
        (["caseSensitive", "strict"].includes(property.name.text) && property.initializer.kind === ts.SyntaxKind.FalseKeyword)));
}

function listenerOrigin(args: readonly ts.Expression[], index: SyntaxIndex): { origin: string; conditional: boolean; proof: readonly SourceReference[] } | undefined {
  const [port, address] = args;
  const staticAddress = address && staticString(address, index);
  const hostname = staticAddress?.value;
  const number = port && listenerPort(port, index);
  if (!number) return undefined;
  const portNumber = Number(number.value);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return undefined;
  if (hostname && !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(hostname)) return undefined;
  if (!hostname && address && !ts.isArrowFunction(address) && !ts.isFunctionExpression(address)) return undefined;
  const implicitHost = !hostname || hostname === "0.0.0.0";
  try {
    return { origin: new URL(`http://${implicitHost ? "localhost" : hostname}:${portNumber}`).origin,
      conditional: implicitHost || !!number.conditional || !!staticAddress?.conditional,
      proof: [...number.evidence, ...staticAddress?.evidence ?? []] };
  } catch {
    return undefined;
  }
}

function listenerPort(expression: ts.Expression, index: SyntaxIndex, depth = 0): ReturnType<typeof staticString> {
  if (depth > 12) return undefined;
  const value = unwrap(expression);
  if (ts.isNumericLiteral(value)) return { value: value.text, evidence: [index.reference(value)] };
  if (ts.isBinaryExpression(value) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(value.operatorToken.kind)) {
    const parameter = unwrap(value.left);
    const environment = ts.isCallExpression(parameter) && ts.isIdentifier(parameter.expression) && parameter.expression.text === "Number" &&
      !index.checker.getSymbolAtLocation(parameter.expression) && parameter.arguments.length === 1 ? parameter.arguments[0]! : parameter;
    if (isEnvironmentReference(environment, index, depth)) {
      const fallback = listenerPort(value.right, index, depth + 1);
      if (fallback) return { ...fallback, conditional: true, evidence: [index.reference(value), ...fallback.evidence] };
    }
  }
  if (ts.isPropertyAccessExpression(value)) {
    const property = staticObjectProperty(value, index);
    const resolved = property && listenerPort(property.value, index, depth + 1);
    if (property && resolved) return { ...resolved, conditional: true, evidence: [...property.evidence, ...resolved.evidence] };
  }
  const binding = ts.isIdentifier(value) ? index.binding(value) : undefined;
  const declaration = binding?.symbol.valueDeclaration;
  if (!declaration || !isConstBinding(declaration) || !declaration.initializer) return undefined;
  const resolved = listenerPort(declaration.initializer, index, depth + 1);
  return resolved && { ...resolved, evidence: [index.reference(declaration), ...binding?.evidence ?? [], ...resolved.evidence] };
}

export function extractExpress(index: SyntaxIndex): ExpressFacts {
  const instances = new Map<ts.Declaration, ExpressInstance>();
  const fluentRegistrations: { instance: ExpressInstance; registrations: readonly { member: string; call: ts.CallExpression }[] }[] = [];
  const issues: AnalysisIssue[] = [];
  const counts = new Map<ExpressInstance, Map<string, number>>();
  const startupSites = new Map<ts.FunctionLikeDeclaration, readonly SourceReference[]>();

  function issue(status: AnalysisIssue["status"], reason: string, evidence: readonly SourceReference[]) {
    issues.push({ layer: "express", status, reason, evidence });
  }

  function discoverInstance(declaration: ts.VariableDeclaration | ts.ExportAssignment) {
    const initializer = ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration.expression;
    if (!initializer) return;
    let expression = unwrap(initializer);
    const registrations: { member: string; call: ts.CallExpression }[] = [];
    while (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
      ts.isCallExpression(expression.expression.expression) && !expression.questionDotToken && !expression.expression.questionDotToken) {
      registrations.push({ member: expression.expression.name.text, call: expression });
      expression = expression.expression.expression;
    }
    if (!ts.isCallExpression(expression)) return;
    const factory = index.externalImport(expression.expression);
    if (factory?.module !== "express" || !["default", "Router"].includes(factory.name)) return;
    const source = index.reference(declaration);
    const name = ts.isVariableDeclaration(declaration) ? declaration.name : undefined;
    if (ts.isVariableDeclaration(declaration) && (!name || !ts.isIdentifier(name) || !isConstBinding(declaration) ||
        !ts.isVariableStatement(declaration.parent.parent) || !ts.isSourceFile(declaration.parent.parent.parent)) ||
        ts.isExportAssignment(declaration) && (declaration.isExportEquals || !ts.isSourceFile(declaration.parent))) {
      issue("unsupported", "Express factories require a top-level const binding or default export for static routing analysis.", [source]);
      return;
    }
    const kind = factory.name === "Router" ? "router" : "app";
    const customMatching = kind === "router" && !supportedRouterOptions(expression.arguments);
    if (customMatching) issue("unsupported", "Router options may change default path matching semantics.", [source]);
    const instance: ExpressInstance = {
      kind, source, key: JSON.stringify([source.path, name?.getText() ?? "default"]), evidence: [source, ...factory.evidence],
      layers: [], origins: [], customMatching, dynamicRegistration: false, listens: false,
    };
    instances.set(declaration, instance);
    if (registrations.length) fluentRegistrations.push({ instance, registrations: registrations.reverse() });
  }

  function callable(expression: ts.Expression): ParsedCallback {
    expression = unwrap(expression);
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
      return { callback: expression, label: expression.name?.text ?? "inline callback", evidence: [], complete: true };
    }
    const binding = index.binding(expression);
    if (binding) {
      const declarations = [binding.symbol.valueDeclaration, ...(binding.symbol.declarations ?? [])];
      for (const declaration of declarations) {
        const wrapper = declaration && ts.isVariableDeclaration(declaration) && declaration.initializer &&
          ts.isCallExpression(declaration.initializer) && declaration.initializer;
        const callback = findCallback(declaration);
        if (declaration && callback) {
          const evidence = declaration === callback ? [index.reference(callback)] : [index.reference(declaration), index.reference(callback)];
          return { callback, label: binding.symbol.name, evidence: [...evidence, ...binding.evidence], complete: true };
        }
        if (declaration && wrapper && ts.isVariableDeclarationList(declaration.parent) &&
            (declaration.parent.flags & ts.NodeFlags.Const)) {
          const wrapped = asyncHandler(wrapper);
          if (wrapped) return { ...wrapped, label: binding.symbol.name, evidence: [index.reference(declaration), ...binding.evidence, ...wrapped.evidence] };
        }
      }
    }
    if (ts.isCallExpression(expression)) {
      const wrapped = asyncHandler(expression);
      if (wrapped) return wrapped;
      const external = index.externalImport(expression.expression);
      if (external?.module === "express" && expressMiddlewareFactories.has(external.name)) {
        return { label: `express.${external.name}()`, evidence: external.evidence, complete: true };
      }
    }
    return { label: expression.getText().slice(0, 80), evidence: binding?.evidence ?? [], complete: false };
  }

  function asyncHandler(expression: ts.CallExpression): ParsedCallback | undefined {
    const imported = index.externalImport(expression.expression);
    const [callback] = expression.arguments;
    if (imported?.module !== "express-async-handler" || imported.name !== "default" ||
        expression.arguments.length !== 1 || !callback) return undefined;
    const target = unwrap(callback);
    if (!ts.isArrowFunction(target) && !ts.isFunctionExpression(target)) return undefined;
    return { callback: target, label: target.name?.text ?? "async handler", complete: true,
      evidence: [index.reference(expression), index.reference(target), ...imported.evidence] };
  }

  function step(expression: ts.Expression, kind: ExpressExecutionStep["kind"], parsed: ParsedCallback): ExpressExecutionStep {
    const source = index.reference(expression);
    return { kind, source, label: parsed.label, evidence: [source, ...parsed.evidence], resolved: parsed.complete,
      ...(parsed.callback ? { callback: parsed.callback } : {}) };
  }

  function bindInstance(expression: ts.Expression) {
    const binding = index.binding(expression);
    const declaration = binding?.symbol.valueDeclaration;
    const instance = declaration && instances.get(declaration);
    return instance && binding ? { instance, evidence: binding.evidence } : undefined;
  }

  function visibleUseArgument(expression: ts.Expression): boolean {
    return ts.isArrayLiteralExpression(expression)
      ? expression.elements.every(visibleUseArgument)
      : Boolean(bindInstance(expression)) || callable(expression).complete;
  }

  function registrationKey(instance: ExpressInstance, kind: string, path: string): string {
    const semanticKey = `${kind}:${path}`;
    const instanceCounts = counts.get(instance) ?? new Map<string, number>();
    counts.set(instance, instanceCounts);
    const order = (instanceCounts.get(semanticKey) ?? 0) + 1;
    instanceCounts.set(semanticKey, order);
    return JSON.stringify([instance.key, semanticKey, order]);
  }

  function registerUse(instance: ExpressInstance, call: ts.CallExpression, evidence: readonly SourceReference[]) {
    const source = index.reference(call);
    const [first, ...rest] = call.arguments;
    if (!first) return;
    let path = "/";
    let args = call.arguments as readonly ts.Expression[];
    const resolvedPath = staticString(first, index);
    if (resolvedPath && !resolvedPath.conditional) {
      evidence = [...evidence, ...resolvedPath.evidence];
      const prefix = staticPath(resolvedPath.value);
      if (prefix === undefined) {
        instance.dynamicRegistration = true;
        issue("unsupported", "This Express middleware mount uses an unsupported path pattern.", evidence);
        return;
      }
      path = prefix;
      args = rest;
    } else if (ts.isRegularExpressionLiteral(first) ||
      ((rest.length > 0 || ts.isArrayLiteralExpression(first)) && !visibleUseArgument(first))) {
      instance.dynamicRegistration = true;
      issue("unsupported", "Cannot determine whether this Express use registration has a dynamic mount path.", evidence);
      return;
    }

    for (const expression of flattenCallbacks(args)) {
      const target = bindInstance(expression);
      if (target) {
        instance.layers.push({ kind: "mount", key: registrationKey(instance, "mount", path), path, source,
          evidence: [...evidence, index.reference(expression), ...target.evidence, ...target.instance.evidence], target: target.instance });
        continue;
      }
      const parsed = callable(expression);
      const callbackStep = step(expression, "middleware", parsed);
      if (requestCallbackArity(parsed.callback) > 3) {
        issue("skipped", "Error-handling middleware is outside the normal request chain.", callbackStep.evidence);
        continue;
      }
      if (!parsed.complete) issue("unresolved", "The middleware callback or factory could not be resolved statically.", callbackStep.evidence);
      instance.layers.push({ kind: "middleware", key: registrationKey(instance, "middleware", path), path, source,
        evidence, step: callbackStep, complete: parsed.complete });
    }
  }

  function registerRoute(instance: ExpressInstance, method: string, call: ts.CallExpression, evidence: readonly SourceReference[],
    pathExpression: ts.Expression | undefined, callbacks: readonly ts.Expression[]) {
    const resolvedPath = pathExpression && staticString(pathExpression, index);
    const path = staticPath(resolvedPath?.conditional ? undefined : resolvedPath?.value);
    const expressions = flattenCallbacks(callbacks);
    if (path === undefined || expressions.length === 0) {
      instance.dynamicRegistration = true;
      issue("unsupported", "Express routes require a statically resolvable simple path and a visible callback list.", evidence);
      return;
    }
    let complete = true;
    const knownCallbacks: { expression: ts.Expression; parsed: ParsedCallback }[] = [];
    for (const expression of expressions) {
      const parsed = callable(expression);
      if (!parsed.complete) {
        complete = false;
        issue("unresolved", "The route callback could not be resolved statically.", [index.reference(expression), ...parsed.evidence]);
      }
      if (requestCallbackArity(parsed.callback) > 3) {
        issue("skipped", "An error callback is outside the normal request chain.", [index.reference(expression)]);
        continue;
      }
      knownCallbacks.push({ expression, parsed });
    }
    const steps = knownCallbacks.map(({ expression, parsed }, i) =>
      step(expression, i === knownCallbacks.length - 1 ? "handler" : "middleware", parsed));
    if (steps.length === 0) {
      issue("skipped", "The Express route has no normal request callback.", evidence);
      return;
    }
    const source = index.reference(call);
    instance.layers.push({ kind: "route", key: registrationKey(instance, method, path), method: method.toUpperCase(),
      path, source, evidence: [...evidence, ...resolvedPath?.evidence ?? []], steps, complete });
  }

  function collectRouteChain(call: ts.CallExpression): boolean {
    const chain: { method: string; call: ts.CallExpression }[] = [];
    let current = call;
    while (ts.isPropertyAccessExpression(current.expression) && !current.questionDotToken && !current.expression.questionDotToken) {
      const access = current.expression;
      if (access.name.text === "route") {
        if (!chain.length) return false;
        const target = bindInstance(access.expression);
        if (!target) return false;
        const { instance } = target;
        const routeSource = index.reference(current);
        const evidence = [routeSource, ...target.evidence, ...instance.evidence];
        if (!topLevelStatement(call) || routeSource.path !== instance.source.path || instance.customMatching) return false;
        for (const link of chain.reverse()) {
          registerRoute(instance, link.method, link.call, [index.reference(link.call), ...evidence], current.arguments[0], link.call.arguments);
        }
        return true;
      }
      if (!routeMethods.has(access.name.text) || !ts.isCallExpression(access.expression)) return false;
      chain.push({ method: access.name.text, call: current });
      current = access.expression;
    }
    return false;
  }

  function collectCall(call: ts.CallExpression) {
    const receiver = call.expression;
    if (!ts.isPropertyAccessExpression(receiver) && !ts.isElementAccessExpression(receiver)) return;
    const member = ts.isPropertyAccessExpression(receiver) ? receiver.name.text : stringLiteral(receiver.argumentExpression);
    const isMatchingSetting = member !== undefined && ["set", "enable", "disable"].includes(member) &&
      ["case sensitive routing", "strict routing", undefined].includes(stringLiteral(call.arguments[0]));
    if (member !== undefined && !routeMethods.has(member) && !["use", "listen", "param", "route"].includes(member) && !isMatchingSetting) return;
    const target = bindInstance(receiver.expression);
    if (!target) return;
    const { instance } = target;
    if (member === "get" && instance.kind === "app" && call.arguments.length === 1) return;

    const source = index.reference(call);
    const evidence = [source, ...target.evidence, ...instance.evidence];
    if (member === "listen" && instance.kind === "app" && !call.questionDotToken && !receiver.questionDotToken) {
      const owner = enclosingCallable(call);
      const startup = owner && startupSites.get(owner);
      const directlyInStartup = startup && ts.isExpressionStatement(call.parent) && call.parent.parent === owner.body;
      if (topLevelStatement(call) || directlyInStartup) {
        instance.listens = true;
        const origin = listenerOrigin(call.arguments, index);
        if (origin) instance.origins.push({ origin: origin.origin, conditional: origin.conditional || !!startup,
          evidence: [...evidence, ...origin.proof, ...startup ?? []] });
        else issue("unresolved", "Express listen does not specify a statically supported host and port.", evidence);
        return;
      }
    }
    if (member === undefined) {
      instance.dynamicRegistration = true;
      issue("unsupported", "Cannot determine the method of a computed Express registration.", evidence);
      return;
    }
    if (!topLevelStatement(call) || source.path !== instance.source.path || call.questionDotToken || receiver.questionDotToken) {
      if (member !== "listen") instance.dynamicRegistration = true;
      if (isMatchingSetting) instance.customMatching = true;
      issue("unsupported", "This Express registration runs conditionally, inside another expression, or outside the instance's defining file.", evidence);
      return;
    }
    if (isMatchingSetting) {
      instance.customMatching = true;
      issue("unsupported", "Custom Express path settings prevent confirmation of default route matching.", evidence);
    } else if (member === "use") {
      registerUse(instance, call, evidence);
    } else if (member === "param" || member === "route") {
      instance.dynamicRegistration = true;
      issue("unsupported", `Express ${member} registration is outside the static route scope.`, evidence);
    } else if (routeMethods.has(member)) {
      const [path, ...callbacks] = call.arguments;
      registerRoute(instance, member, call, evidence, path, callbacks);
    }
  }

  for (const source of index.sources) {
    for (const statement of source.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression) || statement.expression.questionDotToken) continue;
      const call = statement.expression;
      const binding = ts.isIdentifier(call.expression) && index.binding(call.expression);
      const target = binding && callableFromSymbol(binding.symbol);
      if (target && binding && target.getSourceFile() === source) startupSites.set(target, [index.reference(call), ...binding.evidence]);
    }
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) || ts.isExportAssignment(node)) discoverInstance(node);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  for (const { instance, registrations } of fluentRegistrations) {
    for (const { member, call } of registrations) {
      const evidence = [index.reference(call), ...instance.evidence];
      if (member === "use" && !instance.customMatching) registerUse(instance, call, evidence);
      else if (routeMethods.has(member) && !instance.customMatching) {
        const [path, ...callbacks] = call.arguments;
        registerRoute(instance, member, call, evidence, path, callbacks);
      } else {
        instance.dynamicRegistration = true;
        issue("unsupported", "A chained Express factory method is outside statically supported registration.", evidence);
      }
    }
  }
  for (const source of index.sources) {
    function visit(node: ts.Node) {
      if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && collectRouteChain(node.expression)) return;
      if (ts.isCallExpression(node)) collectCall(node);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { instances: [...instances.values()], issues };
}
