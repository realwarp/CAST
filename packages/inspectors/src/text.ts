/**
 * Bounded deterministic text + metadata extraction (shared by the
 * restricted-term scan and package intelligence).
 *
 * This module is the single source of truth for "what text can we genuinely
 * extract from this file, and where does it live". Ground rules:
 *
 * - Only text this module actually extracts is ever returned. Encrypted,
 *   binary, over-cap or unparsable content comes back as `extractable: false`
 *   with an explicit limitation — never as an empty, silent success.
 * - Every segment carries a stable locator ("page 3",
 *   "word/document.xml paragraph 12", "xl/worksheets/sheet1.xml B4",
 *   "line 47") so evidence can be cited per location.
 * - Hard byte/page budgets are enforced; every cap hit is a recorded
 *   limitation, never a silent skip.
 * - Nothing here executes file content or consults an AI provider.
 *
 * The restricted-term scan (`restricted.ts`) and the package-intelligence
 * engine both consume `extractText`, so both see exactly the same surface —
 * and the same blind spots.
 */
import { openZipFromBuffer } from "@cast/archive";
import { getDocument, version as pdfjsVersion } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  attributeOf,
  decodeXmlBytes,
  joinTextOf,
  parseXml,
  textContent,
  walk,
  type XmlElement,
} from "./xml.js";

export const TEXT_EXTRACTION_PARSER_SOURCE = `package-text-extraction (pdfjs-dist@${pdfjsVersion})`;

/* ------------------------------- budgets ------------------------------ */

export const PDF_TEXT_PAGE_CAP = 300;
export const PLAIN_TEXT_MAX_BYTES = 16 * 1024 * 1024;
export const XML_PART_MAX_BYTES = 8 * 1024 * 1024;
export const XML_TOTAL_MAX_BYTES = 64 * 1024 * 1024;
/** Metadata parts (core.xml / app.xml / Info dictionary) are tiny; cap them anyway. */
export const XML_META_PART_MAX_BYTES = 1 * 1024 * 1024;

/* ------------------------------- types ------------------------------- */

export interface TextSegment {
  locator: string;
  text: string;
}

/**
 * Structured document metadata, when the format carries it reliably.
 * Fields are the raw observed values (normalized ISO dates where the source
 * format uses a known shape); null = not present / not readable.
 */
export interface TextMetadata {
  company: string | null;
  author: string | null;
  lastModifiedBy: string | null;
  created: string | null;
  modified: string | null;
}

export interface TextExtractionResult {
  /** Extracted text segments in document order. Empty when nothing was extractable. */
  segments: TextSegment[];
  /** Metadata for text-bearing container formats; null for formats without it. */
  metadata: TextMetadata | null;
  /** Human-readable coverage limitations (caps, parse failures, no-text content). */
  limitations: string[];
  /** False when no text could be extracted at all (encrypted, binary, ...). */
  extractable: boolean;
}

export interface TextExtractionMeta {
  extension: string | null;
}

export interface TextExtractionLimits {
  /**
   * Optional caller-side cap on total extracted characters. Callers that
   * analyze (rather than match) may want far less than the byte budgets
   * above; the cap is applied in segment order and recorded as a limitation.
   */
  maxTextChars?: number;
}

/* ------------------------------ helpers ------------------------------ */

function errorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, Math.min(bytes.byteLength, 8192));
  for (const byte of head) {
    if (byte === 0) return true;
  }
  return false;
}

/** PDF dates look like D:20250115103000+05'00'; best-effort ISO, raw on failure. */
function parsePdfDate(raw: string): string | null {
  if (!raw) return null;
  const match = /D:(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2}))?/.exec(raw);
  if (!match) return raw.trim() || null;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
  return Number.isNaN(Date.parse(iso)) ? raw : iso;
}

/** OOXML core-property dates are already W3CDTF (ISO-8601); keep known shapes verbatim. */
function normalizeIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed : trimmed;
}

/* ------------------------------ dispatch ------------------------------ */

