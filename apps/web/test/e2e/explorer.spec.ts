import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const SAMPLE_JSON_PATH = join(process.cwd(), "public/samples/next-express-prisma.json");

test.describe("CodeScope repository explorer", () => {
  test("validates GitHub URLs strictly without JSON file upload controls", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto("/");
    await expect(page.getByTestId("repository-start")).toBeVisible();
    await expect(page.getByTestId("github-url-input")).toBeVisible();
    const brandImage = page.locator(".cs-brand-image");
    await expect(brandImage).toBeVisible();
    await expect.poll(() => brandImage.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator(".cs-brand-mark")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(page.locator('input[type="file"]')).toHaveCount(0);

    // Reject local JSON filename or non-GitHub URL immediately
    await page.getByTestId("github-url-input").fill("analysis.json");
    await page.getByTestId("analyze-repo-button").click();
    await expect(page.getByTestId("explorer-error-state")).toBeVisible();
    await expect(page.getByTestId("error-message")).toContainText(/GitHub/i);

    // Also test mixed-commit server response validation
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    const mixedCommitPayload = {
      ...sample.analysis,
      edges: [
        {
          ...sample.analysis.edges[0],
          commitSha: "f".repeat(40),
        },
        ...sample.analysis.edges.slice(1),
      ],
    };

    await page.route("**/api/analyze", async (route) => {
      await route.fulfill({ json: mixedCommitPayload });
    });

    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/products");
    await page.getByTestId("analyze-repo-button").click();
    await expect(page.getByTestId("explorer-error-state")).toBeVisible();
    await expect(page.getByTestId("error-message")).toContainText(/pinned commit/i);

    expect(errors).toEqual([]);
  });

  test("displays the Git-tree metadata-limit diagnostic instead of an invalid-response error", async ({ page }) => {
    await page.route("**/api/analyze", async (route) => {
      await route.fulfill({
        status: 413,
        json: {
          code: "METADATA_LIMIT",
          error: "This repository exceeds CodeScope's supported Git-tree metadata limit (8 MiB).",
        },
      });
    });

    await page.goto("/");
    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/next-monorepo");
    await page.getByTestId("analyze-repo-button").click();

    await expect(page.getByTestId("explorer-error-state")).toBeVisible();
    await expect(page.getByTestId("explorer-error-state")).toContainText("METADATA_LIMIT");
    await expect(page.getByTestId("error-message")).toContainText(/Git-tree metadata limit \(8 MiB\)/i);
  });

  test("server /api/analyze rejects non-GitHub URLs with HTTP 400", async ({ request }) => {
    const res = await request.post("/api/analyze", {
      data: { url: "https://gitlab.com/acme/demo" },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("invalid_url");
  });

  test("analysis and understanding endpoints reject oversized JSON bodies", async ({ request }) => {
    const oversizedAnalysis = await request.post("/api/analyze", {
      headers: { "content-type": "application/json" },
      data: JSON.stringify({ url: "https://github.com/acme/demo", padding: "x".repeat(17 * 1024) }),
    });
    expect(oversizedAnalysis.status()).toBe(413);
    expect((await oversizedAnalysis.json()).code).toBe("REQUEST_TOO_LARGE");

    const oversizedUnderstanding = await request.post("/api/understand", {
      headers: { "content-type": "application/json" },
      data: JSON.stringify({ padding: "x".repeat(257 * 1024) }),
    });
    expect(oversizedUnderstanding.status()).toBe(413);
    expect((await oversizedUnderstanding.json()).code).toBe("REQUEST_TOO_LARGE");
  });

  test("private repository listing requires a GitHub App installation session", async ({ request }) => {
    const response = await request.get("/api/github/repositories");
    expect(response.status()).toBe(401);
    const body = await response.json();
    expect(body.code).toBe("UNAUTHORIZED");
    expect(body.error).toMatch(/connect your GitHub account/i);
  });

  test("analyzes GitHub URL, renders the snapshot overview, inspects nodes/edges, filters, searches, traces, and views coverage", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    let capturedBody: { url?: string; includeImports?: boolean } | null = null;
    await page.route("**/api/analyze", async (route) => {
      capturedBody = route.request().postDataJSON() as { url?: string; includeImports?: boolean };
      await route.fulfill({ json: sample });
    });

    await page.setViewportSize({ width: 1360, height: 860 });
    await page.goto("/explore");

    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/products");
    await page.getByTestId("analyze-repo-button").click();

    expect(capturedBody).toEqual({
      url: "https://github.com/codescope-fixtures/products",
      includeImports: false,
    });

    await expect(page.getByTestId("repo-name")).toHaveText("codescope-fixtures/products");
    await expect(page.getByTestId("repo-commit-sha")).toContainText("4d79b991d3ed33b49ddba6e765de56a23b57e81d");
    // Understand experience is shown first after analyzing a repository
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await expect(page.getByTestId("project-identity-section")).toContainText("codescope-fixtures / products");
    await expect(page.getByTestId("visual-application-map")).toBeVisible();

    // Switch to Investigate experience for deep technical graph, overview, trace, and coverage
    await page.getByTestId("nav-tab-investigate").click();
    await expect(page.getByTestId("architecture-graph-canvas")).toBeVisible();
    await expect(page.getByTestId("nav-tab-coverage")).toHaveCount(0);

    await page.getByTestId("nav-tab-database").click();
    await expect(page.getByRole("heading", { name: "Database schema" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Product", exact: true })).toBeVisible();
    await expect(page.getByRole("table")).toContainText("Primary key");
    await expect(page.getByRole("table")).toContainText("name");
    await expect(page.getByRole("table")).toContainText("String");
    await page.getByRole("button", { name: "Inspect in graph" }).click();
    await expect(page.getByTestId("architecture-graph-canvas")).toBeVisible();

    // Overview defaults to Simple mode showing main parts, and Detailed mode unlocks full map + Coverage
    await page.getByTestId("nav-tab-overview").click();
    await expect(page.getByTestId("kpi-confirmed-edges")).toContainText("5");
    await expect(page.getByTestId("kpi-route-coverage")).toContainText("100%");
    await expect(page.getByTestId("kpi-parsed-files")).toContainText("3/5");
    await expect(page.getByTestId("overview-total-nodes")).toHaveText("6");
    await expect(page.getByTestId("snapshot-overview")).toContainText("Frontend Pages");

    await page.getByTestId("mode-detailed-btn").click();
    await expect(page.getByTestId("nav-tab-coverage")).toBeVisible();
    await expect(page.getByTestId("architecture-summary-map")).toBeVisible();
    await expect(page.getByTestId("architecture-group-frontend")).toContainText("Frontend & UI");
    await expect(page.getByTestId("architecture-component-details")).toHaveCount(0);
    await page.getByTestId("architecture-group-frontend").click();
    await expect(page.getByTestId("architecture-component-details")).toContainText("Frontend & UI");
    await expect(page.getByTestId("architecture-technical-details").getByText("ProductsPage · app/page.tsx:1")).toBeHidden();
    await page.getByTestId("architecture-technical-details").locator("summary").click();
    await expect(page.getByTestId("architecture-component-details")).toContainText("app/page.tsx");

    // Open the full graph from the snapshot overview.
    await page.getByTestId("expand-architecture-btn").click();

    await expect(page.getByTestId("filter-count-summary")).toContainText("Showing 6 of 6 nodes · 5 of 5 edges");
    await expect(page.getByTestId("graph-node-component")).toContainText("ProductsPage");
    await expect(page.getByTestId("graph-node-api-call")).toContainText("GET http://127.0.0.1:4100/api/products");
    await expect(page.getByTestId("graph-node-route")).toContainText("GET /api/products");
    await expect(page.getByTestId("graph-node-handler")).toBeVisible();
    await expect(page.getByTestId("graph-node-service")).toContainText("listProducts");
    await expect(page.getByTestId("graph-node-prisma-model")).toContainText("Product");

    // Select a node and inspect Node Inspector + commit-pinned GitHub link
    await page.getByTestId("graph-node-component").click();
    const nodeInspector = page.getByTestId("node-inspector");
    await expect(nodeInspector).toBeVisible();
    await expect(nodeInspector).toContainText("ProductsPage");
    await expect(nodeInspector).toContainText("app/page.tsx");
    const ghLink = nodeInspector.locator("a.cs-github-link").first();
    await expect(ghLink).toHaveAttribute(
      "href",
      "https://github.com/codescope-fixtures/products/blob/4d79b991d3ed33b49ddba6e765de56a23b57e81d/app/page.tsx#L1-L13",
    );

    // Select the API call -> Express route edge and verify intermediate mount/listener evidence
    const apiNode = sample.analysis.nodes.find((node: { kind: string }) => node.kind === "api-call");
    const routeNode = sample.analysis.nodes.find((node: { kind: string }) => node.kind === "route");
    const apiToRouteEdge = sample.analysis.edges.find(
      (edge: { sourceId: string; targetId: string }) => edge.sourceId === apiNode.id && edge.targetId === routeNode.id,
    );
    expect(apiToRouteEdge).toBeTruthy();

    await page.locator(`[data-edge-id="${apiToRouteEdge.id}"]`).click({ force: true });
    const edgeInspector = page.getByTestId("edge-inspector");
    await expect(edgeInspector).toBeVisible();
    await expect(edgeInspector.getByTestId("edge-status-badge")).toHaveText("Confirmed");
    await expect(edgeInspector.getByTestId("edge-commit-sha")).toHaveText("4d79b991d3ed33b49ddba6e765de56a23b57e81d");
    await expect(edgeInspector).toContainText("Intermediate / Supporting evidence");
    await expect(edgeInspector).toContainText("server/app.ts");
    await expect(edgeInspector).toContainText("UTF-16 [");

    // Search architecture elements
    await page.getByTestId("search-input").fill("listProducts");
    await expect(page.getByTestId("filter-count-summary")).toContainText("Showing 1 of 6 nodes · 0 of 5 edges");
    await expect(page.getByTestId("hidden-counts-badge")).toContainText("Hidden by filters: 5 nodes, 5 edges");
    await page.getByTestId("reset-filters-button").click();
    await expect(page.getByTestId("filter-count-summary")).toContainText("Showing 6 of 6 nodes · 5 of 5 edges");

    // Start confirmed request trace from API call node
    await page.getByTestId("graph-node-api-call").click();
    await page.getByTestId("trace-from-node-btn").click();
    const traceResults = page.getByTestId("confirmed-trace-results");
    await expect(traceResults).toBeVisible();
    await expect(traceResults).toContainText("GET http://127.0.0.1:4100/api/products");
    await expect(traceResults).toContainText("GET /api/products");
    await expect(traceResults).toContainText("listProducts");
    await expect(traceResults).toContainText("Product");

    // Filter out Prisma Models and verify trace detects hidden confirmed steps
    await page.getByTestId("layer-filter-prisma-model").click();
    await expect(page.getByTestId("hidden-counts-badge")).toContainText("Hidden by filters: 1 nodes, 1 edges");
    await expect(page.getByTestId("trace-hidden-warning")).toContainText("Product (prisma-model)");
    await page.getByTestId("trace-hidden-warning").getByRole("button", { name: "Show Hidden Trace Steps" }).click();
    await expect(page.getByTestId("trace-hidden-warning")).toBeHidden();

    // Fit View button operates cleanly
    await page.getByRole("button", { name: /fit view/i }).click();

    // View Coverage Dashboard counts
    await page.getByTestId("mode-detailed-btn").click();
    await page.getByTestId("nav-tab-coverage").click();
    const coverage = page.getByTestId("coverage-dashboard");
    await expect(coverage.getByTestId("cov-snapshot-files")).toHaveText("5");
    await expect(coverage.getByTestId("cov-parsed-files")).toHaveText("3");
    await expect(coverage.getByTestId("cov-resolved-edges")).toHaveText("5");
    await expect(coverage.getByTestId("cov-candidate-edges")).toHaveText("0");
    await expect(coverage.getByTestId("cov-unresolved-connections")).toHaveText("0");
    await expect(coverage.getByTestId("archive-skipped-files")).toHaveText("0");

    expect(errors).toEqual([]);
  });

  test("shows statically traced OpenClaw lifecycle events as event flows", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    const analysis = sample.analysis;
    const entry = analysis.nodes[0].source;
    const eventNode = {
      id: "node:openclaw-event",
      kind: "event-hook",
      label: "OpenClaw llm_input",
      source: entry,
      eventName: "llm_input",
      registrationKey: "index.ts:1",
    };
    const callbackNode = {
      id: "node:openclaw-callback",
      kind: "handler",
      label: "onLlmInput",
      source: entry,
      symbol: "onLlmInput",
    };
    const eventEdge = {
      id: "edge:openclaw-event",
      sourceId: eventNode.id,
      targetId: callbackNode.id,
      commitSha: analysis.repository.commitSha,
      relationship: "handles",
      evidence: [entry],
      explanation: 'OpenClaw registers this callback for the "llm_input" lifecycle event.',
      resolution: "resolved",
      confidence: "high",
    };
    const issueCounts = Object.fromEntries(Object.entries(analysis.coverage.issueCounts).map(([layer, counts]) => [
      layer,
      Object.fromEntries(Object.keys(counts as Record<string, number>).map((status) => [status, 0])),
    ]));
    const payload = {
      ...sample,
      analysis: {
        ...analysis,
        nodes: [eventNode, callbackNode],
        edges: [eventEdge],
        unresolved: [],
        expressRoutes: [],
        coverage: {
          ...analysis.coverage,
          resolvedEdges: 1,
          candidateEdges: 0,
          unresolvedConnections: 0,
          databaseOperations: 0,
          entryPoints: { frontend: [], backend: [entry] },
          issueCounts,
          issues: [],
        },
      },
    };
    await page.route("**/api/analyze", (route) => route.fulfill({ json: payload }));
    await page.goto("/explore");
    await page.getByTestId("github-url-input").fill("https://github.com/comet-ml/opik-openclaw");
    await page.getByTestId("analyze-repo-button").click();
    await page.getByTestId("nav-tab-explore").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Event flows");
    await expect(page.getByTestId("journey-list")).toContainText("llm_input Event Flow");
    await expect(page.getByTestId("active-journey-detail")).toContainText("onLlmInput");
    await expect(page.getByTestId("journey-limitation-notice")).toContainText("Runtime event delivery");
  });

  test("traces a backend-only route, reports coverage, and restores it after a failed GitHub request", async ({ page }) => {
    const { analysis } = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    const nodes = analysis.nodes.filter((node: { kind: string }) => node.kind !== "component" && node.kind !== "api-call");
    const ids = new Set(nodes.map((node: { id: string }) => node.id));
    const edges = analysis.edges.filter((edge: { sourceId: string }) => ids.has(edge.sourceId));
    const backend = { ...analysis, nodes, edges, coverage: { ...analysis.coverage, resolvedEdges: edges.length } };

    let callCount = 0;
    await page.route("**/api/analyze", async (route) => {
      callCount += 1;
      if (callCount === 1) {
        await route.fulfill({ json: backend });
      } else {
        await route.fulfill({
          status: 404,
          json: { code: "NOT_PUBLIC", error: "GitHub did not expose this repository as a public repository." },
        });
      }
    });

    await page.setViewportSize({ width: 1360, height: 860 });
    await page.goto("/");

    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/backend");
    await page.getByTestId("analyze-repo-button").click();
    await page.getByTestId("nav-tab-investigate").click();
    await page.getByTestId("nav-tab-architecture").click();

    await page.getByTestId("graph-node-route").click();
    await page.getByTestId("trace-from-node-btn").click();
    await expect(page.getByLabel("Request entry point")).toHaveValue(analysis.expressRoutes[0].routeId);
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("listProducts");

    await page.getByTestId("mode-detailed-btn").click();
    await page.getByTestId("nav-tab-coverage").click();
    await expect(page.getByTestId("coverage-dashboard")).toContainText("1 of 1 discovered Express routes");

    await page.getByRole("button", { name: "Change repository" }).click();
    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/private-repo");
    await page.getByTestId("analyze-repo-button").click();
    await expect(page.getByTestId("error-message")).toContainText("public repository");

    await page.getByRole("button", { name: "Restore Previous Repository" }).click();
    await expect(page.getByTestId("coverage-dashboard")).toContainText("No frontend API calls");
  });

  test("keeps a newer GitHub URL rejection when an earlier slower analysis completes", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });

    await page.route("**/api/analyze", async (route) => {
      await hold;
      await route.fulfill({ json: sample });
    });

    await page.goto("/");
    const req = page.waitForRequest("**/api/analyze");
    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/slow-repo");
    await page.getByTestId("analyze-repo-button").click();
    await req;
    await expect(page.getByTestId("explorer-loading-state")).toBeVisible();

    await page.getByTestId("github-url-input").fill("not-a-github-url");
    await page.getByTestId("analyze-repo-button").click();
    await expect(page.getByTestId("explorer-error-state")).toBeVisible();

    const settled = page.waitForLoadState("networkidle");
    release();
    await settled;
    await expect(page.getByTestId("explorer-error-state")).toContainText("not-a-github-url");
  });

  test("visualizes candidate, ambiguous, unresolved callouts, and separate archive skipped files", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    const baseRepo = sample.analysis.repository;
    const ref = (path: string, line: number) => ({
      repositoryId: baseRepo.id,
      commitSha: baseRepo.commitSha,
      fileId: `file:${path}`,
      path,
      range: {
        start: { offset: (line - 1) * 10, line, column: 1 },
        end: { offset: (line - 1) * 10 + 8, line, column: 9 },
      },
    });

    const apiNode = {
      id: "node:api-multi",
      kind: "api-call",
      label: "GET http://127.0.0.1:4100/known",
      source: ref("app/page.tsx", 2),
      enclosingSymbol: "Page",
      callKey: "fetch:1",
      method: "GET",
      destination: "http://127.0.0.1:4100/known",
    };
    const routeA = {
      id: "node:route-a",
      kind: "route",
      label: "GET /known",
      source: ref("server.ts", 4),
      method: "GET",
      routePath: "/known",
      mountContext: '["app"]',
      registrationKey: '["app","get:/known",1]',
    };
    const routeB = {
      id: "node:route-b",
      kind: "route",
      label: "GET /legacy",
      source: ref("server.ts", 6),
      method: "GET",
      routePath: "/legacy",
      mountContext: '["app"]',
      registrationKey: '["app","get:/legacy",1]',
    };

    const multiStatusEnvelope = {
      repository: sample.repository,
      archive: {
        compressedBytes: 2048,
        expandedBytes: 8192,
        entryCount: 20,
        retainedFileCount: 3,
        skippedFileCount: 7,
      },
      analysis: {
        repository: baseRepo,
        nodes: [apiNode, routeA, routeB],
        edges: [
          {
            id: "edge:ambiguous",
            sourceId: apiNode.id,
            targetId: routeA.id,
            commitSha: baseRepo.commitSha,
            relationship: "calls",
            resolution: "candidate",
            confidence: "medium",
            candidateReason: "multiple-route-matches",
            explanation: "Multiple Express registrations match this fetch.",
            evidence: [apiNode.source, routeA.source],
          },
          {
            id: "edge:legacy-candidate",
            sourceId: apiNode.id,
            targetId: routeB.id,
            commitSha: baseRepo.commitSha,
            relationship: "calls",
            resolution: "candidate",
            confidence: "low",
            explanation: "Legacy candidate edge without candidateReason.",
            evidence: [apiNode.source, routeB.source],
          },
        ],
        unresolved: [
          {
            sourceId: apiNode.id,
            relationship: "calls",
            resolution: "unresolved",
            explanation: "Relative URLs cannot be matched statically.",
            evidence: [apiNode.source],
          },
        ],
        expressRoutes: [],
        coverage: {
          snapshotFiles: 3,
          parsedCodeFiles: 2,
          resolvedEdges: 0,
          candidateEdges: 2,
          unresolvedConnections: 1,
          issueCounts: {
            index: { unsupported: 0, skipped: 0, ambiguous: 0, unresolved: 0 },
            frontend: { unsupported: 0, skipped: 1, ambiguous: 0, unresolved: 0 },
            express: { unsupported: 1, skipped: 0, ambiguous: 0, unresolved: 0 },
            prisma: { unsupported: 0, skipped: 0, ambiguous: 0, unresolved: 0 },
            connections: { unsupported: 0, skipped: 0, ambiguous: 1, unresolved: 1 },
          },
          issues: [
            {
              layer: "frontend",
              status: "skipped",
              reason: "Module-level fetch is outside component trace.",
              evidence: [apiNode.source],
            },
            {
              layer: "express",
              status: "unsupported",
              reason: "Dynamic Express route path.",
              evidence: [ref("server.ts", 8)],
            },
            {
              layer: "connections",
              status: "ambiguous",
              reason: "Multiple Express registrations match.",
              evidence: [apiNode.source, routeA.source],
            },
          ],
        },
      },
    };

    await page.route("**/api/analyze", async (route) => {
      await route.fulfill({ json: multiStatusEnvelope });
    });

    await page.setViewportSize({ width: 1360, height: 860 });
    await page.goto("/");
    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/multi");
    await page.getByTestId("analyze-repo-button").click();

    await page.getByTestId("nav-tab-investigate").click();
    await page.getByTestId("nav-tab-architecture").click();

    // Only 3 nodes exist (no invented node for unresolved!)
    await expect(page.getByTestId("filter-count-summary")).toContainText("Showing 3 of 3 nodes · 2 of 2 edges");
    await expect(page.getByTestId("edge-label-ambiguous")).toContainText("Ambiguous · calls");
    await expect(page.getByTestId("edge-label-candidate")).toContainText("Candidate · calls");
    await expect(page.getByTestId("unresolved-callout")).toContainText("Unresolved (1)");

    // Inspect Ambiguous edge
    await page.getByTestId("edge-label-ambiguous").click({ force: true });
    await expect(page.getByTestId("edge-inspector").getByTestId("edge-status-badge")).toHaveText("Ambiguous");
    await expect(page.getByTestId("edge-inspector")).toContainText("multiple-route-matches");

    // Inspect Unresolved callout via click
    await page.getByTestId("unresolved-callout").click();
    await expect(page.getByTestId("unresolved-detail-card")).toContainText("Relative URLs cannot be matched statically.");

    // Request Trace excludes Candidate and Ambiguous edges and stops at Unresolved
    await page.getByTestId("trace-from-node-btn").click();
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Excluded ambiguous connection");
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Excluded candidate connection");
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Stopped at unresolved calls");

    // Coverage Dashboard keeps Archive skipped files (7) separate from Analysis skipped items (1)
    await page.getByTestId("mode-detailed-btn").click();
    await page.getByTestId("nav-tab-coverage").click();
    await expect(page.getByTestId("cov-skipped-issues")).toHaveText("1");
    await expect(page.getByTestId("cov-unsupported-issues")).toHaveText("1");
    await expect(page.getByTestId("cov-ambiguous-issues")).toHaveText("1");
    await expect(page.getByTestId("archive-skipped-files")).toHaveText("7");
    await expect(page.getByTestId("coverage-issue-item")).toHaveCount(3);
  });

  test("renders cleanly on mobile viewport without horizontal overflow", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    await page.route("**/api/analyze", async (route) => {
      await route.fulfill({ json: sample });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByTestId("analyze-repo-button")).toHaveCSS("transition-duration", "0s");

    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/products");
    await page.getByTestId("analyze-repo-button").click();

    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await page.getByTestId("nav-tab-explore").click();
    await expect(page.getByTestId("explore-journeys-view")).toBeVisible();
    await page.getByTestId("nav-tab-investigate").click();
    await page.getByTestId("nav-tab-database").click();
    await expect(page.getByRole("table")).toContainText("Primary key");
    const databaseOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(databaseOverflow).toBe(false);
    await page.getByTestId("nav-tab-architecture").click();
    await expect(page.getByTestId("architecture-graph-canvas")).toBeVisible();
    await page.getByTestId("nav-tab-overview").click();
    await expect(page.getByTestId("snapshot-overview")).toBeVisible();
    await page.getByTestId("nav-tab-architecture").click();
    await expect(page.getByTestId("architecture-graph-canvas")).toBeVisible();

    const component = await page.getByTestId("graph-node-component").boundingBox();
    const model = await page.getByTestId("graph-node-prisma-model").boundingBox();
    expect(component).toBeTruthy();
    expect(model).toBeTruthy();
    expect(model!.y).toBeGreaterThan(component!.y);
    expect(Math.abs(model!.x - component!.x)).toBeLessThan(1);
    await page.getByTestId("graph-node-component").click();
    await expect(page.getByTestId("node-inspector")).toContainText("ProductsPage");

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow).toBe(false);

    await page.getByTestId("mode-detailed-btn").click();
    await page.getByTestId("nav-tab-trace").click();
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Product");

    await page.getByTestId("nav-tab-coverage").click();
    await expect(page.getByTestId("cov-resolved-edges")).toHaveText("5");
  });

  test("moves map cards with their links and remembers each layout", async ({ page }) => {
    await page.setViewportSize({ width: 1450, height: 920 });
    await page.goto("/");
    await page.getByTestId("sample-architecture").click();
    const card = page.getByTestId("graph-node-component");
    const wrapper = page.locator(".react-flow__node").filter({ has: card });
    const position = () => wrapper.evaluate((el) => el.style.transform);
    await expect(card).toBeVisible();
    const start = await position();
    const nodeId = await card.getAttribute("data-node-id");
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    const edgeId = sample.analysis.edges.find((edge: { sourceId: string }) => edge.sourceId === nodeId).id;
    const path = page.locator(`path.react-flow__edge-path[id="${edgeId}"]`);
    const sourcePort = () => path.evaluate((el) => {
      const point = (el as SVGPathElement).getPointAtLength(0);
      return { x: point.x, y: point.y };
    });
    const before = await sourcePort();
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 32, box.y + box.height / 2 + 44, { steps: 8 });
    await expect.poll(position).not.toBe(start);
    const visibleDragFrames = await wrapper.evaluate(async (element) => {
      const frames: Array<{ connected: boolean; visibility: string; opacity: string }> = [];
      for (let index = 0; index < 8; index += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const style = getComputedStyle(element);
        frames.push({
          connected: element.isConnected,
          visibility: style.visibility,
          opacity: style.opacity,
        });
      }
      return frames;
    });
    expect(visibleDragFrames.every((frame) => frame.connected && frame.visibility === "visible" && frame.opacity === "1")).toBe(true);
    await expect(card).toBeVisible();
    await expect.poll(async () => (await sourcePort()).y).toBeGreaterThan(before.y + 10);
    await page.mouse.up();
    const moved = await position();
    await page.getByTestId("search-input").fill("listProducts");
    await expect(card).toHaveCount(0);
    await page.getByTestId("reset-filters-button").click();
    await expect.poll(position).toBe(moved);

    await page.getByRole("button", { name: "Wide lanes", exact: true }).click();
    await expect.poll(position).toMatch(/^translate\(40px,\s*40px\)$/u);
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    await expect.poll(position).toBe(moved);
    await page.getByTestId("nav-tab-overview").click();
    await page.getByTestId("nav-tab-architecture").click();
    await expect.poll(position).toBe(moved);
    await page.getByRole("button", { name: "Reset positions" }).click();
    await expect.poll(position).toBe(start);
    await expect.poll(async () => (await sourcePort()).x).toBeCloseTo(before.x, 1);
    await expect.poll(async () => (await sourcePort()).y).toBeCloseTo(before.y, 1);
  });

  test("opens the bundled views directly and reloads the sample without a GitHub request", async ({ page }) => {
    const remoteRequests: string[] = [];
    page.on("request", req => { if (req.url().includes("/api/analyze")) remoteRequests.push(req.url()); });
    await page.goto("/");
    await page.getByTestId("sample-trace").click();
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Product");
    await expect(page).toHaveURL(/sample=products/);
    await page.reload();
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await page.getByTestId("nav-tab-investigate").click();
    await page.getByTestId("nav-tab-overview").click();
    await expect(page.getByTestId("overview-total-nodes")).toHaveText("6");
    await page.getByRole("button", { name: "Change repository" }).click();
    await page.getByTestId("sample-coverage").click();
    await expect(page.getByTestId("cov-resolved-edges")).toHaveText("5");
    await page.getByRole("button", { name: "Change repository" }).click();
    await page.getByTestId("sample-architecture").click();
    await expect(page.getByTestId("graph-node-component")).toContainText("ProductsPage");
    expect(remoteRequests).toEqual([]);
  });

  test("uses one repository form and preserves the imports option in a live analysis link", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    await page.route("**/api/analyze", route => route.fulfill({ json: sample }));
    await page.goto("/");
    await page.getByTestId("load-demo-snapshot-btn").click();
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await page.getByTestId("nav-tab-investigate").click();
    await page.getByTestId("nav-tab-overview").click();
    await expect(page.getByTestId("kpi-route-coverage")).toHaveText("100%");
    await page.getByRole("button", { name: "Change repository" }).click();
    await expect(page.getByTestId("github-url-input")).toHaveCount(1);
    await page.getByTestId("include-imports-toggle").click();
    await expect(page.getByTestId("include-imports-toggle")).toHaveAttribute("aria-pressed", "true");
    const url = "https://github.com/codescope-fixtures/products";
    await page.getByTestId("github-url-input").fill(url);
    const request = page.waitForRequest("**/api/analyze");
    await page.getByTestId("analyze-repo-button").click();
    expect((await request).postDataJSON()).toEqual({ url, includeImports: true });
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await page.getByTestId("nav-tab-investigate").click();
    await expect(page.getByTestId("architecture-graph-canvas")).toBeVisible();
    await expect(page).toHaveURL(/imports=1/);
    expect(new URL(page.url()).searchParams.has("sample")).toBe(false);
  });

  test("redirects valid repository analysis from the landing page to the explorer", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    let capturedBody: { url?: string; includeImports?: boolean } | null = null;
    await page.route("**/api/analyze", async (route) => {
      capturedBody = route.request().postDataJSON() as { url?: string; includeImports?: boolean };
      await route.fulfill({ json: sample });
    });

    await page.goto("/");
    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/products");
    await page.getByTestId("analyze-repo-button").click();

    await expect(page).toHaveURL(/\/explore\?repo=https%3A%2F%2Fgithub\.com%2Fcodescope-fixtures%2Fproducts/);
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    expect(capturedBody).toEqual({
      url: "https://github.com/codescope-fixtures/products",
      includeImports: false,
    });
  });

  test("connects in a new tab, updates the original header, and scans a selected private repository", async ({ page, context }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    sample.repository = {
      ...sample.repository,
      owner: "Acme",
      name: "private-service",
      url: "https://github.com/Acme/private-service",
      defaultBranch: "main",
    };
    sample.analysis.repository = {
      ...sample.analysis.repository,
      owner: "Acme",
      name: "private-service",
    };
    let analysisAuthorization = "";
    let analysisBody = "";
    let sessionConnected = false;

    await context.route("**/api/github/session", async (route) => {
      if (route.request().method() === "DELETE") {
        sessionConnected = false;
        await route.fulfill({ json: { connected: false } });
        return;
      }
      await route.fulfill({ json: { connected: sessionConnected, profile: sessionConnected ? { login: "Acme" } : null } });
    });
    await context.route("**/api/github/repositories", async (route) => {
      expect(route.request().headers().authorization).toBeUndefined();
      await route.fulfill({
        json: {
          repositories: [{
            id: 21,
            owner: "Acme",
            name: "private-service",
            fullName: "Acme/private-service",
            private: true,
            defaultBranch: "main",
            url: "https://github.com/Acme/private-service",
          }],
          truncated: false,
        },
      });
    });
    await context.route("**/api/analyze", async (route) => {
      analysisAuthorization = route.request().headers().authorization ?? "";
      analysisBody = route.request().postData() ?? "";
      await route.fulfill({ json: sample });
    });

    await page.goto("/");
    await page.getByTestId("github-url-input").fill("https://github.com/Acme/draft");
    const popup = page.waitForEvent("popup");
    await page.getByRole("link", { name: /Connect GitHub/ }).click();
    const connection = await popup;
    await expect(connection).toHaveURL(/\/connect\/github$/);
    await expect(connection.getByRole("heading", { name: "GitHub connection" })).toBeVisible();
    await expect(connection.getByRole("button", { name: "Use local GitHub account" })).toHaveCount(0);

    // Simulate GitHub's return without installing an app on a real account.
    await context.route("**/api/github/connect", async (route) => {
      sessionConnected = true;
      await route.fulfill({ status: 303, headers: { location: "/connect/github?github=connected" } });
    });
    const closed = connection.waitForEvent("close");
    await connection.getByTestId("connect-github-installation").click();
    await closed;
    await expect(page.getByTestId("browse-github-repositories")).toHaveText("Acme");
    await expect(page.getByTestId("github-url-input")).toHaveValue("https://github.com/Acme/draft");
    await page.getByTestId("browse-github-repositories").click();
    await expect(page.getByTestId("github-repository-list")).toContainText("Acme/private-service");

    const analysisRequest = page.waitForRequest("**/api/analyze");
    await page.getByTestId("github-repository-21").click();
    await analysisRequest;
    await expect(page.getByTestId("repo-name")).toHaveText("Acme/private-service");
    expect(analysisAuthorization).toBe("");
    expect(analysisBody).not.toContain("token");

    await page.getByTestId("browse-github-repositories").click();
    await page.getByTestId("disconnect-github").click();
    await expect(page.getByRole("link", { name: /Connect GitHub/ })).toBeVisible();
  });

  test("waits for the existing session before showing a GitHub action", async ({ page }) => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/github/session", async (route) => {
      await waiting;
      await route.fulfill({ json: { connected: true, profile: null } });
    });
    await page.goto("/explore");
    await expect(page.getByRole("status", { name: "Checking GitHub connection" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Connect GitHub/ })).toHaveCount(0);
    release();
    await expect(page.getByTestId("browse-github-repositories")).toHaveText("GitHub connected");
    await page.reload();
    await expect(page.getByTestId("browse-github-repositories")).toHaveText("GitHub connected");
  });

  test("shows setup errors on the connection page and recovers from a session check failure", async ({ page }) => {
    await page.route("**/api/github/session", route => route.fulfill({ status: 503 }));
    await page.goto("/connect/github");
    await expect(page.getByRole("button", { name: "Retry connection check" })).toBeVisible();
    await page.unroute("**/api/github/session");
    await page.getByRole("button", { name: "Retry connection check" }).click();
    await page.getByTestId("connect-github-installation").click();
    await expect(page).toHaveURL(/\/connect\/github\?github=setup-required$/);
    await expect(page.getByTestId("github-connect-error")).toContainText(/one-time GitHub App setup/i);
    await page.goto("/api/github/setup");
    await expect(page).toHaveURL(/\/connect\/github\?github=setup-failed$/);
    await expect(page.getByTestId("github-connect-error")).toContainText(/complete the connection/i);
  });

  test("renders Understand, Visual Application Map, Main Features, Getting Started, User Journeys, AI fallback, and dark theme", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto("/");
    await page.getByTestId("load-demo-snapshot-btn").click();

    // 1. Default Understand Workspace
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await expect(page.getByTestId("project-identity-section")).toContainText("codescope-fixtures / products");
    await page.getByText("Stack & analysis notes", { exact: true }).click();
    await expect(page.getByTestId("detected-frameworks-list")).toContainText("Express");
    await expect(page.getByTestId("detected-frameworks-list")).toContainText("Prisma");
    await expect(page.getByTestId("summary-provenance-badge")).toContainText("Static analysis");

    // 2. Interactive Visual Application Map & Area Detail Drawer
    await page.getByTestId("app-area-card-product").click();
    const drawer = page.getByTestId("area-detail-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("ProductsPage");
    await expect(drawer).toContainText("GET /api/products");
    await expect(drawer).toContainText("Product");
    await expect(page.getByTestId("ui-navigation-note")).toContainText("not runtime router navigation");

    // 3. Application Overview, Main Features Explorer & Getting Started Guide
    await page.getByRole("button", { name: "Layers", exact: true }).click();
    await expect(page.getByTestId("application-overview-layers")).toContainText("Frontend");
    await page.getByRole("button", { name: "Features", exact: true }).click();
    await expect(page.getByTestId("main-features-explorer")).toContainText("Product Catalog");
    await page.getByRole("button", { name: "Start reading", exact: true }).click();
    await expect(page.getByTestId("getting-started-guide")).toContainText("app/page.tsx");
    await expect(page.getByTestId("getting-started-guide")).toContainText("prisma/schema.prisma");

    // 4. Optional AI Explain endpoint & graceful deterministic fallback / AI mode
    await page.getByTestId("generate-ai-summary-btn").click();
    await expect(page.getByTestId("ai-fallback-notice")).toContainText(/deterministic summary/i);

    await page.route("**/api/understand", async (route) => {
      await route.fulfill({
        json: {
          mode: "ai",
          provider: "gemini",
          model: "gemini-2.5-flash",
          cached: false,
          usedOptionalSnippets: false,
          enhancement: {
            projectSummary: "Gemini explanation: Next.js storefront querying Express API and Prisma Product model.",
            architectureHighlights: ["End-to-end verified catalog route"],
            startingRecommendation: "Start inspecting app/page.tsx.",
            featureNarratives: [{ featureId: "feature:product", summary: "Serves catalog items via /api/products." }],
            uncertaintyStatement: "Static view excludes runtime branches.",
          },
        },
      });
    });
    await page.getByTestId("generate-ai-summary-btn").click();
    await expect(page.getByTestId("summary-provenance-badge")).toContainText("AI Explanation");
    await expect(page.getByTestId("project-plain-summary")).toContainText("Gemini explanation");

    // 5. Explore User Journey Experience
    await page.getByTestId("nav-tab-explore").click();
    await expect(page.getByTestId("explore-journeys-view")).toBeVisible();
    await expect(page.getByTestId("journey-limitation-notice")).toContainText(/router navigation/i);
    await expect(page.getByTestId("journey-timeline")).toContainText("ProductsPage");
    await expect(page.getByTestId("journey-timeline")).toContainText("GET /api/products");
    await expect(page.getByTestId("journey-timeline")).toContainText("Product");
    const journey = page.getByTestId("active-journey-detail");
    const search = page.getByRole("searchbox", { name: "Search request flows" });
    await search.fill("missing request flow");
    await expect(page.getByText("No request flows match these filters")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await search.fill("products");
    await expect(journey.getByRole("heading", { name: "ProductsPage Flow" })).toBeVisible();
    const proof = journey.locator("details").first();
    await proof.getByText("Source evidence").click();
    await expect(proof.getByRole("link").first()).toHaveAttribute("href", /\/blob\/[a-f0-9]{40}\/.+#L\d+/u);
    await journey.getByRole("button", { name: "Inspect in Graph" }).click();
    await expect(page.getByTestId("architecture-graph-canvas").locator(".is-trace-active").first()).toBeVisible();
    await page.getByTestId("nav-tab-explore").click();
    await expect(search).toHaveValue("products");

    // 6. Theme switch updates the workspace palette in both directions
    await page.getByTestId("theme-dark-btn").click();
    await expect(page.locator('.cs-workbench-shell[data-theme="dark"]')).toHaveCount(1);
    await expect(page.getByTestId("theme-dark-btn")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("theme-light-btn").click();
    await expect(page.locator('.cs-workbench-shell[data-theme="light"]')).toHaveCount(1);
    await expect(page.getByTestId("theme-light-btn")).toHaveAttribute("aria-pressed", "true");

    expect(errors).toEqual([]);
  });

  test("theme switch works on the start screen and remembers the selection", async ({ page }) => {
    const sample = JSON.parse(readFileSync(SAMPLE_JSON_PATH, "utf8"));
    await page.route("**/api/github/session", async (route) => {
      await route.fulfill({ json: { connected: true, profile: { login: "codescope-test" } } });
    });
    await page.goto("/");
    await page.getByTestId("theme-dark-btn").click();
    await expect(page.locator(".cs-start-shell")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator(".cs-home")).toHaveCSS("background-color", "rgb(11, 15, 23)");
    await expect(page.locator(".cs-home-title")).toHaveCSS("color", "rgb(194, 204, 218)");
    await expect(page.locator(".cs-brand-mark")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(page.getByTestId("browse-github-repositories")).toHaveCSS("background-color", "rgb(23, 34, 53)");
    await page.reload();
    await expect(page.locator(".cs-start-shell")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByTestId("theme-dark-btn")).toHaveAttribute("aria-pressed", "true");

    await page.route("**/api/analyze", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      await route.fulfill({ json: sample });
    });
    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/products");
    await page.getByTestId("analyze-repo-button").click();
    await expect(page.getByTestId("explorer-loading-state")).toHaveCSS("background-color", "rgb(24, 34, 50)");
    await expect(page.getByTestId("understand-workspace")).toBeVisible();
    await page.goto("/");

    await page.getByTestId("theme-light-btn").click();
    await expect(page.locator(".cs-start-shell")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".cs-home")).toHaveCSS("background-color", "rgb(242, 241, 233)");
    await page.reload();
    await expect(page.locator(".cs-start-shell")).toHaveAttribute("data-theme", "light");
  });
});
