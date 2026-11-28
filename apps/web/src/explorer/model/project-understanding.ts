import type {
  DetectedFrameworkSignal,
  GraphEdge,
  GraphNode,
  PrismaModel,
  Route,
  UnresolvedConnection,
} from "@codescope/analysis-engine";
import type { ExplorerDataset } from "../data/types";
import { buildCoverageReport } from "./coverage";
import { buildLanguageInventory, sourcePathsForDataset } from "./language-inventory";
import { buildGitHubSourceLink, isSafeRepositoryRelativePath } from "./source-links";

export interface LanguageSummaryItem {
  readonly id: string;
  readonly label: string;
  readonly count: number;
  readonly traceCapable: boolean;
}

export type RelationshipClassification =
  | "confirmed-request"
  | "confirmed-render"
  | "static-import"
  | "inferred-grouping"
  | "unknown";

export interface DetectedTechnologyItem {
  readonly name: string;
  readonly category: DetectedFrameworkSignal["category"];
  readonly source: "manifest" | "static-ast";
}

export interface ProjectIdentity {
  readonly name: string;
  readonly owner: string;
  readonly url: string;
  readonly commitSha: string;
  readonly defaultBranch?: string;
  readonly description: string | null;
  readonly descriptionSource: "github" | "manifest" | "readme" | "none";
  readonly readmeSummary?: string;
  readonly languages: readonly LanguageSummaryItem[];
  readonly frameworks: readonly DetectedTechnologyItem[];
  readonly applicationType: string;
  readonly architecturalCharacteristics: readonly string[];
  readonly analysisStatus: {
    readonly label: string;
    readonly tone: "complete" | "partial" | "limited";
    readonly snapshotFiles: number;
    readonly parsedFiles: number;
    readonly resolvedEdges: number;
    readonly candidateEdges: number;
    readonly unresolvedCount: number;
    readonly uncertaintyNotes: readonly string[];
  };
  readonly plainEnglishSummary: string;
}

export interface FunctionalAreaNode {
  readonly id: string;
  readonly title: string;
  readonly slug: string;
  readonly iconKey: "auth" | "users" | "commerce" | "analytics" | "health" | "data" | "ui" | "module";
  readonly description: string;
  readonly relationshipKind: RelationshipClassification;
  readonly relationshipNote: string;
  readonly frontendEntryPoints: readonly GraphNode[];
  readonly apiConnections: readonly GraphNode[];
  readonly backendComponents: readonly GraphNode[];
  readonly databaseModels: readonly GraphNode[];
  readonly allNodeIds: readonly string[];
  readonly unresolved: readonly UnresolvedConnection[];
  readonly representativeFiles: readonly string[];
  readonly confidenceLabel: "Confirmed Flow" | "Partial Wiring" | "Static Grouping";
}

export interface FunctionalAreaConnection {
  readonly id: string;
  readonly sourceAreaId: string;
  readonly targetAreaId: string;
  readonly classification: RelationshipClassification;
  readonly label: string;
  readonly explanation: string;
  readonly edgeIds: readonly string[];
}

export interface ApplicationAreaMap {
  readonly areas: readonly FunctionalAreaNode[];
  readonly connections: readonly FunctionalAreaConnection[];
  readonly uiNavigationNote: string;
}

export interface LayerOverviewSummary {
  readonly frontend: {
    readonly pages: readonly GraphNode[];
    readonly apiCalls: readonly GraphNode[];
    readonly totalElements: number;
    readonly summary: string;
  };
  readonly api: {
    readonly routes: readonly GraphNode<Route>[];
    readonly methods: readonly string[];
    readonly callerLinkedCount: number;
    readonly summary: string;
  };
  readonly backend: {
    readonly routesCount: number;
    readonly middleware: readonly GraphNode[];
    readonly handlers: readonly GraphNode[];
    readonly services: readonly GraphNode[];
    readonly summary: string;
  };
  readonly database: {
    readonly models: readonly GraphNode<PrismaModel>[];
    readonly schemaRelationsCount: number;
    readonly confirmedQueryCount: number;
    readonly summary: string;
  };
}

export interface DetectedFeature {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly confidence: "confirmed" | "partial" | "inferred";
  readonly confidenceText: string;
  readonly areaId: string;
  readonly frontendEntryPoints: readonly GraphNode[];
  readonly apiEndpoints: readonly GraphNode[];
  readonly backendComponents: readonly GraphNode[];
  readonly databaseModels: readonly GraphNode[];
  readonly unresolvedGaps: readonly string[];
}

export interface GettingStartedEntry {
  readonly id: string;
  readonly role: string;
  readonly path: string;
  readonly whyItMatters: string;
  readonly githubUrl?: string;
  readonly nodeId?: string;
}

export interface GettingStartedGuide {
  readonly entryPoints: readonly GettingStartedEntry[];
  readonly keyDirectories: readonly {
    readonly path: string;
    readonly purpose: string;
    readonly fileCount: number;
  }[];
  readonly contributorChecklist: readonly string[];
  readonly scripts: readonly string[];
}

