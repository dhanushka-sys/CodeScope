import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload } from "../../src/explorer/data/adapter";
import { traceConfirmedRequest, traceRequestFromEntry } from "../../src/explorer/model/request-trace";
import {
  emptyIssueCounts,
  loadControlledFixtureEnvelope,
  makeEdge,
  makeNode,
  makeRef,
  SAMPLE_REPOSITORY,
} from "./helpers";

test("traces the complete controlled fixture from API call to Prisma Product model", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope, "local-file", "fixture.json");
  const apiCall = dataset.result.nodes.find((node) => node.kind === "api-call");
  assert.ok(apiCall);

  const trace = traceConfirmedRequest(dataset, apiCall.id);
  assert.ok(trace);
  assert.equal(trace.hasConfirmedRoute, true);
  assert.equal(trace.hasIncompleteMiddlewareChain, false);
  assert.equal(trace.hasCycles, false);
  assert.equal(trace.hasBranches, false);
  assert.equal(trace.stoppedBoundaryCount, 0);
  assert.deepEqual(
    trace.reachedPrismaModels.map((model) => model.label),
    ["Product"],
  );
  // API Call -> Route -> Handler -> Service -> Prisma Model (5 nodes, 4 edges)
  assert.equal(trace.visitedNodeIds.size, 5);
  assert.equal(trace.visitedEdgeIds.size, 4);

  const routeStep = trace.root.branches[0];
  assert.equal(routeStep?.node.kind, "route");
  const handlerStep = routeStep?.branches[0];
  assert.equal(handlerStep?.node.kind, "handler");
  const serviceStep = handlerStep?.branches[0];
  assert.equal(serviceStep?.node.label, "listProducts");
  const modelStep = serviceStep?.branches[0];
  assert.equal(modelStep?.node.label, "Product");
});

test("excludes candidate and ambiguous edges and stops at unresolved connections", () => {
  const apiCall = makeNode("node:call", "api-call", "GET /items", "app/page.tsx", 2);
  const routeCandidate = makeNode("node:route1", "route", "GET /api/cand", "server/app.ts", 4);
  const routeAmbiguous = makeNode("node:route2", "route", "GET /api/ambig", "server/app.ts", 8);
  const downstream = makeNode("node:svc", "service", "shouldNotVisit", "server/svc.ts", 1);

  const dataset = adaptAnalysisPayload(
    {
      repository: SAMPLE_REPOSITORY,
      nodes: [apiCall, routeCandidate, routeAmbiguous, downstream],
      edges: [
        makeEdge("edge:cand", apiCall, routeCandidate, "calls", {
          resolution: "candidate",
          confidence: "medium",
        }),
        makeEdge("edge:ambig", apiCall, routeAmbiguous, "calls", {
          resolution: "candidate",
          confidence: "medium",
          candidateReason: "multiple-route-matches",
        }),
        makeEdge("edge:svc", routeCandidate, downstream, "calls"),
      ],
      unresolved: [
        {
          sourceId: apiCall.id,
          relationship: "calls",
          resolution: "unresolved",
          explanation: "Relative URL target unresolved.",
          evidence: [makeRef("app/page.tsx", 2, 1, 2, 10)],
        },
      ],
      expressRoutes: [],
      coverage: {
        snapshotFiles: 3,
        parsedCodeFiles: 3,
        resolvedEdges: 1,
        candidateEdges: 2,
        unresolvedConnections: 1,
        issueCounts: emptyIssueCounts(),
        issues: [],
      },
    },
    "inline-payload",
    "non-confirmed.json",
  );

  const trace = traceConfirmedRequest(dataset, apiCall.id);
  assert.ok(trace);
  assert.equal(trace.hasConfirmedRoute, false);
  assert.equal(trace.visitedNodeIds.size, 1);
  assert.equal(trace.visitedEdgeIds.size, 0);
  assert.equal(trace.root.branches.length, 0);
  assert.equal(trace.stoppedBoundaryCount, 3);
  assert.ok(trace.root.stoppedBoundaries.some((stop) => stop.kind === "unresolved"));
  assert.ok(
    trace.root.stoppedBoundaries.some((stop) => stop.kind === "non-confirmed-edge" && stop.visualStatus === "candidate"),
  );
  assert.ok(
    trace.root.stoppedBoundaries.some((stop) => stop.kind === "non-confirmed-edge" && stop.visualStatus === "ambiguous"),
  );
});

test("traces downstream from an Express route independently of a frontend call", () => {
  const dataset = adaptAnalysisPayload(loadControlledFixtureEnvelope(), "local-file", "fixture");
  const route = dataset.result.nodes.find(node => node.kind === "route")!;
  const trace = traceRequestFromEntry(dataset, route.id);
  assert.ok(trace);
  assert.equal(trace.entryNode.id, route.id);
  assert.equal(trace.visitedNodeIds.size, 4);
  assert.deepEqual(trace.reachedPrismaModels.map(model => model.label), ["Product"]);
  assert.equal(trace.truncated, false);
  assert.equal(traceConfirmedRequest(dataset, route.id), null);
});

