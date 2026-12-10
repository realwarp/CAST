/**
 * Labeled-mention extraction tests.
 *
 * These pin the boundary between "a document said this explicitly" and "a
 * document contains words": only labeled fields are extracted, placeholders
 * are dropped, and ambiguous values produce a limitation instead of a guess.
 */
import { describe, expect, test } from "bun:test";
import {
  canonicalOrgKey,
  labelMentions,
  parseDateKey,
  parseEmail,
  parseMoney,
  parsePhone,
  parseTimestamp,
} from "../src/labels.js";
import { pkgViews } from "../src/testing.js";

function mentionsOf(text: string, metadata: Record<string, string> | null = null) {
  const [view] = pkgViews({
    files: [{ id: "f1", name: "document.docx" }],
    extracted: [
      {
        fileId: "f1",
        text,
        metadata: metadata as never,
      },
    ],
  });
  return labelMentions(view!);
}

describe("canonicalOrgKey", () => {
  test("normalizes case, legal suffixes and address tails", () => {
    expect(canonicalOrgKey("Northwind Traders Ltd.")).toBe("northwind traders");
    expect(canonicalOrgKey("NORTHWIND TRADERS, INC")).toBe("northwind traders");
    expect(canonicalOrgKey("Northwind Traders, 1 Main Street")).toBe(
      "northwind traders",
    );
    expect(canonicalOrgKey("  Northwind   Traders  ")).toBe("northwind traders");
  });

  test("keeps genuinely different organizations different", () => {
    expect(canonicalOrgKey("Northwind")).not.toBe(canonicalOrgKey("Contoso"));
  });
});

describe("parseDateKey", () => {
  test("reads unambiguous formats to ISO days", () => {
    expect(parseDateKey("2026-11-15")).toBe("2026-11-15");
    expect(parseDateKey("15 November 2026")).toBe("2026-11-15");
    expect(parseDateKey("15th Nov 2026")).toBe("2026-11-15");
    expect(parseDateKey("November 15, 2026")).toBe("2026-11-15");
    expect(parseDateKey("Nov 15 2026")).toBe("2026-11-15");
    expect(parseDateKey("25/12/2026")).toBe("2026-12-25");
    expect(parseDateKey("12/25/2026")).toBe("2026-12-25");
  });

  test("refuses to guess ambiguous day/month order", () => {
    expect(parseDateKey("03/04/2026")).toBeNull();
    expect(parseDateKey("04.03.2026")).toBeNull();
  });

  test("rejects impossible and out-of-range dates", () => {
    expect(parseDateKey("2026-02-30")).toBeNull();
    expect(parseDateKey("15 November 3012")).toBeNull();
    expect(parseDateKey("no date here")).toBeNull();
  });
});

describe("parseMoney", () => {
  test("reads US and European grouping", () => {
    expect(parseMoney("$12,500.00")).toEqual({ currency: "USD", cents: 1_250_000 });
    expect(parseMoney("€12.500,00")).toEqual({ currency: "EUR", cents: 1_250_000 });
    expect(parseMoney("GBP 2,750")).toEqual({ currency: "GBP", cents: 275_000 });
    expect(parseMoney("£2,750.50")).toEqual({ currency: "GBP", cents: 275_050 });
  });

  test("refuses amounts without a currency", () => {
    expect(parseMoney("12,500")).toBeNull();
    expect(parseMoney("total agreed")).toBeNull();
  });
});

describe("parseEmail / parsePhone", () => {
  test("emails are lowercased and strict", () => {
    expect(parseEmail("Alex.Brand@Northwind.example")).toBe(
      "alex.brand@northwind.example",
    );
    expect(parseEmail("not an email")).toBeNull();
  });

  test("phones keep digits and normalize an international prefix", () => {
    expect(parsePhone("+44 (0)20 7946 0011")).toBe("4402079460011");
    expect(parsePhone("0044 20 7946 0011")).toBe("442079460011");
    expect(parsePhone("call us")).toBeNull();
  });
});

