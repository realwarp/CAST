import type { StoredFile } from "@cast/shared";
import { FileStatus } from "@cast/shared";
import {
  DeliveryRepository,
  FileStore,
  FileTooLargeError,
} from "@cast/core";
import { HttpError, payloadTooLarge } from "./config";
import { detectFormat, extensionOf, refineZipFormat } from "./format";
import { Readable, Transform } from "node:stream";
import { randomUUID } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * File ingestion service: the only path by which content enters a delivery.
 *
 * Guarantees (docs/SECURITY.md):
 *  - per-file size cap enforced while streaming to disk,
 *  - per-delivery file count and total size caps,
 *  - filenames sanitized (traversal/drive/UNC/control chars neutralized),
 *  - format detected from magic bytes (extension never selects the parser),
 *  - duplicate content detected via SHA-256 and flagged rather than duplicated.
 */

export interface IngestLimits {
  maxFileBytes: number;
  maxFilesPerDelivery: number;
  maxPackageBytes: number;
}

export interface IngestResult {
  file: StoredFile;
  /** True when the content (SHA-256) was already present in this delivery. */
  duplicate: boolean;
  /** True when the requested name/path was modified for safety. */
  nameSanitized: boolean;
}

/** How many leading bytes we collect to sniff the format. */
const MAGIC_PEEK_BYTES = 512;

export class IngestService {
  /** Lower-cased paths being written right now (guards two uploads racing for one path). */
  private inFlight = new Set<string>();

  constructor(
    private repo: DeliveryRepository,
    private store: FileStore,
    private limits: IngestLimits,
  ) {}

  /**
   * Ingest one file stream into a delivery under `untrustedPath` (client-supplied
   * display path, e.g. "Brand_Guidelines.pptx" or "docs/logo.png").
   */
  async ingestFile(
    deliveryId: string,
    untrustedPath: string,
    stream: Readable,
  ): Promise<IngestResult> {
    const delivery = this.repo.getDelivery(deliveryId);
    if (!delivery) throw new HttpError(404, "not_found", "Delivery not found");

    const existing = this.repo.listFiles(deliveryId);
    if (existing.length >= this.limits.maxFilesPerDelivery) {
      throw payloadTooLarge(
        `This delivery already holds ${existing.length} files (limit ${this.limits.maxFilesPerDelivery}).`,
      );
    }
    const totalBytes = existing.reduce((sum, f) => sum + f.size, 0);

    // Never let a second file land on a path that already holds bytes: the first
    // file's recorded SHA-256 must stay true. Compared case-insensitively (Windows).
    const safe = this.store.safeRelativePath(`${deliveryId}/${untrustedPath}`);
    const finalRel = safe.path;
    // "..", "." and the like sanitise down to the delivery directory itself (F8).
    if (finalRel.length <= deliveryId.length + 1) {
      throw new HttpError(400, "bad_request", `"${untrustedPath}" is not a usable file name.`);
    }
    const key = finalRel.toLowerCase();
    if (
      this.inFlight.has(key) ||
      existing.some((f) => `${deliveryId}/${f.path}`.toLowerCase() === key)
    ) {
      throw new HttpError(
        409,
        "path_exists",
        `A file already exists at "${finalRel.slice(deliveryId.length + 1)}". Rename it or remove the earlier file first.`,
      );
    }
    this.inFlight.add(key);
    try {
      return await this.writeAndRecord(
        deliveryId,
        untrustedPath,
        stream,
        existing,
        totalBytes,
        finalRel,
        safe.modified,
      );
    } finally {
      this.inFlight.delete(key);
    }
  }

  private async writeAndRecord(
    deliveryId: string,
    untrustedPath: string,
    stream: Readable,
    existing: StoredFile[],
    totalBytes: number,
    finalRel: string,
    nameSanitized: boolean,
  ): Promise<IngestResult> {

    // Tee the leading bytes for format sniffing while the data flows to storage.
    const head: Buffer[] = [];
    let collected = 0;
    const peeker = new Transform({
      transform(chunk: Buffer, _enc, callback) {
        if (collected < MAGIC_PEEK_BYTES) {
          head.push(chunk);
          collected += chunk.length;
        }
        callback(null, chunk);
      },
    });

    // Write to a temp name; rename into place only once complete and within caps.
    const tempRel = `${deliveryId}/_incoming-${randomUUID()}`;
    let info;
    try {
      info = await this.store.writeStream(
        tempRel,
        stream.pipe(peeker),
      );
    } catch (err) {
      if (err instanceof FileTooLargeError) {
        throw payloadTooLarge(
          `File exceeds the maximum allowed size (${this.limits.maxFileBytes} bytes).`,
        );
      }
      throw err;
    }

    if (totalBytes + info.bytes > this.limits.maxPackageBytes) {
      // Roll back the stored file to keep the package within its cap.
      await this.store
        .remove(tempRel)
        .catch(() => undefined);
      throw payloadTooLarge(
        `Storing this file would exceed the delivery package size limit (${this.limits.maxPackageBytes} bytes).`,
      );
    }

    try {
      const dest = join(this.store.root, finalRel);
      await mkdir(dirname(dest), { recursive: true });
      await rename(info.absolutePath, dest);
    } catch (err) {
      await this.store.remove(tempRel).catch(() => undefined);
      throw err;
    }

    const headBuf = Buffer.concat(head);
    const detected = refineZipFormat(
      detectFormat(headBuf),
      extensionOf(untrustedPath),
    );

    const duplicate = existing.some((f) => f.sha256 === info.sha256);

    const file = this.repo.addFile(deliveryId, {
      name: finalRel.split("/").pop() ?? finalRel,
      path: finalRel.slice(deliveryId.length + 1),
      format: detected.mime,
      extension: extensionOf(untrustedPath),
      size: info.bytes,
      sha256: info.sha256,
      status: duplicate ? FileStatus.Rejected : FileStatus.Stored,
      error: duplicate
        ? "Duplicate content (identical SHA-256) already in this delivery"
        : null,
      importedAt: new Date().toISOString(),
    });

    this.repo.recordAudit(
      deliveryId,
      duplicate ? "file_rejected_duplicate" : "file_imported",
      file.path,
    );

    return { file, duplicate, nameSanitized };
  }

  /** Remove a file record and its stored content from a delivery. */
  async removeFile(deliveryId: string, fileId: string): Promise<boolean> {
    const file = this.repo.getFile(fileId);
    if (!file) return false;
    // Verify the file belongs to this delivery before touching storage.
    const owns = this.repo
      .listFiles(deliveryId)
      .some((f) => f.id === fileId);
    if (!owns) return false;
    await this.store.remove(`${deliveryId}/${file.path}`).catch(() => undefined);
    this.repo.removeFile(fileId);
    this.repo.recordAudit(deliveryId, "file_removed", file.path);
    return true;
  }
}
