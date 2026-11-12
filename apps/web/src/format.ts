/** Display formatting for measurement data. Deliberately small and boring. */

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = "B";
  for (const u of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = u;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

/** Short SHA-256 for table display; full hash stays available via title. */
export function shortHash(sha256: string): string {
  return sha256.slice(0, 12);
}

/** "Nov 11, 14:32" — local time, unambiguous, no seconds noise. */
export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const date = d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const time = d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${date}, ${time}`;
}

export function formatCount(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/**
 * Friendly short label for a detected MIME type ("application/pdf" → "PDF").
 * Covers every MIME the server's magic-byte detector can emit; anything else
 * falls back to the subtype in caps.
 */
const MIME_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "application/zip": "ZIP",
  "application/gzip": "GZIP",
  "application/rtf": "RTF",
  "text/plain": "TXT",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/gif": "GIF",
  "image/bmp": "BMP",
  "image/webp": "WebP",
  "image/tiff": "TIFF",
  "application/x-ole-storage": "OLE2",
  "application/vnd.microsoft.portable-executable": "EXE",
  "application/x-elf": "ELF",
  "application/x-mach-binary": "MACH-O",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "DOCX",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "PPTX",
};

export function formatMime(mime: string | null): string {
  if (!mime) return "unknown";
  return MIME_LABELS[mime] ?? (mime.split("/").pop() ?? mime).toUpperCase();
}
