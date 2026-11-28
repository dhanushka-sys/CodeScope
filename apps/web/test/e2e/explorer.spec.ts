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

  test("server /api/analyze rejects non-GitHub URLs with HTTP 400", async ({ request }) => {
    const res = await request.post("/api/analyze", {
      data: { url: "https://gitlab.com/acme/demo" },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("invalid_url");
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
    await expect(page.getByTestId("kpi-confirmed-edges")).toContainText("5");
    await expect(page.getByTestId("kpi-route-coverage")).toContainText("100%");
    await expect(page.getByTestId("kpi-parsed-files")).toContainText("3/5");
    await expect(page.getByTestId("overview-total-nodes")).toHaveText("6");
    await expect(page.getByTestId("overview-connections-table")).toContainText("Product");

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
    await page.getByTestId("nav-tab-architecture").click();

    await page.getByTestId("graph-node-route").click();
    await page.getByTestId("trace-from-node-btn").click();
    await expect(page.getByLabel("Request entry point")).toHaveValue(analysis.expressRoutes[0].routeId);
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("listProducts");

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
    await expect(page.locator(".cs-model img")).toHaveCSS("animation-name", "none");

    await page.getByTestId("github-url-input").fill("https://github.com/codescope-fixtures/products");
    await page.getByTestId("analyze-repo-button").click();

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

    await page.getByTestId("nav-tab-trace").click();
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Product");

    await page.getByTestId("nav-tab-coverage").click();
    await expect(page.getByTestId("cov-resolved-edges")).toHaveText("5");
  });

  test("opens the bundled views directly and reloads the sample without a GitHub request", async ({ page }) => {
    const remoteRequests: string[] = [];
    page.on("request", req => { if (req.url().includes("/api/analyze")) remoteRequests.push(req.url()); });
    await page.goto("/");
    await page.getByTestId("sample-trace").click();
    await expect(page.getByTestId("confirmed-trace-results")).toContainText("Product");
    await expect(page).toHaveURL(/sample=products/);
    await page.reload();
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
    await expect(page.getByTestId("snapshot-overview")).toBeVisible();
    await expect(page).toHaveURL(/imports=1/);
    expect(new URL(page.url()).searchParams.has("sample")).toBe(false);
  });
});
