import { open, type FileHandle } from "node:fs/promises";
import { ArchiveError } from "./errors.js";

/**
 * Bounded random-access byte source. Every read is validated against the
 * source's true size before it happens, so parsing can never request bytes
 * that do not exist (truncated files fail closed with `out_of_bounds`).
 */
export interface ByteReader {
  readonly size: number;
  /** Read exactly `length` bytes at `offset`. Throws ArchiveError(out_of_bounds) if the range is not fully inside the source. */
  read(offset: number, length: number): Promise<Buffer>;
  close(): Promise<void>;
}

export class BufferReader implements ByteReader {
  readonly size: number;
  private readonly buf: Buffer;

  constructor(data: Uint8Array) {
    this.buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    this.size = this.buf.length;
  }

  async read(offset: number, length: number): Promise<Buffer> {
    if (offset < 0 || length < 0 || offset + length > this.size) {
      throw new ArchiveError(
        "out_of_bounds",
        `read of ${length} bytes at offset ${offset} is outside the ${this.size}-byte source`,
      );
    }
    return this.buf.subarray(offset, offset + length);
  }

  async close(): Promise<void> {
    /* buffer-backed; nothing to release */
  }
}

/** Positional reads over a file on disk — the archive is never fully loaded into memory. */
export class FileReader implements ByteReader {
  readonly size: number;
  private constructor(private readonly handle: FileHandle, size: number) {
    this.size = size;
  }

  static async open(path: string): Promise<FileReader> {
    const handle = await open(path, "r");
    const stat = await handle.stat();
    if (!stat.isFile()) {
      await handle.close();
      throw new ArchiveError("malformed", `not a regular file: ${path}`);
    }
    return new FileReader(handle, stat.size);
  }

  async read(offset: number, length: number): Promise<Buffer> {
    if (offset < 0 || length < 0 || offset + length > this.size) {
      throw new ArchiveError(
        "out_of_bounds",
        `read of ${length} bytes at offset ${offset} is outside the ${this.size}-byte file`,
      );
    }
    const buf = Buffer.alloc(length);
    const { bytesRead } = await this.handle.read(buf, 0, length, offset);
    if (bytesRead !== length) {
      throw new ArchiveError(
        "truncated",
        `file shrank while reading: expected ${length} bytes, got ${bytesRead}`,
      );
    }
    return buf;
  }

  async close(): Promise<void> {
    await this.handle.close();
  }
}
