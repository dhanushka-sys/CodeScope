import type {
  CandidateReason,
  GraphEdge,
  GraphNode,
  UnresolvedConnection,
} from "@codescope/analysis-engine";
import type { ExplorerDataset, VisualEdgeStatus } from "../data/types";

export type NodeLayerKind = GraphNode["kind"];

export interface ArchitectureLayerMeta {
  readonly kind: NodeLayerKind;
  readonly label: string;
  readonly pluralLabel: string;
  readonly shapeLabel: string;
  readonly baseColumn: number;
}

export const ARCHITECTURE_LAYERS: readonly ArchitectureLayerMeta[] = [
  { kind: "component", label: "Component", pluralLabel: "Frontend Components", shapeLabel: "Rounded Card", baseColumn: 0 },
  { kind: "api-call", label: "API Call", pluralLabel: "Frontend API Calls", shapeLabel: "Hexagon Badge", baseColumn: 1 },
  { kind: "route", label: "Express Route", pluralLabel: "Express Routes", shapeLabel: "Chamfered Pill", baseColumn: 2 },
  { kind: "middleware", label: "Middleware", pluralLabel: "Middleware", shapeLabel: "Diamond Step", baseColumn: 3 },
  { kind: "handler", label: "Handler", pluralLabel: "Handlers", shapeLabel: "Octagon Step", baseColumn: 4 },
  { kind: "service", label: "Service", pluralLabel: "Services", shapeLabel: "Module Box", baseColumn: 5 },
  { kind: "event-hook", label: "Event Hook", pluralLabel: "Event Hooks", shapeLabel: "Event Ring", baseColumn: 0 },
  { kind: "prisma-model", label: "Prisma Model", pluralLabel: "Prisma Models", shapeLabel: "Cylinder Table", baseColumn: 6 },
  { kind: "file", label: "File", pluralLabel: "Source Files", shapeLabel: "Document", baseColumn: 0 },
];

export const LAYER_META_BY_KIND: Readonly<Record<NodeLayerKind, ArchitectureLayerMeta>> = Object.fromEntries(
  ARCHITECTURE_LAYERS.map((meta) => [meta.kind, meta]),
) as Readonly<Record<NodeLayerKind, ArchitectureLayerMeta>>;

export interface ProjectedNode {
  readonly id: string;
  readonly kind: NodeLayerKind;
  readonly node: GraphNode;
  readonly position: { readonly x: number; readonly y: number };
  readonly sourceSide?: "left" | "right" | "bottom";
  readonly targetSide?: "left" | "right" | "top";
  readonly unresolvedConnections: readonly UnresolvedConnection[];
  readonly searchText: string;
  readonly subtitle: string;
}

export interface ProjectedEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly edge: GraphEdge;
  readonly visualStatus: VisualEdgeStatus;
  readonly statusLabel: "Confirmed" | "Candidate" | "Ambiguous";
  readonly candidateReason?: CandidateReason;
}

export interface ProjectedGraph {
  readonly nodes: readonly ProjectedNode[];
  readonly edges: readonly ProjectedEdge[];
  readonly nodesById: ReadonlyMap<string, ProjectedNode>;
  readonly edgesById: ReadonlyMap<string, ProjectedEdge>;
  readonly presentLayers: readonly NodeLayerKind[];
}

export interface GraphFilterState {
  readonly enabledLayers: ReadonlySet<NodeLayerKind>;
  readonly searchQuery: string;
  readonly enabledEdgeStatuses?: ReadonlySet<VisualEdgeStatus>;
}

export interface FilteredGraphView {
  readonly visibleNodes: readonly ProjectedNode[];
  readonly visibleEdges: readonly ProjectedEdge[];
  readonly visibleNodeIds: ReadonlySet<string>;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly totalNodeCount: number;
  readonly totalEdgeCount: number;
  readonly hiddenNodeCount: number;
  readonly hiddenEdgeCount: number;
}

const COLUMN_WIDTH = 340;
const ROW_HEIGHT = 154;
const UNRESOLVED_CALLOUT_EXTRA_HEIGHT = 44;

