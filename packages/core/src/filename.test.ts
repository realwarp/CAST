import { describe, expect, test } from "bun:test";
import { sanitizeRelativePath, sanitizeSegment } from "./filename";

describe("sanitizeSegment", () => {
  test("keeps a normal filename untouched", () => {
    expect(sanitizeSegment("Brand_Guidelines.pdf")).toEqual({
      name: "Brand_Guidelines.pdf",
      modified: false,
    });
  });

  test("replaces illegal characters", () => {
    expect(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j').name).toBe(
      "a_b_c_d_e_f_g_h_i_j",
    );
  });

  test("strips traversal dots from a segment", () => {
    expect(sanitizeSegment("..").name).toBe("unnamed");
    expect(sanitizeSegment("...").name).toBe("unnamed");
  });

  test("escapes Windows reserved device names", () => {
    expect(sanitizeSegment("CON").name).toBe("_CON");
    expect(sanitizeSegment("nul.txt").name).toBe("_nul.txt");
    expect(sanitizeSegment("auxiliary.pdf").name).toBe("auxiliary.pdf");
  });

  test("removes bidi override characters", () => {
    expect(sanitizeSegment("invoice\u202Egpj.exe").name).toBe("invoicegpj.exe");
  });

  test("strips control characters", () => {
    expect(sanitizeSegment("file\u0000name\u001F.pdf").name).toBe(
      "filename.pdf",
    );
  });

  test("caps very long names but keeps the extension", () => {
    const long = "a".repeat(300) + ".pdf";
    const out = sanitizeSegment(long);
    expect(out.name.length).toBeLessThanOrEqual(120);
    expect(out.name.endsWith(".pdf")).toBe(true);
    expect(out.modified).toBe(true);
  });

  test("falls back to 'unnamed' when nothing survives", () => {
    expect(sanitizeSegment("   ").name).toBe("unnamed");
    expect(sanitizeSegment("\u0000\u0001").name).toBe("unnamed");
  });
});

describe("sanitizeRelativePath", () => {
  test("passes a normal path through", () => {
    expect(sanitizeRelativePath("docs/brand/logo.png")).toEqual({
      path: "docs/brand/logo.png",
      rejectedSegments: [],
      modified: false,
    });
  });

  test("drops traversal segments and records them", () => {
    const out = sanitizeRelativePath("../../etc/passwd");
    expect(out.path).toBe("etc/passwd");
    expect(out.rejectedSegments).toEqual(["..", ".."]);
    expect(out.modified).toBe(true);
  });

  test("handles mixed separators", () => {
    expect(sanitizeRelativePath("a\\b/c").path).toBe("a/b/c");
  });

  test("strips drive letters", () => {
    const out = sanitizeRelativePath("C:\\Users\\x\\file.txt");
    expect(out.path).toBe("Users/x/file.txt");
    expect(out.rejectedSegments).toContain("C:");
  });

  test("handles absolute paths", () => {
    expect(sanitizeRelativePath("/etc/hosts").path).toBe("etc/hosts");
  });

  test("handles UNC paths", () => {
    expect(sanitizeRelativePath("//server/share/f.txt").path).toBe(
      "server/share/f.txt",
    );
  });

  test("collapses duplicate and trailing slashes", () => {
    expect(sanitizeRelativePath("a//b/").path).toBe("a/b");
  });

  test("never returns an empty path", () => {
    expect(sanitizeRelativePath("").path).toBe("unnamed");
    expect(sanitizeRelativePath("../..").path).toBe("unnamed");
    expect(sanitizeRelativePath("///").path).toBe("unnamed");
  });

  test("keeps folder + file structure", () => {
    expect(sanitizeRelativePath("ACME/Brand/logo_final.png").path).toBe(
      "ACME/Brand/logo_final.png",
    );
  });
});
