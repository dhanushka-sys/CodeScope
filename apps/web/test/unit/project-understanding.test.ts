import assert from "node:assert/strict";
import test from "node:test";
import { adaptAnalysisPayload } from "../../src/explorer/data/adapter";
import { buildProjectUnderstanding } from "../../src/explorer/model/project-understanding";
import { buildUserJourneys } from "../../src/explorer/model/user-journeys";
import {
  emptyIssueCounts,
  loadControlledFixtureEnvelope,
  makeEdge,
  makeNode,
  makeRef,
  SAMPLE_REPOSITORY,
} from "./helpers";

test("buildProjectUnderstanding synthesizes grounded identity, map, features, and onboarding guide", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(
    {
      ...envelope,
      repository: {
        ...envelope.repository,
        description: "Catalog storefront API and database demo",
      },
    },
    "inline-payload",
    "fixture",
  );

  const model = buildProjectUnderstanding(dataset);

  assert.equal(model.identity.owner, "codescope-fixtures");
  assert.equal(model.identity.name, "products");
  assert.equal(model.identity.description, "Catalog storefront API and database demo");
  assert.equal(model.identity.descriptionSource, "github");
  assert.equal(model.identity.analysisStatus.tone, "complete");
  assert.ok(model.identity.frameworks.some((f) => f.name.includes("Express")));
  assert.ok(model.identity.frameworks.some((f) => f.name.includes("Prisma")));
  assert.ok(model.applicationMap.areas.length >= 1);

  const productArea = model.applicationMap.areas.find((area) => area.slug === "product");
  assert.ok(productArea);
  assert.equal(productArea.relationshipKind, "confirmed-request");
  assert.equal(productArea.frontendEntryPoints.length, 1);
  assert.equal(productArea.databaseModels.length, 1);

  assert.deepEqual(model.features[0]?.apiEndpoints.map((node) => node.kind), ["route"]);
  assert.equal(model.features.length, 1);
  assert.equal(model.features[0]?.confidence, "confirmed");
  assert.ok(model.gettingStarted.entryPoints.some((entry) => entry.path === "app/page.tsx" && Boolean(entry.githubUrl)));
  assert.ok(model.gettingStarted.entryPoints.some((entry) => entry.path === "prisma/schema.prisma"));
});

test("buildProjectUnderstanding communicates uncertainty honestly when snapshot has no web entrypoints", () => {
  const dataset = adaptAnalysisPayload(
    {
      repository: SAMPLE_REPOSITORY,
      files: [
        { id: "file:readme", contentId: "content:readme", path: "README.md" },
        { id: "file:lib", contentId: "content:lib", path: "src/index.ts" },
      ],
      analysis: {
        repository: SAMPLE_REPOSITORY,
        nodes: [],
        edges: [],
        unresolved: [],
        expressRoutes: [],
        coverage: {
          snapshotFiles: 2,
          parsedCodeFiles: 1,
          resolvedEdges: 0,
          candidateEdges: 0,
          unresolvedConnections: 0,
          issueCounts: emptyIssueCounts(),
          issues: [],
        },
      },
    },
    "inline-payload",
    "library-only",
  );

  const model = buildProjectUnderstanding(dataset);
  assert.equal(model.identity.analysisStatus.tone, "limited");
  assert.equal(model.features.length, 0);
  assert.ok(model.identity.analysisStatus.uncertaintyNotes.some((n) => /outside CodeScope/i.test(n)));
  assert.ok(model.applicationMap.areas.every((area) => area.relationshipKind === "inferred-grouping"));
});

test("buildUserJourneys reconstructs confirmed end-to-end steps and surfaces UI navigation limits & gaps", () => {
  const envelope = loadControlledFixtureEnvelope();
  const dataset = adaptAnalysisPayload(envelope, "inline-payload", "fixture");
  const understanding = buildProjectUnderstanding(dataset);
  const catalog = buildUserJourneys(dataset, understanding);

  assert.equal(catalog.hasUiNavigationGraph, false);
  assert.match(catalog.limitationSummary, /router navigation/i);
  assert.equal(catalog.journeys.length, 1);

  const journey = catalog.journeys[0]!;
  assert.equal(journey.status, "complete");
  assert.ok(journey.steps.some((step) => step.stage === "ui" && step.title === "ProductsPage"));
  assert.ok(journey.steps.some((step) => step.stage === "route" && step.title === "GET /api/products"));
  assert.ok(journey.steps.some((step) => step.stage === "database" && step.title === "Product"));
});

test("buildUserJourneys stops cleanly at unresolved calls without fabricating downstream steps", () => {
  const pageNode = makeNode("node:comp", "component", "OrdersPage", "app/orders/page.tsx");
  const apiNode = makeNode("node:call", "api-call", "fetch /api/orders", "app/orders/page.tsx");
  const rendersEdge = makeEdge("edge:comp-call", pageNode, apiNode, "calls", {
    resolution: "resolved",
    confidence: "high",
  });

  const dataset = adaptAnalysisPayload(
    {
      repository: SAMPLE_REPOSITORY,
      nodes: [pageNode, apiNode],
      edges: [rendersEdge],
      unresolved: [
        {
          sourceId: apiNode.id,
          relationship: "calls",
          resolution: "unresolved",
          explanation: "Relative URL /api/orders cannot be resolved without origin metadata.",
          evidence: [makeRef("app/orders/page.tsx", 3)],
        },
      ],
      expressRoutes: [],
      coverage: {
        snapshotFiles: 1,
        parsedCodeFiles: 1,
        resolvedEdges: 1,
        candidateEdges: 0,
        unresolvedConnections: 1,
        issueCounts: emptyIssueCounts(),
        issues: [],
      },
    },
    "inline-payload",
    "unresolved-journey",
  );

  const understanding = buildProjectUnderstanding(dataset);
  const catalog = buildUserJourneys(dataset, understanding);
  const journey = catalog.journeys[0]!;

  assert.equal(journey.status, "unresolved");
  assert.ok(journey.steps.some((step) => step.stage === "gap" && step.evidenceStatus === "unresolved"));
  assert.ok(journey.gaps.some((g) => /Relative URL/.test(g)));
});
