import { adaptAnalysisPayload, loadExplorerDataset } from "./adapter";
import type { AnalysisDataSource, ExplorerDataset } from "./types";
import { AnalysisValidationError } from "./validate";
import { normalizeGitHubRepositoryUrl } from "../model/github-url";

export const MAX_LOCAL_FILE_BYTES = 32 * 1024 * 1024;

export class GitHubAnalysisRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "GitHubAnalysisRequestError";
  }
}

export function parseAnalysisJsonText(text: string): unknown {
  if (!text.trim()) {
    throw new AnalysisValidationError("INVALID_JSON", "The selected JSON file is empty.");
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new AnalysisValidationError(
      "INVALID_JSON",
      "The selected file does not contain valid JSON.",
      undefined,
      { cause: error },
    );
  }
}

export function loadAnalysisFromJsonText(text: string, label = "Local JSON"): ExplorerDataset {
  const payload = parseAnalysisJsonText(text);
  return adaptAnalysisPayload(payload, "inline-payload", label);
}

export function createLocalFileDataSource(file: File): AnalysisDataSource {
  return {
    kind: "local-file",
    label: file.name,
    async load() {
      if (file.size > MAX_LOCAL_FILE_BYTES) {
        throw new AnalysisValidationError("FILE_TOO_LARGE", "The explorer accepts analysis files up to 32 MiB.");
      }
      const text = await file.text();
      return parseAnalysisJsonText(text);
    },
  };
}

export function createInlinePayloadDataSource(payload: unknown, label = "Analysis Payload"): AnalysisDataSource {
  return {
    kind: "inline-payload",
    label,
    async load() {
      return payload;
    },
  };
}

export function createGitHubRepositoryDataSource(
  repoUrlInput: string,
  options: {
    readonly includeImports?: boolean;
    readonly fetcher?: typeof fetch;
  } = {},
): AnalysisDataSource {
  const normalized = normalizeGitHubRepositoryUrl(repoUrlInput);
  const fetcher = options.fetcher ?? fetch;

  return {
    kind: "remote-api",
    label: normalized.url,
    async load() {
      const response = await fetcher("/api/analyze", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: normalized.url,
          includeImports: Boolean(options.includeImports),
        }),
      });

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        throw new GitHubAnalysisRequestError(
          "INVALID_RESPONSE",
          `Repository analysis returned an unreadable response (HTTP ${response.status}).`,
          response.status,
          { cause: error },
        );
      }

      if (!response.ok) {
        const record =
          payload !== null && typeof payload === "object" && !Array.isArray(payload)
            ? (payload as Record<string, unknown>)
            : undefined;
        const code = typeof record?.code === "string" ? record.code : `HTTP_${response.status}`;
        const message =
          typeof record?.error === "string"
            ? record.error
            : `GitHub analysis failed with HTTP ${response.status}.`;
        throw new GitHubAnalysisRequestError(code, message, response.status);
      }

      return payload;
    },
  };
}

export async function loadAnalysisFromFile(file: File): Promise<ExplorerDataset> {
  return loadExplorerDataset(createLocalFileDataSource(file));
}
