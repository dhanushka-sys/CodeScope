import { NextResponse } from "next/server";
import { generateProjectUnderstandingEnhancement } from "../../../src/server/ai/gemini-provider";
import { AiValidationError, validateEvidenceRequest } from "../../../src/server/ai/schema";
import { getGitHubAccountSession } from "../../../src/server/github-account";
import { JsonRequestBodyError, readJsonRequestBody } from "../../../src/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_UNDERSTAND_REQUEST_BYTES = 256 * 1024;

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await readJsonRequestBody(request, MAX_UNDERSTAND_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof JsonRequestBodyError && error.code === "TOO_LARGE") {
      return NextResponse.json(
        { code: "REQUEST_TOO_LARGE", error: "Understanding request body exceeds the allowed size." },
        { status: 413, headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(
      { code: "INVALID_JSON", error: "Understand enhancement request body must be valid JSON." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const evidence = validateEvidenceRequest(rawBody);
    const account = getGitHubAccountSession(request);
    const response = await generateProjectUnderstandingEnhancement(
      evidence,
      account ? { cacheScope: account.cacheScope } : {},
    );
    return NextResponse.json(response, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AiValidationError) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: error.message },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(
      { code: "UNDERSTAND_ERROR", error: "Could not prepare project explanation." },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
