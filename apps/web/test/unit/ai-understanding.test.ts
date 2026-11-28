import assert from "node:assert/strict";
import test from "node:test";
import { AiSummaryCache } from "../../src/server/ai/cache";
import { GeminiUnderstandingProvider, generateProjectUnderstandingEnhancement } from "../../src/server/ai/gemini-provider";
import { AiValidationError, validateAiEnhancementOutput, validateEvidenceRequest } from "../../src/server/ai/schema";
import type { AiUnderstandingEvidenceRequest, UnderstandingAiProvider } from "../../src/server/ai/types";

function sampleEvidence(): AiUnderstandingEvidenceRequest {
  return validateEvidenceRequest({
    repositoryId: "github:85421",
    owner: "codescope-fixtures",
    name: "products",
    commitSha: "4d79b991d3ed33b49ddba6e765de56a23b57e81d",
    description: "Sample storefront",
    applicationType: "Full-stack Web Application",
    languages: ["TypeScript (3)"],
    frameworks: ["Next.js", "Express", "Prisma"],
    characteristics: ["Confirmed UI to Prisma request chain"],
    uncertaintyNotes: [],
    features: [
      {
        id: "feature:product",
        name: "Product Catalog",
        confidence: "confirmed",
        entryPoints: ["ProductsPage"],
        endpoints: ["GET /api/products"],
        models: ["Product"],
        gaps: [],
      },
    ],
    includeOptionalSnippetConsent: false,
  });
}

test("AI schema validation rejects invalid commit SHA and strips unrecognized featureIds", () => {
  assert.throws(
    () =>
      validateEvidenceRequest({
        ...sampleEvidence(),
        commitSha: "short",
      }),
    AiValidationError,
  );

  const parsed = validateAiEnhancementOutput(
    {
      projectSummary: "Verified Next + Express catalog app.",
      architectureHighlights: ["Uses Express routes backed by Prisma"],
      startingRecommendation: "Open app/page.tsx first.",
      featureNarratives: [
        { featureId: "feature:product", summary: "Serves product catalog listings." },
        { featureId: "feature:hallucinated", summary: "Fake payment workflow." },
      ],
      uncertaintyStatement: "UI router navigation not statically modeled.",
    },
    new Set(["feature:product"]),
  );

  assert.equal(parsed.featureNarratives.length, 1);
  assert.equal(parsed.featureNarratives[0]?.featureId, "feature:product");
});

test("AI enhancement falls back cleanly to deterministic mode when no provider is configured", async () => {
  const response = await generateProjectUnderstandingEnhancement(sampleEvidence(), {
    provider: null,
    cache: new AiSummaryCache(),
  });

  assert.equal(response.mode, "deterministic");
  assert.equal(response.cached, false);
  assert.match(response.enhancement.projectSummary, /codescope-fixtures\/products/);
  assert.match(response.notice ?? "", /not configured/i);
});

test("Gemini API key is sent in a header and never in the request URL", async () => {
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    assert.equal(url.searchParams.has("key"), false);
    assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "test-gemini-key");
    return Response.json({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              projectSummary: "Verified summary.",
              architectureHighlights: ["Verified architecture."],
              startingRecommendation: "Start at ProductsPage.",
              featureNarratives: [{ featureId: "feature:product", summary: "Lists products." }],
              uncertaintyStatement: "Static analysis is limited to detected request chains.",
            }),
          }],
        },
      }],
    });
  };
  const provider = new GeminiUnderstandingProvider("test-gemini-key", "gemini-2.5-flash", fetcher);

  const result = await provider.generate(sampleEvidence(), new AbortController().signal);
  assert.equal((result as { projectSummary: string }).projectSummary, "Verified summary.");
});

test("AI enhancement caches validated Gemini responses and falls back cleanly on provider errors", async () => {
  let calls = 0;
  const mockProvider: UnderstandingAiProvider = {
    name: "gemini",
    model: "gemini-2.5-flash",
    async generate() {
      calls += 1;
      return {
        projectSummary: "Gemini verified explanation of catalog storefront.",
        architectureHighlights: ["UI calls Express route directly"],
        startingRecommendation: "Start at ProductsPage.",
        featureNarratives: [{ featureId: "feature:product", summary: "Lists catalog items from PostgreSQL." }],
        uncertaintyStatement: "Static analysis covers confirmed GET endpoint only.",
      };
    },
  };

  const cache = new AiSummaryCache();
  const first = await generateProjectUnderstandingEnhancement(sampleEvidence(), { provider: mockProvider, cache });
  const second = await generateProjectUnderstandingEnhancement(sampleEvidence(), { provider: mockProvider, cache });

  assert.equal(first.mode, "ai");
  assert.equal(first.cached, false);
  assert.equal(second.mode, "ai");
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  const brokenProvider: UnderstandingAiProvider = {
    name: "gemini",
    model: "gemini-2.5-flash",
    async generate() {
      throw new Error("429 quota exceeded");
    },
  };

  const fallback = await generateProjectUnderstandingEnhancement(sampleEvidence(), {
    provider: brokenProvider,
    cache: new AiSummaryCache(),
  });
  assert.equal(fallback.mode, "deterministic");
  assert.match(fallback.notice ?? "", /AI enhancement unavailable/i);
  assert.doesNotMatch(fallback.notice ?? "", /429 quota exceeded/);
});
