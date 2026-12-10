/**
 * Labeled-mention extraction — the only way package rules read content.
 *
 * Package intelligence never mines prose. It reads a small, fixed set of
 * *explicitly labeled* fields ("Client:", "Deadline:", "Total:"), and each
 * mention keeps the locator it came from so a finding can point at the exact
 * line. Everything else in the document is invisible to these rules, which
 * is what keeps false positives out of cross-file consistency checks.
 *
 * Rules for values, in order:
 *   - the label must be followed by a separator (`:`, `-`, `–`, `—`) or, for
 *     phrases like "Prepared for", whitespace;
 *   - placeholders and generic words (`[Client name]`, "TBD", "Client") are
 *     dropped — a template is not a statement about this delivery;
 *   - dates that cannot be read unambiguously are dropped *and reported*,
 *     never guessed (03/04/2026 is not silently read as March or April);
 *   - per file, each (field, key) pair is deduplicated, keeping the first
 *     locator, so repeated headers/footers do not multiply evidence.
 */
import { normalizeValue } from "./tokens.js";
import type { PackageFileView } from "./types.js";

export type LabelField =
  | "client"
  | "project"
  | "deadline"
  | "email"
  | "phone"
  | "total";

export interface LabelMention {
  field: LabelField;
  /** Value as printed (trimmed), for display in evidence. */
  value: string;
  /** Stable comparison key (canonical org, ISO date, lowercased email, …). */
  key: string;
  fileId: string;
  /** Locator of the segment plus the line within it. */
  locator: string;
  /** Label that produced this mention, e.g. "prepared for". */
  label: string;
  /** Weak evidence (document-properties Company): never decides identity alone. */
  weak?: boolean;
}

export interface LabelExtraction {
  mentions: LabelMention[];
  /** Notes about values that could not be used (ambiguous dates, …). */
  limitations: string[];
}

/* ------------------------------------------------------------------ */
/* Label catalog                                                       */
/* ------------------------------------------------------------------ */

interface LabelSpec {
  field: LabelField;
  labels: readonly string[];
  /** Labels that are natural phrases and need no separator. */
  allowSpace?: boolean;
}

/**
 * Longest labels come first so "grand total" wins over "total" and
 * "delivery date" over "date".
 */
const LABEL_SPECS: readonly LabelSpec[] = [
  {
    field: "client",
    labels: [
      "prepared for",
      "addressed to",
      "for the attention of",
      "client name",
      "bill to",
      "sold to",
      "customer",
      "client",
      "account",
      "attn",
    ],
    allowSpace: true,
  },
  {
    field: "project",
    labels: ["project name", "project title", "project", "engagement", "campaign"],
  },
  {
    field: "deadline",
    labels: [
      "delivery date",
      "submission date",
      "deadline date",
      "deadline",
      "due date",
      "date due",
      "due",
    ],
  },
  {
    field: "email",
    labels: ["e-mail address", "email address", "e-mail", "email", "contact email"],
  },
  {
    field: "phone",
    labels: [
      "telephone number",
      "phone number",
      "contact number",
      "mobile number",
      "telephone",
      "phone",
      "mobile",
      "tel",
      "cell",
    ],
  },
  {
    field: "total",
    labels: [
      "grand total",
      "total amount",
      "total due",
      "amount due",
      "invoice total",
      "total",
    ],
  },
];

/** Values that say nothing about this delivery. */
const GENERIC_VALUES = new Set([
  "client",
  "client name",
  "customer",
  "company",
  "company name",
  "recipient",
  "addressee",
  "project",
  "project name",
  "deadline",
  "date",
  "total",
  "amount",
  "tbd",
  "tbc",
  "n/a",
  "na",
  "none",
  "unknown",
  "sample",
  "example",
  "your company",
  "your client",
  "insert client",
  "insert name",
]);

const PLACEHOLDER = /[[\]{}<>]|xxx|\{\{|\}\}/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SEPARATOR = "[:\\-–—]";

interface LabelMatch {
  field: LabelField;
  label: string;
  value: string;
}

