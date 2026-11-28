import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload } from "../../src/explorer/data/adapter";
import { buildCoverageReport, COVERAGE_STATUS_DESCRIPTORS } from "../../src/explorer/model/coverage";
import { emptyIssueCounts, loadControlledFixtureEnvelope, makeNode, makeRef, SAMPLE_REPOSITORY } from "./helpers";

test("preserves engine-reported coverage counts and keeps archive skipped files separate from analysis skipped issues", () => {
  const node = makeNode("node:page", "component", "ProductsPage", "app/page.tsx", 1);
  const baseCounts = emptyIssueCounts();
  const issueCounts = {
    ...baseCounts,
    frontend: { ...baseCounts.frontend, skipped: 2 },
    express: { ...baseCounts.express, unsupported: 3 },
    connections: { ...baseCounts.connections, ambiguous: 1, unresolved: 1 },
  };

  const dataset = adaptAnalysisPayload(
    {
      repository: { ...SAMPLE_REPOSITORY, url: "https://github.com/codescope-fixtures/products", defaultBranch: "main" },
      archive: {
        compressedBytes: 1024,
        expandedBytes: 4096,
        entryCount: 15,
        retainedFileCount: 5,
        skippedFileCount: 9,
      },
      analysis: {
        repository: SAMPLE_REPOSITORY,
        nodes: [node],
        edges: [],
        unresolved: [],
        expressRoutes: [],
        coverage: {
          snapshotFiles: 5,
          parsedCodeFiles: 4,
          resolvedEdges: 0,
          candidateEdges: 1,
          unresolvedConnections: 1,
          issueCounts,
          issues: [
            {
              layer: "frontend",
              status: "skipped",
              reason: "Module-level fetch skipped.",
              evidence: [node.source],
            },
            {
              layer: "express",
              status: "unsupported",
              reason: "Dynamic route registration.",
              evidence: [makeRef("server/app.ts", 4, 1, 4, 20)],
            },
          ],
        },
      },
    },
    "local-file",
    "cli-envelope.json",
  );

  const report = buildCoverageReport(dataset);
  assert.equal(report.totals.snapshotFiles, 5);
  assert.equal(report.summaryMismatch, true);
  assert.equal(report.apiCallCount, 0);
  assert.equal(report.totals.parsedCodeFiles, 4);
  assert.equal(report.totals.resolvedEdges, 0);
  assert.equal(report.totals.candidateEdges, 1);
  assert.equal(report.totals.unresolvedConnections, 1);
  assert.equal(report.totals.skippedAnalysisItems, 2);
  assert.equal(report.totals.unsupportedPatterns, 3);
  assert.equal(report.totals.ambiguousCases, 1);
  // Archive skippedFileCount (9) stays completely separate from skippedAnalysisItems (2)
  assert.equal(report.archiveMetrics?.skippedFileCount, 9);
  assert.equal(report.issues[0]?.associatedGraphItem?.kind, "node");
  assert.equal(report.issues[0]?.associatedGraphItem?.id, node.id);
  assert.equal(report.issues[1]?.associatedGraphItem, undefined);
  assert.match(COVERAGE_STATUS_DESCRIPTORS.unsupported.meaning, /does not imply the connection does not exist/i);
});

test("reports standalone controlled fixture coverage accurately without archive metrics", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope.analysis, "inline-payload", "standalone.json");
  const report = buildCoverageReport(dataset);

  assert.equal(report.archiveMetrics, undefined);
  assert.equal(report.summaryMismatch, false);
  assert.equal(report.apiCallCount, 1);
  assert.equal(report.callsWithConfirmedRoute, 1);
  assert.equal(report.routeCount, 1);
  assert.equal(report.completeRouteChains, 1);
  assert.equal(report.totals.snapshotFiles, 5);
  assert.equal(report.totals.parsedCodeFiles, 3);
  assert.equal(report.totals.resolvedEdges, 5);
  assert.equal(report.totals.candidateEdges, 0);
  assert.equal(report.totals.unresolvedConnections, 0);
});
