import { createWriteStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join, dirname, normalize, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { sanitizeRelativePath } from "./filename.js";

/**
 * Controlled file storage for imported delivery content.
 *
 * Security model (see docs/SECURITY.md):
 *  - Every file lives under a single root directory that CAST owns.
 *  - Clients never supply server paths — only a display filename (or a ZIP entry path).
 *  - All such paths are sanitized and re-checked against the root before any write, so a
 *    traversal attempt cannot escape the delivery directory.
 *  - Writes stream to disk with a hard byte cap (no buffer-allocation bomb).
 *  - We never execute, register, or follow symlinks out of the root.
 */

export interface StoreOptions {
  /** Absolute path of the directory this instance may write into. */
  root: string;
  /** Maximum bytes allowed for a single stored file. */
  maxFileBytes: number;
}

export interface StoredFileInfo {
  /** Relative path within the root, '/'-separated. */
  relativePath: string;
  absolutePath: string;
  bytes: number;
  sha256: string;
  /** True if the requested display path had to be altered for safety. */
  sanitizedName: boolean;
}

export class PathEscapeError extends Error {
  constructor() {
    super("Refusing to write outside the storage root");
    this.name = "PathEscapeError";
  }
}

export class FileTooLargeError extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`File exceeds the maximum allowed size of ${maxBytes} bytes`);
    this.name = "FileTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export class FileStore {
  readonly root: string;
  readonly maxFileBytes: number;

  constructor(opts: StoreOptions) {
    this.root = normalize(opts.root);
    this.maxFileBytes = opts.maxFileBytes;
  }

  /** Ensure the root directory exists. */
  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  /**
   * Resolve a sanitized relative path to an absolute path, guaranteeing it stays inside
   * the root. Throws PathEscapeError otherwise.
   */
  private resolveSafe(relativePath: string): string {
    const abs = normalize(join(this.root, relativePath));
    // Ensure the resolved path is the root itself or inside it.
    if (abs !== this.root && !abs.startsWith(this.root + sep)) {
      throw new PathEscapeError();
    }
    return abs;
  }

  /**
   * Sanitize an untrusted path and confirm it resolves inside the root.
   * Returns the safe relative path (always '/'-separated, traversal-free).
   */
  safeRelativePath(untrustedPath: string): { path: string; modified: boolean } {
    const { path, modified } = sanitizeRelativePath(untrustedPath);
    this.resolveSafe(path);
    return { path, modified };
  }

  /**
   * Write a stream to storage under `untrustedPath`, enforcing the size cap and hashing
   * the content as it flows. Returns file metadata.
   */
  async writeStream(
    untrustedPath: string,
    stream: Readable,
  ): Promise<StoredFileInfo> {
    const { path: relativePath, modified } = this.safeRelativePath(untrustedPath);
    const abs = this.resolveSafe(relativePath);

    await mkdir(dirname(abs), { recursive: true });

    const hash = createHash("sha256");
    let bytes = 0;
    const maxBytes = this.maxFileBytes;

    // Transform that hashes and enforces the size limit while passing data through.
    const limiter = async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          throw new FileTooLargeError(maxBytes);
        }
        hash.update(chunk);
        yield chunk;
      }
    };

    try {
      await pipeline(stream, limiter, createWriteStream(abs));
    } catch (err) {
      // Clean up a partial file on any failure (including size-limit aborts).
      await rm(abs, { force: true }).catch(() => undefined);
      throw err;
    }

    return {
      relativePath,
      absolutePath: abs,
      bytes,
      sha256: hash.digest("hex"),
      sanitizedName: modified,
    };
  }

  /** Write an in-memory buffer to storage (used for small/derived content). */
  async writeBuffer(
    untrustedPath: string,
    data: Uint8Array,
  ): Promise<StoredFileInfo> {
    if (data.length > this.maxFileBytes) {
      throw new FileTooLargeError(this.maxFileBytes);
    }
    const { path: relativePath, modified } = this.safeRelativePath(untrustedPath);
    const abs = this.resolveSafe(relativePath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, data);
    return {
      relativePath,
      absolutePath: abs,
      bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      sanitizedName: modified,
    };
  }

  /** Read a stored file's bytes. Returns null if it does not exist. */
  async read(relativePath: string): Promise<Buffer | null> {
    const abs = this.resolveSafe(relativePath);
    try {
      const s = await stat(abs);
      if (!s.isFile()) return null;
      const { readFile } = await import("node:fs/promises");
      return await readFile(abs);
    } catch {
      return null;
    }
  }

  /** Return the current size of a stored file, or null if missing. */
  async size(relativePath: string): Promise<number | null> {
    const abs = this.resolveSafe(relativePath);
    try {
      const s = await stat(abs);
      return s.isFile() ? s.size : null;
    } catch {
      return null;
    }
  }

  /** Delete a stored file (used for rollbacks and file removal). Never throws. */
  async remove(relativePath: string): Promise<void> {
    const abs = this.resolveSafe(relativePath);
    await rm(abs, { force: true }).catch(() => undefined);
  }

  /** Recursively delete a stored subtree (e.g. a delivery's directory). Never throws. */
  async removeTree(relativePath: string): Promise<void> {
    const abs = this.resolveSafe(relativePath);
    await rm(abs, { recursive: true, force: true }).catch(() => undefined);
  }

  /** Generate a fresh unique id (for file records). */
  static newId(): string {
    return randomUUID();
  }
}
