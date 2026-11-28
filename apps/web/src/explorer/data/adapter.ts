import type {
  AnalysisIssue,
  ExpressRouteChain,
  GraphEdge,
  GraphNode,
  SourceReference,
  UnresolvedConnection,
} from "@codescope/analysis-engine";
import type {
  AnalysisDataSource,
  AssociatedGraphItem,
  ExplorerDataset,
  ExplorerDataSourceKind,
  ExplorerIndexes,
} from "./types";
import { validateAndNormalizeAnalysis, type ValidatedAnalysisPayload } from "./validate";

function exactRefKey(ref: SourceReference): string {
  return JSON.stringify([ref.fileId, ref.path, ref.range.start.offset, ref.range.end.offset]);
}

function appendToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

export function buildExplorerIndexes(dataset: ValidatedAnalysisPayload["analysis"]): ExplorerIndexes {
  const nodesById = new Map<string, GraphNode>();
  const edgesById = new Map<string, GraphEdge>();
  const outgoingEdgesByNodeId = new Map<string, GraphEdge[]>();
  const incomingEdgesByNodeId = new Map<string, GraphEdge[]>();
  const unresolvedBySourceId = new Map<string, UnresolvedConnection[]>();
  const expressRoutesById = new Map<string, ExpressRouteChain>();
  const expressRoutesByStepNodeId = new Map<string, ExpressRouteChain[]>();

  const nodesByExactRef = new Map<string, GraphNode>();
  const nodesByFileId = new Map<string, GraphNode[]>();
  const edgesByExactRef = new Map<string, GraphEdge>();

  for (const node of dataset.nodes) {
    nodesById.set(node.id, node);
    outgoingEdgesByNodeId.set(node.id, []);
    incomingEdgesByNodeId.set(node.id, []);
    if (!nodesByExactRef.has(exactRefKey(node.source))) {
      nodesByExactRef.set(exactRefKey(node.source), node);
    }
    appendToMapArray(nodesByFileId, node.source.fileId, node);
  }

  for (const edge of dataset.edges) {
    edgesById.set(edge.id, edge);
    appendToMapArray(outgoingEdgesByNodeId, edge.sourceId, edge);
    appendToMapArray(incomingEdgesByNodeId, edge.targetId, edge);
    for (const ref of edge.evidence) {
      if (!edgesByExactRef.has(exactRefKey(ref))) {
        edgesByExactRef.set(exactRefKey(ref), edge);
      }
    }
  }

  for (const item of dataset.unresolved) {
    appendToMapArray(unresolvedBySourceId, item.sourceId, item);
  }

  for (const chain of dataset.expressRoutes) {
    expressRoutesById.set(chain.routeId, chain);
    const seenStepNodes = new Set<string>();
    for (const step of chain.steps) {
      if (step.nodeId && !seenStepNodes.has(step.nodeId)) {
        seenStepNodes.add(step.nodeId);
        appendToMapArray(expressRoutesByStepNodeId, step.nodeId, chain);
      }
    }
  }

  const graphItemByIssueIndex = new Map<number, AssociatedGraphItem>();
  const issuesByGraphItemId = new Map<string, AnalysisIssue[]>();

  dataset.coverage.issues.forEach((issue, index) => {
    let associated: AssociatedGraphItem | undefined;

    for (const ref of issue.evidence) {
      const node = nodesByExactRef.get(exactRefKey(ref));
      if (node) {
        associated = { kind: "node", id: node.id, label: node.label };
        break;
      }
    }

    if (!associated) {
      for (const ref of issue.evidence) {
        const edge = edgesByExactRef.get(exactRefKey(ref));
        if (edge) {
          const sourceLabel = nodesById.get(edge.sourceId)?.label ?? edge.sourceId;
          const targetLabel = nodesById.get(edge.targetId)?.label ?? edge.targetId;
          associated = { kind: "edge", id: edge.id, label: `${sourceLabel} → ${targetLabel}` };
          break;
        }
      }
    }

    if (!associated) {
      for (const ref of issue.evidence) {
        const candidates = nodesByFileId.get(ref.fileId);
        if (!candidates) continue;
        const enclosing = candidates.find(
          (node) =>
            node.source.path === ref.path &&
            ref.range.start.offset >= node.source.range.start.offset &&
            ref.range.end.offset <= node.source.range.end.offset,
        );
        if (enclosing) {
          associated = { kind: "node", id: enclosing.id, label: enclosing.label };
          break;
        }
      }
    }

    if (associated) {
      graphItemByIssueIndex.set(index, associated);
      appendToMapArray(issuesByGraphItemId, associated.id, issue);
    }
  });

  return {
    nodesById,
    edgesById,
    outgoingEdgesByNodeId,
    incomingEdgesByNodeId,
    unresolvedBySourceId,
    expressRoutesById,
    expressRoutesByStepNodeId,
    graphItemByIssueIndex,
    issuesByGraphItemId,
  };
}

export function createExplorerDataset(
  validated: ValidatedAnalysisPayload,
  sourceKind: ExplorerDataSourceKind,
  sourceLabel: string,
): ExplorerDataset {
  return {
    sourceKind,
    sourceFormat: validated.format,
    sourceLabel,
    repository: validated.repository,
    ...(validated.archiveMetrics === undefined ? {} : { archiveMetrics: validated.archiveMetrics }),
    ...(validated.files === undefined ? {} : { files: validated.files }),
    ...(validated.projectProfile === undefined ? {} : { projectProfile: validated.projectProfile }),
    result: validated.analysis,
    indexes: buildExplorerIndexes(validated.analysis),
  };
}

export function adaptAnalysisPayload(
  payload: unknown,
  sourceKind: ExplorerDataSourceKind,
  sourceLabel: string,
): ExplorerDataset {
  const validated = validateAndNormalizeAnalysis(payload);
  return createExplorerDataset(validated, sourceKind, sourceLabel);
}

/**
 * Source-agnostic async adapter entrypoint. Local JSON files and future AWS API
 * responses both pass through the same validation and indexing pipeline.
 */
export async function loadExplorerDataset(source: AnalysisDataSource): Promise<ExplorerDataset> {
  const rawPayload = await source.load();
  return adaptAnalysisPayload(rawPayload, source.kind, source.label);
}
