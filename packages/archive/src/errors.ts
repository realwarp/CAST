/**
 * Archive rejection vocabulary. Every code maps to a specific, explainable
 * reason an archive was refused — these become finding rule ids downstream
 * (e.g. `zip.traversal`). Codes are part of the API contract; do not rename.
 */
export type ArchiveErrorCode =
  | "traversal"
  | "absolute_path"
  | "unsafe_name"
  | "symlink"
  | "unexpected_entry_type"
  | "entry_count"
  | "entry_too_large"
  | "total_too_large"
  | "compression_ratio"
  | "encrypted"
  | "unsupported_method"
  | "unsupported_zip64"
  | "out_of_bounds"
  | "malformed"
  | "truncated"
  | "size_mismatch"
  | "crc_mismatch";

export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;
  /** Entry name the violation concerns, when a single entry is at fault. */
  readonly entry: string | null;

  constructor(code: ArchiveErrorCode, message: string, entry?: string) {
    super(message);
    this.name = "ArchiveError";
    this.code = code;
    this.entry = entry ?? null;
  }
}
