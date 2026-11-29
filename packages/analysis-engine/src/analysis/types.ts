import type { GraphEdge, GraphNode, RepositoryRevision, SourceReference, UnresolvedConnection } from "../evidence.js";

export type AnalysisLayer = "index" | "frontend" | "express" | "prisma" | "connections";
export type AnalysisIssueStatus = "unsupported" | "skipped" | "ambiguous" | "unresolved";

export interface AnalysisIssue {
  readonly layer: AnalysisLayer;
  readonly status: AnalysisIssueStatus;
  readonly reason: string;
  readonly evidence: readonly SourceReference[];
}

export interface ExpressRouteChain {
  readonly routeId: string;
  readonly complete: boolean;
  /** Ordered registrations applicable on the normal path to this route, in the supported static model. */
  readonly steps: readonly {
    readonly kind: "middleware" | "handler";
    readonly label: string;
    readonly nodeId?: string;
    readonly resolution?: "resolved" | "unresolved";
    readonly evidence: readonly SourceReference[];
  }[];
}

export interface AnalysisResult {
  readonly repository: RepositoryRevision;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly unresolved: readonly UnresolvedConnection[];
  readonly expressRoutes: readonly ExpressRouteChain[];
  readonly coverage: {
    readonly snapshotFiles: number;
    readonly parsedCodeFiles: number;
    readonly resolvedEdges: number;
    readonly candidateEdges: number;
    readonly unresolvedConnections: number;
    readonly databaseOperations?: number;
    readonly entryPoints?: {
      readonly frontend: readonly SourceReference[];
      readonly backend: readonly SourceReference[];
    };
    readonly issueCounts: Readonly<Record<AnalysisLayer, Readonly<Record<AnalysisIssueStatus, number>>>>;
    readonly issues: readonly AnalysisIssue[];
  };
}
