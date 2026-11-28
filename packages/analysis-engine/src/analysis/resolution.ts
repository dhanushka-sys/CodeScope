import ts from "typescript";
import {
  createGraphEdge, createGraphNode, type CandidateReason, type EdgeEvidence, type EdgeRelationship, type GraphEdge, type GraphNode,
  type SourceAsset, type SourceReference, type UnresolvedConnection,
} from "../evidence.js";
import type { resolveExpress } from "./express-resolution.js";
import type { extractFrontend, FetchFact } from "./frontend.js";
import { callableLabel, type indexFunctions } from "./functions.js";
import type { resolvePrisma } from "./prisma.js";
import type { SyntaxIndex } from "./syntax.js";
import type { AnalysisIssue, ExpressRouteChain } from "./types.js";

type Callable = ts.FunctionLikeDeclaration;
type CallableKind = "component" | "service" | "handler" | "middleware";

function uniqueEvidence(first: SourceReference, ...references: readonly SourceReference[]): EdgeEvidence {
  const seen = new Set([referenceKey(first)]);
  const rest: SourceReference[] = [];
  for (const reference of references) {
    const key = referenceKey(reference);
    if (!seen.has(key)) {
      seen.add(key);
      rest.push(reference);
    }
  }
  return [first, ...rest];
}

function referenceKey(reference: SourceReference): string {
  return `${reference.fileId}:${reference.range.start.offset}:${reference.range.end.offset}`;
}

const routeParameter = /^:[a-z_][a-z0-9_]*$/u;

function normalizedPath(path: string): string {
  return path.toLowerCase().replace(/\/$/u, "");
}

function absoluteHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return url;
  } catch {
    // A relative or dynamic base has no source-backed destination in this analyzer.
  }
  return undefined;
}

