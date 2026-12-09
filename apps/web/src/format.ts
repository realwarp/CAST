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

/* ------------------------- inspection records ------------------------- */

/** State as plain text. NEEDS REVIEW and BLOCKED never read as a pass. */
export function recordStateLabel(status: string): string {
  if (status === "ready") return "READY";
  if (status === "needs_review") return "NEEDS REVIEW";
  if (status === "blocked") return "BLOCKED";
  return status.toUpperCase().replace(/_/g, " ");
}

/** Chip class for a record state. Only READY gets the ready styling. */
export function recordStateChipClass(status: string): string {
  if (status === "ready") return "chip chip-ready";
  if (status === "blocked") return "chip chip-blocked";
  return "chip chip-review";
}

export function recordDetailLabel(detail: string): string {
  return detail === "full" ? "Full" : "Masked";
}

/** Wording from spec 2.4. Never "valid", "approved" or "certified". */
export function currentnessLabel(currentness: string): string {
  if (currentness === "matches_current") return "Matches the delivery as it is now";
  if (currentness === "superseded") return "Delivery has changed since this record";
  if (currentness === "delivery_removed") return "Delivery no longer exists";
  return "Unknown";
}

/**
 * Download file name. Mirrors `exportFilename` in apps/server/src/export-routes.ts,
 * which is the name the server actually sends: cast-inspection-record-<slug>-r<seq>-<status>.<ext>
 */
export function recordFilename(
  deliveryName: string,
  seq: number,
  status: string,
  ext: "json" | "html",
): string {
  const slug =
    deliveryName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "delivery";
  return `cast-inspection-record-${slug}-r${seq}-${status.replace(/_/g, "-")}.${ext}`;
}

export type CreateAvailability = { ok: true } | { ok: false; reason: string };

/** Why a record can or cannot be created now. Mirrors spec 2.1 rows 2 to 5. */
export function createAvailability(input: {
  scanActive: boolean;
  decisionStatus: string | null;
  current: boolean;
}): CreateAvailability {
  if (input.scanActive) {
    return { ok: false, reason: "An inspection is running. Wait for it to finish." };
  }
  if (input.decisionStatus === null) {
    return { ok: false, reason: "No decision has been recorded. Evaluate this delivery first." };
  }
  if (input.decisionStatus === "not_evaluated") {
    return { ok: false, reason: "The latest decision has no verdict, so there is nothing to record." };
  }
  if (!input.current) {
    return {
      ok: false,
      reason: "The delivery changed after the last decision. Evaluate again.",
    };
  }
  return { ok: true };
}


/* ------------------------- release reason codes ------------------------- */

const REASON_LABELS: Record<string, string> = {
  no_inspection: "No inspection yet",
  inspection_in_progress: "Inspection still running",
  empty_delivery: "No files delivered",
  run_failed: "Inspection failed",
  hard_block_unresolved: "Serious finding still open",
  hard_block_dismissed: "Serious finding was dismissed, which policy does not allow",
  exception_not_permitted: "Accepting this risk is not permitted",
  mandatory_requirement_missing: "Required item is missing",
  mandatory_requirement_unverified: "Required item not yet verified",
  mandatory_requirement_needs_review: "Required item needs your review",
  mandatory_waiver_not_permitted: "This required item cannot be waived",
  incomplete_security_coverage: "Some files could not be fully checked",
  coverage_incomplete: "Inspection did not cover everything",
  unresolved_critical: "Critical finding still open",
  finding_needs_decision: "Finding needs your decision",
  ready: "All conditions met",
};

/** Plain-language label for an engine reason code. Unknown codes read as spaced words. */
export function reasonLabel(code: string): string {
  const known = REASON_LABELS[code];
  if (known) return known;
  const text = code.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}