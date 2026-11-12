import { describe, expect, test } from "bun:test";
import {
  formatBytes,
  formatCount,
  formatMime,
  formatTimestamp,
  shortHash,
} from "./format";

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
