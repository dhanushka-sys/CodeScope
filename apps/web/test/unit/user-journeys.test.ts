import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload, buildExplorerIndexes } from "../../src/explorer/data/adapter";
import { buildProjectUnderstanding } from "../../src/explorer/model/project-understanding";
import { buildUserJourneys, filterUserJourneys } from "../../src/explorer/model/user-journeys";
import { loadControlledFixtureEnvelope, makeEdge } from "./helpers";

const sample = adaptAnalysisPayload(loadControlledFixtureEnvelope(), "local-file", "products fixture");

test("journeys expose the evidence for wrapper calls, avoid duplicate roots, and intersect search with area filters", () => {
  const original = buildProjectUnderstanding(sample);
  const component = sample.result.nodes.find(({ kind }) => kind === "component")!;
  const area = original.applicationMap.areas[0]!;
  const model = {
    ...original,
    applicationMap: {
      ...original.applicationMap,
      areas: [
        { ...area, id: "area:catalog", title: "Catalog", allNodeIds: [component.id] },
        { ...area, id: "area:sales", title: "Sales", allNodeIds: [component.id] },
      ],
    },
  };
  const catalog = buildUserJourneys(sample, model);
  const journey = catalog.journeys.find(({ entryNodeId }) => entryNodeId === component.id)!;
  assert.ok(journey.steps.some(({ stage }) => stage === "database"));
  const request = journey.steps.find(({ stage }) => stage === "api-call")!;
  assert.ok(request.evidence?.some(({ path }) => path === request.filePath));
  assert.ok(request.edgeId && sample.indexes.edgesById.has(request.edgeId));
  assert.match(request.githubUrl ?? "", /\/blob\/[a-f0-9]{40}\/.+#L\d+/u);
  assert.ok(!catalog.journeys.some(({ entryNodeId }) => entryNodeId === request.nodeId));
  assert.deepEqual(filterUserJourneys(catalog, "area:catalog", "sales products"), [journey]);
  assert.deepEqual(filterUserJourneys(catalog, "area:sales", "get /api/products"), [journey]);
  assert.deepEqual(filterUserJourneys(catalog, "area:sales", "no result"), []);
  assert.deepEqual(filterUserJourneys(catalog, "missing-area", ""), []);
  assert.equal(new Set(catalog.journeys.map(({ id }) => id)).size, catalog.journeys.length);
});

test("journeys preserve isolated entry points and show opaque middleware in backend-only flows", () => {
  const component = sample.result.nodes.find(({ kind }) => kind === "component")!;
  const isolated = { ...sample.result, nodes: [component], edges: [], unresolved: [], expressRoutes: [] };
  const isolatedDataset = { ...sample, result: isolated, indexes: buildExplorerIndexes(isolated) };
  const isolatedCatalog = buildUserJourneys(isolatedDataset, buildProjectUnderstanding(isolatedDataset));
  assert.deepEqual(isolatedCatalog.journeys.map(({ entryNodeId, status }) => [entryNodeId, status]), [[component.id, "partial"]]);

  const route = sample.result.nodes.find(({ kind }) => kind === "route")!;
  const backend = { ...sample.result, nodes: [route], edges: [], unresolved: [], expressRoutes: [{
    routeId: route.id,
    complete: false,
    steps: [{ kind: "middleware" as const, label: "cors()", evidence: [route.source], resolution: "unresolved" as const }],
  }] };
  const backendDataset = { ...sample, result: backend, indexes: buildExplorerIndexes(backend) };
  const backendCatalog = buildUserJourneys(backendDataset, buildProjectUnderstanding(backendDataset));
  assert.deepEqual(backendCatalog.journeys[0]?.steps.map(({ title, evidenceStatus }) => [title, evidenceStatus]),
    [[route.label, "confirmed"], ["cors()", "unresolved"]]);
  assert.match(backendCatalog.journeys[0]?.steps[1]?.githubUrl ?? "", /#L\d+/u);
});

test("OpenClaw lifecycle hooks start event flows without presenting them as HTTP requests", () => {
  const source = sample.result.nodes[0]!.source;
  const event = {
    id: "node:openclaw-event",
    kind: "event-hook" as const,
    label: "OpenClaw llm_input",
    eventName: "llm_input",
    registrationKey: "index.ts:1",
    source,
  };
  const handler = {
    id: "node:openclaw-handler",
    kind: "handler" as const,
    label: "llm_input callback",
    symbol: "llm_input callback",
    source,
  };
  const edge = makeEdge("edge:openclaw-event", event, handler, "handles", {
    resolution: "resolved",
    confidence: "high",
    explanation: "OpenClaw registers this callback for the llm_input event.",
  });
  const result = { ...sample.result, nodes: [event, handler], edges: [edge], unresolved: [], expressRoutes: [] };
  const dataset = { ...sample, result, indexes: buildExplorerIndexes(result) };
  const catalog = buildUserJourneys(dataset, buildProjectUnderstanding(dataset));
  const journey = catalog.journeys[0];

  assert.equal(journey?.title, "llm_input Event Flow");
  assert.deepEqual(journey?.steps.map(({ stage, title }) => [stage, title]), [
    ["event", "OpenClaw llm_input"],
    ["backend", "llm_input callback"],
  ]);
  assert.equal(journey?.traceTargetNodeId, undefined);
  assert.match(catalog.limitationSummary, /Runtime event delivery/u);
});
