import { dirname } from "node:path/posix";
import ts from "typescript";
import { createSourceReference, type RepositorySnapshot, type SourceReference } from "../evidence.js";
import { callableFromSymbol, callableLabel, enclosingCallable, isConstBinding, unwrap } from "./functions.js";
import { extractNextRewrites, type NextRewrite } from "./next-rewrites.js";
import { staticString, type StaticString } from "./static-values.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue } from "./types.js";
import { extractViteProxy, type ViteProxyRule } from "./vite-proxy.js";

export interface FetchFact {
  readonly source: SourceReference;
  readonly method: string | null;
  readonly destination: string | null;
  readonly evidence: readonly SourceReference[];
  readonly reason?: string;
  readonly conditional?: boolean;
}

interface ComponentReference {
  readonly target: ts.FunctionLikeDeclaration;
  readonly evidence: readonly SourceReference[];
  readonly routePath?: string;
}

interface FrontendCallback extends ComponentReference {
  readonly explanation: string;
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
      const target = binding && callableFromSymbol(binding.symbol, index);
      if (binding && target) return { target, evidence: [index.reference(statement), ...binding.evidence] };
    }
  }
  const exported = index.exported(source, "default");
  const target = exported && callableFromSymbol(exported.symbol, index);
  return exported && target ? { target, evidence: exported.evidence } : undefined;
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
    evidence: [source, ...destination?.evidence ?? [], ...method?.evidence ?? []], ...(reason ? { reason } : {}),
    ...(destination?.conditional || method?.conditional ? { conditional: true } : {}) };
}

const axiosMethods = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