const OOXML_WORD = new Set(["docx", "docm"]);
const OOXML_PRESENTATION = new Set(["pptx", "pptm"]);
const OOXML_WORKBOOK = new Set(["xlsx", "xlsm"]);
const LEGACY_BINARY_EXTENSIONS = new Set([
  "doc", "xls", "ppt", "msg", "mpp", "vsd", "pub",
]);

const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "ndjson",
  "xml", "xsl", "xslt", "xsd", "html", "htm", "xhtml", "css", "scss", "less",
  "js", "mjs", "cjs", "ts", "mts", "jsx", "tsx", "vue", "svelte",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "env",
  "tex", "srt", "vtt", "ics", "log", "rtf",
]);

function extractableResult(
  segments: TextSegment[],
  metadata: TextMetadata | null,
  limitations: string[],
  noTextNote?: string,
): TextExtractionResult {
  if (segments.length === 0 && noTextNote) {
    limitations.push(noTextNote);
  }
  return {
    segments,
    metadata,
    limitations,
    extractable: segments.length > 0,
  };
}

/**
 * Extract bounded text segments (+ metadata where available) from one file.
 * Never throws: every failure mode becomes a limitation + `extractable: false`.
 */
export async function extractText(
  bytes: Uint8Array,
  meta: TextExtractionMeta,
  limits: TextExtractionLimits = {},
): Promise<TextExtractionResult> {
  const extension = (meta.extension ?? "")
    .toLowerCase()
    .replace(/^\./, "");

  let result: TextExtractionResult;
  try {
    if (extension === "pdf") {
      result = await extractPdf(bytes);
    } else if (
      OOXML_WORD.has(extension) ||
      OOXML_PRESENTATION.has(extension) ||
      OOXML_WORKBOOK.has(extension)
    ) {
      result = await extractOoxml(bytes, extension);
    } else if (extension === "svg") {
      result = extractSvg(bytes);
    } else if (TEXT_EXTENSIONS.has(extension)) {
      result = extractPlainText(bytes, extension);
    } else if (LEGACY_BINARY_EXTENSIONS.has(extension)) {
      result = {
        segments: [],
        metadata: null,
        extractable: false,
        limitations: [
          `"${extension}" is a legacy binary or proprietary container whose text is not reliably extractable.`,
        ],
      };
    } else if (looksBinary(bytes)) {
      result = {
        segments: [],
        metadata: null,
        extractable: false,
        limitations: [
          `"${extension || "no extension"}" appears to be a binary format with no deterministic text extraction.`,
        ],
      };
    } else if (extension === "") {
      result = {
        segments: [],
        metadata: null,
        extractable: false,
        limitations: [
          "the file has no extension, so its type could not be determined.",
        ],
      };
    } else {
      result = {
        segments: [],
        metadata: null,
        extractable: false,
        limitations: [
          `no deterministic text extraction exists for ".${extension}" files.`,
        ],
      };
    }
  } catch (caught) {
    result = {
      segments: [],
      metadata: null,
      extractable: false,
      limitations: [`text extraction failed (${errorMessage(caught)}).`],
    };
  }

  // Caller-side character cap, applied in segment order and always disclosed.
  const cap = limits.maxTextChars;
  if (cap !== undefined && result.extractable) {
    const kept: TextSegment[] = [];
    let total = 0;
    for (const segment of result.segments) {
      if (total >= cap) break;
      const room = cap - total;
      if (segment.text.length > room) {
        kept.push({ ...segment, text: segment.text.slice(0, room) });
        result.limitations.push(
          `extraction capped at ${cap} characters of text; content beyond the cap was not analyzed`,
        );
        break;
      }
      kept.push(segment);
      total += segment.text.length;
    }
    result = { ...result, segments: kept, extractable: kept.length > 0 };
  }
  return result;
}

/* ------------------------------- PDF -------------------------------- */

const PDF_LOAD_PARAMS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  verbosity: 0,
} as const;

