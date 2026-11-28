export type JsonRequestBodyErrorCode = "INVALID_JSON" | "TOO_LARGE";

export class JsonRequestBodyError extends Error {
  constructor(readonly code: JsonRequestBodyErrorCode) {
    super(code === "TOO_LARGE" ? "Request body exceeds the allowed size." : "Request body must contain valid JSON.");
    this.name = "JsonRequestBodyError";
  }
}

export async function readJsonRequestBody(request: Request, maxBytes: number): Promise<unknown> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("JSON request body limit must be a positive safe integer.");
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/u.test(declaredLength)) {
      throw new JsonRequestBodyError("INVALID_JSON");
    }
    if (Number(declaredLength) > maxBytes) {
      await request.body?.cancel().catch(() => {});
      throw new JsonRequestBodyError("TOO_LARGE");
    }
  }

  const reader = request.body?.getReader();
  if (!reader) throw new JsonRequestBodyError("INVALID_JSON");

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > maxBytes - size) {
        await reader.cancel().catch(() => {});
        throw new JsonRequestBodyError("TOO_LARGE");
      }
      size += value.byteLength;
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new JsonRequestBodyError("INVALID_JSON");
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new JsonRequestBodyError("INVALID_JSON");
  }
}
