import type {
  AnalysisIssue,
  AnalysisResult,
  ArchiveMetrics,
  ExpressRouteChain,
  GraphEdge,
  GraphNode,
  RepositoryProjectProfile,
  RepositoryRevision,
  UnresolvedConnection,
} from "@codescope/analysis-engine";

export type ExplorerDataSourceKind = "local-file" | "inline-payload" | "remote-api";
export type AnalysisPayloadFormat = "cli-envelope" | "standalone-analysis";
export type VisualEdgeStatus = "confirmed" | "candidate" | "ambiguous";

export interface CliFileInventoryEntry {
  readonly id: string;
  readonly contentId: string;
  readonly path: string;
}

export interface CliRepositoryMetadata extends RepositoryRevision {
  readonly url?: string;
  readonly defaultBranch?: string;
  readonly description?: string;
}

export interface CliAnalysisEnvelope {
  readonly repository: CliRepositoryMetadata;
  readonly archive?: ArchiveMetrics;
  readonly files?: readonly CliFileInventoryEntry[];
  readonly projectProfile?: RepositoryProjectProfile;
  readonly analysis: AnalysisResult;
}

export interface AnalysisDataSource {
  readonly kind: ExplorerDataSourceKind;
  readonly label: string;
  load(): Promise<unknown>;
}

export type AssociatedGraphItem =
  | { readonly kind: "node"; readonly id: string; readonly label: string }
  | { readonly kind: "edge"; readonly id: string; readonly label: string };

export interface ExplorerIndexes {
  readonly nodesById: ReadonlyMap<string, GraphNode>;
  readonly edgesById: ReadonlyMap<string, GraphEdge>;
  readonly outgoingEdgesByNodeId: ReadonlyMap<string, readonly GraphEdge[]>;
  readonly incomingEdgesByNodeId: ReadonlyMap<string, readonly GraphEdge[]>;
  readonly unresolvedBySourceId: ReadonlyMap<string, readonly UnresolvedConnection[]>;
  readonly expressRoutesById: ReadonlyMap<string, ExpressRouteChain>;
  readonly expressRoutesByStepNodeId: ReadonlyMap<string, readonly ExpressRouteChain[]>;
  readonly graphItemByIssueIndex: ReadonlyMap<number, AssociatedGraphItem>;
  readonly issuesByGraphItemId: ReadonlyMap<string, readonly AnalysisIssue[]>;
}

export interface ExplorerDataset {
  readonly sourceKind: ExplorerDataSourceKind;
  readonly sourceFormat: AnalysisPayloadFormat;
  readonly sourceLabel: string;
  readonly repository: CliRepositoryMetadata;
  readonly archiveMetrics?: ArchiveMetrics;
  readonly files?: readonly CliFileInventoryEntry[];
  readonly projectProfile?: RepositoryProjectProfile;
  readonly result: AnalysisResult;
  readonly indexes: ExplorerIndexes;
}