function axiosFact(call: ts.CallExpression, index: SyntaxIndex): FetchFact | undefined {
  const callee = unwrap(call.expression);
  const direct = index.externalImport(callee);
  const receiver = ts.isPropertyAccessExpression(callee) ? callee.expression : undefined;
  const instanceBinding = receiver && index.binding(receiver);
  const declaration = instanceBinding && instanceBinding.symbol.valueDeclaration;
  const assigned = declaration && (isConstBinding(declaration) ? declaration.initializer :
    ts.isExportAssignment(declaration) && !declaration.isExportEquals ? declaration.expression : undefined);
  const initializer = assigned && unwrap(assigned);
  const factory = initializer && ts.isCallExpression(initializer) ? index.externalImport(initializer.expression) : undefined;
  const method = direct?.module === "axios" ? direct.name :
    factory?.module === "axios" && factory.name === "create" && ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  if (!method || !axiosMethods.has(method)) return undefined;

  const source = index.reference(call);
  const url = call.arguments[0] && staticString(call.arguments[0], index);
  let destination = url?.value ?? null;
  let conditional = url?.conditional;
  const evidence = [source, ...direct?.evidence ?? [], ...url?.evidence ?? []];
  if (factory && initializer && ts.isCallExpression(initializer)) {
    evidence.push(index.reference(initializer), ...factory.evidence, ...instanceBinding?.evidence ?? []);
    const [config] = initializer.arguments;
    const options = config && unwrap(config);
    if (destination !== null && !/^(?:[a-z][a-z\d+.-]*:)?\/\//iu.test(destination) && options) {
      const property = ts.isObjectLiteralExpression(options) &&
        options.properties.every((item) => item.name && !ts.isComputedPropertyName(item.name))
        ? options.properties.findLast((item) => item.name?.getText().replace(/^['"]|['"]$/gu, "") === "baseURL")
        : undefined;
      if (!ts.isObjectLiteralExpression(options) || options.properties.some((item) => !item.name || ts.isComputedPropertyName(item.name))) {
        destination = null;
      } else if (property) {
        const base = ts.isPropertyAssignment(property) ? staticString(property.initializer, index) : undefined;
        destination = base ? `${base.value.replace(/\/+$/u, "")}/${destination.replace(/^\/+/u, "")}` : null;
        conditional ||= base?.conditional;
        if (base) evidence.push(index.reference(property), ...base.evidence);
      }
    }
  }
  const reason = destination === null ? "Axios destination or base URL is dynamic or unsupported." : undefined;
  return { source, method: method.toUpperCase(), destination, evidence, ...(reason ? { reason } : {}),
    ...(conditional ? { conditional } : {}) };
}

function routerComponent(node: ts.Node, index: SyntaxIndex) {
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return undefined;
  const binding = index.externalImport(node.tagName);
  return binding && ["react-router", "react-router-dom"].includes(binding.module) ? binding : undefined;
}

function routerElement(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, index: SyntaxIndex): ComponentReference | undefined {
  const imported = routerComponent(node, index);
  if (imported?.name !== "Route") return undefined;
  const attributes = node.attributes.properties;
  const element = attributes.find((attr) => ts.isJsxAttribute(attr) && attr.name.getText() === "element");
  const component = attributes.find((attr) => ts.isJsxAttribute(attr) && attr.name.getText() === "Component");
  if (attributes.some(ts.isJsxSpreadAttribute)) return undefined;
  const initializer = (element ?? component);
  if (!initializer || !ts.isJsxAttribute(initializer) || !initializer.initializer || !ts.isJsxExpression(initializer.initializer) ||
      !initializer.initializer.expression) return undefined;
  const expression = unwrap(initializer.initializer.expression);
  const tag = ts.isJsxElement(expression) ? expression.openingElement.tagName :
    ts.isJsxSelfClosingElement(expression) ? expression.tagName : component ? expression : undefined;
  if (!tag) return undefined;
  const binding = index.binding(tag);
  const target = binding && callableFromSymbol(binding.symbol, index);
  if (!target || !binding) return undefined;

  const evidence = [index.reference(node), ...imported.evidence, ...binding.evidence];
  const segments: string[] = [];
  let known = true;
  let foundRoutes = false;
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    const route = ts.isJsxElement(current) ? current.openingElement : current === node ? node : undefined;
    if (!route || (current === node.parent && ts.isJsxElement(current) && current.openingElement === node)) continue;
    const router = routerComponent(route, index);
    if (router?.name === "Routes") {
      evidence.push(index.reference(route), ...router.evidence);
      foundRoutes = true;
      break;
    }
    if (router?.name !== "Route") continue;
    if (route !== node) evidence.push(index.reference(route), ...router.evidence);
    const path = route.attributes.properties.find((attr) => ts.isJsxAttribute(attr) && attr.name.getText() === "path");
    if (route.attributes.properties.some(ts.isJsxSpreadAttribute)) known = false;
    if (!path || !ts.isJsxAttribute(path)) continue;
    const pathValue = path.initializer;
    const resolved = pathValue && (ts.isStringLiteral(pathValue) ? { value: pathValue.text, evidence: [] } :
      ts.isJsxExpression(pathValue) && pathValue.expression && staticString(pathValue.expression, index));
    if (!resolved || ("conditional" in resolved && resolved.conditional)) known = false;
    else {
      segments.unshift(resolved.value);
      evidence.push(...resolved.evidence);
    }
  }
  if (!foundRoutes) return undefined;
  let routePath = "/";
  for (const segment of segments) routePath = segment.startsWith("/") ? segment : `${routePath.replace(/\/$/u, "")}/${segment}`;
  return { target, evidence, ...(known ? { routePath } : {}) };
}

function reactRender(call: ts.CallExpression, index: SyntaxIndex): boolean {
  if (call.questionDotToken || enclosingCallable(call)) return false;
  const render = index.externalImport(call.expression);
  if (render?.module === "react-dom" && render.name === "render") return true;
  if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "render") return false;
  let root = unwrap(call.expression.expression);
  const binding = index.binding(root)?.symbol.valueDeclaration;
  if (binding && isConstBinding(binding) && binding.initializer) root = unwrap(binding.initializer);
  const factory = ts.isCallExpression(root) ? index.externalImport(root.expression) : undefined;
  return factory?.name === "createRoot" && ["react-dom", "react-dom/client"].includes(factory.module);
}

function jsxOwner(node: ts.Node, includeListRenders: boolean): ts.FunctionLikeDeclaration | undefined {
  const owner = enclosingCallable(node);
  if (!includeListRenders || !owner || !ts.isArrowFunction(owner) || !ts.isCallExpression(owner.parent)) return owner;
  const call = owner.parent;
  if (call.arguments[0] !== owner || !ts.isPropertyAccessExpression(call.expression) ||
      !["map", "flatMap"].includes(call.expression.name.text)) return owner;
  const component = enclosingCallable(owner);
  for (let current: ts.Node | undefined = call.parent; current && current !== component; current = current.parent) {
    if (ts.isJsxExpression(current)) return component;
  }
  return owner;
}

function reduxThunkPayload(call: ts.CallExpression, index: SyntaxIndex) {
  if (call.questionDotToken || call.arguments.length !== 1) return undefined;
  const dispatch = index.binding(call.expression);
  const dispatchDeclaration = dispatch?.symbol.valueDeclaration;
  const initializer = dispatchDeclaration && isConstBinding(dispatchDeclaration) && dispatchDeclaration.initializer &&
    unwrap(dispatchDeclaration.initializer);
  const hook = initializer && ts.isCallExpression(initializer) && index.externalImport(initializer.expression);
  if (!hook || hook.module !== "react-redux" || hook.name !== "useDispatch") return undefined;

  const actionCall = unwrap(call.arguments[0]!);
  if (!ts.isCallExpression(actionCall) || actionCall.questionDotToken) return undefined;
  const action = index.binding(actionCall.expression);
  const actionDeclaration = action?.symbol.valueDeclaration;
  const definition = actionDeclaration && isConstBinding(actionDeclaration) && actionDeclaration.initializer &&
    unwrap(actionDeclaration.initializer);
  if (!definition || !ts.isCallExpression(definition) || !definition.arguments[1]) return undefined;
  const factory = index.externalImport(definition.expression);
  if (factory?.module !== "@reduxjs/toolkit" || factory.name !== "createAsyncThunk") return undefined;
  const payload = unwrap(definition.arguments[1]);
  if (!ts.isArrowFunction(payload) && !ts.isFunctionExpression(payload)) return undefined;
  return { payload, actionCall, evidence: [index.reference(call), index.reference(actionCall), index.reference(definition),
    ...hook.evidence, ...factory.evidence, ...dispatch?.evidence ?? [], ...action?.evidence ?? []] };
}

export function extractFrontend(snapshot: RepositorySnapshot, index: SyntaxIndex) {
  const issues: AnalysisIssue[] = [];
  const roots = nextRoots(snapshot, issues);
  const reactRoots = new Set<string>();
  const viteRoots = new Set<string>();
  const viteProxies = new Map<string, readonly ViteProxyRule[]>();
  const reactProxies = new Map<string, { origin: string; source: SourceReference }>();
  const nextRewrites = new Map<string, readonly NextRewrite[]>();
  for (const file of snapshot.files) {
    if (file.path.split("/").at(-1) !== "package.json") continue;
    try {
      const json = JSON.parse(file.text);
      const dependencies = new Set([json?.dependencies, json?.devDependencies, json?.peerDependencies]
        .flatMap((value) => value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : []));
      if (dependencies.has("react") && dependencies.has("react-dom")) {
        const root = dirname(file.path);
        reactRoots.add(root);
        if (dependencies.has("vite")) viteRoots.add(root);
        if (typeof json.proxy === "string" && dependencies.has("react-scripts")) {
          const url = URL.parse(json.proxy);
          if (url && ["http:", "https:"].includes(url.protocol) && url.href === `${url.origin}/`) {
            reactProxies.set(root, { origin: url.origin, source: createSourceReference(file, 0, file.text.length) });
          }
        }
      }
    } catch {
      // Invalid package manifests are already reported by nextRoots.
    }
  }
  const entries: NextEntry[] = [];
  const entryPoints = new Set<SourceReference>();
  const fetches = new Map<ts.FunctionLikeDeclaration, FetchFact[]>();
  const renders = new Map<ts.FunctionLikeDeclaration, ComponentReference[]>();
  const callbacks = new Map<ts.FunctionLikeDeclaration, FrontendCallback[]>();
  const resolvedDispatches = new Set<ts.CallExpression>();
  const eligibleSources = new Set<ts.SourceFile>();
  const reactSources = new Set<ts.SourceFile>();
  const standaloneRequests = new Set<ts.FunctionLikeDeclaration>();
  const moduleRequests = new Map<ts.SourceFile, FetchFact[]>();
  const componentRoots = new Set<ts.FunctionLikeDeclaration>();

  for (const source of index.sources) {
    const reference = index.reference(source);
    const nextRelative = underRoot(reference.path, roots);
    const reactRelative = underRoot(reference.path, reactRoots);
    const relative = nextRelative && (reactRelative === undefined || nextRelative.length <= reactRelative.length) ? nextRelative : undefined;
    if (relative === undefined) {
      if (reactRelative !== undefined) {
        eligibleSources.add(source);
        if (reactRelative.startsWith("src/") && !/\.(?:test|spec)\.[jt]sx?$/u.test(reactRelative) &&
            !/(?:^|\/)(?:__tests__|tests?|backend|server)\//u.test(reactRelative)) {
          reactSources.add(source);
        }
        if (/^vite\.config\.[cm]?[jt]s$/u.test(reactRelative) && viteRoots.has(dirname(reference.path))) {
          const rules = extractViteProxy(source, index);
          if (rules?.length) viteProxies.set(dirname(reference.path), rules);
          if (!rules) issues.push({ layer: "frontend", status: "skipped",
            reason: "Vite config or proxy rules require runtime resolution.", evidence: [reference] });
        }
        if (/^(?:src\/)?(?:main|index)\.[jt]sx?$/u.test(reactRelative)) {
          function discoverRoot(node: ts.Node): void {
            if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName)) {
              const binding = index.binding(node.tagName);
              const target = binding && callableFromSymbol(binding.symbol, index);
              let renderCall: ts.Node | undefined = node.parent;
              while (renderCall && !ts.isCallExpression(renderCall) && !ts.isSourceFile(renderCall)) renderCall = renderCall.parent;
              const isRender = renderCall && ts.isCallExpression(renderCall) && reactRender(renderCall, index);
              if (target && binding && isRender && /^[A-Z]/u.test(node.tagName.text)) {
                entries.push({ target, label: callableLabel(target), source: index.reference(target), evidence: [index.reference(node.tagName), ...binding.evidence] });
                entryPoints.add(reference);
                componentRoots.add(target);
              }
            }
            ts.forEachChild(node, discoverRoot);
          }
          discoverRoot(source);
        }
        if (/^(?:src\/)?App\.[jt]sx?$/u.test(reactRelative)) {
          const entry = defaultComponent(source, index);
          if (entry) {
            const label = callableLabel(entry.target);
            entries.push({ ...entry, label: ["Anonymous callback", "default"].includes(label) ? reactRelative : label, source: reference });
            entryPoints.add(reference);
            componentRoots.add(entry.target);
          } else {
            issues.push({ layer: "frontend", status: "unresolved", reason: "React App has no statically resolvable default component.", evidence: [reference] });
          }
        }
      }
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
        entryPoints.add(reference);
        componentRoots.add(entry.target);
      } else {
        issues.push({ layer: "frontend", status: "unresolved", reason: "Next.js file has no statically resolvable default component.", evidence: [reference] });
      }
    }
    if (/^(?:src\/)?app\/(?:.*\/)?route\.[jt]sx?$/u.test(relative) || /^(?:src\/)?pages\/api\//u.test(relative)) {
      issues.push({ layer: "frontend", status: "skipped", reason: "Next.js API handlers are outside Express route resolution.", evidence: [reference] });
    }
    if (/^next\.config\.[cm]?[jt]s$/u.test(relative)) {
      const rewrites = extractNextRewrites(source, index);
      if (rewrites?.length) nextRewrites.set(dirname(reference.path), rewrites);
      if (!rewrites) issues.push({ layer: "frontend", status: "skipped", reason: "Next.js runtime configuration or rewrites are outside static destination resolution.", evidence: [reference] });
    }
  }

  function append<Reference>(map: Map<ts.FunctionLikeDeclaration, Reference[]>, owner: ts.FunctionLikeDeclaration,
    reference: Reference): void {
    const list = map.get(owner) ?? [];
    list.push(reference);
    map.set(owner, list);
  }

  function addCallback(site: ts.Node, callback: ts.Expression): void {
    const owner = enclosingCallable(site);
    if (!owner) return;
    const expression = unwrap(callback);
    const binding = index.binding(expression);
    const target = ts.isArrowFunction(expression) || ts.isFunctionExpression(expression) ? expression :
      binding && callableFromSymbol(binding.symbol, index);
    if (target) append(callbacks, owner, { target, evidence: [index.reference(site), ...binding?.evidence ?? []],
      explanation: "This React hook or JSX handler receives the local callback." });
  }

  // Collect call sites from the snapshot, then connect them through proven local bindings.
  for (const source of index.sources) {
    const isReactSource = reactSources.has(source);
    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const callee = unwrap(node.expression);
        const isFetch = !node.questionDotToken && ts.isIdentifier(callee) && callee.text === "fetch" &&
          !index.checker.getSymbolAtLocation(callee);
        const fact = isFetch ? fetchFact(node, index) : axiosFact(node, index);
        if (fact) {
          const owner = enclosingCallable(node);
          if (owner) {
            const list = fetches.get(owner) ?? [];
            list.push(fact);
            fetches.set(owner, list);
            if (isReactSource) standaloneRequests.add(owner);
          } else if (isReactSource) {
            const list = moduleRequests.get(source) ?? [];
            list.push(fact);
            moduleRequests.set(source, list);
          } else if (eligibleSources.has(source)) {
            issues.push({ layer: "frontend", status: "skipped", reason: "Module-level HTTP request is outside the component-to-API trace.", evidence: [fact.source] });
          }
        }
        if (eligibleSources.has(source) && node.arguments[0]) {
          const hook = index.externalImport(callee);
          if (hook?.module === "react" && ["useEffect", "useLayoutEffect"].includes(hook.name)) addCallback(node, node.arguments[0]);
          const owner = enclosingCallable(node);
          const thunk = owner && reduxThunkPayload(node, index);
          if (owner && thunk) {
            append(callbacks, owner, { target: thunk.payload, evidence: thunk.evidence,
              explanation: "React Redux dispatch receives a thunk action whose payload is declared with createAsyncThunk." });
            resolvedDispatches.add(node);
            resolvedDispatches.add(thunk.actionCall);
          }
        }
      }
      if (eligibleSources.has(source) && ts.isJsxAttribute(node) && node.initializer && ts.isJsxExpression(node.initializer) &&
          node.initializer.expression && /^on[A-Z]/u.test(node.name.getText())) addCallback(node, node.initializer.expression);
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const name = node.tagName;
        const localTag = ts.isPropertyAccessExpression(name) || ts.isIdentifier(name) && /^[A-Z]/u.test(name.text);
        const binding = localTag ? index.binding(name) : undefined;
        const target = binding && callableFromSymbol(binding.symbol, index);
        const owner = jsxOwner(node, isReactSource);
        const route = owner && routerElement(node, index);
        if (owner && route) {
          append(renders, owner, route);
          componentRoots.add(route.target);
        }
        if (target && binding && owner) {
          append(renders, owner, { target, evidence: [index.reference(name), ...binding.evidence] });
          componentRoots.add(target);
        } else if (owner && eligibleSources.has(source) && localTag && !routerComponent(node, index) && !index.externalImport(name)) {
          issues.push({ layer: "frontend", status: "unresolved", reason: "JSX component does not resolve to a supported local function.", evidence: [index.reference(name)] });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { entries, entryPoints: [...entryPoints], fetches, renders, callbacks, resolvedDispatches,
    componentRoots, standaloneRequests, moduleRequests, reactProxies, viteProxies, nextRewrites, issues };
}