function strField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "str" in value) {
    const str = (value as { str: unknown }).str;
    if (typeof str === "string") return str;
  }
  return "";
}

async function extractPdf(bytes: Uint8Array): Promise<TextExtractionResult> {
  const limitations: string[] = [];
  const segments: TextSegment[] = [];
  let metadata: TextMetadata = {
    company: null,
    author: null,
    lastModifiedBy: null,
    created: null,
    modified: null,
  };
  let task: ReturnType<typeof getDocument> | null = null;
  let doc: PDFDocumentProxy | null = null;
  try {
    task = getDocument({ data: Uint8Array.from(bytes), ...PDF_LOAD_PARAMS });
    doc = await task.promise;
  } catch (caught) {
    if (task) await task.destroy().catch(() => undefined);
    return {
      segments: [],
      metadata: null,
      extractable: false,
      limitations: [`the PDF could not be parsed (${errorMessage(caught)}).`],
    };
  }

  try {
    // Info-dictionary metadata (best effort; never fatal to text extraction).
    try {
      const { info } = await doc.getMetadata();
      const infoRecord = (info ?? null) as Record<string, unknown> | null;
      if (infoRecord) {
        metadata = {
          ...metadata,
          author: strField(infoRecord, "Author") || null,
          created: parsePdfDate(strField(infoRecord, "CreationDate")),
          modified: parsePdfDate(strField(infoRecord, "ModDate")),
        };
      }
    } catch (caught) {
      limitations.push(
        `PDF metadata could not be read (${errorMessage(caught)}); text extraction continued`,
      );
    }

    const pageCount = doc.numPages;
    const toWalk = Math.min(pageCount, PDF_TEXT_PAGE_CAP);
    let failedPages = 0;
    for (let pageIndex = 1; pageIndex <= toWalk; pageIndex += 1) {
      try {
        const page = await doc.getPage(pageIndex);
        const textContent = await page.getTextContent();
        let text = "";
        for (const item of textContent.items) {
          if ("str" in item) {
            text += (item as { str: string }).str;
            text += (item as { hasEOL?: boolean }).hasEOL ? "\n" : " ";
          }
        }
        if (text.trim().length > 0) {
          segments.push({ locator: `page ${pageIndex}`, text });
        }
      } catch (caught) {
        failedPages += 1;
        limitations.push(
          `page ${pageIndex} text could not be extracted (${errorMessage(caught)}); it was not checked`,
        );
      }
    }
    if (pageCount > PDF_TEXT_PAGE_CAP) {
      limitations.push(
        `the PDF has ${pageCount} pages; only the first ${PDF_TEXT_PAGE_CAP} were checked — later pages were not checked`,
      );
    }
    if (failedPages > 0 || pageCount > PDF_TEXT_PAGE_CAP) {
      limitations.push(
        `text was verified against ${segments.length} of ${pageCount} page(s) only`,
      );
    }
  } finally {
    await task.destroy().catch(() => undefined);
  }

  return extractableResult(
    segments,
    metadata,
    limitations,
    "no extractable text was found in the PDF (e.g. scanned or image-only content)",
  );
}

/* ------------------------------- OOXML ------------------------------- */

interface PartPlan {
  kind: "word" | "presentation" | "workbook";
  patterns: RegExp[];
}

function partPlan(extension: string): PartPlan {
  if (OOXML_WORD.has(extension)) {
    return {
      kind: "word",
      patterns: [
        /^word\/document\.xml$/i,
        /^word\/footnotes\.xml$/i,
        /^word\/endnotes\.xml$/i,
        /^word\/comments[^/]*\.xml$/i,
        /^word\/header\d*\.xml$/i,
        /^word\/footer\d*\.xml$/i,
      ],
    };
  }
  if (OOXML_PRESENTATION.has(extension)) {
    return {
      kind: "presentation",
      patterns: [
        /^ppt\/slides\/slide\d+\.xml$/i,
        /^ppt\/notesSlides\/notesSlide\d+\.xml$/i,
        /^ppt\/comments\/.*\.xml$/i,
        /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i,
        /^ppt\/slideMasters\/slideMaster\d+\.xml$/i,
      ],
    };
  }
  return {
    kind: "workbook",
    patterns: [
      /^xl\/sharedStrings\.xml$/i,
      /^xl\/worksheets\/.*\.xml$/i,
      /^xl\/charts\/.*\.xml$/i,
      /^xl\/comments\d*\.xml$/i,
      /^xl\/threadedComments\/.*\.xml$/i,
      /^xl\/drawings\/.*\.xml$/i,
    ],
  };
}

