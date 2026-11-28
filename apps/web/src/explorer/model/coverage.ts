import type {
  AnalysisIssue,
  AnalysisIssueStatus,
  AnalysisLayer,
  ArchiveMetrics,
} from "@codescope/analysis-engine";
import type { AssociatedGraphItem, ExplorerDataset } from "../data/types";

export interface CoverageTotals {
  readonly snapshotFiles: number;
  readonly parsedCodeFiles: number;
  readonly resolvedEdges: number;
  readonly candidateEdges: number;
  readonly unresolvedConnections: number;
  readonly skippedAnalysisItems: number;
  readonly unsupportedPatterns: number;
  readonly ambiguousCases: number;
  readonly unresolvedIssues: number;
}

export interface CoverageStatusDescriptor {
  readonly status: AnalysisIssueStatus;
  readonly title: string;
  readonly meaning: string;
}

export const COVERAGE_STATUS_DESCRIPTORS: Readonly<Record<AnalysisIssueStatus, CoverageStatusDescriptor>> = {
  unresolved: {
    status: "unresolved",
    title: "No confirmed connection found",
    meaning:
      "Static resolution could not match this element to a confirmed target in the snapshot (e.g., relative URLs, dynamic values, or unmounted routers).",
  },
  skipped: {
    status: "skipped",
    title: "Analysis incomplete / outside scope",
    meaning:
      "The analyzer intentionally excluded this item from normal trace resolution (e.g., error-handling middleware, external packages, or unreachable code).",
  },
  unsupported: {
    status: "unsupported",
    title: "Unsupported source pattern",
    meaning:
      "The source uses a pattern outside static analysis support. An unsupported pattern does not imply the connection does not exist at runtime.",
  },
  ambiguous: {
    status: "ambiguous",
    title: "Ambiguous connection",
    meaning:
      "Multiple candidate targets match or the Express dispatch chain is incomplete, so no single confirmed connection can be asserted.",
  },
};

export const ANALYSIS_LAYERS: readonly AnalysisLayer[] = [
  "index",
  "frontend",
  "express",
  "prisma",
  "connections",
];

export const ANALYSIS_ISSUE_STATUSES: readonly AnalysisIssueStatus[] = [
  "unsupported",
  "skipped",
  "ambiguous",
  "unresolved",
];

export interface IndexedCoverageIssue {
  readonly index: number;
  readonly issue: AnalysisIssue;
  readonly associatedGraphItem?: AssociatedGraphItem;
}

export interface CoverageReport {
  readonly apiCallCount: number;
  readonly callsWithConfirmedRoute: number;
  readonly routeCount: number;
  readonly completeRouteChains: number;
  readonly summaryMismatch: boolean;
  readonly totals: CoverageTotals;
  readonly archiveMetrics?: ArchiveMetrics;
  readonly issueCounts: ExplorerDataset["result"]["coverage"]["issueCounts"];
  readonly issues: readonly IndexedCoverageIssue[];
}

export function buildCoverageReport(dataset: ExplorerDataset): CoverageReport {
  const { coverage } = dataset.result;
  const calls = dataset.result.nodes.filter(node => node.kind === "api-call");
  const callsWithConfirmedRoute = calls.filter(node =>
    dataset.indexes.outgoingEdgesByNodeId.get(node.id)?.some(edge =>
      edge.resolution === "resolved" && edge.relationship === "calls" &&
      dataset.indexes.nodesById.get(edge.targetId)?.kind === "route"),
  ).length;

  let skippedAnalysisItems = 0;
  let unsupportedPatterns = 0;
  let ambiguousCases = 0;
  let unresolvedIssues = 0;

  for (const layer of ANALYSIS_LAYERS) {
    const row = coverage.issueCounts[layer];
    skippedAnalysisItems += row.skipped;
    unsupportedPatterns += row.unsupported;
    ambiguousCases += row.ambiguous;
    unresolvedIssues += row.unresolved;
  }

  const issues: IndexedCoverageIssue[] = coverage.issues.map((issue, index) => {
    const associatedGraphItem = dataset.indexes.graphItemByIssueIndex.get(index);
    return {
      index,
      issue,
      ...(associatedGraphItem === undefined ? {} : { associatedGraphItem }),
    };
  });

  const resolved = dataset.result.edges.filter(edge => edge.resolution === "resolved").length;
  const summaryMismatch = resolved !== coverage.resolvedEdges ||
    dataset.result.edges.length - resolved !== coverage.candidateEdges ||
    dataset.result.unresolved.length !== coverage.unresolvedConnections ||
    coverage.parsedCodeFiles > coverage.snapshotFiles ||
    ANALYSIS_LAYERS.some(layer => ANALYSIS_ISSUE_STATUSES.some(status =>
      coverage.issueCounts[layer][status] !== issues.filter(item => item.issue.layer === layer && item.issue.status === status).length));
  return {
    apiCallCount: calls.length,
    callsWithConfirmedRoute,
    routeCount: dataset.result.nodes.filter(node => node.kind === "route").length,
    completeRouteChains: dataset.result.expressRoutes.filter(route => route.complete).length,
    summaryMismatch,
    totals: {
      snapshotFiles: coverage.snapshotFiles,
      parsedCodeFiles: coverage.parsedCodeFiles,
      resolvedEdges: coverage.resolvedEdges,
      candidateEdges: coverage.candidateEdges,
      unresolvedConnections: coverage.unresolvedConnections,
      skippedAnalysisItems,
      unsupportedPatterns,
      ambiguousCases,
      unresolvedIssues,
    },
    ...(dataset.archiveMetrics === undefined ? {} : { archiveMetrics: dataset.archiveMetrics }),
    issueCounts: coverage.issueCounts,
    issues,
  };
}
