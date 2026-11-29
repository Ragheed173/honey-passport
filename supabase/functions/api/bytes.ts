import { ApiError } from "./errors.ts";
import type { EvidenceKind, EvidenceMime } from "../_shared/contracts.ts";

export async function readBytes(
  message: Pick<Request, "headers" | "body">,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(message.headers.get("content-length")) > limit) {
    throw new ApiError(413, "body_too_large", "The request body exceeds the size limit.");
  }
  if (!message.body) return new Uint8Array();
  const reader = message.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new ApiError(413, "body_too_large", "The request body exceeds the size limit.");
      }
      parts.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

export function matchesEvidence(
  bytes: Uint8Array,
  mime: EvidenceMime,
  kind: EvidenceKind,
): boolean {
  const at = (offset: number, signature: readonly number[]) =>
    signature.every((octet, index) => bytes[offset + index] === octet);
  if (kind === "lab_report") return mime === "application/pdf" && at(0, [37, 80, 68, 70, 45]);
  if (mime === "image/jpeg") return at(0, [255, 216, 255]);
  if (mime === "image/png") return at(0, [137, 80, 78, 71, 13, 10, 26, 10]);
  if (mime === "image/webp") return at(0, [82, 73, 70, 70]) && at(8, [87, 69, 66, 80]);
  return false;
}