describe("parseTimestamp", () => {
  test("reads ISO and PDF metadata dates", () => {
    const iso = parseTimestamp("2026-11-01T10:30:00Z");
    const pdf = parseTimestamp("D:20261101103000Z");
    expect(iso).not.toBeNull();
    expect(iso).toBe(pdf);
  });

  test("returns null for unreadable values", () => {
    expect(parseTimestamp("last tuesday")).toBeNull();
    expect(parseTimestamp(null)).toBeNull();
  });
});

describe("labelMentions", () => {
  test("extracts labeled fields with line locators and dedupes repeats", () => {
    const extraction = mentionsOf(
      [
        "Client: Northwind Traders",
        "Prepared for: Contoso Design",
        "Deadline: 15 November 2026",
        "Email: alex@northwind.example",
        "Phone: +44 20 7946 0011",
        "Grand total: £12,500.00",
        "Client: Northwind Traders",
      ].join("\n"),
    );

    const fields = extraction.mentions.map((mention) => mention.field);
    expect(fields).toEqual(["client", "client", "deadline", "email", "phone", "total"]);
    expect(extraction.mentions[0]!.locator).toBe("page 1, line 1");
    expect(extraction.mentions[2]!.key).toBe("2026-11-15");
    expect(extraction.mentions[5]!.key).toBe("GBP:1250000");
    // The repeated "Client:" line is one mention, not two.
    expect(
      extraction.mentions.filter((mention) => mention.value === "Northwind Traders"),
    ).toHaveLength(1);
  });

  test("document properties supply a labeled client", () => {
    const extraction = mentionsOf("Body text only.", {
      company: "Northwind Traders Ltd.",
    });
    const client = extraction.mentions.find((mention) => mention.field === "client");
    expect(client?.value).toBe("Northwind Traders Ltd");
    expect(client?.locator).toBe("document properties (company)");
  });

  test("placeholders and generic values are never extracted", () => {
    const extraction = mentionsOf(
      [
        "Client: [Client name]",
        "Client: {{client}}",
        "Customer: TBD",
        "Client: Client",
        "Project: <project>",
      ].join("\n"),
    );
    expect(extraction.mentions).toEqual([]);
  });

  test("free prose is invisible to label extraction", () => {
    const extraction = mentionsOf(
      "Northwind Traders is expecting the work by 15 November 2026 and budgets around $12,000.",
    );
    expect(extraction.mentions).toEqual([]);
  });

  test("label must be at the start of the line or a pipe-separated field", () => {
    const extraction = mentionsOf(
      ["Our client says hello", "Client: Northwind Traders | Deadline: 2026-11-15"].join(
        "\n",
      ),
    );
    expect(extraction.mentions.map((mention) => mention.field)).toEqual([
      "client",
      "deadline",
    ]);
  });

  test("single-word client labels need a ':' or '-' delimiter, prose is ignored (DEF-2)", () => {
    const extraction = mentionsOf(
      [
        "Account number (see instructions)",
        "Customer File Number",
        "Client services are listed below",
        "Attn Finance Department",
      ].join("\n"),
    );
    expect(extraction.mentions).toEqual([]);
  });

  test("single-word labels with a delimiter and phrase labels with a space still match (DEF-2)", () => {
    const extraction = mentionsOf(
      ["Customer: Northwind Traders", "Prepared for Contoso Design"].join("\n"),
    );
    expect(extraction.mentions.map((mention) => mention.value)).toEqual([
      "Northwind Traders",
      "Contoso Design",
    ]);
  });

  test("ambiguous dates and currencyless totals become limitations", () => {
    const extraction = mentionsOf(
      ["Deadline: 03/04/2026", "Total: 12,500"].join("\n"),
    );
    expect(extraction.mentions).toEqual([]);
    expect(extraction.limitations).toHaveLength(2);
    expect(extraction.limitations[0]).toContain("ambiguous");
    expect(extraction.limitations[1]).toContain("no readable currency");
  });
});
