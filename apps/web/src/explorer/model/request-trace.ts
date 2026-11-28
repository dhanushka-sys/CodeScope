import type {
  ExpressRouteChain,
  GraphEdge,
  GraphNode,
  SourceReference,
  UnresolvedConnection,
} from "@codescope/analysis-engine";
import type { ExplorerDataset, VisualEdgeStatus } from "../data/types";
import { classifyEdgeVisualStatus } from "./graph-projection";

export type TraceStopReason =
  | {
      readonly kind: "unresolved";
      readonly connection: UnresolvedConnection;
    }
  | {
      readonly kind: "non-confirmed-edge";
      readonly edge: GraphEdge;
      readonly visualStatus: Exclude<VisualEdgeStatus, "confirmed">;
      readonly targetNode: GraphNode;
    };

export interface InlineExpressStepNotice {
  readonly kind: "middleware" | "handler";
  readonly label: string;
  readonly evidence: readonly SourceReference[];
}

export interface TraceHiddenItem {
  readonly kind: "node" | "edge";
  readonly id: string;
  readonly label: string;
}

export interface TraceStepNode {
  readonly key: string;
  readonly node: GraphNode;
  readonly incomingEdge?: GraphEdge;
  readonly hiddenNodeByFilter: boolean;
  readonly hiddenIncomingEdgeByFilter: boolean;
  readonly cycleDetected: boolean;
  readonly incompleteMiddlewareChain?: {
    readonly routeId: string;
    readonly explanation: string;
    readonly evidence: readonly SourceReference[];
  };
  readonly inlineExpressSteps: readonly InlineExpressStepNotice[];
  readonly stoppedBoundaries: readonly TraceStopReason[];
  readonly branches: readonly TraceStepNode[];
}

export interface ConfirmedRequestTrace {
  readonly entryNode: GraphNode;
  readonly truncated: boolean;
  readonly root: TraceStepNode;
  readonly visitedNodeIds: ReadonlySet<string>;
  readonly visitedEdgeIds: ReadonlySet<string>;
  readonly reachedPrismaModels: readonly GraphNode[];
  readonly hasConfirmedRoute: boolean;
  readonly hasIncompleteMiddlewareChain: boolean;
  readonly hasCycles: boolean;
  readonly hasBranches: boolean;
  readonly stoppedBoundaryCount: number;
  readonly hiddenByFilterItems: readonly TraceHiddenItem[];
}

export interface VisibilityFilter {
  readonly visibleNodeIds: ReadonlySet<string>;
  readonly visibleEdgeIds: ReadonlySet<string>;
}

const TRACEABLE_RELATIONSHIPS = new Set<GraphEdge["relationship"]>([
  "calls",
  "handles",
  "uses-middleware",
  "queries",
  "renders",
]);

function describeHiddenLabel(node: GraphNode): string {
  return `${node.label} (${node.kind})`;
}

/**
 * Traces confirmed directed paths starting at an API call or an Express route.
 *
 * Guarantees:
 * - Follows ONLY confirmed (`resolution === "resolved"`) directed edges.
 * - Never follows `candidate` or `ambiguous` edges, recording them as explicit stop boundaries.
 * - Stops at `unresolved` connections without inventing downstream nodes.
 * - Preserves explicit branches when multiple confirmed edges exist.
 * - Detects cycles along the active traversal path to avoid infinite recursion.
 * - Surfaces incomplete Express middleware chains and items hidden by active graph filters.
 */
