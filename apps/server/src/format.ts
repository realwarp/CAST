/**
 * Format detection by file signature (magic bytes), independent of the declared
 * extension. The extension alone never selects a parser (docs/SECURITY.md §2).
 */

export interface DetectedFormat {
  /** Canonical MIME type, or null if unrecognized. */
  mime: string | null;
  /** Short format name (e.g. "pdf", "zip", "png"), or null. */
  format: string | null;
}

function startsWith(buf: Uint8Array, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

function ascii(buf: Uint8Array, offset: number, len: number): string {
  let s = "";
  for (let i = 0; i < len && offset + i < buf.length; i++) {
    s += String.fromCharCode(buf[offset + i]!);
  }
  return s;
}

/** Detect the format of a buffer from its leading bytes. */
export function detectFormat(buf: Uint8Array): DetectedFormat {
  if (buf.length === 0) return { mime: null, format: null };

  // PDF: %PDF-
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { mime: "application/pdf", format: "pdf" };
  }

  // ZIP-based (PK\x03\x04, empty PK\x05\x06, spanned PK\x07\x08) — covers OOXML too.
  if (
    startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWith(buf, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWith(buf, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return { mime: "application/zip", format: "zip" };
  }

  // PNG
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mime: "image/png", format: "png" };
  }
  // JPEG
  if (startsWith(buf, [0xff, 0xd8, 0xff])) {
    return { mime: "image/jpeg", format: "jpg" };
  }
  // GIF
  if (ascii(buf, 0, 3) === "GIF") {
    return { mime: "image/gif", format: "gif" };
  }
  // BMP
  if (startsWith(buf, [0x42, 0x4d])) {
    return { mime: "image/bmp", format: "bmp" };
  }
  // WEBP (RIFF....WEBP)
  if (ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 4) === "WEBP") {
    return { mime: "image/webp", format: "webp" };
  }
  // TIFF (little/big endian)
  if (
    startsWith(buf, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWith(buf, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return { mime: "image/tiff", format: "tiff" };
  }

  // OLE2 compound file (legacy .doc/.xls/.ppt)
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return { mime: "application/x-ole-storage", format: "ole2" };
  }

  // GZIP
  if (startsWith(buf, [0x1f, 0x8b])) {
    return { mime: "application/gzip", format: "gzip" };
  }

  // Executables — surfaced as such so the package-intel layer can flag them.
  if (startsWith(buf, [0x4d, 0x5a])) {
    return { mime: "application/vnd.microsoft.portable-executable", format: "exe" };
  }
  if (startsWith(buf, [0x7f, 0x45, 0x4c, 0x46])) {
    return { mime: "application/x-elf", format: "elf" };
  }
  if (startsWith(buf, [0xca, 0xfe, 0xba, 0xbe]) || startsWith(buf, [0xcf, 0xfa, 0xed, 0xfe])) {
    return { mime: "application/x-mach-binary", format: "mach-o" };
  }

  // Rich text
  if (ascii(buf, 0, 5) === "{\\rtf") {
    return { mime: "application/rtf", format: "rtf" };
  }

  // Fall back: UTF-8 / ASCII text heuristics.
  if (looksLikeText(buf)) {
    const mime = textMimeFromExtension(null);
    return { mime, format: "text" };
  }

  return { mime: null, format: null };
}

/** Refine a generic "zip" detection into a specific OOXML type using the extension. */
export function refineZipFormat(
  detected: DetectedFormat,
  extension: string | null,
): DetectedFormat {
  if (detected.format !== "zip") return detected;
  const ext = (extension ?? "").toLowerCase();
  switch (ext) {
    case "docx":
      return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", format: "docx" };
    case "xlsx":
      return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", format: "xlsx" };
    case "pptx":
      return { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", format: "pptx" };
    case "zip":
      return { mime: "application/zip", format: "zip" };
    default:
      return detected;
  }
}

function looksLikeText(buf: Uint8Array): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  let suspicious = 0;
  for (const b of sample) {
    // Allow tab, LF, CR, and printable range; count NUL and other controls as binary.
    if (b === 0x00) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) suspicious++;
  }
  return suspicious / (sample.length || 1) < 0.05;
}

function textMimeFromExtension(_ext: string | null): string {
  return "text/plain";
}

/** Extract the lowercase extension (no dot) from a filename, or null. */
export function extensionOf(filename: string): string | null {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
}
