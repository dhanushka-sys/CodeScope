import type { AnalysisIssue, GraphEdge, GraphNode, UnresolvedConnection } from "@codescope/analysis-engine";
import type { AssociatedGraphItem, ExplorerDataset, VisualEdgeStatus } from "../data/types";
import { classifyEdgeVisualStatus } from "./graph-projection";

export type ArchitectureGroupId = "frontend" | "api" | "services" | "data" | "modules";

export interface ArchitectureGroupDefinition {
  readonly id: ArchitectureGroupId;
  readonly label: string;
  readonly description: string;
  readonly kinds: readonly GraphNode["kind"][];
}

export const ARCHITECTURE_GROUP_DEFINITIONS: readonly ArchitectureGroupDefinition[] = [
  {
    id: "frontend",
    label: "Frontend & UI",
    description: "Components and API calls discovered in the client",
    kinds: ["component", "api-call"],
  },
  {
    id: "api",
    label: "API layer",
    description: "Server routes and their mounted endpoints",
    kinds: ["route"],
  },
  {
    id: "services",
    label: "Backend & event logic",
    description: "Middleware, request handlers, lifecycle event hooks, and services",
    kinds: ["middleware", "handler", "service", "event-hook"],
  },
  {
    id: "data",
    label: "Data layer",
    description: "Prisma models found in the repository",
    kinds: ["prisma-model"],
  },
  {
    id: "modules",
    label: "Project modules",
    description: "Files and static module dependencies",
    kinds: ["file"],
  },
];

export interface ArchitectureIssue {
  readonly index: number;
  readonly issue: AnalysisIssue;
  readonly associatedGraphItem?: AssociatedGraphItem;
}

export interface ArchitectureConnection {
  readonly id: string;
  readonly sourceGroupId: ArchitectureGroupId;
  readonly targetGroupId: ArchitectureGroupId;
  readonly edges: readonly GraphEdge[];
  readonly statusCounts: Readonly<Record<VisualEdgeStatus, number>>;
}

export interface ArchitectureGroup {
  readonly definition: ArchitectureGroupDefinition;
  readonly nodes: readonly GraphNode[];
  readonly unresolved: readonly UnresolvedConnection[];
  readonly issues: readonly ArchitectureIssue[];
  readonly internalConnectionCount: number;
}

export interface ArchitectureSummary {
  readonly groups: readonly ArchitectureGroup[];
  readonly connections: readonly ArchitectureConnection[];
  readonly unassociatedIssueCount: number;
}

function groupForKind(kind: GraphNode["kind"]): ArchitectureGroupId {
  const definition = ARCHITECTURE_GROUP_DEFINITIONS.find((group) => group.kinds.includes(kind));
  if (!definition) {
    throw new Error(`No architecture group is defined for node kind "${kind}".`);
  }
  return definition.id;
}

function groupForItem(
  item: AssociatedGraphItem,
  dataset: ExplorerDataset,
): readonly ArchitectureGroupId[] {
  if (item.kind === "node") {
    const node = dataset.indexes.nodesById.get(item.id);
    return node ? [groupForKind(node.kind)] : [];
  }

  const edge = dataset.indexes.edgesById.get(item.id);
  if (!edge) return [];
  const source = dataset.indexes.nodesById.get(edge.sourceId);
  const target = dataset.indexes.nodesById.get(edge.targetId);
  return [...new Set([source, target].filter((node): node is GraphNode => node !== undefined).map(
    (node) => groupForKind(node.kind),
  ))];
}

export function buildArchitectureSummary(dataset: ExplorerDataset): ArchitectureSummary {
  const nodesByGroup = new Map<ArchitectureGroupId, GraphNode[]>();
  const unresolvedByGroup = new Map<ArchitectureGroupId, UnresolvedConnection[]>();
  const issuesByGroup = new Map<ArchitectureGroupId, ArchitectureIssue[]>();
  const internalCounts = new Map<ArchitectureGroupId, number>();
  const groupByNodeId = new Map<string, ArchitectureGroupId>();

  for (const definition of ARCHITECTURE_GROUP_DEFINITIONS) {
    nodesByGroup.set(definition.id, []);
    unresolvedByGroup.set(definition.id, []);
    issuesByGroup.set(definition.id, []);
    internalCounts.set(definition.id, 0);
  }

  for (const node of dataset.result.nodes) {
    const groupId = groupForKind(node.kind);
    nodesByGroup.get(groupId)!.push(node);
    groupByNodeId.set(node.id, groupId);
  }

  for (const unresolved of dataset.result.unresolved) {
    const groupId = groupByNodeId.get(unresolved.sourceId);
    if (groupId) unresolvedByGroup.get(groupId)!.push(unresolved);
  }

  let unassociatedIssueCount = 0;
  dataset.result.coverage.issues.forEach((issue, index) => {
    const associatedGraphItem = dataset.indexes.graphItemByIssueIndex.get(index);
    if (!associatedGraphItem) {
      unassociatedIssueCount += 1;
      return;
    }

    const groupIds = groupForItem(associatedGraphItem, dataset);
    if (groupIds.length === 0) {
      unassociatedIssueCount += 1;
      return;
    }
    for (const groupId of groupIds) {
      issuesByGroup.get(groupId)!.push({ index, issue, associatedGraphItem });
    }
  });

  const connectionsById = new Map<string, GraphEdge[]>();
  for (const edge of dataset.result.edges) {
    const sourceGroupId = groupByNodeId.get(edge.sourceId);
    const targetGroupId = groupByNodeId.get(edge.targetId);
    if (!sourceGroupId || !targetGroupId) continue;

    if (sourceGroupId === targetGroupId) {
      internalCounts.set(sourceGroupId, internalCounts.get(sourceGroupId)! + 1);
      continue;
    }

    const id = `${sourceGroupId}->${targetGroupId}`;
    const groupEdges = connectionsById.get(id);
    if (groupEdges) groupEdges.push(edge);
    else connectionsById.set(id, [edge]);
  }

  const groups = ARCHITECTURE_GROUP_DEFINITIONS
    .filter((definition) => definition.id !== "modules" || (nodesByGroup.get(definition.id)?.length ?? 0) > 0)
    .map((definition): ArchitectureGroup => ({
      definition,
      nodes: nodesByGroup.get(definition.id) ?? [],
      unresolved: unresolvedByGroup.get(definition.id) ?? [],
      issues: issuesByGroup.get(definition.id) ?? [],
      internalConnectionCount: internalCounts.get(definition.id) ?? 0,
    }));

  const connections = [...connectionsById.entries()].map(([id, edges]): ArchitectureConnection => {
    const [sourceGroupId, targetGroupId] = id.split("->") as [ArchitectureGroupId, ArchitectureGroupId];
    const statusCounts: Record<VisualEdgeStatus, number> = {
      confirmed: 0,
      candidate: 0,
      ambiguous: 0,
    };
    for (const edge of edges) {
      statusCounts[classifyEdgeVisualStatus(edge)] += 1;
    }
    return { id, sourceGroupId, targetGroupId, edges, statusCounts };
  });

  return { groups, connections, unassociatedIssueCount };
}
