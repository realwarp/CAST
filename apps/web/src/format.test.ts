import { describe, expect, test } from "bun:test";
import {
  formatBytes,
  formatCount,
  formatMime,
  formatTimestamp,
  shortHash,
  createAvailability,
  currentnessLabel,
  recordFilename,
  recordStateChipClass,
  recordStateLabel,
  reasonLabel,
} from "./format";

describe("inspection record helpers", () => {
  test("state wording is text and NEEDS REVIEW never gets ready styling", () => {
    expect(recordStateLabel("ready")).toBe("READY");
    expect(recordStateLabel("needs_review")).toBe("NEEDS REVIEW");
    expect(recordStateLabel("blocked")).toBe("BLOCKED");
    expect(recordStateChipClass("ready")).toContain("chip-ready");
    expect(recordStateChipClass("needs_review")).not.toContain("chip-ready");
    expect(recordStateChipClass("blocked")).not.toContain("chip-ready");
  });

  test("currentness wording avoids valid/approved/certified", () => {
    const all = ["matches_current", "superseded", "delivery_removed"].map(currentnessLabel);
    expect(all[0]).toBe("Matches the delivery as it is now");
    expect(all[1]).toBe("Delivery has changed since this record");
    expect(all[2]).toBe("Delivery no longer exists");
    expect(all.join(" ")).not.toMatch(/valid|approved|certified/i);
  });

  test("filename matches the server pattern", () => {
    expect(recordFilename("Aurora Website Launch", 2, "needs_review", "json")).toBe(
      "cast-inspection-record-aurora-website-launch-r2-needs-review.json",
    );
    expect(recordFilename("!!!", 1, "ready", "html")).toBe(
      "cast-inspection-record-delivery-r1-ready.html",
    );
    const long = recordFilename("a".repeat(60), 1, "blocked", "json");
    expect(long).toBe(`cast-inspection-record-${"a".repeat(40)}-r1-blocked.json`);
  });

  test("createAvailability gives the first matching reason", () => {
    expect(createAvailability({ scanActive: true, decisionStatus: null, current: false })).toEqual({
      ok: false,
      reason: "An inspection is running. Wait for it to finish.",
    });
    expect(createAvailability({ scanActive: false, decisionStatus: null, current: false }).ok).toBe(false);
    expect(
      createAvailability({ scanActive: false, decisionStatus: "not_evaluated", current: true }).ok,
    ).toBe(false);
    const stale = createAvailability({ scanActive: false, decisionStatus: "ready", current: false });
    expect(stale.ok === false && stale.reason).toContain("changed");
    expect(createAvailability({ scanActive: false, decisionStatus: "blocked", current: true })).toEqual({
      ok: true,
    });
  });
});

describe("formatMime", () => {
  test("labels every MIME the server detector can emit", () => {
    expect(formatMime("application/pdf")).toBe("PDF");
    expect(formatMime("application/zip")).toBe("ZIP");
    expect(formatMime("application/gzip")).toBe("GZIP");
    expect(formatMime("application/rtf")).toBe("RTF");
    expect(formatMime("text/plain")).toBe("TXT");
    expect(formatMime("image/png")).toBe("PNG");
    expect(formatMime("image/jpeg")).toBe("JPEG");
    expect(formatMime("image/gif")).toBe("GIF");
    expect(formatMime("image/bmp")).toBe("BMP");
    expect(formatMime("image/webp")).toBe("WebP");
    expect(formatMime("image/tiff")).toBe("TIFF");
    expect(formatMime("application/x-ole-storage")).toBe("OLE2");
    expect(formatMime("application/vnd.microsoft.portable-executable")).toBe(
      "EXE",
    );
    expect(formatMime("application/x-elf")).toBe("ELF");
    expect(formatMime("application/x-mach-binary")).toBe("MACH-O");
    expect(
      formatMime(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe("DOCX");
    expect(
      formatMime(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    ).toBe("XLSX");
    expect(
      formatMime(
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
    ).toBe("PPTX");
  });

  test("regression: OOXML labels are format names, not XML fragments", () => {
    // The old .split(".").pop() produced "PRESENTATION"/"SHEET"/"DOCUMENT".
    const labels = [
      formatMime(
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
      formatMime(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
      formatMime(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ].join(" ");
    expect(labels).toBe("PPTX XLSX DOCX");
  });

  test("unknown mime falls back to the subtype in caps", () => {
    expect(formatMime("foo/bar-baz")).toBe("BAR-BAZ");
  });

  test("null mime is unknown", () => {
    expect(formatMime(null)).toBe("unknown");
  });
});

describe("formatBytes", () => {
  test("bytes under a KiB stay in B", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(908)).toBe("908 B");
    expect(formatBytes(1023)).toBe("1023 B");
  });

  test("compound units keep one decimal below 100", () => {
    expect(formatBytes(1024)).toBe("1.0 KiB");
    expect(formatBytes(1536)).toBe("1.5 KiB");
    expect(formatBytes(1600)).toBe("1.6 KiB");
  });

  test("values at or above 100 round to integers", () => {
    expect(formatBytes(200 * 1024)).toBe("200 KiB");
  });

  test("walks up to GiB", () => {
    expect(formatBytes(2 * 1024 ** 3)).toBe("2.0 GiB");
  });
});

describe("shortHash", () => {
  test("keeps the first 12 hex characters", () => {
    expect(shortHash("7629383d9e97abcdef1234567890")).toBe("7629383d9e97");
  });

  test("short strings pass through unchanged", () => {
    expect(shortHash("abc")).toBe("abc");
  });
});

describe("formatCount", () => {
  test("singular and default plural", () => {
    expect(formatCount(1, "file")).toBe("1 file");
    expect(formatCount(3, "file")).toBe("3 files");
  });

  test("irregular plural", () => {
    expect(formatCount(2, "entry", "entries")).toBe("2 entries");
  });
});

describe("formatTimestamp", () => {
  test("invalid dates render an em dash", () => {
    expect(formatTimestamp("not-a-date")).toBe("—");
  });

  test("valid dates render a date and time separated by a comma", () => {
    const s = formatTimestamp(new Date(0).toISOString());
    expect(s).toContain(", ");
    expect(s).not.toBe("—");
  });
});

describe("reasonLabel", () => {
  test("maps known codes to plain words and spaces unknown ones", () => {
    expect(reasonLabel("mandatory_requirement_unverified")).toBe("Required item not yet verified");
    expect(reasonLabel("finding_needs_decision")).toBe("Finding needs your decision");
    expect(reasonLabel("some_new_code")).toBe("Some new code");
  });
});