import { describe, expect, test } from "bun:test";
import { detectFormat, refineZipFormat, extensionOf } from "./format";

const sig = (...bytes: number[]) => Uint8Array.from(bytes);

describe("detectFormat", () => {
  test("detects PDF", () => {
    expect(detectFormat(sig(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31))).toEqual({
      mime: "application/pdf",
      format: "pdf",
    });
  });

  test("detects ZIP (and thus OOXML containers) via local header", () => {
    expect(detectFormat(sig(0x50, 0x4b, 0x03, 0x04)).format).toBe("zip");
  });

  test("detects empty ZIP via end-of-central-directory", () => {
    expect(detectFormat(sig(0x50, 0x4b, 0x05, 0x06)).format).toBe("zip");
  });

  test("detects PNG", () => {
    expect(detectFormat(sig(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)).format).toBe("png");
  });

  test("detects JPEG", () => {
    expect(detectFormat(sig(0xff, 0xd8, 0xff, 0xe0)).format).toBe("jpg");
  });

  test("detects ELF executables", () => {
    expect(detectFormat(sig(0x7f, 0x45, 0x4c, 0x46)).format).toBe("elf");
  });

  test("detects Windows PE executables", () => {
    expect(detectFormat(sig(0x4d, 0x5a)).format).toBe("exe");
  });

  test("detects OLE2 (legacy office)", () => {
    expect(detectFormat(sig(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)).format).toBe("ole2");
  });

  test("returns null for unknown binary", () => {
    expect(detectFormat(sig(0x00, 0x01, 0x02, 0x03, 0xfe, 0xfd))).toEqual({
      mime: null,
      format: null,
    });
  });

  test("returns null for empty input", () => {
    expect(detectFormat(new Uint8Array(0))).toEqual({ mime: null, format: null });
  });

  test("treats plain text as text", () => {
    const txt = new TextEncoder().encode("Hello, this is a plain text file.\n");
    expect(detectFormat(txt).format).toBe("text");
  });

  test("treats content with NUL bytes as binary, not text", () => {
    const bin = new Uint8Array([0x41, 0x42, 0x00, 0x43]);
    expect(detectFormat(bin).format).toBeNull();
  });
});

describe("refineZipFormat", () => {
  test("refines zip to docx/xlsx/pptx by extension", () => {
    const zip = { mime: "application/zip", format: "zip" };
    expect(refineZipFormat(zip, "docx").format).toBe("docx");
    expect(refineZipFormat(zip, "xlsx").format).toBe("xlsx");
    expect(refineZipFormat(zip, "pptx").format).toBe("pptx");
    expect(refineZipFormat(zip, "zip").format).toBe("zip");
  });

  test("leaves non-zip formats untouched", () => {
    const pdf = { mime: "application/pdf", format: "pdf" };
    expect(refineZipFormat(pdf, "docx").format).toBe("pdf");
  });
});

describe("extensionOf", () => {
  test("extracts lowercase extension", () => {
    expect(extensionOf("Brand.PDF")).toBe("pdf");
    expect(extensionOf("archive.tar.gz")).toBe("gz");
    expect(extensionOf("noext")).toBeNull();
    expect(extensionOf(".hidden")).toBeNull();
    expect(extensionOf("trailing.")).toBeNull();
  });
});
