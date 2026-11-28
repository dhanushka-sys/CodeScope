import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload } from "../../src/explorer/data/adapter";
import { buildArchitectureSummary } from "../../src/explorer/model/architecture-summary";
import {
  emptyIssueCounts,
  loadControlledFixtureEnvelope,
  makeEdge,
  makeNode,
  makeRef,
  SAMPLE_REPOSITORY,
} from "./helpers";

test("groups actual analyzer nodes and aggregates only observed cross-layer edges", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope, "inline-payload", "fixture");
  const summary = buildArchitectureSummary(dataset);
  const groups = new Map(summary.groups.map((group) => [group.definition.id, group]));
  const connections = new Map(summary.connections.map((connection) => [connection.id, connection]));

  assert.equal(groups.get("frontend")?.nodes.length, 2);
  assert.equal(groups.get("api")?.nodes.length, 1);
  assert.equal(groups.get("services")?.nodes.length, 2);
  assert.equal(groups.get("data")?.nodes.length, 1);
  assert.equal(groups.has("modules"), false);
  assert.equal(summary.connections.length, 3);
  assert.equal(groups.get("frontend")?.internalConnectionCount, 1);
  assert.equal(connections.get("frontend->api")?.edges.length, 1);
  assert.equal(connections.get("api->services")?.edges.length, 1);
  assert.equal(connections.get("services->data")?.edges.length, 1);

  const representedEdgeCount =
    summary.connections.reduce((total, connection) => total + connection.edges.length, 0) +
    summary.groups.reduce((total, group) => total + group.internalConnectionCount, 0);
  assert.equal(representedEdgeCount, dataset.result.edges.length);
  assert.equal(summary.unassociatedIssueCount, 0);
});

test("keeps candidate links separate from confirmed links in grouped architecture results", () => {
  const envelope = loadControlledFixtureEnvelope();
  const component = envelope.analysis.nodes.find((node) => node.kind === "component");
  const route = envelope.analysis.nodes.find((node) => node.kind === "route");
  assert.ok(component);
  assert.ok(route);

  const candidate = makeEdge("edge:candidate-copy", component, route, "calls", {
    resolution: "candidate",
    confidence: "low",
    candidateReason: "multiple-route-matches",
  });
  const dataset = adaptAnalysisPayload(
    {
      ...envelope,
      analysis: {
        ...envelope.analysis,
        edges: [...envelope.analysis.edges, candidate],
        coverage: { ...envelope.analysis.coverage, candidateEdges: 1 },
      },
    },
    "inline-payload",
    "fixture-with-candidate",
  );
  const summary = buildArchitectureSummary(dataset);
  const frontendToApi = summary.connections.find((connection) => connection.id === "frontend->api");

  assert.equal(frontendToApi?.statusCounts.confirmed, 1);
  assert.equal(frontendToApi?.statusCounts.ambiguous, 1);
  assert.equal(frontendToApi?.statusCounts.candidate, 0);
});

test("shows unresolved calls on their source layer without inventing destination connections", () => {
  const call = makeNode("node:relative-call", "api-call", "fetch /items", "app/page.tsx");
  const dataset = adaptAnalysisPayload(
    {
      repository: SAMPLE_REPOSITORY,
      nodes: [call],
      edges: [],
      unresolved: [
        {
          sourceId: call.id,
          relationship: "calls",
          resolution: "unresolved",
          explanation: "Relative URLs cannot be matched without an absolute origin.",
          evidence: [makeRef("app/page.tsx")],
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
    "unresolved",
  );
  const summary = buildArchitectureSummary(dataset);
  const frontend = summary.groups.find((group) => group.definition.id === "frontend");

  assert.equal(frontend?.unresolved.length, 1);
  assert.equal(summary.connections.length, 0);
});
