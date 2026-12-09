import type { IncomingMessage } from "node:http";
import Busboy from "@fastify/busboy";
import type { BusboyHeaders } from "@fastify/busboy";
import type { Readable } from "node:stream";
import { badRequest, HttpError, payloadTooLarge, unsupportedMedia } from "./config";

/**
 * Streaming multipart/form-data parsing over node:http requests.
 *
 * busboy requires every file part's stream to be consumed while it arrives,
 * otherwise parsing never completes. So this module does NOT buffer parts and
 * return them after the fact — it hands each part to `onFile` the moment it
 * starts arriving, and the caller (the ingest pipeline) pipes it straight to
 * disk with backpressure. Parts are processed sequentially in arrival order.
 *
 * Security notes:
 *  - Field count/size and part counts are capped.
 *  - Client-supplied filenames are untrusted display strings; sanitization
 *    happens inside the ingest service before anything touches disk.
 *  - Per-file size limits are NOT set here on purpose: busboy would silently
 *    truncate the stream and we would store a partial file. The ingest
 *    pipeline enforces real byte-counted limits mid-stream and cleans up.
 *  - Parts with no filename (e.g. an empty file input) are drained and
 *    discarded so parsing can continue.
 */

export interface FilePart {
  /** Form field the part arrived under. */
  fieldname: string;
  /** Client-supplied filename (untrusted; display only). */
  filename: string;
  /** Client-supplied MIME type (untrusted). */
  contentType: string | null;
  /** The part's bytes, streaming. Must be consumed by the caller. */
  stream: Readable;
}

const MAX_FIELDS = 32;
const MAX_FILE_PARTS = 256;
const MAX_PARTS = 320;
const MAX_FIELD_BYTES = 64 * 1024;

/**
 * Parse a multipart request, invoking `onFile` for each file part as it
 * arrives. Resolves with the collected text fields once the request is fully
 * parsed and every file has settled. Rejects with an HttpError for malformed
 * uploads, or rethrows the first error raised by `onFile` (aborting the parse).
 */
export async function streamMultipart(
  req: IncomingMessage,
  onFile: (part: FilePart) => Promise<void>,
): Promise<Map<string, string>> {
  const contentType = req.headers["content-type"];
  if (!contentType || !contentType.toLowerCase().includes("multipart/form-data")) {
    throw unsupportedMedia("Expected a multipart/form-data upload");
  }

  let busboy;
  try {
    busboy = Busboy({
      headers: req.headers as BusboyHeaders,
      // Keep folder paths ("docs/a.pdf"); the ingest service sanitizes them.
      preservePath: true,
      limits: {
        fields: MAX_FIELDS,
        fieldSize: MAX_FIELD_BYTES,
        // One more than the cap, so an extra file is seen and rejected, not dropped.
        files: MAX_FILE_PARTS + 1,
        parts: MAX_PARTS,
      },
    });
  } catch {
    throw badRequest("Malformed multipart request");
  }

  const fields = new Map<string, string>();
  let failure: unknown;
  let failed = false;
  let fileCount = 0;

  // Settled when the request body has been fully parsed (or parsing was
  // aborted after an onFile error).
  let finishParse!: () => void;
  let abortParse!: (err: unknown) => void;
  const parsed = new Promise<void>((resolve, reject) => {
    finishParse = resolve;
    abortParse = reject;
  });

  // Sequential per-file work; each ingest pipes its part's stream to disk.
  let queue: Promise<void> = Promise.resolve();

  busboy.on("field", (name: string, value: string) => {
    fields.set(name, value);
  });

  busboy.on(
    "file",
    (
      fieldname: string,
      stream: Readable & { truncated?: boolean },
      filename: string,
      _transferEncoding: string,
      mimeType: string,
    ) => {
      if (++fileCount > MAX_FILE_PARTS) {
        const err = payloadTooLarge(
          `Too many files in one upload (limit ${MAX_FILE_PARTS}). Files before the limit may already be stored; upload the rest in a separate request.`,
        );
        failed = true;
        failure ??= err;
        stream.resume();
        req.unpipe(busboy);
        busboy.destroy();
        abortParse(err);
        return;
      }
      if (failed || !filename) {
        // Nothing to store — drain the part so busboy can continue.
        stream.resume();
        return;
      }
      queue = queue
        .then(() => {
          if (failed) return;
          return onFile({
            fieldname,
            filename,
            contentType: mimeType || null,
            stream,
          });
        })
        .catch((err: unknown) => {
          failed = true;
          failure ??= err;
          // Stop parsing the rest of the upload.
          stream.destroy();
          req.unpipe(busboy);
          busboy.destroy();
          abortParse(err);
        });
    },
  );

  busboy.on("error", (err: unknown) => {
    abortParse(
      new HttpError(
        400,
        "bad_request",
        `Malformed multipart upload: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  });

  busboy.on("finish", () => finishParse());

  req.on("aborted", () => {
    abortParse(new HttpError(400, "bad_request", "Upload aborted by client"));
  });
  req.on("error", (err: Error) => {
    abortParse(
      new HttpError(
        400,
        "bad_request",
        `Upload stream failed: ${err.message}`,
      ),
    );
  });

  req.pipe(busboy);

  try {
    await parsed;
  } catch (err) {
    // Make sure no in-flight ingest work dangles before surfacing the error.
    await queue.catch(() => undefined);
    throw err;
  }
  await queue;

  if (failed && failure !== undefined) {
    throw failure;
  }
  return fields;
}