/** Try to read one labeled field out of a line. */
function matchLabel(line: string): LabelMatch | null {
  const normalized = line.trim();
  if (normalized.length === 0) return null;

  for (const spec of LABEL_SPECS) {
    for (const label of spec.labels) {
      const pattern = new RegExp(
        `^\\s*${escapeRegExp(label)}\\s*(${SEPARATOR}|\\s)\\s*(.+)$`,
        "i",
      );
      const match = pattern.exec(normalized);
      if (!match) continue;
      // Whitespace-separated matches are only trusted for phrase labels.
      const separated = new RegExp(
        `^\\s*${escapeRegExp(label)}\\s*${SEPARATOR}`,
        "i",
      ).test(normalized);
      // Single-word labels ("account", "customer") need a delimiter: a following word is prose.
      const isPhrase = label.includes(" ");
      if (!separated && !(spec.allowSpace && isPhrase)) continue;
      const value = (match[2] ?? "").trim();
      if (value.length === 0) continue;
      return { field: spec.field, label, value };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Value canonicalization                                              */
/* ------------------------------------------------------------------ */

/** Org suffixes that never distinguish two clients. */
const ORG_SUFFIXES = [
  "incorporated",
  "corporation",
  "limited",
  "holdings",
  "company",
  "gmbh",
  "sarl",
  "srl",
  "plc",
  "llc",
  "llp",
  "ltd",
  "inc",
  "corp",
  "co",
  "bv",
  "nv",
  "ag",
  "sa",
  "as",
  "oy",
  "ab",
  "pty",
  "pvt",
];

const ORG_SUFFIX_PATTERN = new RegExp(
  `(?:[,\\s]+(?:${ORG_SUFFIXES.join("|")})\\.?)+$`,
  "i",
);

/**
 * Canonical key for an organization name: take the part before any
 * address/list separator, strip legal suffixes, normalize. This makes
 * "Northwind Traders Ltd." and "northwind traders" the same client, while
 * "Northwind" and "Contoso" stay different.
 */
export function canonicalOrgKey(value: string): string {
  const head = value.split(/[,;|]/)[0] ?? value;
  const stripped = head.replace(ORG_SUFFIX_PATTERN, "");
  return normalizeValue(stripped).replace(/[.:]+$/, "").trim();
}

function cleanName(value: string): string | null {
  const cleaned = value
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/[.;,:\s]+$/, "")
    .trim();
  if (cleaned.length < 2 || cleaned.length > 120) return null;
  if (!/[a-z]/i.test(cleaned)) return null;
  if (PLACEHOLDER.test(cleaned)) return null;
  const key = canonicalOrgKey(cleaned);
  if (key.length < 2) return null;
  if (GENERIC_VALUES.has(key)) return null;
  return cleaned;
}

const MONTHS: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

function isValidDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2200) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function iso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Read an unambiguous calendar date from the start of a value.
 *
 * Returns null when the value has no date *or* when the date is ambiguous
 * (both slash components ≤ 12). Ambiguity is reported by the caller; it is
 * never resolved by guessing a locale.
 */
export function parseDateKey(value: string): string | null {
  const text = value.trim();

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const year = Number(y);
    const month = Number(m);
    const day = Number(d);
    return isValidDate(year, month, day) ? iso(year, month, day) : null;
  }

  const dayMonthName = /^(\d{1,2})(?:st|nd|rd|th)?[\s.-]+([A-Za-z]{3,9})\.?,?[\s.-]+(\d{4})/.exec(
    text,
  );
  if (dayMonthName) {
    const month = MONTHS[dayMonthName[2]!.toLowerCase()];
    if (month === undefined) return null;
    const day = Number(dayMonthName[1]);
    const year = Number(dayMonthName[3]);
    return isValidDate(year, month, day) ? iso(year, month, day) : null;
  }

  const monthNameDay = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/.exec(
    text,
  );
  if (monthNameDay) {
    const month = MONTHS[monthNameDay[1]!.toLowerCase()];
    if (month === undefined) return null;
    const day = Number(monthNameDay[2]);
    const year = Number(monthNameDay[3]);
    return isValidDate(year, month, day) ? iso(year, month, day) : null;
  }

  const numeric = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(text);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const year = Number(numeric[3]);
    // Ambiguous day/month order is a limitation, not a guess.
    if (first <= 12 && second <= 12) return null;
    const day = first > 12 ? first : second;
    const month = first > 12 ? second : first;
    return isValidDate(year, month, day) ? iso(year, month, day) : null;
  }

  return null;
}

/** Whether a deadline value looks like a date at all (for limitation copy). */
export function looksLikeNumericDate(value: string): boolean {
  return /^\d{1,2}[/.]\d{1,2}[/.]\d{4}/.test(value.trim());
}

/**
 * Parse a document-metadata timestamp to epoch milliseconds.
 *
 * Accepts ISO 8601 (`2026-11-01T10:00:00Z`) and the PDF Info form
 * (`D:20261101100000Z`). Returns null when the value is not a timestamp —
 * metadata timestamps that cannot be read are reported, never assumed.
 */