const WORD_TEXT_ELEMENTS = new Set(["t"]);

function collectNonDescending(
  root: XmlElement,
  localNames: ReadonlySet<string>,
): XmlElement[] {
  const out: XmlElement[] = [];
  const stack: XmlElement[] = [root];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (localNames.has(current.localName)) {
      out.push(current);
      continue;
    }
    for (let i = current.children.length - 1; i >= 0; i -= 1) {
      stack.push(current.children[i]!);
    }
  }
  return out;
}

function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g,
    (match, body: string) => {
      switch (body) {
        case "amp": return "&";
        case "lt": return "<";
        case "gt": return ">";
        case "quot": return '"';
        case "apos": return "'";
        default: {
          const code = body.startsWith("#x") || body.startsWith("#X")
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : match;
        }
      }
    },
  );
}

function paragraphSegments(root: XmlElement, partName: string): TextSegment[] {
  const out: TextSegment[] = [];
  const stack: XmlElement[] = [root];
  let index = 0;
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.localName === "p") {
      index += 1;
      const text =
        joinTextOf(current, WORD_TEXT_ELEMENTS) || textContent(current).trim();
      if (text.trim().length > 0) {
        out.push({ locator: `${partName} paragraph ${index}`, text });
      }
      continue; // paragraphs never nest; do not scan twice
    }
    for (let i = current.children.length - 1; i >= 0; i -= 1) {
      stack.push(current.children[i]!);
    }
  }
  return out;
}

function sharedStringsSegments(root: XmlElement, partName: string): TextSegment[] {
  const out: TextSegment[] = [];
  let index = 0;
  for (const element of walk(root)) {
    if (element.localName !== "si") continue;
    index += 1;
    const text =
      joinTextOf(element, WORD_TEXT_ELEMENTS) || textContent(element).trim();
    if (text.trim().length > 0) {
      out.push({ locator: `${partName} string #${index}`, text });
    }
  }
  return out;
}

function worksheetCellSegments(root: XmlElement, partName: string): TextSegment[] {
  const out: TextSegment[] = [];
  let anonymous = 0;
  for (const element of walk(root)) {
    if (element.localName !== "c") continue;
    // A shared-string cell holds only an index — its text lives in
    // sharedStrings.xml and is extracted there.
    const cellType = attributeOf(element, "t");
    if (cellType === "s") continue;
    if (cellType !== null && cellType !== "inlineStr" && cellType !== "str") {
      continue;
    }
    const text = textContent(element).trim();
    if (text.length === 0) continue;
    anonymous += 1;
    const ref = attributeOf(element, "r") ?? `cell #${anonymous}`;
    out.push({ locator: `${partName} ${ref}`, text });
  }
  return out;
}

function genericTextSegments(root: XmlElement, partName: string): TextSegment[] {
  const out: TextSegment[] = [];
  let index = 0;
  for (const element of walk(root)) {
    if (element.localName !== "t") continue;
    index += 1;
    const text = element.text.trim();
    if (text.length > 0) {
      out.push({ locator: `${partName} text #${index}`, text });
    }
  }
  return out;
}

