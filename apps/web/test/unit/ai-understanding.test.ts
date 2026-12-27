import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "../../app/api/understand/route";
import { finishGitHubAccountConnection, GITHUB_ACCOUNT_COOKIE } from "../../src/server/github-account";
import { AiSummaryCache, understandingSummaryCache } from "../../src/server/ai/cache";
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
  const options = { provider: mockProvider, cache, cacheScope: "alice" };
  const first = await generateProjectUnderstandingEnhancement(sampleEvidence(), options);
  const second = await generateProjectUnderstandingEnhancement(sampleEvidence(), options);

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

test("understand POST isolates verified cookies even for simultaneous sign-ins", async (t) => {
  const previousSecret = process.env.GITHUB_SESSION_SECRET;
  const previousKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.GITHUB_SESSION_SECRET;
    else process.env.GITHUB_SESSION_SECRET = previousSecret;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    understandingSummaryCache.clear();
  });
  process.env.GITHUB_SESSION_SECRET = "synthetic-session-secret-for-route-tests";
  process.env.GEMINI_API_KEY = "synthetic-provider-key";
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.href === "https://api.github.com/user") {
      return Response.json({ login: "alice", avatar_url: "https://example.org/avatar", html_url: "https://example.org/alice" });
    }
    assert.equal(url.origin, "https://generativelanguage.googleapis.com");
    calls++;
    const summary = await mockSummaryProvider().generate(sampleEvidence(), new AbortController().signal);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(summary) }] } }] });
  });

  async function issueCookie() {
    const response = await finishGitHubAccountConnection("synthetic-account-token", true);
    const cookie = response.cookies.get(GITHUB_ACCOUNT_COOKIE);
    assert.ok(cookie);
    return cookie.value;
  }

  async function post(cookie?: string, cacheScope = "client-chosen") {
    const headers = new Headers({ "content-type": "application/json", "x-cache-scope": cacheScope });
    if (cookie) headers.set("cookie", GITHUB_ACCOUNT_COOKIE + "=" + cookie);
    const response = await POST(new Request("https://example.org/api/understand", {
      method: "POST", headers, body: JSON.stringify({ ...sampleEvidence(), cacheScope }),
    }));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.mode, "ai");
    return result.cached;
  }

  const expired = await issueCookie();
  now += 13 * 60 * 60 * 1000;
  const first = await issueCookie();
  const second = await issueCookie();
  assert.ok(first !== second);
  assert.equal(await post(first), false);
  assert.equal(await post(first, "different-client-scope"), true);
  assert.equal(await post(second), false, "same account and expiry, different session");
  assert.equal(await post(second), true);
  assert.equal(calls, 2);

  for (const [label, cookie] of [
    ["missing", undefined], ["expired", expired], ["malformed", first + "!"],
    ["tampered", (first[0] === "A" ? "B" : "A") + first.slice(1)],
  ] as const) {
    assert.equal(await post(cookie), false, label);
    assert.equal(await post(cookie), false, label);
  }
  assert.equal(await post(first), true);
  assert.equal(calls, 10);
});

function mockSummaryProvider(): UnderstandingAiProvider {
  return {
    name: "gemini",
    model: "mock-model",
    async generate(evidence) {
      return {
        projectSummary: "Features: " + evidence.features.map((feature) => feature.name).join(", "),
        architectureHighlights: ["UI calls Express directly."],
        startingRecommendation: "Start at ProductsPage.",
        featureNarratives: [],
        uncertaintyStatement: "Static evidence only.",
      };
    },
  };
}

test("same commit with changed evidence gets a fresh summary, then a cache hit", async () => {
  const options = { provider: mockSummaryProvider(), cache: new AiSummaryCache(), cacheScope: "alice" };
  const original = sampleEvidence();
  const changed = validateEvidenceRequest({
    ...original,
    features: original.features.map((feature) => ({ ...feature, name: "Inventory" })),
  });
  await generateProjectUnderstandingEnhancement(original, options);
  const fresh = await generateProjectUnderstandingEnhancement(changed, options);
  assert.equal(fresh.enhancement.projectSummary, "Features: Inventory");
  assert.equal(fresh.cached, false);
  assert.equal((await generateProjectUnderstandingEnhancement(changed, options)).cached, true);
});

test("cache separates account sessions and bypasses unscoped requests", async () => {
  const options = { provider: mockSummaryProvider(), cache: new AiSummaryCache() };
  const run = (cacheScope?: string) => generateProjectUnderstandingEnhancement(sampleEvidence(), {
    ...options, ...(cacheScope ? { cacheScope } : {}),
  });
  assert.equal((await run("alice")).cached, false);
  assert.equal((await run("bob")).cached, false);
  assert.equal((await run()).cached, false);
  assert.equal((await run()).cached, false);
  assert.equal((await run("alice")).cached, true);
});

test("cache respects provider, model, disabled AI, consent and excerpt changes", async () => {
  const provider = mockSummaryProvider();
  const options = { provider, cache: new AiSummaryCache(), cacheScope: "alice" };
  const evidence = sampleEvidence();
  await generateProjectUnderstandingEnhancement(evidence, options);
  for (const variant of [{ ...provider, model: "other-model" }, { ...provider, name: "other" }]) {
    const result = await generateProjectUnderstandingEnhancement(evidence, { ...options, provider: variant });
    assert.equal(result.cached, false);
  }
  const disabled = await generateProjectUnderstandingEnhancement(evidence, { ...options, provider: null });
  assert.equal(disabled.mode, "deterministic");
  for (const consentedReadmeExcerpt of ["", "First description", "Second description"]) {
    const input = validateEvidenceRequest({ ...evidence, includeOptionalSnippetConsent: true, consentedReadmeExcerpt });
    assert.equal((await generateProjectUnderstandingEnhancement(input, options)).cached, false);
  }
});