function displayDestination(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? `${url.origin}${url.pathname}` : null;
  } catch {
    return value.split(/[?#]/u, 1)[0] ?? null;
  }
}

export function resolveConnections(
  index: SyntaxIndex,
  functions: ReturnType<typeof indexFunctions>,
  frontend: ReturnType<typeof extractFrontend>,
  express: ReturnType<typeof resolveExpress>,
  prisma: ReturnType<typeof resolvePrisma>,
  includeImports: boolean,
) {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const unresolved: UnresolvedConnection[] = [];
  const issues: AnalysisIssue[] = [];
  const expressRoutes: ExpressRouteChain[] = [];
  const backendQueue: { node: GraphNode; callable: Callable }[] = [];
  const frontendQueue: { node: GraphNode; callable: Callable }[] = [];
  const mounted = express.routes.map((fact) => ({ fact, node: addNode({
    kind: "route", label: `${fact.method} ${fact.path}`, source: fact.source, method: fact.method,
    routePath: fact.path, mountContext: fact.mountKey, registrationKey: fact.registrationKey,
  }) }));
  // Literal routes use an exact lookup. Only parameterized routes of the same depth need matching.
  const literalRoutes = new Map<string, typeof mounted>();
  const parameterRoutes = new Map<number, { route: typeof mounted[number]; segments: string[] }[]>();
  const registrationOrder = new Map(mounted.map((route, order) => [route, order]));
  for (const route of mounted) {
    if (!route.fact.pathCertain) continue;
    const path = normalizedPath(route.fact.path);
    const segments = path.split("/");
    if (segments.some((part) => routeParameter.test(part))) {
      const group = parameterRoutes.get(segments.length) ?? [];
      group.push({ route, segments });
      parameterRoutes.set(segments.length, group);
    } else {
      const group = literalRoutes.get(path) ?? [];
      group.push(route);
      literalRoutes.set(path, group);
    }
  }
  const models = new Map(prisma.models.map((model) => [model, addNode(model)]));
  const operations = new Map<Callable, typeof prisma.operations[number][]>();
  const frontendVisited = new Set<string>();
  const backendVisited = new Set<string>();
  const frontendOwners = new Set<Callable>();
  const backendOwners = new Set<Callable>();

  function addNode<Asset extends SourceAsset>(asset: Asset): GraphNode<Asset> {
    const node = createGraphNode(asset);
    if (!nodes.has(node.id)) nodes.set(node.id, node);
    return node;
  }

  function callableNode(callable: Callable, kind: CallableKind, fallback?: string): GraphNode {
    const label = callableLabel(callable);
    const symbol = functions.keys.get(callable);
    if (symbol === undefined) throw new Error("A resolved callable is missing from the syntax index.");
    return addNode({ kind, label: ["Anonymous callback", "default"].includes(label) ? fallback ?? label : label,
      symbol, source: index.reference(callable) });
  }

  function addEdge(source: GraphNode, target: GraphNode, relationship: EdgeRelationship,
    proof: readonly SourceReference[], explanation: string, candidateReason?: CandidateReason): void {
    const status = candidateReason !== undefined
      ? { resolution: "candidate", confidence: "medium", candidateReason } as const
      : { resolution: "resolved", confidence: "high" } as const;
    const evidence = uniqueEvidence(source.source, target.source, ...proof);
    const edge = createGraphEdge({ source, target, relationship, evidence, explanation, ...status });
    const previous = edges.get(edge.id);
    const strongest = previous?.resolution === "resolved" ? previous : edge;
    const mergedStatus = strongest.resolution === "resolved"
      ? { resolution: "resolved", confidence: "high" } as const
      : {
          resolution: "candidate",
          confidence: strongest.confidence,
          ...(strongest.candidateReason === undefined ? {} : { candidateReason: strongest.candidateReason }),
        } as const;
    edges.set(edge.id, previous ? createGraphEdge({ source, target, relationship,
      evidence: uniqueEvidence(evidence[0], ...previous.evidence, ...evidence),
      explanation: strongest.explanation, ...mergedStatus }) : edge);
  }

  function unresolvedCall(source: GraphNode, proof: readonly SourceReference[], reason: string): void {
    const evidence = uniqueEvidence(source.source, ...proof);
    issues.push({ layer: "connections", status: "unresolved", reason, evidence });
    unresolved.push({ sourceId: source.id, relationship: "calls", evidence, explanation: reason, resolution: "unresolved" });
  }

  function resolveFetch(source: GraphNode, fetch: FetchFact): void {
    if (!fetch.method || fetch.destination === null) {
      unresolvedCall(source, fetch.evidence, fetch.reason ?? "Fetch method or destination is unknown.");
      return;
    }
    const url = absoluteHttpUrl(fetch.destination);
    if (!url) {
      unresolvedCall(source, fetch.evidence, "Fetch has no absolute HTTP origin supported by the snapshot. Relative URLs and rewrites are unresolved.");
      return;
    }
    const path = normalizedPath(url.pathname);
    const parts = path.split("/");
    const candidates = [...(literalRoutes.get(path) ?? [])];
    for (const { route, segments } of parameterRoutes.get(parts.length) ?? []) {
      if (segments.every((part, i) => routeParameter.test(part) ? Boolean(parts[i]) : part === parts[i])) {
        candidates.push(route);
      }
    }
    candidates.sort((a, b) => registrationOrder.get(a)! - registrationOrder.get(b)!);
    const matches = candidates.flatMap(({ fact, node }) => {
      if (fact.method !== fetch.method && fact.method !== "ALL") return [];
      const origins = fact.origins.filter(({ origin }) => absoluteHttpUrl(origin)?.origin === url.origin);
      return origins.length ? [{ fact, node, origins }] : [];
    });
    if (!matches.length) {
      unresolvedCall(source, fetch.evidence, "No Express route has a supported method, effective path, and listening origin matching this fetch.");
      return;
    }
    const candidateDetail = matches.length > 1
      ? {
          candidateReason: "multiple-route-matches" as const,
          reason: "Multiple Express registrations match the fetch method, path, and source-backed origin.",
        }
      : !matches[0]!.fact.complete
        ? {
            candidateReason: "incomplete-dispatch" as const,
            reason: "The fetch matches a known registration, but the Express dispatch chain is incomplete.",
          }
        : undefined;
    if (candidateDetail) {
      issues.push({ layer: "connections", status: "ambiguous",
        reason: candidateDetail.reason,
        evidence: uniqueEvidence(fetch.source, ...fetch.evidence, ...matches.flatMap(({ fact }) => fact.evidence)) });
    }
    for (const { fact, node, origins } of matches) {
      addEdge(source, node, "calls", [...fetch.evidence, ...fact.evidence, ...origins.flatMap(({ evidence }) => evidence)],
        `The fetch matches ${fact.method} ${fact.path} at the origin declared by the Express listener.${candidateDetail ? ` ${candidateDetail.reason}` : ""}`,
        candidateDetail?.candidateReason);
    }
  }

  if (includeImports) {
    const fileNodes = new Map<ts.SourceFile, GraphNode>();
    function fileNode(file: ts.SourceFile): GraphNode {
      const existing = fileNodes.get(file);
      if (existing) return existing;
      const source = index.reference(file);
      const node = addNode({ kind: "file", source, label: source.path });
      fileNodes.set(file, node);
      return node;
    }
    for (const file of index.sources) {
      for (const declaration of file.statements) {
        if (!ts.isImportDeclaration(declaration) && !ts.isExportDeclaration(declaration)) continue;
        const specifier = declaration.moduleSpecifier;
        if (!specifier || !ts.isStringLiteralLike(specifier)) continue;
        const target = index.localModule(specifier);
        if (target) addEdge(fileNode(file), fileNode(target.source), "imports", target.evidence,
          "A static import or re-export references this local module. This includes type dependencies.");
      }
    }
  }

  for (const relation of prisma.relations) {
    const source = models.get(relation.source);
    const target = models.get(relation.target);
    if (source && target) addEdge(source, target, "relates", relation.evidence, "The Prisma schema declares a relation field to this model.");
  }
  for (const operation of prisma.operations) {
    if (!operation.owner) {
      issues.push({ layer: "prisma", status: "skipped", reason: "Module-level Prisma operation is outside the callable trace.", evidence: operation.evidence });
      continue;
    }
    const entries = operations.get(operation.owner) ?? [];
    entries.push(operation);
    operations.set(operation.owner, entries);
  }

  for (const { fact, node } of mounted) {
    const steps = fact.steps.map((step) => {
      if (!step.callback) return { kind: step.kind, label: step.label, evidence: step.evidence };
      const target = callableNode(step.callback, step.kind, step.label);
      addEdge(node, target, step.kind === "handler" ? "handles" : "uses-middleware", [...fact.evidence, ...step.evidence],
        step.kind === "handler" ? "This callback is registered for the mounted route." : "This middleware registration applies on the route's normal dispatch path.");
      backendQueue.push({ node: target, callable: step.callback });
      return { kind: step.kind, label: step.label, nodeId: target.id, evidence: step.evidence };
    });
    expressRoutes.push({ routeId: node.id, complete: fact.complete, steps });
  }

  for (const entry of frontend.entries) {
    const component = callableNode(entry.target, "component", entry.label);
    if (component.source.path !== entry.source.path) {
      const page = addNode({ kind: "component", label: entry.label, symbol: "next-entry", source: entry.source });
      addEdge(page, component, "renders", entry.evidence, "This Next.js entry exports the local component as its default.");
    }
    frontendQueue.push({ node: component, callable: entry.target });
  }
  for (let offset = 0; offset < frontendQueue.length; offset++) {
    const { node, callable } = frontendQueue[offset]!;
    if (frontendVisited.has(node.id)) continue;
    frontendVisited.add(node.id);
    frontendOwners.add(callable);
    for (const { target, evidence } of frontend.renders.get(callable) ?? []) {
      const component = callableNode(target, "component");
      addEdge(node, component, "renders", evidence, "This JSX tag resolves to the local component declaration.");
      frontendQueue.push({ node: component, callable: target });
    }
    for (const [ordinal, fetch] of (frontend.fetches.get(callable) ?? []).entries()) {
      const destination = displayDestination(fetch.destination);
      const call = addNode({ kind: "api-call", label: `${fetch.method ?? "fetch"} ${destination ?? "(unresolved destination)"}`,
        source: fetch.source, enclosingSymbol: functions.keys.get(callable)!, callKey: `fetch:${ordinal + 1}`,
        method: fetch.method, destination });
      addEdge(node, call, "calls", fetch.evidence, "This callable contains the fetch expression.");
      resolveFetch(call, fetch);
    }
    for (const { target, evidence } of functions.calls.get(callable) ?? []) {
      const callee = callableNode(target, frontend.componentRoots.has(target) ? "component" : "service");
      addEdge(node, callee, "calls", evidence, "The call resolves by symbol identity to this local callable.");
      frontendQueue.push({ node: callee, callable: target });
    }
    for (const gap of functions.gaps.get(callable) ?? []) unresolvedCall(node, gap.evidence, gap.reason);
  }

  for (let offset = 0; offset < backendQueue.length; offset++) {
    const { node, callable } = backendQueue[offset]!;
    if (backendVisited.has(node.id)) continue;
    backendVisited.add(node.id);
    backendOwners.add(callable);
    for (const operation of operations.get(callable) ?? []) {
      const model = models.get(operation.model);
      if (model) addEdge(node, model, "queries", operation.evidence, `This callable invokes Prisma's ${operation.operation} operation on ${operation.model.modelName}.`);
    }
    for (const { target, evidence } of functions.calls.get(callable) ?? []) {
      const callee = callableNode(target, "service");
      addEdge(node, callee, "calls", evidence, "The call resolves by symbol identity to this local callable.");
      backendQueue.push({ node: callee, callable: target });
    }
    for (const gap of functions.gaps.get(callable) ?? []) unresolvedCall(node, gap.evidence, gap.reason);
  }
  for (const [owner, facts] of operations) {
    if (!backendOwners.has(owner)) issues.push({ layer: "prisma", status: "skipped",
      reason: "Prisma operation is outside a statically reachable Express callback.", evidence: facts.flatMap(({ evidence }) => evidence) });
  }
  for (const [owner, fetches] of frontend.fetches) {
    if (!frontendOwners.has(owner) && frontend.entries.length) issues.push({ layer: "frontend", status: "skipped",
      reason: "Fetch is outside a statically reachable Next.js component or wrapper.", evidence: fetches.map(({ source }) => source) });
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()], unresolved, expressRoutes, issues };
}