function extractSegments(
  root: XmlElement,
  kind: PartPlan["kind"],
  partName: string,
): TextSegment[] {
  const lower = partName.toLowerCase();
  if (kind === "workbook") {
    if (lower.endsWith("sharedstrings.xml")) {
      return sharedStringsSegments(root, partName);
    }
    if (lower.includes("/worksheets/")) {
      return worksheetCellSegments(root, partName);
    }
    return genericTextSegments(root, partName);
  }
  return paragraphSegments(root, partName);
}

/** First non-empty element text for a set of local names (namespace-agnostic). */
function firstTextByLocalName(
  root: XmlElement,
  localNames: ReadonlySet<string>,
): string | null {
  for (const element of walk(root)) {
    if (!localNames.has(element.localName)) continue;
    const text = textContent(element).trim();
    if (text) return text;
  }
  return null;
}

async function readMetaPart(
  zip: Awaited<ReturnType<typeof openZipFromBuffer>>,
  partName: string,
): Promise<XmlElement | null> {
  const entry = zip.entries.find(
    (candidate) =>
      candidate.name.toLowerCase() === partName.toLowerCase() &&
      !candidate.isDirectory,
  );
  if (!entry) return null;
  if (entry.uncompressedSize > XML_META_PART_MAX_BYTES) return null;
  const partBytes = await zip.readEntryIfSmall(entry, XML_META_PART_MAX_BYTES);
  if (!partBytes) return null;
  let source: string;
  try {
    source = decodeXmlBytes(partBytes);
  } catch {
    return null;
  }
  const parsed = parseXml(source);
  if (parsed.error || !parsed.root || parsed.truncated) return null;
  return parsed.root;
}

async function ooxmlMetadata(
  zip: Awaited<ReturnType<typeof openZipFromBuffer>>,
): Promise<TextMetadata> {
  const metadata: TextMetadata = {
    company: null,
    author: null,
    lastModifiedBy: null,
    created: null,
    modified: null,
  };
  const core = await readMetaPart(zip, "docProps/core.xml").catch(() => null);
  if (core) {
    metadata.author =
      firstTextByLocalName(core, new Set(["creator", "author"])) ?? null;
    metadata.lastModifiedBy =
      firstTextByLocalName(core, new Set(["lastModifiedBy"])) ?? null;
    metadata.created =
      normalizeIsoDate(firstTextByLocalName(core, new Set(["created"])) ?? "") ?? null;
    metadata.modified =
      normalizeIsoDate(firstTextByLocalName(core, new Set(["modified"])) ?? "") ?? null;
  }
  const app = await readMetaPart(zip, "docProps/app.xml").catch(() => null);
  if (app) {
    metadata.company = firstTextByLocalName(app, new Set(["Company", "company"])) ?? null;
  }
  return metadata;
}

