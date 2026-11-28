import type {
  AiFeatureEvidenceSummary,
  AiFeatureNarrative,
  AiUnderstandingEnhancement,
  AiUnderstandingEvidenceRequest,
} from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function trimmedString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

function stringArray(value: unknown, maxItems: number, maxLen: number): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const result: string[] = [];
  for (const item of value) {
    const str = trimmedString(item, maxLen);
    if (!str) return null;
    result.push(str);
  }
  return result;
}

export class AiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiValidationError";
  }
}

export function validateEvidenceRequest(input: unknown): AiUnderstandingEvidenceRequest {
  if (!isRecord(input)) {
    throw new AiValidationError("Understanding request body must be an object.");
  }

  const repositoryId = trimmedString(input.repositoryId, 120);
  const owner = trimmedString(input.owner, 120);
  const name = trimmedString(input.name, 160);
  const commitSha = trimmedString(input.commitSha, 64);
  const applicationType = trimmedString(input.applicationType, 200);

  if (!repositoryId || !owner || !name || !commitSha || !/^[a-f0-9]{40}$/iu.test(commitSha) || !applicationType) {
    throw new AiValidationError("Repository identity metadata is incomplete or invalid.");
  }

  const description =
    input.description === null || input.description === undefined
      ? null
      : trimmedString(input.description, 800);
  if (input.description !== null && input.description !== undefined && description === null) {
    throw new AiValidationError("Repository description is invalid.");
  }

  const languages = stringArray(input.languages, 20, 80);
  const frameworks = stringArray(input.frameworks, 30, 80);
  const characteristics = stringArray(input.characteristics, 15, 240);
  const uncertaintyNotes = stringArray(input.uncertaintyNotes, 15, 320);

  if (!languages || !frameworks || !characteristics || !uncertaintyNotes) {
    throw new AiValidationError("Structured evidence arrays are invalid or exceed limits.");
  }

  if (!Array.isArray(input.features) || input.features.length > 25) {
    throw new AiValidationError("Features list is invalid or too large.");
  }

  const features: AiFeatureEvidenceSummary[] = [];
  for (const rawFeature of input.features) {
    if (!isRecord(rawFeature)) {
      throw new AiValidationError("Feature summary entry must be an object.");
    }
    const id = trimmedString(rawFeature.id, 120);
    const featureName = trimmedString(rawFeature.name, 160);
    const confidence = rawFeature.confidence;
    if (
      !id ||
      !featureName ||
      (confidence !== "confirmed" && confidence !== "partial" && confidence !== "inferred")
    ) {
      throw new AiValidationError("Feature summary item contains invalid identity or confidence.");
    }
    const entryPoints = stringArray(rawFeature.entryPoints, 15, 160);
    const endpoints = stringArray(rawFeature.endpoints, 20, 160);
    const models = stringArray(rawFeature.models, 15, 120);
    const gaps = stringArray(rawFeature.gaps, 12, 260);
    if (!entryPoints || !endpoints || !models || !gaps) {
      throw new AiValidationError("Feature evidence arrays are invalid.");
    }
    features.push({ id, name: featureName, confidence, entryPoints, endpoints, models, gaps });
  }

  const includeOptionalSnippetConsent = input.includeOptionalSnippetConsent === true;
  let consentedReadmeExcerpt: string | undefined;
  if (includeOptionalSnippetConsent && typeof input.consentedReadmeExcerpt === "string") {
    const cleaned = input.consentedReadmeExcerpt.trim();
    if (cleaned.length > 0) {
      consentedReadmeExcerpt = cleaned.slice(0, 800);
    }
  }

  return {
    repositoryId,
    owner,
    name,
    commitSha: commitSha.toLowerCase(),
    description,
    applicationType,
    languages,
    frameworks,
    characteristics,
    uncertaintyNotes,
    features,
    includeOptionalSnippetConsent,
    ...(consentedReadmeExcerpt ? { consentedReadmeExcerpt } : {}),
  };
}

export function validateAiEnhancementOutput(
  raw: unknown,
  allowedFeatureIds: ReadonlySet<string>,
): AiUnderstandingEnhancement {
  if (!isRecord(raw)) {
    throw new AiValidationError("AI response must be a JSON object.");
  }

  const projectSummary = trimmedString(raw.projectSummary, 900);
  const startingRecommendation = trimmedString(raw.startingRecommendation, 500);
  const uncertaintyStatement = trimmedString(raw.uncertaintyStatement, 500);
  const architectureHighlights = stringArray(raw.architectureHighlights, 6, 220);

  if (!projectSummary || !startingRecommendation || !uncertaintyStatement || !architectureHighlights || architectureHighlights.length === 0) {
    throw new AiValidationError("AI response omitted required structured explanation fields.");
  }

  if (!Array.isArray(raw.featureNarratives) || raw.featureNarratives.length > 25) {
    throw new AiValidationError("AI featureNarratives must be an array.");
  }

  const featureNarratives: AiFeatureNarrative[] = [];
  for (const item of raw.featureNarratives) {
    if (!isRecord(item)) {
      throw new AiValidationError("AI feature narrative item must be an object.");
    }
    const featureId = trimmedString(item.featureId, 120);
    const summary = trimmedString(item.summary, 420);
    if (!featureId || !summary) {
      throw new AiValidationError("AI feature narrative item missing featureId or summary.");
    }
    if (allowedFeatureIds.has(featureId)) {
      featureNarratives.push({ featureId, summary });
    }
  }

  return {
    projectSummary,
    architectureHighlights,
    startingRecommendation,
    featureNarratives,
    uncertaintyStatement,
  };
}
