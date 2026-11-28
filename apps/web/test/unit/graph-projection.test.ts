import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload } from "../../src/explorer/data/adapter";
import {
  classifyEdgeVisualStatus,
  filterProjectedGraph,
  projectArchitectureGraph,
} from "../../src/explorer/model/graph-projection";
import {
  emptyIssueCounts,
  loadControlledFixtureEnvelope,
  makeEdge,
  makeNode,
  makeRef,
  SAMPLE_REPOSITORY,
} from "./helpers";

test("projects controlled fixture nodes and edges with stable IDs and deterministic positions", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope, "local-file", "fixture.json");
  const projected = projectArchitectureGraph(dataset);

  assert.equal(projected.nodes.length, 6);
  assert.equal(projected.edges.length, 5);
  assert.deepEqual(
    new Set(projected.nodes.map((item) => item.id)),
    new Set(envelope.analysis.nodes.map((node) => node.id)),
  );
  assert.deepEqual(
    new Set(projected.edges.map((item) => item.id)),
    new Set(envelope.analysis.edges.map((edge) => edge.id)),
  );
  assert.ok(projected.edges.every((edge) => edge.visualStatus === "confirmed"));
  assert.deepEqual(projected.presentLayers, [
    "component",
    "api-call",
    "route",
    "handler",
    "service",
    "prisma-model",
  ]);
});

test("maps edge visual statuses strictly via typed fields and never parses explanations", () => {
  const callNode = makeNode("node:call", "api-call", "GET /items", "app/page.tsx", 2);
  const routeA = makeNode("node:routeA", "route", "GET /api/a", "server/app.ts", 4);
  const routeB = makeNode("node:routeB", "route", "GET /api/b", "server/app.ts", 8);
  const routeC = makeNode("node:routeC", "route", "GET /api/c", "server/app.ts", 12);

  // Even if explanation mentions "Multiple Express" or "ambiguous", an older candidate
  // without candidateReason MUST keep generic Candidate visual styling!
  const legacyCandidate = makeEdge("edge:legacy", callNode, routeA, "calls", {
    resolution: "candidate",
    confidence: "medium",
    explanation: "Multiple Express registrations match (ambiguous text in legacy format).",
  });
  const ambiguousMultiple = makeEdge("edge:multi", callNode, routeB, "calls", {
    resolution: "candidate",
    confidence: "medium",
    candidateReason: "multiple-route-matches",
  });
  const ambiguousIncomplete = makeEdge("edge:incomplete", callNode, routeC, "calls", {
    resolution: "candidate",
    confidence: "low",
    candidateReason: "incomplete-dispatch",
  });
  const confirmed = makeEdge("edge:confirmed", callNode, routeA, "calls");

  assert.equal(classifyEdgeVisualStatus(confirmed), "confirmed");
  assert.equal(classifyEdgeVisualStatus(legacyCandidate), "candidate");
  assert.equal(classifyEdgeVisualStatus(ambiguousMultiple), "ambiguous");
  assert.equal(classifyEdgeVisualStatus(ambiguousIncomplete), "ambiguous");
});

test("attaches unresolved connections to source nodes without inventing destination nodes", () => {
  const callNode = makeNode("node:call", "api-call", "fetch (unresolved destination)", "app/page.tsx", 5);
  const dataset = adaptAnalysisPayload(
    {
      repository: SAMPLE_REPOSITORY,
      nodes: [callNode],
      edges: [],
      unresolved: [
        {
          sourceId: callNode.id,
          relationship: "calls",
          resolution: "unresolved",
          explanation: "Relative URLs cannot be matched without an absolute origin.",
          evidence: [makeRef("app/page.tsx", 5, 1, 5, 18)],
        },
      ],
      expressRoutes: [],
      coverage: {
        snapshotFiles: 1,
        parsedCodeFiles: 1,
        resolvedEdges: 0,
        candidateEdges: 0,
        unresolvedConnections: 1,
        issueCounts: emptyIssueCounts(),
        issues: [],
      },
    },
    "inline-payload",
    "unresolved.json",
  );

  const projected = projectArchitectureGraph(dataset);
  assert.equal(projected.nodes.length, 1);
  assert.equal(projected.edges.length, 0);
  assert.equal(projected.nodes[0]?.unresolvedConnections.length, 1);
});

test("filters layers and search queries without mutating laid-out coordinates and reports hidden counts", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope, "local-file", "fixture.json");
  const projected = projectArchitectureGraph(dataset);

  const originalPositions = new Map(projected.nodes.map((node) => [node.id, node.position]));

  const filteredByLayer = filterProjectedGraph(projected, {
    enabledLayers: new Set(["component", "api-call", "route", "handler", "service"]),
    searchQuery: "",
  });

  assert.equal(filteredByLayer.visibleNodes.length, 5);
  assert.equal(filteredByLayer.hiddenNodeCount, 1);
  // Edge service -> prisma-model is also hidden because target node is hidden
  assert.equal(filteredByLayer.visibleEdges.length, 4);
  assert.equal(filteredByLayer.hiddenEdgeCount, 1);

  for (const node of filteredByLayer.visibleNodes) {
    assert.deepEqual(node.position, originalPositions.get(node.id));
  }

  const filteredBySearch = filterProjectedGraph(projected, {
    enabledLayers: new Set(["component", "api-call", "route", "handler", "service", "prisma-model"]),
    searchQuery: "listProducts",
  });
  assert.equal(filteredBySearch.visibleNodes.length, 1);
  assert.equal(filteredBySearch.visibleNodes[0]?.node.label, "listProducts");
  assert.equal(filteredBySearch.hiddenNodeCount, 5);
  assert.equal(filteredBySearch.hiddenEdgeCount, 5);
});
