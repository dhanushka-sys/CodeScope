import type { RepositorySnapshot } from "../evidence.js";
import { resolveExpress } from "./express-resolution.js";
import { extractExpress } from "./express.js";
import { extractFrontend } from "./frontend.js";
import { indexFunctions } from "./functions.js";
import { extractPrisma, resolvePrisma } from "./prisma.js";
import { resolveConnections } from "./resolution.js";
import { createSyntaxIndex } from "./syntax.js";
import type { AnalysisIssueStatus, AnalysisLayer, AnalysisResult } from "./types.js";

/** Analyze a previously imported commit using only the supplied repository snapshot. */
export function analyzeRepository(snapshot: RepositorySnapshot, options: { includeImports?: boolean } = {}): AnalysisResult {
  const index = createSyntaxIndex(snapshot);
  const functions = indexFunctions(index);
  const frontend = extractFrontend(snapshot, index);
  const expressFacts = extractExpress(index);
  const prismaFacts = extractPrisma(snapshot, index);
  const express = resolveExpress(expressFacts);
  const prisma = resolvePrisma(prismaFacts);
  const connections = resolveConnections(index, functions, frontend, express, prisma, options.includeImports === true);
  const issues = [...index.issues, ...frontend.issues, ...express.issues, ...prisma.issues, ...connections.issues];
  const counts = (): Record<AnalysisIssueStatus, number> => ({ unsupported: 0, skipped: 0, ambiguous: 0, unresolved: 0 });
  const issueCounts: Record<AnalysisLayer, Record<AnalysisIssueStatus, number>> = {
    index: counts(), frontend: counts(), express: counts(), prisma: counts(), connections: counts(),
  };
  for (const issue of issues) issueCounts[issue.layer][issue.status]++;

  return {
    repository: snapshot.repository,
    nodes: connections.nodes,
    edges: connections.edges,
    unresolved: connections.unresolved,
    expressRoutes: connections.expressRoutes,
    coverage: {
      snapshotFiles: snapshot.files.length,
      parsedCodeFiles: index.sources.length,
      resolvedEdges: connections.edges.filter(({ resolution }) => resolution === "resolved").length,
      candidateEdges: connections.edges.filter(({ resolution }) => resolution === "candidate").length,
      unresolvedConnections: connections.unresolved.length,
      issueCounts,
      issues,
    },
  };
}