export interface ProjectUnderstandingModel {
  readonly identity: ProjectIdentity;
  readonly applicationMap: ApplicationAreaMap;
  readonly overview: LayerOverviewSummary;
  readonly features: readonly DetectedFeature[];
  readonly gettingStarted: GettingStartedGuide;
}

const GENERIC_ROUTE_SEGMENTS = new Set(["api", "v1", "v2", "v3", "rest", "graphql", "public", "internal"]);

const DOMAIN_DICTIONARY: Readonly<
  Record<
    string,
    {
      readonly title: string;
      readonly iconKey: FunctionalAreaNode["iconKey"];
      readonly summaryHint: string;
    }
  >
> = {
  auth: { title: "Authentication & Access", iconKey: "auth", summaryHint: "sign-in, session, or token endpoints" },
  session: { title: "Session Management", iconKey: "auth", summaryHint: "session state and verification flows" },
  account: { title: "Accounts", iconKey: "users", summaryHint: "account settings or access management" },
  user: { title: "User Management", iconKey: "users", summaryHint: "user profiles and user records" },
  users: { title: "User Management", iconKey: "users", summaryHint: "user profiles and user records" },
  product: { title: "Product Catalog", iconKey: "commerce", summaryHint: "product listings and catalog operations" },
  products: { title: "Product Catalog", iconKey: "commerce", summaryHint: "product listings and catalog operations" },
  order: { title: "Order Management", iconKey: "commerce", summaryHint: "order creation and order tracking" },
  orders: { title: "Order Management", iconKey: "commerce", summaryHint: "order creation and order tracking" },
  cart: { title: "Shopping Cart", iconKey: "commerce", summaryHint: "cart state and checkout preparation" },
  payment: { title: "Payments & Billing", iconKey: "commerce", summaryHint: "payment processing and billing routes" },
  payments: { title: "Payments & Billing", iconKey: "commerce", summaryHint: "payment processing and billing routes" },
  inventory: { title: "Inventory Management", iconKey: "commerce", summaryHint: "stock tracking and inventory updates" },
  report: { title: "Reporting & Analytics", iconKey: "analytics", summaryHint: "reporting metrics and aggregations" },
  reports: { title: "Reporting & Analytics", iconKey: "analytics", summaryHint: "reporting metrics and aggregations" },
  analytics: { title: "Analytics & Telemetry", iconKey: "analytics", summaryHint: "analytics tracking and dashboards" },
  dashboard: { title: "Dashboard", iconKey: "ui", summaryHint: "primary summary screens and widgets" },
  health: { title: "Health & Status", iconKey: "health", summaryHint: "service health and readiness checks" },
  status: { title: "Health & Status", iconKey: "health", summaryHint: "service status diagnostics" },
};

function singularizeStem(raw: string): string {
  const lower = raw.toLowerCase().replace(/[^a-z0-9-]/gu, "");
  if (lower.length > 4 && lower.endsWith("ies")) return `${lower.slice(0, -3)}y`;
  if (lower.length > 3 && lower.endsWith("s") && !lower.endsWith("ss")) return lower.slice(0, -1);
  return lower;
}

function titleCaseToken(token: string): string {
  return token
    .split(/[-_]+/u)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function slugFromRoutePath(routePath: string): string | undefined {
  const segments = routePath
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && !segment.startsWith(":"));

  for (const segment of segments) {
    const clean = segment.toLowerCase();
    if (!GENERIC_ROUTE_SEGMENTS.has(clean)) return clean;
  }
  return segments[0]?.toLowerCase();
}

function slugFromNode(node: GraphNode): string {
  if (node.kind === "route") {
    return slugFromRoutePath(node.routePath) ?? "api-endpoints";
  }
  if (node.kind === "api-call" && node.destination) {
    try {
      const url = node.destination.startsWith("http") ? new URL(node.destination) : new URL(node.destination, "https://local");
      const seg = slugFromRoutePath(url.pathname);
      if (seg) return seg;
    } catch {
      const seg = slugFromRoutePath(node.destination);
      if (seg) return seg;
    }
  }
  if (node.kind === "prisma-model") {
    return node.modelName.toLowerCase();
  }
  if (node.kind === "component") {
    const stripped = node.label.replace(/(Page|Layout|View|Screen|Panel|Component)$/u, "");
    if (stripped && !["Home", "Index", "Root", "App", "Default"].includes(stripped)) {
      return stripped.toLowerCase();
    }
  }
  const pathParts = node.source.path
    .split("/")
    .filter((seg) => !["src", "app", "pages", "server", "routes", "services", "components", "api"].includes(seg.toLowerCase()));
  const firstMeaningful = pathParts.find((part) => !part.includes(".")) ?? node.source.path.split("/").at(-1)?.replace(/\.[^.]+$/u, "");
  return (firstMeaningful ?? "core").toLowerCase();
}

