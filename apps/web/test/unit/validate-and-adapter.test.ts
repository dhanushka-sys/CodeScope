import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload, loadExplorerDataset } from "../../src/explorer/data/adapter";
import { createInlinePayloadDataSource, createLocalFileDataSource, loadAnalysisFromJsonText, MAX_LOCAL_FILE_BYTES } from "../../src/explorer/data/loader";
import { AnalysisValidationError, validateAndNormalizeAnalysis } from "../../src/explorer/data/validate";
import {
  COMMIT_SHA,
  emptyIssueCounts,
  loadControlledFixtureEnvelope,
  makeEdge,
  makeNode,
  makeRef,
  SAMPLE_REPOSITORY,
} from "./helpers";

test("loads CLI envelope containing AnalysisResult and builds immutable indexes", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = loadAnalysisFromJsonText(JSON.stringify(envelope), "controlled-fixture.json");

  assert.equal(dataset.sourceFormat, "cli-envelope");
  assert.equal(dataset.repository.owner, "codescope-fixtures");
  assert.equal(dataset.repository.name, "products");
  assert.equal(dataset.repository.commitSha, COMMIT_SHA);
  assert.ok(dataset.archiveMetrics);
  assert.equal(dataset.archiveMetrics.retainedFileCount, 5);
  assert.equal(dataset.result.nodes.length, 6);
  assert.equal(dataset.result.edges.length, 5);
  assert.equal(dataset.indexes.nodesById.size, 6);
  assert.equal(dataset.indexes.edgesById.size, 5);
});

test("loads standalone AnalysisResult without CLI envelope", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope.analysis, "remote-api", "aws-api-mock");

  assert.equal(dataset.sourceFormat, "standalone-analysis");
  assert.equal(dataset.sourceKind, "remote-api");
  assert.equal(dataset.archiveMetrics, undefined);
  assert.equal(dataset.result.nodes.length, 6);
});

test("validates optional Prisma schema fields while keeping older model payloads readable", () => {
  const base = loadControlledFixtureEnvelope().analysis;
  const model = base.nodes.find((node) => node.kind === "prisma-model");
  assert.ok(model);
  const schemaField = {
    name: "id",
    type: "Int",
    optional: false,
    list: false,
    isId: true,
    isUnique: false,
    isRelation: false,
    ignored: false,
    source: model.source,
  };
  const withSchema = {
    ...base,
    nodes: base.nodes.map((node) => node.id === model.id ? { ...node, schemaFields: [schemaField] } : node),
  };
  const normalized = validateAndNormalizeAnalysis(withSchema);
  const normalizedModel = normalized.analysis.nodes.find((node) => node.kind === "prisma-model");
  assert.equal(normalizedModel?.kind, "prisma-model");
  assert.deepEqual(normalizedModel?.kind === "prisma-model" ? normalizedModel.schemaFields : undefined, [schemaField]);
  assert.throws(() => validateAndNormalizeAnalysis({
    ...withSchema,
    nodes: withSchema.nodes.map((node) => node.kind === "prisma-model"
      ? { ...node, schemaFields: [{ ...schemaField, optional: "yes" }] }
      : node),
  }), (error: unknown) => error instanceof AnalysisValidationError && error.code === "INVALID_NODE");
});

test("supports async AnalysisDataSource abstraction for future remote API integration", async () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = await loadExplorerDataset(createInlinePayloadDataSource(envelope.analysis, "remote-source"));
  assert.equal(dataset.sourceLabel, "remote-source");
  assert.equal(dataset.result.repository.commitSha, COMMIT_SHA);
});

test("supports older candidate edges without candidateReason and new candidateReason metadata", () => {
  const callNode = makeNode("node:call", "api-call", "GET /items", "app/page.tsx", 2);
  const routeNode = makeNode("node:route", "route", "GET /api/items", "server/app.ts", 4);
  const routeTwo = makeNode("node:route2", "route", "GET /api/items#2", "server/app.ts", 8);

  const legacyCandidate = makeEdge("edge:legacy", callNode, routeNode, "calls", {
    resolution: "candidate",
    confidence: "medium",
  });
  const reasonCandidate = makeEdge("edge:reason", callNode, routeTwo, "calls", {
    resolution: "candidate",
    confidence: "low",
    candidateReason: "multiple-route-matches",
  });

  const payload = {
    repository: SAMPLE_REPOSITORY,
    nodes: [callNode, routeNode, routeTwo],
    edges: [legacyCandidate, reasonCandidate],
    unresolved: [],
    expressRoutes: [],
    coverage: {
      snapshotFiles: 2,
      parsedCodeFiles: 2,
      resolvedEdges: 0,
      candidateEdges: 2,
      unresolvedConnections: 0,
      issueCounts: emptyIssueCounts(),
      issues: [],
    },
  };

  const validated = validateAndNormalizeAnalysis(payload);
  assert.equal(validated.analysis.edges.length, 2);
  const [first, second] = validated.analysis.edges;
  assert.equal(first?.resolution, "candidate");
  assert.equal(first?.resolution === "candidate" ? first.candidateReason : undefined, undefined);
  assert.equal(second?.resolution === "candidate" ? second.candidateReason : undefined, "multiple-route-matches");
});

test("rejects invalid node IDs (empty or duplicate)", () => {
  const base = loadControlledFixtureEnvelope().analysis;

  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        nodes: [{ ...base.nodes[0]!, id: "" }],
        edges: [],
        expressRoutes: [],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_NODE",
  );

  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        nodes: [base.nodes[0]!, base.nodes[0]!],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_NODE",
  );
});

