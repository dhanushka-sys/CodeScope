import type { RepositorySnapshot } from "../evidence.js";
import { resolveExpress } from "./express-resolution.js";
import { extractExpress } from "./express.js";
import { extractFrontend } from "./frontend.js";
import { inspectUnsupportedFrameworks } from "./framework-diagnostics.js";
import { indexFunctions } from "./functions.js";
import { extractOpenClawEventHooks } from "./openclaw.js";
import { extractPrisma, resolvePrisma } from "./prisma.js";
import { resolveConnections } from "./resolution.js";
import { createSyntaxIndex } from "./syntax.js";
import type { AnalysisIssueStatus, AnalysisLayer, AnalysisResult } from "./types.js";

/** Analyze a previously imported commit using only the supplied repository snapshot. */
export function analyzeRepository(snapshot: RepositorySnapshot, options: { includeImports?: boolean } = {}): AnalysisResult {
  const index = createSyntaxIndex(snapshot);
  const functions = indexFunctions(index);
  const frontend = extractFrontend(snapshot, index);
  const openClaw = extractOpenClawEventHooks(snapshot, index);
  const openClawHooks = openClaw.hooks;
  const frameworks = inspectUnsupportedFrameworks(snapshot, index, openClawHooks.length);
  const expressFacts = extractExpress(index);
  const prismaFacts = extractPrisma(snapshot, index);
  const express = resolveExpress(expressFacts);
  const prisma = resolvePrisma(prismaFacts);
  const connections = resolveConnections(index, functions, frontend, express, prisma, openClawHooks, options.includeImports === true);
  const issues = [...index.issues, ...openClaw.issues, ...frameworks.issues, ...frontend.issues,
    ...express.issues, ...prisma.issues, ...connections.issues];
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
      databaseOperations: prisma.operations.length,
      entryPoints: {
        frontend: frontend.entryPoints,
        backend: [...expressFacts.instances.filter(({ kind }) => kind === "app").map(({ source }) => source),
          ...frameworks.entries, ...openClawHooks.map(({ source }) => source)],
      },
      issueCounts,
      issues,
    },
  };
}
