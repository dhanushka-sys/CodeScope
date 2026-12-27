import { createHash } from "node:crypto";
import { understandingSummaryCache, type AiSummaryCache } from "./cache";
import { validateAiEnhancementOutput } from "./schema";
import type {
  AiUnderstandResponse,
  AiUnderstandingEnhancement,
  AiUnderstandingEvidenceRequest,
  UnderstandingAiProvider,
} from "./types";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_ORIGIN = "https://generativelanguage.googleapis.com";
const REQUEST_TIMEOUT_MS = 12_000;

function sanitizeModelName(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed || !/^[a-z0-9._-]+$/iu.test(trimmed)) return DEFAULT_GEMINI_MODEL;
  return trimmed;
}

export class GeminiUnderstandingProvider implements UnderstandingAiProvider {
  readonly name = "gemini";

  constructor(
    private readonly apiKey: string,
    readonly model: string = DEFAULT_GEMINI_MODEL,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async generate(evidence: AiUnderstandingEvidenceRequest, signal: AbortSignal): Promise<unknown> {
    const promptPayload = {
      repository: `${evidence.owner}/${evidence.name}`,
      commitSha: evidence.commitSha,
      description: evidence.description,
      applicationType: evidence.applicationType,
      languages: evidence.languages,
      frameworks: evidence.frameworks,
      characteristics: evidence.characteristics,
      uncertaintyNotes: evidence.uncertaintyNotes,
      features: evidence.features,
      ...(evidence.includeOptionalSnippetConsent && evidence.consentedReadmeExcerpt
        ? { consentedReadmeExcerpt: evidence.consentedReadmeExcerpt }
        : {}),
    };

    const instruction = [
      "You are an expert software architect explaining a repository strictly from static AST evidence.",
      "Rules:",
      "1. Never invent screens, APIs, database models, or behaviors that are absent from the supplied JSON.",
      "2. Keep explanations clear and beginner-friendly.",
      "3. Explicitly mention uncertainty if features or endpoints are sparse or unresolved.",
      "4. Output ONLY valid JSON matching:",
      '{"projectSummary": string, "architectureHighlights": string[], "startingRecommendation": string, "featureNarratives": [{"featureId": string, "summary": string}], "uncertaintyStatement": string}',
    ].join("\n");

    const endpoint = `${GEMINI_ORIGIN}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const response = await this.fetcher(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
      signal,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: `${instruction}\n\nVerified Evidence:\n${JSON.stringify(promptPayload)}` }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Gemini API returned HTTP ${response.status}.`);
    }

    const body = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = body.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== "string" || !rawText.trim()) {
      throw new Error("Gemini API response did not include JSON text output.");
    }

    return JSON.parse(rawText);
  }
}

export function deterministicEnhancementFromEvidence(
  evidence: AiUnderstandingEvidenceRequest,
): AiUnderstandingEnhancement {
  const techText = evidence.frameworks.length > 0 ? evidence.frameworks.slice(0, 5).join(", ") : evidence.languages.join(", ") || "source files";
  const featureCount = evidence.features.length;

  const projectSummary = [
    `${evidence.owner}/${evidence.name} is identified as a ${evidence.applicationType} built with ${techText}.`,
    evidence.description ? evidence.description : "No GitHub description was available in the snapshot.",
    featureCount > 0
      ? `Static analysis verified ${featureCount} functional area${featureCount === 1 ? "" : "s"} spanning routes, components, and models.`
      : "No interactive Next.js/Express request chains were matched cleanly; inspect repository modules directly.",
  ].join(" ");

  const architectureHighlights =
    evidence.characteristics.length > 0
      ? evidence.characteristics.slice(0, 5)
      : [`Contains ${evidence.languages.join(", ") || "project"} files analyzed at commit ${evidence.commitSha.slice(0, 7)}.`];

  const firstFeature = evidence.features[0];
  const startingRecommendation = firstFeature
    ? `Begin with "${firstFeature.name}"${firstFeature.entryPoints[0] ? ` starting from ${firstFeature.entryPoints[0]}` : ""}${firstFeature.endpoints[0] ? ` or inspect endpoint ${firstFeature.endpoints[0]}` : ""}.`
    : "Review the repository manifest and top-level directory layout in the Getting Started guide below.";

  const featureNarratives = evidence.features.map((feature) => ({
    featureId: feature.id,
    summary:
      feature.endpoints.length > 0
        ? `Handles ${feature.endpoints.slice(0, 2).join(", ")}${feature.models.length > 0 ? ` and connects to ${feature.models.join(", ")}` : ""}.`
        : feature.entryPoints.length > 0
          ? `Includes UI entry ${feature.entryPoints[0]} with ${feature.confidence} static wiring.`
          : `Grouped under ${feature.name} (${feature.confidence} confidence).`,
  }));

  const uncertaintyStatement =
    evidence.uncertaintyNotes.length > 0
      ? evidence.uncertaintyNotes[0]!
      : "Deterministic summary generated directly from verified AST nodes, resolved edges, and repository manifests.";

  return {
    projectSummary,
    architectureHighlights,
    startingRecommendation,
    featureNarratives,
    uncertaintyStatement,
  };
}

export function resolveConfiguredGeminiProvider(fetcher: typeof fetch = fetch): UnderstandingAiProvider | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const model = sanitizeModelName(process.env.GEMINI_MODEL);
  return new GeminiUnderstandingProvider(key, model, fetcher);
}

export async function generateProjectUnderstandingEnhancement(
  evidence: AiUnderstandingEvidenceRequest,
  options: {
    readonly provider?: UnderstandingAiProvider | null;
    readonly cache?: AiSummaryCache;
    /** Server-verified account scope. Without one, skip both reads and writes. */
    readonly cacheScope?: string;
  } = {},
): Promise<AiUnderstandResponse> {
  const provider = options.provider === undefined ? resolveConfiguredGeminiProvider() : options.provider;
  if (!provider) {
    return {
      mode: "deterministic",
      cached: false,
      usedOptionalSnippets: false,
      enhancement: deterministicEnhancementFromEvidence(evidence),
      notice: "Gemini AI is not configured — showing verified deterministic summary.",
    };
  }

  const cache = options.cache ?? understandingSummaryCache;
  const cacheKey = options.cacheScope
    ? createHash("sha256").update(JSON.stringify([options.cacheScope, provider.name, provider.model, evidence])).digest("hex")
    : undefined;
  const cached = cacheKey && cache.get(cacheKey);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const rawOutput = await provider.generate(evidence, controller.signal);
    const allowedFeatureIds = new Set(evidence.features.map((f) => f.id));
    const enhancement = validateAiEnhancementOutput(rawOutput, allowedFeatureIds);
    const result: AiUnderstandResponse = {
      mode: "ai",
      provider: "gemini",
      model: provider.model,
      cached: false,
      usedOptionalSnippets: Boolean(evidence.includeOptionalSnippetConsent && evidence.consentedReadmeExcerpt),
      enhancement,
    };
    if (cacheKey) cache.set(cacheKey, result);
    return result;
  } catch {
    return {
      mode: "deterministic",
      cached: false,
      usedOptionalSnippets: false,
      enhancement: deterministicEnhancementFromEvidence(evidence),
      notice: "AI enhancement unavailable — using verified deterministic summary.",
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