function resolveDomainMeta(stem: string) {
  const exact = DOMAIN_DICTIONARY[stem] ?? DOMAIN_DICTIONARY[singularizeStem(stem)];
  if (exact) return exact;
  return {
    title: titleCaseToken(stem) || "Core Application",
    iconKey: "module" as const,
    summaryHint: "source-verified handlers and components",
  };
}

function buildPinnedBlobUrl(dataset: ExplorerDataset, filePath: string): string | undefined {
  if (!isSafeRepositoryRelativePath(filePath)) return undefined;
  const repo = dataset.repository;
  if (!/^[a-f0-9]{40}$/iu.test(repo.commitSha)) return undefined;
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/blob/${repo.commitSha}/${encodedPath}`;
}

function detectFrameworks(dataset: ExplorerDataset, paths: readonly string[]): DetectedTechnologyItem[] {
  const map = new Map<string, DetectedTechnologyItem>();

  for (const pkg of dataset.projectProfile?.packages ?? []) {
    for (const fw of pkg.frameworks) {
      if (!map.has(fw.name)) {
        map.set(fw.name, { name: fw.name, category: fw.category, source: "manifest" });
      }
    }
  }

  const hasNextComponent = dataset.result.nodes.some((n) => n.kind === "component");
  const hasExpress = dataset.result.expressRoutes.length > 0 || dataset.result.nodes.some((n) => n.kind === "route" || n.kind === "middleware");
  const hasPrisma = dataset.result.nodes.some((n) => n.kind === "prisma-model") || paths.some((p) => p.endsWith(".prisma"));
  const hasTs = paths.some((p) => /\.[cm]?tsx?$/iu.test(p));

  const fallbackSignals: Array<{ cond: boolean; item: DetectedTechnologyItem }> = [
    { cond: hasNextComponent, item: { name: "Next.js / React", category: "frontend", source: "static-ast" } },
    { cond: hasExpress, item: { name: "Express", category: "backend", source: "static-ast" } },
    { cond: hasPrisma, item: { name: "Prisma ORM", category: "database", source: "static-ast" } },
    { cond: hasTs, item: { name: "TypeScript", category: "language", source: "static-ast" } },
  ];

  for (const { cond, item } of fallbackSignals) {
    if (!cond) continue;
    const baseName = item.name.split(" ")[0] ?? item.name;
    const alreadyCovered = [...map.keys()].some((k) => k.toLowerCase().includes(baseName.toLowerCase()));
    if (!alreadyCovered) {
      map.set(item.name, item);
    }
  }

  return [...map.values()];
}

function classifyApplicationType(
  dataset: ExplorerDataset,
  frameworks: readonly DetectedTechnologyItem[],
  languages: readonly LanguageSummaryItem[],
): string {
  const hasFrontend =
    dataset.result.nodes.some((n) => n.kind === "component" || n.kind === "api-call") ||
    frameworks.some((f) => f.category === "frontend");
  const hasBackendApi =
    dataset.result.nodes.some((n) => n.kind === "route" || n.kind === "handler") ||
    frameworks.some((f) => f.category === "backend");
  const hasDatabase =
    dataset.result.nodes.some((n) => n.kind === "prisma-model") ||
    frameworks.some((f) => f.category === "database");

  if (hasFrontend && hasBackendApi && hasDatabase) {
    return "Full-stack Web Application (Frontend + API + Database)";
  }
  if (hasFrontend && hasBackendApi) {
    return "Full-stack Web Application (Frontend + Backend API)";
  }
  if (hasFrontend && hasDatabase) {
    return "Full-stack Frontend + Database Application";
  }
  if (hasBackendApi && hasDatabase) {
    return "Backend API Service with Database Integration";
  }
  if (hasBackendApi) {
    return "Backend API / HTTP Service";
  }
  if (hasFrontend) {
    return "Frontend Web Application";
  }
  if (languages.some((l) => l.traceCapable)) {
    return "TypeScript / JavaScript Codebase or Library";
  }
  return "Repository Snapshot (Outside Full-Stack Web Trace Scope)";
}

export function buildProjectUnderstanding(dataset: ExplorerDataset): ProjectUnderstandingModel {
  const paths = sourcePathsForDataset(dataset);
  const rawInventory = buildLanguageInventory(paths);
  const languages: LanguageSummaryItem[] = rawInventory
    .filter((entry) => entry.mode !== "project-config")
    .map((entry) => ({
      id: entry.language.toLowerCase().replace(/[^a-z0-9]+/gu, "-"),
      label: entry.language,
      count: entry.files.length,
      traceCapable: entry.mode === "trace-capable",
    }));
  const coverage = buildCoverageReport(dataset);
  const frameworks = detectFrameworks(dataset, paths);
  const appType = classifyApplicationType(dataset, frameworks, languages);

  const packageDesc = dataset.projectProfile?.packages.find((pkg) => Boolean(pkg.description))?.description;
  const readmeSummary = dataset.projectProfile?.readmeSummary;
  const repoDescription = dataset.repository.description?.trim() || undefined;

  const description = repoDescription ?? packageDesc ?? readmeSummary ?? null;
  const descriptionSource: ProjectIdentity["descriptionSource"] = repoDescription
    ? "github"
    : packageDesc
      ? "manifest"
      : readmeSummary
        ? "readme"
        : "none";

  const nodes = dataset.result.nodes;
  const edges = dataset.result.edges;
  const components = nodes.filter((n) => n.kind === "component");
  const apiCalls = nodes.filter((n) => n.kind === "api-call");
  const routes = nodes.filter((n): n is GraphNode<Route> => n.kind === "route");
  const middlewares = nodes.filter((n) => n.kind === "middleware");
  const handlers = nodes.filter((n) => n.kind === "handler");
  const services = nodes.filter((n) => n.kind === "service");
  const prismaModels = nodes.filter((n): n is GraphNode<PrismaModel> => n.kind === "prisma-model");

  const characteristics: string[] = [];
  if (components.length > 0 && routes.length > 0 && coverage.callsWithConfirmedRoute > 0) {
    characteristics.push("Confirmed frontend-to-Express HTTP request wiring");
  } else if (components.length > 0 && routes.length === 0) {
    characteristics.push("UI components analyzed without matching Express API routes in snapshot");
  }
  if (middlewares.length > 0 || dataset.result.expressRoutes.length > 0) {
    characteristics.push("Ordered Express middleware & route dispatch chains");
  }
  if (prismaModels.length > 0) {
    characteristics.push(`Prisma database schema with ${prismaModels.length} ${prismaModels.length === 1 ? "model" : "models"}`);
  }
  if (coverage.totals.resolvedEdges === 0 && nodes.length === 0) {
    characteristics.push("No Next.js/Express/Prisma application entrypoints detected in retained files");
  }
  if (dataset.result.unresolved.length > 0 || coverage.totals.candidateEdges > 0) {
    characteristics.push(
      `Contains ${dataset.result.unresolved.length} unresolved connection(s) and ${coverage.totals.candidateEdges} candidate/ambiguous match(es)`,
    );
  }
  if (characteristics.length === 0 && nodes.length > 0) {
    characteristics.push(`${nodes.length} static architectural symbols extracted across ${paths.length} retained files`);
  }

  const uncertaintyNotes: string[] = [];
  if (coverage.totals.parsedCodeFiles === 0) {
    uncertaintyNotes.push("No TypeScript or JavaScript source files were parsed for AST flow analysis.");
  }
  if (nodes.length === 0) {
    uncertaintyNotes.push(
      "This repository may be a library, non-Next/Express framework, or multi-language codebase outside CodeScope's AST rules.",
    );
  }
  if (dataset.result.unresolved.length > 0) {
    uncertaintyNotes.push(
      `${dataset.result.unresolved.length} frontend or client call(s) use dynamic/relative URLs or targets outside the snapshot.`,
    );
  }
  if (!description) {
    uncertaintyNotes.push("No repository description or README summary was included in this snapshot.");
  }

  const statusTone: ProjectIdentity["analysisStatus"]["tone"] =
    nodes.length > 0 && coverage.totals.resolvedEdges > 0 && dataset.result.unresolved.length === 0 && coverage.totals.candidateEdges === 0
      ? "complete"
      : nodes.length > 0
        ? "partial"
        : "limited";

  const statusLabel =
    statusTone === "complete"
      ? "Verified Full-Stack Evidence"
      : statusTone === "partial"
        ? "Partial Static Coverage"
        : "Limited Trace Signals";

  // Build plain-English evidence-strict summary
  const summaryParts: string[] = [];
  const techList = frameworks.slice(0, 4).map((f) => f.name).join(", ");
  summaryParts.push(
    techList
      ? `${dataset.repository.owner}/${dataset.repository.name} is structured as a ${appType} using ${techList}.`
      : `${dataset.repository.owner}/${dataset.repository.name} is an analyzed repository snapshot containing ${coverage.totals.snapshotFiles} retained file(s).`,
  );
  if (description) {
    summaryParts.push(description.endsWith(".") ? description : `${description}.`);
  }
  if (nodes.length > 0) {
    const pieces: string[] = [];
    if (components.length > 0) pieces.push(`${components.length} frontend component${components.length === 1 ? "" : "s"}`);
    if (routes.length > 0) pieces.push(`${routes.length} HTTP endpoint${routes.length === 1 ? "" : "s"}`);
    if (services.length + handlers.length > 0) {
      pieces.push(`${services.length + handlers.length} backend handler/service unit${services.length + handlers.length === 1 ? "" : "s"}`);
    }
    if (prismaModels.length > 0) pieces.push(`${prismaModels.length} database model${prismaModels.length === 1 ? "" : "s"}`);
    if (pieces.length > 0) {
      summaryParts.push(`Static AST evidence confirms ${pieces.join(", ")}.`);
    }
  } else {
    summaryParts.push(
      "Insufficient Next.js, Express, or Prisma entrypoint evidence was found to construct an end-to-end runtime application flow.",
    );
  }

  // Group non-file application nodes into Functional Areas using connected request components
  const flowEdges = edges.filter((edge) => edge.relationship !== "imports" && edge.relationship !== "relates");
  const appNodes = nodes.filter((node) => node.kind !== "file");

  const adj = new Map<string, Set<string>>();
  for (const node of appNodes) adj.set(node.id, new Set());
  for (const edge of flowEdges) {
    if (adj.has(edge.sourceId) && adj.has(edge.targetId)) {
      adj.get(edge.sourceId)?.add(edge.targetId);
      adj.get(edge.targetId)?.add(edge.sourceId);
    }
  }

  const visited = new Set<string>();
  const rawClusters: GraphNode[][] = [];
  for (const node of appNodes) {
    if (visited.has(node.id)) continue;
    const queue = [node.id];
    const cluster: GraphNode[] = [];
    visited.add(node.id);
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const currentNode = dataset.indexes.nodesById.get(currentId);
      if (currentNode) cluster.push(currentNode);
      for (const nextId of adj.get(currentId) ?? []) {
        if (!visited.has(nextId)) {
          visited.add(nextId);
          queue.push(nextId);
        }
      }
    }
    rawClusters.push(cluster);
  }

  // Determine canonical stem per cluster and merge clusters with identical stems
  const mergedByStem = new Map<string, GraphNode[]>();
  for (const cluster of rawClusters) {
    const priorityNode =
      cluster.find((n) => n.kind === "route") ??
      cluster.find((n) => n.kind === "api-call") ??
      cluster.find((n) => n.kind === "prisma-model") ??
      cluster.find((n) => n.kind === "component") ??
      cluster[0];
    const rawSlug = priorityNode ? slugFromNode(priorityNode) : "core";
    const stem = singularizeStem(rawSlug) || rawSlug;
    const existing = mergedByStem.get(stem);
    if (existing) existing.push(...cluster);
    else mergedByStem.set(stem, [...cluster]);
  }

  const nodeIdToAreaId = new Map<string, string>();
  const areas: FunctionalAreaNode[] = [];

  if (mergedByStem.size === 0 && paths.length > 0) {
    // Structural folder fallback so users aren't left with a blank screen on library/non-web repos
    const dirCounts = new Map<string, string[]>();
    for (const filePath of paths) {
      const topDir = filePath.includes("/") ? filePath.split("/")[0]! : "root";
      const list = dirCounts.get(topDir) ?? [];
      list.push(filePath);
      dirCounts.set(topDir, list);
    }
    const sortedDirs = [...dirCounts.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6);
    for (const [dirName, dirFiles] of sortedDirs) {
      const areaId = `area:dir:${dirName}`;
      areas.push({
        id: areaId,
        title: dirName === "root" ? "Root Configuration & Docs" : `${titleCaseToken(dirName)} Modules`,
        slug: dirName,
        iconKey: "module",
        description: `${dirFiles.length} file(s) grouped by directory layout. No confirmed Next.js or Express request chain was extracted here.`,
        relationshipKind: "inferred-grouping",
        relationshipNote: "Grouped by repository folder structure only (inferred structural module).",
        frontendEntryPoints: [],
        apiConnections: [],
        backendComponents: [],
        databaseModels: [],
        allNodeIds: [],
        unresolved: [],
        representativeFiles: dirFiles.slice(0, 4),
        confidenceLabel: "Static Grouping",
      });
    }
  } else {
    for (const [stem, clusterNodes] of mergedByStem.entries()) {
      const meta = resolveDomainMeta(stem);
      const areaId = `area:${stem}`;
      for (const n of clusterNodes) nodeIdToAreaId.set(n.id, areaId);

      const fe = clusterNodes.filter((n) => n.kind === "component");
      const calls = clusterNodes.filter((n) => n.kind === "api-call");
      const areaRoutes = clusterNodes.filter((n) => n.kind === "route");
      const be = clusterNodes.filter((n) => n.kind === "route" || n.kind === "middleware" || n.kind === "handler" || n.kind === "service");
      const db = clusterNodes.filter((n) => n.kind === "prisma-model");

      const areaUnresolved: UnresolvedConnection[] = [];
      const areaNodeSet = new Set(clusterNodes.map((n) => n.id));
      let hasConfirmedEdge = false;
      let hasRenderEdge = false;

      for (const n of clusterNodes) {
        for (const u of dataset.indexes.unresolvedBySourceId.get(n.id) ?? []) {
          areaUnresolved.push(u);
        }
        for (const edge of dataset.indexes.outgoingEdgesByNodeId.get(n.id) ?? []) {
          if (areaNodeSet.has(edge.targetId) && edge.resolution === "resolved") {
            if (edge.relationship === "calls" || edge.relationship === "handles" || edge.relationship === "queries") {
              hasConfirmedEdge = true;
            } else if (edge.relationship === "renders") {
              hasRenderEdge = true;
            }
          }
        }
      }

      const relationshipKind: RelationshipClassification = hasConfirmedEdge
        ? "confirmed-request"
        : hasRenderEdge
          ? "confirmed-render"
          : areaUnresolved.length > 0
            ? "unknown"
            : "inferred-grouping";

      const confidenceLabel: FunctionalAreaNode["confidenceLabel"] =
        relationshipKind === "confirmed-request"
          ? "Confirmed Flow"
          : relationshipKind === "confirmed-render" || (areaRoutes.length > 0 && calls.length > 0)
            ? "Partial Wiring"
            : "Static Grouping";

      const descBits: string[] = [];
      if (fe.length > 0) descBits.push(`${fe.length} UI component${fe.length === 1 ? "" : "s"}`);
      if (calls.length > 0) descBits.push(`${calls.length} API request${calls.length === 1 ? "" : "s"}`);
      if (areaRoutes.length > 0) descBits.push(`${areaRoutes.length} route${areaRoutes.length === 1 ? "" : "s"}`);
      if (db.length > 0) descBits.push(`${db.length} database model${db.length === 1 ? "" : "s"}`);

      areas.push({
        id: areaId,
        title: meta.title,
        slug: stem,
        iconKey: meta.iconKey,
        description:
          descBits.length > 0
            ? `Connects ${descBits.join(", ")} around ${meta.summaryHint}.`
            : `Groups extracted symbols in the ${meta.title} scope.`,
        relationshipKind,
        relationshipNote:
          relationshipKind === "confirmed-request"
            ? "Contains verified AST request or data-access connections."
            : relationshipKind === "confirmed-render"
              ? "Contains static JSX component render links (not full user click navigation)."
              : relationshipKind === "unknown"
                ? "Includes unresolved dynamic calls or unlinked boundaries."
                : "Grouped by shared domain naming without an end-to-end confirmed request edge.",
        frontendEntryPoints: fe,
        apiConnections: calls,
        backendComponents: be,
        databaseModels: db,
        allNodeIds: clusterNodes.map((n) => n.id),
        unresolved: areaUnresolved,
        representativeFiles: [...new Set(clusterNodes.map((n) => n.source.path))].slice(0, 4),
        confidenceLabel,
      });
    }
  }

  // Sort areas from richest / frontend-connected to standalone data
  areas.sort((a, b) => b.allNodeIds.length - a.allNodeIds.length || a.title.localeCompare(b.title));

  // Cross-area connections strictly derived from graph edges
  const areaEdgeBuckets = new Map<
    string,
    { sourceAreaId: string; targetAreaId: string; classification: RelationshipClassification; edges: GraphEdge[] }
  >();
  for (const edge of edges) {
    const sourceAreaId = nodeIdToAreaId.get(edge.sourceId);
    const targetAreaId = nodeIdToAreaId.get(edge.targetId);
    if (!sourceAreaId || !targetAreaId || sourceAreaId === targetAreaId) continue;

    const classification: RelationshipClassification =
      edge.relationship === "imports"
        ? "static-import"
        : edge.relationship === "renders"
          ? "confirmed-render"
          : edge.relationship === "relates"
            ? "inferred-grouping"
            : edge.resolution === "resolved"
              ? "confirmed-request"
              : "unknown";

    const key = `${sourceAreaId}->${targetAreaId}:${classification}`;
    const existing = areaEdgeBuckets.get(key);
    if (existing) {
      existing.edges.push(edge);
    } else {
      areaEdgeBuckets.set(key, { sourceAreaId, targetAreaId, classification, edges: [edge] });
    }
  }

  const areaConnections: FunctionalAreaConnection[] = [...areaEdgeBuckets.entries()].map(([id, bucket]) => ({
    id,
    sourceAreaId: bucket.sourceAreaId,
    targetAreaId: bucket.targetAreaId,
    classification: bucket.classification,
    label:
      bucket.classification === "confirmed-request"
        ? `Confirmed Request (${bucket.edges.length})`
        : bucket.classification === "confirmed-render"
          ? `Static Component Render (${bucket.edges.length})`
          : bucket.classification === "static-import"
            ? `Static Import (${bucket.edges.length})`
            : bucket.classification === "inferred-grouping"
              ? `Schema Relation (${bucket.edges.length})`
              : `Unverified / Candidate (${bucket.edges.length})`,
    explanation: bucket.edges[0]?.explanation ?? "Cross-area relationship verified from snapshot edges.",
    edgeIds: bucket.edges.map((e) => e.id),
  }));

  // Application Overview Layer Summary
  const callerLinkedRouteCount = routes.filter((route) =>
    (dataset.indexes.incomingEdgesByNodeId.get(route.id) ?? []).some(
      (edge) => edge.relationship === "calls" && edge.resolution === "resolved",
    ),
  ).length;
  const schemaRelationsCount = edges.filter((edge) => edge.relationship === "relates").length;
  const confirmedQueryCount = edges.filter((edge) => edge.relationship === "queries" && edge.resolution === "resolved").length;

  const overview: LayerOverviewSummary = {
    frontend: {
      pages: components,
      apiCalls,
      totalElements: components.length + apiCalls.length,
      summary:
        components.length > 0
          ? `${components.length} UI component${components.length === 1 ? "" : "s"} and ${apiCalls.length} outbound API call${apiCalls.length === 1 ? "" : "s"} detected.`
          : "No Next.js UI pages or components were identified in this snapshot.",
    },
    api: {
      routes,
      methods: [...new Set(routes.map((r) => r.method))],
      callerLinkedCount: callerLinkedRouteCount,
      summary:
        routes.length > 0
          ? `${routes.length} endpoint${routes.length === 1 ? "" : "s"} detected; ${callerLinkedRouteCount} linked to a confirmed frontend caller.`
          : "No Express HTTP route endpoints detected.",
    },
    backend: {
      routesCount: routes.length,
      middleware: middlewares,
      handlers,
      services,
      summary:
        routes.length + handlers.length + services.length > 0
          ? `${middlewares.length} middleware, ${handlers.length} handler${handlers.length === 1 ? "" : "s"}, and ${services.length} service unit${services.length === 1 ? "" : "s"}.`
          : "No Express handlers, middleware, or service functions extracted.",
    },
    database: {
      models: prismaModels,
      schemaRelationsCount,
      confirmedQueryCount,
      summary:
        prismaModels.length > 0
          ? `${prismaModels.length} Prisma model${prismaModels.length === 1 ? "" : "s"} with ${confirmedQueryCount} confirmed query connection${confirmedQueryCount === 1 ? "" : "s"}.`
          : "No Prisma database schema models detected.",
    },
  };

  // Main Features Explorer strictly built from Functional Areas with actual code nodes
  const features: DetectedFeature[] = areas
    .filter((area) => area.allNodeIds.length > 0)
    .map((area) => {
      const apiEndpoints = [...area.backendComponents.filter((n) => n.kind === "route"), ...area.apiConnections];
      const logicUnits = area.backendComponents.filter((n) => n.kind !== "route");
      const gaps: string[] = [];

      for (const u of area.unresolved) {
        gaps.push(u.explanation);
      }
      if (area.frontendEntryPoints.length > 0 && area.apiConnections.length === 0) {
        gaps.push("Frontend component has no detected static fetch call to backend APIs.");
      }
      if (area.apiConnections.length > 0 && area.backendComponents.filter((n) => n.kind === "route").length === 0) {
        gaps.push("Outbound API call does not match a local Express route in this snapshot.");
      }
      if (area.databaseModels.length === 0 && area.backendComponents.length > 0) {
        gaps.push("No confirmed Prisma database query detected for this backend area.");
      }

      const confidence: DetectedFeature["confidence"] =
        area.relationshipKind === "confirmed-request" && area.unresolved.length === 0
          ? "confirmed"
          : area.apiConnections.length > 0 || area.backendComponents.length > 0
            ? "partial"
            : "inferred";

      const featureApiRoutes = area.backendComponents.filter((n): n is GraphNode<Route> => n.kind === "route");

      return {
        id: `feature:${area.slug}`,
        name: area.title,
        description:
          featureApiRoutes.length > 0
            ? `Handles ${featureApiRoutes.map((r) => r.label).slice(0, 3).join(", ")}${area.databaseModels.length > 0 ? ` backed by ${area.databaseModels.map((m) => m.label).join(", ")}` : ""}.`
            : area.description,
        confidence,
        confidenceText:
          confidence === "confirmed"
            ? "Confirmed AST flow"
            : confidence === "partial"
              ? "Partial static evidence"
              : "Single-layer signal only",
        areaId: area.id,
        frontendEntryPoints: area.frontendEntryPoints,
        apiEndpoints,
        backendComponents: logicUnits,
        databaseModels: area.databaseModels,
        unresolvedGaps: [...new Set(gaps)],
      };
    });

  // Getting Started Guide
  const entryPoints: GettingStartedEntry[] = [];
  const addedPaths = new Set<string>();

  function pushEntry(role: string, filePath: string, whyItMatters: string, node?: GraphNode) {
    if (addedPaths.has(filePath)) return;
    addedPaths.add(filePath);
    const link = node ? buildGitHubSourceLink(dataset.repository, node.source) : null;
    const githubUrl = link?.ok ? link.url : buildPinnedBlobUrl(dataset, filePath);
    entryPoints.push({
      id: `entry:${filePath}`,
      role,
      path: filePath,
      whyItMatters,
      ...(githubUrl ? { githubUrl } : {}),
      ...(node ? { nodeId: node.id } : {}),
    });
  }

  const rootPkg = paths.find((p) => p === "package.json") ?? paths.find((p) => p.endsWith("/package.json"));
  if (rootPkg) {
    pushEntry("Project Manifest", rootPkg, "Defines workspace scripts, framework dependencies, and project configuration.");
  }

  const readmePath = dataset.projectProfile?.readmePath ?? paths.find((p) => /^readme/i.test(p));
  if (readmePath) {
    pushEntry("Documentation", readmePath, "Documents repository setup, purpose, and usage conventions.");
  }

  const primaryComponent = components[0];
  if (primaryComponent) {
    pushEntry("Frontend Entrypoint", primaryComponent.source.path, `Defines UI component ${primaryComponent.label}.`, primaryComponent);
  }

  const primaryRoute = routes[0];
  if (primaryRoute) {
    pushEntry("API / Express Server", primaryRoute.source.path, `Registers ${primaryRoute.label} and HTTP routing.`, primaryRoute);
  }

  const primaryService = services[0] ?? handlers[0];
  if (primaryService) {
    pushEntry(
      "Business Logic",
      primaryService.source.path,
      `Implements core logic in ${primaryService.label}.`,
      primaryService,
    );
  }

  const primaryPrisma = prismaModels[0];
  if (primaryPrisma) {
    pushEntry(
      "Database Schema",
      primaryPrisma.source.path,
      `Declares data model ${primaryPrisma.modelName} and database tables.`,
      primaryPrisma,
    );
  } else {
    const schemaFile = paths.find((p) => p.endsWith("schema.prisma"));
    if (schemaFile) {
      pushEntry("Database Schema", schemaFile, "Defines Prisma database models and relations.");
    }
  }

  // Key directories summary (capped to top 5 meaningful directories)
  const dirGroups = new Map<string, string[]>();
  for (const p of paths) {
    const dir = p.includes("/") ? p.split("/").slice(0, 2).join("/") : "(root)";
    const list = dirGroups.get(dir) ?? [];
    list.push(p);
    dirGroups.set(dir, list);
  }

  const keyDirectories = [...dirGroups.entries()]
    .map(([dirPath, list]) => {
      const lower = dirPath.toLowerCase();
      const purpose = lower.includes("app") || lower.includes("pages") || lower.includes("components")
        ? "Frontend screens, layouts, or UI components"
        : lower.includes("server") || lower.includes("api") || lower.includes("routes")
          ? "Backend HTTP endpoints and request handlers"
          : lower.includes("services") || lower.includes("lib") || lower.includes("core")
            ? "Reusable business logic and domain helpers"
            : lower.includes("prisma") || lower.includes("db")
              ? "Database schema and persistence layer"
              : lower.includes("test")
                ? "Automated verification suites"
                : "Project modules and configuration";
      return { path: dirPath, purpose, fileCount: list.length };
    })
    .sort((a, b) => b.fileCount - a.fileCount)
    .slice(0, 5);

  const contributorChecklist: string[] = [];
  if (primaryComponent) {
    contributorChecklist.push(`Start at UI entrypoint ${primaryComponent.source.path} (${primaryComponent.label}) to see what users render first.`);
  }
  if (primaryRoute) {
    contributorChecklist.push(`Trace incoming API traffic starting in ${primaryRoute.source.path} around ${primaryRoute.label}.`);
  }
  if (primaryPrisma) {
    contributorChecklist.push(`Review data entities in ${primaryPrisma.source.path} before modifying backend queries.`);
  }
  if (contributorChecklist.length === 0) {
    contributorChecklist.push(
      rootPkg
        ? `Check ${rootPkg} scripts and top-level directories to locate the runtime entrypoint.`
        : "Review top-level directory files directly, as this snapshot did not match Next.js/Express entry patterns.",
    );
  }

  const scripts = [...new Set((dataset.projectProfile?.packages ?? []).flatMap((pkg) => pkg.scripts))].slice(0, 8);

  return {
    identity: {
      name: dataset.repository.name,
      owner: dataset.repository.owner,
      url: dataset.repository.url ?? `https://github.com/${dataset.repository.owner}/${dataset.repository.name}`,
      commitSha: dataset.repository.commitSha,
      defaultBranch: dataset.repository.defaultBranch,
      description,
      descriptionSource,
      ...(readmeSummary ? { readmeSummary } : {}),
      languages,
      frameworks,
      applicationType: appType,
      architecturalCharacteristics: characteristics,
      analysisStatus: {
        label: statusLabel,
        tone: statusTone,
        snapshotFiles: coverage.totals.snapshotFiles,
        parsedFiles: coverage.totals.parsedCodeFiles,
        resolvedEdges: coverage.totals.resolvedEdges,
        candidateEdges: coverage.totals.candidateEdges,
        unresolvedCount: dataset.result.unresolved.length,
        uncertaintyNotes,
      },
      plainEnglishSummary: summaryParts.join(" "),
    },
    applicationMap: {
      areas,
      connections: areaConnections,
      uiNavigationNote:
        "Static AST analysis confirms component renders and API calls, not runtime router navigation or button-click transitions unless explicit link/render evidence exists.",
    },
    overview,
    features,
    gettingStarted: {
      entryPoints,
      keyDirectories,
      contributorChecklist,
      scripts,
    },
  };
}