/**
 * Classifies an edge's presentation status strictly from typed fields.
 * Never parses explanation strings or compares source spans.
 */
export function classifyEdgeVisualStatus(edge: GraphEdge): VisualEdgeStatus {
  if (edge.resolution === "resolved") {
    return "confirmed";
  }
  return edge.candidateReason === "multiple-route-matches" || edge.candidateReason === "incomplete-dispatch"
    ? "ambiguous" : "candidate";
}

export function edgeVisualStatusLabel(status: VisualEdgeStatus): "Confirmed" | "Candidate" | "Ambiguous" {
  switch (status) {
    case "confirmed":
      return "Confirmed";
    case "candidate":
      return "Candidate";
    case "ambiguous":
      return "Ambiguous";
  }
}

export function nodeSubtitle(node: GraphNode): string {
  switch (node.kind) {
    case "route":
      return `${node.mountContext} · ${node.source.path}:${node.source.range.start.line}`;
    case "api-call":
      return `${node.enclosingSymbol} · ${node.source.path}:${node.source.range.start.line}`;
    case "event-hook":
      return `${node.eventName} · ${node.source.path}:${node.source.range.start.line}`;
    case "prisma-model":
      return node.mappedTable
        ? `@@map("${node.mappedTable}") · ${node.source.path}:${node.source.range.start.line}`
        : `${node.source.path}:${node.source.range.start.line}`;
    case "component":
    case "middleware":
    case "handler":
    case "service":
      return `${node.source.path}:${node.source.range.start.line}`;
    case "file":
      return node.source.path;
  }
}

function buildNodeSearchText(node: GraphNode, unresolved: readonly UnresolvedConnection[]): string {
  const parts: string[] = [
    node.kind,
    LAYER_META_BY_KIND[node.kind].label,
    node.label,
    node.source.path,
  ];
  switch (node.kind) {
    case "component":
    case "service":
    case "handler":
    case "middleware":
      parts.push(node.symbol);
      break;
    case "event-hook":
      parts.push(node.eventName, node.registrationKey);
      break;
    case "route":
      parts.push(node.method, node.routePath, node.mountContext, node.registrationKey);
      break;
    case "api-call":
      parts.push(node.enclosingSymbol, node.callKey, node.method ?? "", node.destination ?? "");
      break;
    case "prisma-model":
      parts.push(node.modelName, node.mappedTable ?? "");
      break;
    case "file":
      break;
  }
  for (const item of unresolved) {
    parts.push(item.explanation, item.relationship);
  }
  return parts.join(" ").toLowerCase();
}

function compareNodesDeterministically(a: GraphNode, b: GraphNode): number {
  if (a.source.path !== b.source.path) return a.source.path < b.source.path ? -1 : 1;
  if (a.source.range.start.offset !== b.source.range.start.offset) {
    return a.source.range.start.offset - b.source.range.start.offset;
  }
  if (a.label !== b.label) return a.label < b.label ? -1 : 1;
  return a.id < b.id ? -1 : Number(a.id > b.id);
}

/**
 * Projects an `ExplorerDataset` into deterministic graph positions and visual metadata.
 * Layout is computed once per loaded dataset so filtering, searching, and selection never relayout.
 */
