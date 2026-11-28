export interface AiFeatureEvidenceSummary {
  readonly id: string;
  readonly name: string;
  readonly confidence: "confirmed" | "partial" | "inferred";
  readonly entryPoints: readonly string[];
  readonly endpoints: readonly string[];
  readonly models: readonly string[];
  readonly gaps: readonly string[];
}

export interface AiUnderstandingEvidenceRequest {
  readonly repositoryId: string;
  readonly owner: string;
  readonly name: string;
  readonly commitSha: string;
  readonly description: string | null;
  readonly applicationType: string;
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
  readonly characteristics: readonly string[];
  readonly uncertaintyNotes: readonly string[];
  readonly features: readonly AiFeatureEvidenceSummary[];
  readonly includeOptionalSnippetConsent: boolean;
  readonly consentedReadmeExcerpt?: string;
}

export interface AiFeatureNarrative {
  readonly featureId: string;
  readonly summary: string;
}

export interface AiUnderstandingEnhancement {
  readonly projectSummary: string;
  readonly architectureHighlights: readonly string[];
  readonly startingRecommendation: string;
  readonly featureNarratives: readonly AiFeatureNarrative[];
  readonly uncertaintyStatement: string;
}

export interface AiUnderstandResponse {
  readonly mode: "ai" | "deterministic";
  readonly provider?: "gemini";
  readonly model?: string;
  readonly cached: boolean;
  readonly usedOptionalSnippets: boolean;
  readonly enhancement: AiUnderstandingEnhancement;
  readonly notice?: string;
}

export interface UnderstandingAiProvider {
  readonly name: string;
  readonly model: string;
  generate(evidence: AiUnderstandingEvidenceRequest, signal: AbortSignal): Promise<unknown>;
}