export function traceRequestFromEntry(
  dataset: ExplorerDataset,
  entryNodeId: string,
  visibility?: VisibilityFilter,
): ConfirmedRequestTrace | null {
  const rootNode = dataset.indexes.nodesById.get(entryNodeId);
  if (!rootNode || (rootNode.kind !== "api-call" && rootNode.kind !== "route")) {
    return null;
  }

  const visitedNodeIds = new Set<string>();
  const visitedEdgeIds = new Set<string>();
  const reachedModelsMap = new Map<string, GraphNode>();
  const hiddenItemsMap = new Map<string, TraceHiddenItem>();

  let hasConfirmedRoute = false;
  let hasIncompleteMiddlewareChain = false;
  let hasCycles = false;
  let hasBranches = false;
  let stoppedBoundaryCount = 0;
  let renderedSteps = 0;
  let truncated = false;

  const isNodeVisible = (nodeId: string) => (visibility ? visibility.visibleNodeIds.has(nodeId) : true);
  const isEdgeVisible = (edgeId: string) => (visibility ? visibility.visibleEdgeIds.has(edgeId) : true);

  function recordHiddenNode(node: GraphNode): boolean {
    const hidden = !isNodeVisible(node.id);
    if (hidden) {
      hiddenItemsMap.set(`node:${node.id}`, {
        kind: "node",
        id: node.id,
        label: describeHiddenLabel(node),
      });
    }
    return hidden;
  }

  function recordHiddenEdge(edge: GraphEdge): boolean {
    const hidden = !isEdgeVisible(edge.id);
    if (hidden) {
      const sourceLabel = dataset.indexes.nodesById.get(edge.sourceId)?.label ?? edge.sourceId;
      const targetLabel = dataset.indexes.nodesById.get(edge.targetId)?.label ?? edge.targetId;
      hiddenItemsMap.set(`edge:${edge.id}`, {
        kind: "edge",
        id: edge.id,
        label: `${sourceLabel} → ${targetLabel} (${edge.relationship})`,
      });
    }
    return hidden;
  }

  function orderedRouteEdges(
    confirmedOutgoing: readonly GraphEdge[],
    chain: ExpressRouteChain | undefined,
  ): {
    readonly edges: readonly GraphEdge[];
    readonly inlineSteps: readonly InlineExpressStepNotice[];
  } {
    if (!chain) {
      return { edges: confirmedOutgoing, inlineSteps: [] };
    }

    const ordered: GraphEdge[] = [];
    const usedEdgeIds = new Set<string>();
    const inlineSteps: InlineExpressStepNotice[] = [];

    for (const step of chain.steps) {
      if (!step.nodeId) {
        inlineSteps.push({
          kind: step.kind,
          label: step.label,
          evidence: step.evidence,
        });
        continue;
      }
      const expectedRelationship = step.kind === "handler" ? "handles" : "uses-middleware";
      const match = confirmedOutgoing.find(
        (edge) =>
          !usedEdgeIds.has(edge.id) &&
          edge.targetId === step.nodeId &&
          edge.relationship === expectedRelationship,
      ) ?? confirmedOutgoing.find((edge) => !usedEdgeIds.has(edge.id) && edge.targetId === step.nodeId);

      if (match) {
        usedEdgeIds.add(match.id);
        ordered.push(match);
      }
    }

    for (const edge of confirmedOutgoing) {
      if (!usedEdgeIds.has(edge.id)) {
        ordered.push(edge);
      }
    }

    return { edges: ordered, inlineSteps };
  }

  function visit(
    node: GraphNode,
    incomingEdge: GraphEdge | undefined,
    ancestors: ReadonlySet<string>,
    pathKey: string,
  ): TraceStepNode {
    renderedSteps++;
    const hiddenNodeByFilter = recordHiddenNode(node);
    const hiddenIncomingEdgeByFilter = incomingEdge ? recordHiddenEdge(incomingEdge) : false;

    if (ancestors.has(node.id)) {
      hasCycles = true;
      if (incomingEdge) visitedEdgeIds.add(incomingEdge.id);
      return {
        key: `${pathKey}->cycle:${node.id}`,
        node,
        ...(incomingEdge ? { incomingEdge } : {}),
        hiddenNodeByFilter,
        hiddenIncomingEdgeByFilter,
        cycleDetected: true,
        inlineExpressSteps: [],
        stoppedBoundaries: [],
        branches: [],
      };
    }

    visitedNodeIds.add(node.id);
    if (incomingEdge) visitedEdgeIds.add(incomingEdge.id);
    if (node.kind === "route") hasConfirmedRoute = true;
    if (node.kind === "prisma-model") reachedModelsMap.set(node.id, node);

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(node.id);

    const stoppedBoundaries: TraceStopReason[] = [];
    const unresolvedList = dataset.indexes.unresolvedBySourceId.get(node.id) ?? [];
    for (const connection of unresolvedList) {
      stoppedBoundaries.push({ kind: "unresolved", connection });
      stoppedBoundaryCount += 1;
    }

    // Request trace terminates at the reached Prisma model operation.
    if (node.kind === "prisma-model") {
      return {
        key: pathKey,
        node,
        ...(incomingEdge ? { incomingEdge } : {}),
        hiddenNodeByFilter,
        hiddenIncomingEdgeByFilter,
        cycleDetected: false,
        inlineExpressSteps: [],
        stoppedBoundaries,
        branches: [],
      };
    }

    const outgoing = (dataset.indexes.outgoingEdgesByNodeId.get(node.id) ?? []).filter((edge) =>
      TRACEABLE_RELATIONSHIPS.has(edge.relationship),
    );

    const confirmedOutgoing: GraphEdge[] = [];
    for (const edge of outgoing) {
      const visualStatus = classifyEdgeVisualStatus(edge);
      if (visualStatus === "confirmed") {
        confirmedOutgoing.push(edge);
      } else {
        const targetNode = dataset.indexes.nodesById.get(edge.targetId);
        if (targetNode) {
          stoppedBoundaries.push({
            kind: "non-confirmed-edge",
            edge,
            visualStatus,
            targetNode,
          });
          stoppedBoundaryCount += 1;
        }
      }
    }

    let edgesToTraverse: readonly GraphEdge[] = confirmedOutgoing;
    let inlineExpressSteps: readonly InlineExpressStepNotice[] = [];
    let incompleteMiddlewareChain: TraceStepNode["incompleteMiddlewareChain"];

    if (node.kind === "route") {
      const chain = dataset.indexes.expressRoutesById.get(node.id);
      const ordered = orderedRouteEdges(confirmedOutgoing, chain);
      edgesToTraverse = ordered.edges;
      inlineExpressSteps = ordered.inlineSteps;

      if (chain && !chain.complete) {
        hasIncompleteMiddlewareChain = true;
        incompleteMiddlewareChain = {
          routeId: chain.routeId,
          explanation:
            "The Express dispatch chain for this route is incomplete (for example due to dynamic registrations, overlapping routes, conditional mounts, or unresolved middleware callbacks).",
          evidence: chain.steps.flatMap((step) => step.evidence),
        };
      }
    }

    if (edgesToTraverse.length > 1) {
      hasBranches = true;
    }

    const branches: TraceStepNode[] = [];
    for (const edge of edgesToTraverse) {
      if (renderedSteps >= 300 || nextAncestors.size >= 48) {
        truncated = true;
        break;
      }
      const targetNode = dataset.indexes.nodesById.get(edge.targetId);
      if (!targetNode) continue;
      branches.push(visit(targetNode, edge, nextAncestors, String(renderedSteps)));
    }

    return {
      key: pathKey,
      node,
      ...(incomingEdge ? { incomingEdge } : {}),
      hiddenNodeByFilter,
      hiddenIncomingEdgeByFilter,
      cycleDetected: false,
      ...(incompleteMiddlewareChain ? { incompleteMiddlewareChain } : {}),
      inlineExpressSteps,
      stoppedBoundaries,
      branches,
    };
  }

  const root = visit(rootNode, undefined, new Set(), rootNode.id);

  return {
    entryNode: rootNode,
    truncated,
    root,
    visitedNodeIds,
    visitedEdgeIds,
    reachedPrismaModels: [...reachedModelsMap.values()],
    hasConfirmedRoute,
    hasIncompleteMiddlewareChain,
    hasCycles,
    hasBranches,
    stoppedBoundaryCount,
    hiddenByFilterItems: [...hiddenItemsMap.values()],
  };
}

/** Original API-call-only entry point. */
export function traceConfirmedRequest(dataset: ExplorerDataset, apiCallNodeId: string, visibility?: VisibilityFilter) {
  if (dataset.indexes.nodesById.get(apiCallNodeId)?.kind !== "api-call") return null;
  const trace = traceRequestFromEntry(dataset, apiCallNodeId, visibility);
  return trace && { ...trace, apiCallNode: trace.entryNode };
}