export function parseTimestamp(value: string | null): number | null {
  if (value === null) return null;
  const text = value.trim();
  if (text.length === 0) return null;

  const isoMatch =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  if (isoMatch) {
    const [, y, m, d, hh = "00", mm = "00", ss = "00"] = isoMatch;
    const millis = Date.UTC(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss),
    );
    return Number.isFinite(millis) ? millis : null;
  }

  const pdfMatch = /^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec(text);
  if (pdfMatch) {
    const [, y, m, d, hh = "00", mm = "00", ss = "00"] = pdfMatch;
    const millis = Date.UTC(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss),
    );
    return Number.isFinite(millis) ? millis : null;
  }

  return null;
}

const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function parseEmail(value: string): string | null {
  const match = EMAIL_PATTERN.exec(value.trim());
  if (!match) return null;
  return match[0].toLowerCase();
}

export function emailDomain(email: string): string {
  return email.slice(email.indexOf("@") + 1);
}

/** Digits only, with a leading international prefix normalized away. */
export function parsePhone(value: string): string | null {
  const match = /^\+?[0-9][0-9\s().\-–—]{5,}/.exec(value.trim());
  if (!match) return null;
  let digits = match[0].replace(/\D/g, "");
  // "00" is the international prefix in most of the world; make it match "+".
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 7 || digits.length > 18) return null;
  return digits;
}

/* ------------------------------------------------------------------ */
/* Money                                                               */
/* ------------------------------------------------------------------ */

const CURRENCY_SYMBOLS: ReadonlyArray<[string, string]> = [
  ["R$", "BRL"],
  ["€", "EUR"],
  ["£", "GBP"],
  ["¥", "JPY"],
  ["₹", "INR"],
  ["₩", "KRW"],
  ["$", "USD"],
];

const CURRENCY_CODES = new Set([
  "USD", "EUR", "GBP", "JPY", "INR", "CHF", "AUD", "CAD", "SEK", "NOK",
  "DKK", "PLN", "BRL", "MXN", "ZAR", "SGD", "HKD", "NZD", "CNY", "KRW",
]);

export interface MoneyValue {
  currency: string;
  /** Amount in minor units (cents), to avoid float comparison. */
  cents: number;
}