test("bounds deep and branching traces and reports partial results", () => {
  const root = makeNode("root", "route", "GET /", "app.ts");
  const nodes = Array.from({ length: 350 }, (_, i) => makeNode(String(i), "service", "step", "service.ts", i + 1));
  for (const wide of [true, false]) {
    const edges = nodes.map((node, i) => makeEdge("edge-" + i, wide || !i ? root : nodes[i-1]!, node, "calls"));
    const base = loadControlledFixtureEnvelope().analysis;
    const dataset = adaptAnalysisPayload({ ...base, nodes: [root, ...nodes], edges, expressRoutes: [] }, "local-file", "large");
    const trace = traceRequestFromEntry(dataset, root.id);
    assert.ok(trace?.truncated);
    assert.equal(trace.visitedNodeIds.size, wide ? 300 : 48);
  }
});

test("handles explicit confirmed branches, detects cycles safely, and flags incomplete middleware chains", () => {
  const apiCall = makeNode("node:call", "api-call", "POST /orders", "app/page.tsx", 2);
  const route = makeNode("node:route", "route", "POST /api/orders", "server/app.ts", 5);
  const mw = makeNode("node:mw", "middleware", "authMiddleware", "server/mw.ts", 1);
  const handler = makeNode("node:handler", "handler", "createOrder", "server/app.ts", 6);
  const svcA = makeNode("node:svcA", "service", "validateInventory", "server/svc.ts", 1);
  const svcB = makeNode("node:svcB", "service", "persistOrder", "server/svc.ts", 10);
  const model = makeNode("node:model", "prisma-model", "Order", "prisma/schema.prisma", 5);

  const dataset = adaptAnalysisPayload(
    {
      repository: SAMPLE_REPOSITORY,
      nodes: [apiCall, route, mw, handler, svcA, svcB, model],
      edges: [
        makeEdge("e1", apiCall, route, "calls"),
        makeEdge("e2", route, mw, "uses-middleware"),
        makeEdge("e3", route, handler, "handles"),
        makeEdge("e4", handler, svcA, "calls"),
        makeEdge("e5", handler, svcB, "calls"),
        makeEdge("e6", svcA, handler, "calls"), // Cycle back to handler
        makeEdge("e7", svcB, model, "queries"),
      ],
      unresolved: [],
      expressRoutes: [
        {
          routeId: route.id,
          complete: false,
          steps: [
            { kind: "middleware", label: "express.json()", evidence: [makeRef("server/app.ts", 4, 1, 4, 15)] },
            { kind: "middleware", label: "authMiddleware", nodeId: mw.id, evidence: [mw.source] },
            { kind: "handler", label: "createOrder", nodeId: handler.id, evidence: [handler.source] },
          ],
        },
      ],
      coverage: {
        snapshotFiles: 4,
        parsedCodeFiles: 4,
        resolvedEdges: 7,
        candidateEdges: 0,
        unresolvedConnections: 0,
        issueCounts: emptyIssueCounts(),
        issues: [],
      },
    },
    "inline-payload",
    "branches-cycles.json",
  );

  // Also simulate a filter hiding Prisma Model node
  const visibleNodeIds = new Set([apiCall.id, route.id, mw.id, handler.id, svcA.id, svcB.id]);
  const visibleEdgeIds = new Set(["e1", "e2", "e3", "e4", "e5", "e6"]);

  const trace = traceConfirmedRequest(dataset, apiCall.id, { visibleNodeIds, visibleEdgeIds });
  assert.ok(trace);
  assert.equal(trace.hasBranches, true);
  assert.equal(trace.hasCycles, true);
  assert.equal(trace.hasIncompleteMiddlewareChain, true);
  assert.deepEqual(
    trace.reachedPrismaModels.map((m) => m.label),
    ["Order"],
  );
  // Route has inline express.json() step plus 2 node branches (mw, handler)
  const routeStep = trace.root.branches[0]!;
  assert.equal(routeStep.inlineExpressSteps.length, 1);
  assert.ok(routeStep.incompleteMiddlewareChain);
  assert.equal(routeStep.branches.length, 2);
  // Handler has 2 service branches; svcA hits cycle back to handler
  const handlerStep = routeStep.branches[1]!;
  assert.equal(handlerStep.branches.length, 2);
  const cycleLeaf = handlerStep.branches[0]!.branches[0]!;
  assert.equal(cycleLeaf.cycleDetected, true);
  assert.equal(cycleLeaf.node.id, handler.id);
  // Filter hidden items detected cleanly
  assert.equal(trace.hiddenByFilterItems.length, 2);
});