test("checks endpoint evidence and dispatch chain identity before creating indexes", () => {
  const base = loadControlledFixtureEnvelope().analysis;
  const edge = base.edges.find(item => new Set(item.evidence.map(ref => ref.path)).size > 1)!;
  assert.throws(() => validateAndNormalizeAnalysis({
    ...base, edges: [{ ...edge, evidence: [edge.evidence[0]] }],
  }), /both endpoint files/);
  assert.throws(() => validateAndNormalizeAnalysis({
    ...base, edges: [edge, { ...edge, id: "different-id" }],
  }), /Duplicate directed relationship/);
  const chain = base.expressRoutes[0]!;
  assert.throws(() => validateAndNormalizeAnalysis({ ...base, expressRoutes: [chain, chain] }), /distinct route/);
  assert.throws(() => validateAndNormalizeAnalysis({
    ...base, expressRoutes: [{ ...chain, steps: [{ ...chain.steps[0], nodeId: chain.routeId }] }],
  }), /wrong kind/);
});

test("diagnoses inventory-only exports and rejects oversized local files before reading", async () => {
  const { repository, files, archive } = loadControlledFixtureEnvelope();
  assert.throws(() => validateAndNormalizeAnalysis({ repository, files, archive }), /--analyze/);
  const oversized = new File([], "large.json");
  Object.defineProperty(oversized, "size", { value: MAX_LOCAL_FILE_BYTES + 1 });
  await assert.rejects(createLocalFileDataSource(oversized).load(), (error: unknown) =>
    error instanceof AnalysisValidationError && error.code === "FILE_TOO_LARGE");
});

test("rejects invalid edge endpoints, unresolved sourceId, and expressRoute nodeId", () => {
  const base = loadControlledFixtureEnvelope().analysis;
  const badEdge = { ...base.edges[0]!, targetId: "node:does-not-exist" };

  assert.throws(
    () => validateAndNormalizeAnalysis({ ...base, edges: [badEdge] }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_EDGE",
  );

  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        unresolved: [
          {
            sourceId: "node:missing",
            relationship: "calls",
            resolution: "unresolved",
            explanation: "Missing source node.",
            evidence: [makeRef("app/page.tsx")],
          },
        ],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_EDGE",
  );

  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        expressRoutes: [{ routeId: "node:missing-route", complete: true, steps: [] }],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_EDGE",
  );
});

test("rejects invalid status combinations", () => {
  const callNode = makeNode("node:call", "api-call", "GET /items", "app/page.tsx", 2);
  const routeNode = makeNode("node:route", "route", "GET /api/items", "server/app.ts", 4);
  const base = {
    repository: SAMPLE_REPOSITORY,
    nodes: [callNode, routeNode],
    edges: [],
    unresolved: [],
    expressRoutes: [],
    coverage: {
      snapshotFiles: 2,
      parsedCodeFiles: 2,
      resolvedEdges: 0,
      candidateEdges: 0,
      unresolvedConnections: 0,
      issueCounts: emptyIssueCounts(),
      issues: [],
    },
  };

  // resolved + medium confidence
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        edges: [{ ...makeEdge("edge:1", callNode, routeNode, "calls"), resolution: "resolved", confidence: "medium" }],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_STATUS",
  );

  // resolved + candidateReason
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        edges: [
          {
            ...makeEdge("edge:2", callNode, routeNode, "calls"),
            candidateReason: "multiple-route-matches",
          },
        ],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_STATUS",
  );

  // candidate + high confidence
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        edges: [{ ...makeEdge("edge:3", callNode, routeNode, "calls"), resolution: "candidate", confidence: "high" }],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_STATUS",
  );

  // unknown candidateReason
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...base,
        edges: [
          {
            ...makeEdge("edge:4", callNode, routeNode, "calls", { resolution: "candidate", confidence: "low" }),
            candidateReason: "made-up-reason",
          },
        ],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_STATUS",
  );
});

test("rejects mixed-commit evidence across nodes, edges, issues, and CLI envelope", () => {
  const envelope = loadControlledFixtureEnvelope();
  const otherSha = "f".repeat(40);

  // Mixed-commit edge evidence
  const badEvidenceEdge = {
    ...envelope.analysis.edges[0]!,
    evidence: [
      envelope.analysis.edges[0]!.evidence[0]!,
      { ...envelope.analysis.edges[0]!.evidence[1]!, commitSha: otherSha },
    ],
  };
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...envelope.analysis,
        edges: [badEvidenceEdge, ...envelope.analysis.edges.slice(1)],
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "MIXED_COMMIT",
  );

  // Mixed-commit CLI envelope repository vs analysis.repository
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...envelope,
        repository: { ...envelope.repository, commitSha: otherSha },
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "MIXED_COMMIT",
  );

  // Mixed-commit issue evidence
  assert.throws(
    () =>
      validateAndNormalizeAnalysis({
        ...envelope.analysis,
        coverage: {
          ...envelope.analysis.coverage,
          issues: [
            {
              layer: "frontend",
              status: "unresolved",
              reason: "Test",
              evidence: [makeRef("app/page.tsx", 1, 1, 1, 5, { commitSha: otherSha })],
            },
          ],
        },
      }),
    (err: unknown) => err instanceof AnalysisValidationError && err.code === "MIXED_COMMIT",
  );
});

test("rejects invalid repository metadata", () => {
  const base = loadControlledFixtureEnvelope().analysis;

  for (const badRepo of [
    { ...base.repository, commitSha: "abc1234" },
    { ...base.repository, owner: "bad/owner" },
    { ...base.repository, name: ".." },
    { ...base.repository, id: "gitlab:123" },
  ]) {
    assert.throws(
      () => validateAndNormalizeAnalysis({ ...base, repository: badRepo }),
      (err: unknown) => err instanceof AnalysisValidationError && err.code === "INVALID_REPOSITORY",
    );
  }
});