async function extractOoxml(
  bytes: Uint8Array,
  extension: string,
): Promise<TextExtractionResult> {
  const limitations: string[] = [];
  const segments: TextSegment[] = [];
  let zip;
  try {
    zip = await openZipFromBuffer(bytes);
  } catch (caught) {
    return {
      segments: [],
      metadata: null,
      extractable: false,
      limitations: [
        `the package could not be read as a ZIP/OOXML container (${errorMessage(caught)}).`,
      ],
    };
  }
  try {
    const plan = partPlan(extension);
    const names = zip.entries
      .filter((entry) => !entry.isDirectory)
      .map((entry) => entry.name);
    const parts = names
      .filter((name) => plan.patterns.some((pattern) => pattern.test(name)))
      .sort();
    if (parts.length === 0) {
      limitations.push(
        `no text-bearing parts matching the ${extension} layout were found; no text could be extracted from the package`,
      );
    }
    let totalBytes = 0;
    let budgetExhausted = false;
    for (const part of parts) {
      const entry = zip.entries.find(
        (candidate) => candidate.name.toLowerCase() === part.toLowerCase(),
      );
      if (!entry) continue;
      if (entry.uncompressedSize > XML_PART_MAX_BYTES) {
        limitations.push(
          `part ${part} exceeds the ${XML_PART_MAX_BYTES}-byte per-part cap (${entry.uncompressedSize} bytes); it was not checked`,
        );
        continue;
      }
      if (totalBytes + entry.uncompressedSize > XML_TOTAL_MAX_BYTES) {
        budgetExhausted = true;
        break;
      }
      totalBytes += entry.uncompressedSize;
      let partBytes: Buffer | null;
      try {
        partBytes = await zip.readEntryIfSmall(entry, XML_PART_MAX_BYTES);
      } catch (caught) {
        limitations.push(
          `part ${part} could not be decompressed (${errorMessage(caught)}); it was not checked`,
        );
        continue;
      }
      if (!partBytes) {
        limitations.push(`part ${part} could not be read; it was not checked`);
        continue;
      }
      let source: string;
      try {
        source = decodeXmlBytes(partBytes);
      } catch (caught) {
        limitations.push(
          `part ${part} is not valid XML text (${errorMessage(caught)}); it was not checked`,
        );
        continue;
      }
      const parsed = parseXml(source);
      if (parsed.error || !parsed.root || parsed.truncated) {
        const why =
          parsed.error?.message ??
          (parsed.truncated ? "element cap reached" : "no root element");
        limitations.push(`part ${part} is not well-formed XML (${why}); it was not checked`);
        continue;
      }
      segments.push(...extractSegments(parsed.root, plan.kind, part));
    }
    if (budgetExhausted) {
      limitations.push(
        `the ${XML_TOTAL_MAX_BYTES}-byte aggregate text budget was exhausted; remaining parts were not checked`,
      );
    }
    const metadata = await ooxmlMetadata(zip);
    return extractableResult(segments, metadata, limitations);
  } finally {
    await zip.close().catch(() => undefined);
  }
}

/* ------------------------------- SVG -------------------------------- */

const SVG_TEXT_ELEMENTS = new Set(["text", "tspan", "title", "desc", "metadata"]);

function extractSvg(bytes: Uint8Array): TextExtractionResult {
  const limitations: string[] = [];
  const segments: TextSegment[] = [];
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      segments: [],
      metadata: null,
      extractable: false,
      limitations: ["the SVG is not valid UTF-8."],
    };
  }
  const parsed = parseXml(source);
  if (parsed.error || !parsed.root) {
    limitations.push(
      `the SVG markup is not well-formed XML (${parsed.error?.message ?? "no root element"}); only the raw markup was scanned`,
    );
  } else {
    let index = 0;
    for (const element of collectNonDescending(parsed.root, SVG_TEXT_ELEMENTS)) {
      index += 1;
      const text = textContent(element).trim();
      if (text.length > 0) {
        segments.push({ locator: `${element.localName} #${index}`, text });
      }
    }
  }
  segments.push({ locator: "raw markup", text: decodeXmlEntities(source) });
  return { segments, metadata: null, limitations, extractable: true };
}

/* ---------------------------- plain text ----------------------------- */

function extractPlainText(bytes: Uint8Array, extension: string): TextExtractionResult {
  const limitations: string[] = [];
  if (extension === "rtf") {
    limitations.push(
      "RTF control words and formatting are not stripped; text inside fields/pictures is not decoded",
    );
  }
  let scanned = bytes;
  if (bytes.byteLength > PLAIN_TEXT_MAX_BYTES) {
    scanned = bytes.subarray(0, PLAIN_TEXT_MAX_BYTES);
    limitations.push(
      `the file exceeds the 16 MB text cap (${bytes.byteLength} bytes); only the first ${PLAIN_TEXT_MAX_BYTES} bytes were checked`,
    );
  }
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(scanned);
  } catch {
    return {
      segments: [],
      metadata: null,
      extractable: false,
      limitations: ["the file is not valid UTF-8 text."],
    };
  }
  const segments: TextSegment[] = [];
  const lines = source.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim().length > 0) {
      segments.push({ locator: `line ${index + 1}`, text: line });
    }
  }
  return extractableResult(segments, null, limitations);
}