/** Read a labeled amount: currency (symbol or ISO code) plus one number. */
export function parseMoney(value: string): MoneyValue | null {
  const text = value.trim();

  let currency: string | null = null;
  for (const [symbol, code] of CURRENCY_SYMBOLS) {
    if (text.includes(symbol)) {
      currency = code;
      break;
    }
  }
  if (currency === null) {
    const codeMatch = /\b([A-Za-z]{3})\b/.exec(text);
    if (codeMatch && CURRENCY_CODES.has(codeMatch[1]!.toUpperCase())) {
      currency = codeMatch[1]!.toUpperCase();
    }
  }
  if (currency === null) return null;

  const numberMatch = /\d[\d.,\s'’]*\d|\d/.exec(text.replace(/[A-Za-z]{3}/g, " "));
  if (!numberMatch) return null;

  let numeric = numberMatch[0].replace(/[\s'’]/g, "");
  const lastDot = numeric.lastIndexOf(".");
  const lastComma = numeric.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalMark = lastDot > lastComma ? "." : ",";
    const groupingMark = decimalMark === "." ? "," : ".";
    numeric = numeric.split(groupingMark).join("");
    numeric = numeric.replace(decimalMark, ".");
  } else if (lastComma >= 0) {
    const after = numeric.length - lastComma - 1;
    numeric = after === 2 ? numeric.replace(",", ".") : numeric.split(",").join("");
  } else if (lastDot >= 0) {
    const after = numeric.length - lastDot - 1;
    numeric = after === 2 ? numeric : numeric.split(".").join("");
  }

  const amount = Number(numeric);
  if (!Number.isFinite(amount)) return null;
  return { currency, cents: Math.round(amount * 100) };
}

/* ------------------------------------------------------------------ */
/* Extraction                                                          */
/* ------------------------------------------------------------------ */

function looksLikeDateLabel(field: LabelField): boolean {
  return field === "deadline";
}

/**
 * Extract every labeled mention from one file: its text segments (with
 * locators) plus the document-properties company field, which is a labeled
 * statement in its own right.
 */
export function labelMentions(view: PackageFileView): LabelExtraction {
  const mentions: LabelMention[] = [];
  const limitations: string[] = [];
  const seen = new Set<string>();

  const add = (mention: LabelMention) => {
    const dedupeKey = `${mention.weak ? "weak" : ""}${mention.field}\u0000${mention.key}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    mentions.push(mention);
  };

  if (view.metadata?.company) {
    const cleaned = cleanName(view.metadata.company);
    if (cleaned !== null) {
      add({
        field: "client",
        value: cleaned,
        key: canonicalOrgKey(cleaned),
        fileId: view.file.id,
        locator: "document properties (company)",
        label: "company",
        weak: true,
      });
    }
  }

  const segments = view.extracted?.segments ?? [];
  for (const segment of segments) {
    const lines = segment.text.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      // Allow "Client: X  |  Deadline: Y" on one line.
      const parts = lines[lineIndex]!.split("|");
      for (const part of parts) {
        const match = matchLabel(part);
        if (!match) continue;

        const locator = `${segment.locator}, line ${lineIndex + 1}`;

        if (match.field === "client" || match.field === "project") {
          const cleaned = cleanName(match.value);
          if (cleaned === null) continue;
          add({
            field: match.field,
            value: cleaned,
            key: canonicalOrgKey(cleaned),
            fileId: view.file.id,
            locator,
            label: match.label,
          });
          continue;
        }

        if (looksLikeDateLabel(match.field)) {
          const key = parseDateKey(match.value);
          if (key === null) {
            if (looksLikeNumericDate(match.value)) {
              limitations.push(
                `file "${view.file.name}" ${locator}: date "${match.value}" is ambiguous (day/month order), so it was not compared`,
              );
            } else if (/\d/.test(match.value)) {
              limitations.push(
                `file "${view.file.name}" ${locator}: "${match.label}" value "${match.value}" is not a readable date, so it was not compared`,
              );
            }
            continue;
          }
          add({
            field: "deadline",
            value: match.value.replace(/[.,;\s]+$/, ""),
            key,
            fileId: view.file.id,
            locator,
            label: match.label,
          });
          continue;
        }

        if (match.field === "email") {
          const email = parseEmail(match.value);
          if (email === null) continue;
          add({
            field: "email",
            value: email,
            key: email,
            fileId: view.file.id,
            locator,
            label: match.label,
          });
          continue;
        }

        if (match.field === "phone") {
          const phone = parsePhone(match.value);
          if (phone === null) continue;
          add({
            field: "phone",
            value: match.value.replace(/[.,;\s]+$/, ""),
            key: phone,
            fileId: view.file.id,
            locator,
            label: match.label,
          });
          continue;
        }

        if (match.field === "total") {
          const money = parseMoney(match.value);
          if (money === null) {
            if (/\d/.test(match.value)) {
              limitations.push(
                `file "${view.file.name}" ${locator}: "${match.label}" value "${match.value}" has no readable currency, so it was not compared`,
              );
            }
            continue;
          }
          add({
            field: "total",
            value: match.value.replace(/[.,;\s]+$/, ""),
            key: `${money.currency}:${money.cents}`,
            fileId: view.file.id,
            locator,
            label: match.label,
          });
        }
      }
    }
  }

  return { mentions, limitations };
}

/** Extract mentions for every file view, in view order. */
export function collectMentions(views: readonly PackageFileView[]): {
  mentions: LabelMention[];
  limitations: string[];
} {
  const mentions: LabelMention[] = [];
  const limitations: string[] = [];
  for (const view of views) {
    const extracted = labelMentions(view);
    mentions.push(...extracted.mentions);
    limitations.push(...extracted.limitations);
  }
  return { mentions, limitations };
}

/** Mentions of one field, grouped by canonical key in sorted key order. */
export function groupMentions(
  mentions: readonly LabelMention[],
  field: LabelField,
): Array<{ key: string; mentions: LabelMention[] }> {
  const groups = new Map<string, LabelMention[]>();
  for (const mention of mentions) {
    if (mention.field !== field) continue;
    const existing = groups.get(mention.key);
    if (existing) existing.push(mention);
    else groups.set(mention.key, [mention]);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, mentions: group }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** One mention per file for a key group (first mention wins), deterministic. */
export function firstMentionPerFile(
  mentions: readonly LabelMention[],
): LabelMention[] {
  const seen = new Set<string>();
  const result: LabelMention[] = [];
  for (const mention of mentions) {
    if (seen.has(mention.fileId)) continue;
    seen.add(mention.fileId);
    result.push(mention);
  }
  return result;
}
