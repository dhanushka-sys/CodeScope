import { NextResponse } from "next/server";
import { generateProjectUnderstandingEnhancement } from "../../../src/server/ai/gemini-provider";
import { AiValidationError, validateEvidenceRequest } from "../../../src/server/ai/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", error: "Understand enhancement request body must be valid JSON." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const evidence = validateEvidenceRequest(rawBody);
    const response = await generateProjectUnderstandingEnhancement(evidence);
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
