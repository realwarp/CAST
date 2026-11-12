import { createHash } from "node:crypto";
import { Readable } from "node:stream";

/**
 * SHA-256 helpers for content-addressed file identity.
 *
 * CAST hashes every imported file so it can:
 *  - detect duplicate content across a delivery,
 *  - put verifiable digests into the release manifest,
 *  - reference files by digest rather than by server path.
 */

/** Compute the SHA-256 hex digest of a buffer. */
export function sha256Buffer(buf: Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Compute the SHA-256 hex digest of a stream, enforcing a maximum byte length.
 * Throws if the stream exceeds `maxBytes` (guards against oversized uploads).
 */
export async function sha256Stream(
  stream: Readable,
  maxBytes: number,
): Promise<{ digest: string; bytes: number }> {
  const hash = createHash("sha256");
  let bytes = 0;

  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buf.length;
    if (bytes > maxBytes) {
      throw new SizeLimitError(maxBytes);
    }
    hash.update(buf);
  }

  return { digest: hash.digest("hex"), bytes };
}

export class SizeLimitError extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`Content exceeds the maximum allowed size of ${maxBytes} bytes`);
    this.name = "SizeLimitError";
    this.maxBytes = maxBytes;
  }
}