export function projectArchitectureGraph(dataset: ExplorerDataset, layout: "horizontal" | "vertical" | "compact" = "horizontal"): ProjectedGraph {
  const { nodes, edges } = dataset.result;
  const serviceDepth = new Map<string, number>();

  // Compute gentle horizontal tier offset for chained service-to-service calls without cycles.
  const serviceNodes = nodes.filter((node) => node.kind === "service").sort(compareNodesDeterministically);
  for (const svc of serviceNodes) {
    serviceDepth.set(svc.id, 0);
  }
  for (let pass = 0; pass < Math.min(serviceNodes.length, 6); pass++) {
    let changed = false;
    for (const edge of edges) {
      const source = dataset.indexes.nodesById.get(edge.sourceId);
      const target = dataset.indexes.nodesById.get(edge.targetId);
      if (edge.resolution === "resolved" && edge.relationship === "calls" && source?.kind === "service" && target?.kind === "service" && source.id !== target.id) {
        const nextDepth = Math.min((serviceDepth.get(source.id) ?? 0) + 1, 3);
        if (nextDepth > (serviceDepth.get(target.id) ?? 0)) {
          serviceDepth.set(target.id, nextDepth);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  let maxServiceColumn = LAYER_META_BY_KIND.service.baseColumn;
  for (const depth of serviceDepth.values()) {
    maxServiceColumn = Math.max(maxServiceColumn, LAYER_META_BY_KIND.service.baseColumn + depth);
  }

  const columnForNode = (node: GraphNode): number => {
    if (node.kind === "service") {
      return LAYER_META_BY_KIND.service.baseColumn + (serviceDepth.get(node.id) ?? 0);
    }
    if (node.kind === "prisma-model") {
      return maxServiceColumn + 1;
    }
    return LAYER_META_BY_KIND[node.kind].baseColumn;
  };

  const columns = new Map<number, GraphNode[]>();
  const presentSet = new Set<NodeLayerKind>();

  for (const node of [...nodes].sort(compareNodesDeterministically)) {
    presentSet.add(node.kind);
    const col = columnForNode(node);
    const list = columns.get(col);
    if (list) list.push(node);
    else columns.set(col, [node]);
  }

  const vertical = layout === "vertical";
  const sortedColumnKeys = [...columns.keys()].sort((a, b) => a - b);
  const yByNodeId = new Map<string, number>();

  for (const col of sortedColumnKeys) {
    const colNodes = columns.get(col) ?? [];
    // Order nodes in later columns near the average Y of their incoming predecessors.
    colNodes.sort((a, b) => {
      const incomingA = dataset.indexes.incomingEdgesByNodeId.get(a.id) ?? [];
      const incomingB = dataset.indexes.incomingEdgesByNodeId.get(b.id) ?? [];
      const avgY = (incoming: readonly GraphEdge[]): number | undefined => {
        const ys = incoming
          .map((e) => yByNodeId.get(e.sourceId))
          .filter((y): y is number => y !== undefined);
        if (ys.length === 0) return undefined;
        return ys.reduce((sum, y) => sum + y, 0) / ys.length;
      };
      const ya = avgY(incomingA);
      const yb = avgY(incomingB);
      if (ya !== undefined && yb !== undefined && ya !== yb) return ya - yb;
      if (ya !== undefined && yb === undefined) return -1;
      if (ya === undefined && yb !== undefined) return 1;
      return compareNodesDeterministically(a, b);
    });

    let currentY = 40;
    for (const node of colNodes) {
      yByNodeId.set(node.id, currentY);
      const unresolvedCount = dataset.indexes.unresolvedBySourceId.get(node.id)?.length ?? 0;
      currentY += ROW_HEIGHT + (unresolvedCount > 0 ? UNRESOLVED_CALLOUT_EXTRA_HEIGHT : 0);
    }
  }

  const columnIndexMap = new Map<number, number>();
  sortedColumnKeys.forEach((col, idx) => columnIndexMap.set(col, idx));

  // Fold a single request chain into rows so its labels stay readable at fit-to-view zoom.
  const orderedIds = sortedColumnKeys.map(col => columns.get(col)![0]!.id);
  const folded = layout === "compact" && orderedIds.length >= 4 && orderedIds.length === nodes.length &&
    edges.length === nodes.length - 1 && orderedIds.slice(1).every((id, i) => {
      const incoming = dataset.indexes.incomingEdgesByNodeId.get(id);
      return incoming?.length === 1 && incoming[0]?.resolution === "resolved" && incoming[0].sourceId === orderedIds[i];
    });
  const projectedNodes: ProjectedNode[] = [];
  const projectedNodesById = new Map<string, ProjectedNode>();

  let layerTop = 40;
  for (const col of sortedColumnKeys) {
    const denseColIndex = columnIndexMap.get(col) ?? col;
    const column = columns.get(col) ?? [];
    for (const [row, node] of column.entries()) {
      const unresolvedConnections = dataset.indexes.unresolvedBySourceId.get(node.id) ?? [];
      const lane = Math.floor(denseColIndex / 3);
      const slot = denseColIndex % 3;
      const reverse = lane % 2 === 1;
      const projected: ProjectedNode = {
        id: node.id,
        kind: node.kind,
        node,
        ...(folded ? {
          sourceSide: slot === 2 ? "bottom" : reverse ? "left" : "right",
          targetSide: slot === 0 && lane > 0 ? "top" : reverse ? "right" : "left",
        } as const : {}),
        position: folded ? { x: (reverse ? 2 - slot : slot) * 375, y: lane * 184 } : vertical ? { x: 40 + row * COLUMN_WIDTH, y: layerTop } : {
          x: 40 + denseColIndex * COLUMN_WIDTH,
          y: yByNodeId.get(node.id) ?? 40,
        },
        unresolvedConnections,
        searchText: buildNodeSearchText(node, unresolvedConnections),
        subtitle: nodeSubtitle(node),
      };
      projectedNodes.push(projected);
      projectedNodesById.set(projected.id, projected);
    }
    if (vertical) {
      const hasCallout = column.some(node => dataset.indexes.unresolvedBySourceId.has(node.id));
      layerTop += ROW_HEIGHT + (hasCallout ? UNRESOLVED_CALLOUT_EXTRA_HEIGHT : 0);
    }
  }

  const projectedEdges: ProjectedEdge[] = [];
  const projectedEdgesById = new Map<string, ProjectedEdge>();

  for (const edge of edges) {
    const visualStatus = classifyEdgeVisualStatus(edge);
    const projectedEdge: ProjectedEdge = {
      id: edge.id,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      edge,
      visualStatus,
      statusLabel: edgeVisualStatusLabel(visualStatus),
      ...(edge.resolution === "candidate" && edge.candidateReason !== undefined
        ? { candidateReason: edge.candidateReason }
        : {}),
    };
    projectedEdges.push(projectedEdge);
    projectedEdgesById.set(projectedEdge.id, projectedEdge);
  }

  const presentLayers = ARCHITECTURE_LAYERS.map((meta) => meta.kind).filter((kind) => presentSet.has(kind));

  return {
    nodes: projectedNodes,
    edges: projectedEdges,
    nodesById: projectedNodesById,
    edgesById: projectedEdgesById,
    presentLayers,
  };
}

/**
 * Applies layer and search filters without recomputing node layout coordinates.
 */
export function filterProjectedGraph(projected: ProjectedGraph, filters: GraphFilterState): FilteredGraphView {
  const query = filters.searchQuery.trim().toLowerCase();
  const visibleNodes: ProjectedNode[] = [];
  const visibleNodeIds = new Set<string>();

  for (const item of projected.nodes) {
    if (!filters.enabledLayers.has(item.kind)) continue;
    if (query && !item.searchText.includes(query)) continue;
    visibleNodes.push(item);
    visibleNodeIds.add(item.id);
  }

  const visibleEdges: ProjectedEdge[] = [];
  const visibleEdgeIds = new Set<string>();

  for (const edge of projected.edges) {
    if (!visibleNodeIds.has(edge.sourceId) || !visibleNodeIds.has(edge.targetId)) continue;
    if (filters.enabledEdgeStatuses && !filters.enabledEdgeStatuses.has(edge.visualStatus)) continue;
    visibleEdges.push(edge);
    visibleEdgeIds.add(edge.id);
  }

  return {
    visibleNodes,
    visibleEdges,
    visibleNodeIds,
    visibleEdgeIds,
    totalNodeCount: projected.nodes.length,
    totalEdgeCount: projected.edges.length,
    hiddenNodeCount: projected.nodes.length - visibleNodes.length,
    hiddenEdgeCount: projected.edges.length - visibleEdges.length,
  };
}
