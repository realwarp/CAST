/**
 * Restricted-term content scanning (Phase 3, Checkpoint F).
 *
 * Given the bytes of one delivery file and the operator's restricted-term
 * list, this module reports where (if anywhere) those terms appear. It is a
 * deterministic, read-only text comparison — never AI, never fuzzy matching.
 *
 * Ground rules:
 *
 * - Only text this module genuinely extracts is scanned: PDF page text via
 *   pdf.js (within the existing page cap), OOXML text-bearing XML parts,
 *   SVG text/markup, and plain-text formats decoded as UTF-8.
 * - Absence of evidence is never reported as a clean bill of health. When a
 *   file cannot be scanned — unknown type, legacy binary container, invalid
 *   UTF-8, unparsable part, over-cap content — the result carries a
 *   limitation finding (`restricted.scan`) with reviewRequired, and the
 *   limitation text is surfaced on the scanned-file record.
 * - Matching is case-insensitive on Unicode NFKD-normalized text with
 *   combining marks removed and whitespace collapsed. Evidence excerpts are
 *   drawn from the *normalized* text; that is disclosed in every explanation.
 * - A hit proves the term occurs, not why. Findings are flagged for review;
 *   the operator decides. Restricted findings are ordinary findings for the
 *   release engine — never auto-blocking, never auto-satisfied.
 */
import { openZipFromBuffer } from "@cast/archive";
import { getDocument, version as pdfjsVersion } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  FindingCategory,
  InspectionKind,
  Severity,
  type FindingInput,
} from "@cast/shared";
import {
  attributeOf,
  decodeXmlBytes,
  joinTextOf,
  parseXml,
  textContent,
  walk,
  type XmlElement,
} from "./xml.js";
import { sanitizeExcerpt } from "./framework.js";

export const RESTRICTED_SCAN_SOURCE = "restricted-term-scan";
export const RESTRICTED_TERM_RULE = "restricted.term";
export const RESTRICTED_SCAN_RULE = "restricted.scan";
export const RESTRICTED_SCAN_PARSER_SOURCE = `restricted-term-scan (pdfjs-dist@${pdfjsVersion})`;

const PDF_TEXT_PAGE_CAP = 300;
const PLAIN_TEXT_MAX_BYTES = 16 * 1024 * 1024;
const XML_PART_MAX_BYTES = 8 * 1024 * 1024;
const XML_TOTAL_MAX_BYTES = 64 * 1024 * 1024;
const MAX_EVIDENCE_PER_FINDING = 5;
const MAX_FINDINGS_PER_FILE = 25;
const EVIDENCE_WINDOW = 60;

export interface RestrictedScanMeta {
  fileId: string;
  fileName: string;
  extension: string | null;
}

export interface RestrictedScanResult {
  findings: FindingInput[];
  /** Human-readable coverage limitations for the scanned-file record. */
  limitations: string[];
}

interface TextSegment {
  locator: string;
  text: string;
}

/** Strip combining marks, fold case, collapse whitespace. Applied to both sides. */
export function normalizeForRestrictedScan(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

interface PreparedTerm {
  display: string;
  normalized: string;
}

function prepareTerms(terms: readonly string[]): {
  terms: PreparedTerm[];
  skipped: string[];
} {
  const seen = new Set<string>();
  const prepared: PreparedTerm[] = [];
  const skipped: string[] = [];
  for (const raw of terms) {
    const display = raw.trim();
    if (display.length === 0) continue;
    const normalized = normalizeForRestrictedScan(display);
    if (normalized.length < 2) {
      skipped.push(display);
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    prepared.push({ display, normalized });
  }
  return { terms: prepared, skipped };
}

function errorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function makeLimitationFinding(
  meta: RestrictedScanMeta,
  detail: string,
): FindingInput {
  return {
    ruleId: RESTRICTED_SCAN_RULE,
    fileId: meta.fileId,
    fileName: meta.fileName,
    category: FindingCategory.Limitation,
    severity: Severity.Informational,
    confidence: 1,
    title: "Restricted-term check was not completed for this file",
    explanation:
      `${detail} The delivery's restricted terms were not verified against this content. ` +
      "This is a recorded limitation — never a clean bill of health for the uninspected text.",
    evidence: [
      {
        fileId: meta.fileId,
        source: RESTRICTED_SCAN_SOURCE,
        locator: "file",
        excerpt: sanitizeExcerpt(detail),
      },
    ],
    recommendedAction:
      "Open the file and check it for the restricted terms manually, or record this check as outstanding before release.",
    reviewRequired: true,
    kind: InspectionKind.Verified,
    limitation: detail,
  };
}

function excerptAround(hay: string, at: number, matchLength: number): string {
  const start = Math.max(0, at - EVIDENCE_WINDOW);
  const end = Math.min(hay.length, at + matchLength + EVIDENCE_WINDOW);
  let excerpt = hay.slice(start, end).trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < hay.length) excerpt = `${excerpt}…`;
  return sanitizeExcerpt(excerpt);
}

function makeTermFinding(
  meta: RestrictedScanMeta,
  term: PreparedTerm,
  total: number,
  evidence: { fileId: string; source: string; locator: string; excerpt: string }[],
): FindingInput {
  return {
    ruleId: RESTRICTED_TERM_RULE,
    fileId: meta.fileId,
    fileName: meta.fileName,
    category: FindingCategory.PersonalData,
    severity: Severity.High,
    confidence: 1,
    title: `Restricted term "${term.display}" found in content`,
    explanation:
      `The restricted term "${term.display}" (normalized: "${term.normalized}") appears ${total} time(s) in ${meta.fileName}. ` +
      "Excerpts are drawn from normalized text (Unicode NFKD, case-insensitive, combining marks removed); " +
      "they show how the term matched, not the original layout. This match does not by itself prove the content " +
      "is the restricted material — the operator must inspect the file to decide. " +
      `Evidence lists up to ${MAX_EVIDENCE_PER_FINDING} of ${total} occurrence(s).`,
    evidence,
    recommendedAction:
      "Inspect the matching locations in the file. If the content must not ship, replace or remove it and re-inspect; otherwise record an explicit decision with a reason.",
    reviewRequired: true,
    kind: InspectionKind.Verified,
    limitation: null,
  };
}

function scanSegments(
  meta: RestrictedScanMeta,
  segments: readonly TextSegment[],
  terms: readonly PreparedTerm[],
): FindingInput[] {
  const findings: FindingInput[] = [];
  const suppressed: string[] = [];
  for (const term of terms) {
    let total = 0;
    const evidence: { fileId: string; source: string; locator: string; excerpt: string }[] = [];
    for (const segment of segments) {
      const hay = normalizeForRestrictedScan(segment.text);
      if (hay.length === 0) continue;
      let at = hay.indexOf(term.normalized);
      while (at !== -1) {
        total += 1;
        if (evidence.length < MAX_EVIDENCE_PER_FINDING) {
          evidence.push({
            fileId: meta.fileId,
            source: RESTRICTED_SCAN_SOURCE,
            locator: segment.locator,
            excerpt: excerptAround(hay, at, term.normalized.length),
          });
        }
        at = hay.indexOf(term.normalized, at + term.normalized.length);
      }
    }
    if (total === 0) continue;
    if (findings.length >= MAX_FINDINGS_PER_FILE) {
      suppressed.push(term.display);
      continue;
    }
    findings.push(makeTermFinding(meta, term, total, evidence));
  }
  if (suppressed.length > 0) {
    findings.push(
      makeLimitationFinding(
        meta,
        `${suppressed.length} further restricted term(s) matched but are not listed because of the ${MAX_FINDINGS_PER_FILE}-finding cap for this file: ${suppressed.join(", ")}.`,
      ),
    );
  }
  return findings;
}

function limitationResult(
  meta: RestrictedScanMeta,
  detail: string,
  extraLimitations: string[] = [],
): RestrictedScanResult {
  return {
    findings: [makeLimitationFinding(meta, detail)],
    limitations: [detail, ...extraLimitations],
  };
}

/* ------------------------------- SVG -------------------------------- */

const SVG_TEXT_ELEMENTS = new Set(["text", "tspan", "title", "desc", "metadata"]);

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

async function scanSvg(
  bytes: Uint8Array,
  meta: RestrictedScanMeta,
  terms: readonly PreparedTerm[],
): Promise<RestrictedScanResult> {
  const limitations: string[] = [];
  const segments: TextSegment[] = [];
  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return limitationResult(
      meta,
      "restricted terms could not be checked: the SVG is not valid UTF-8.",
    );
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
  const findings = scanSegments(meta, segments, terms);
  if (limitations.length > 0) {
    findings.push(makeLimitationFinding(meta, limitations.join("; ")));
  }
  return { findings, limitations };
}

/* ------------------------------- PDF -------------------------------- */

const PDF_LOAD_PARAMS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  verbosity: 0,
} as const;

async function scanPdf(
  bytes: Uint8Array,
  meta: RestrictedScanMeta,
  terms: readonly PreparedTerm[],
): Promise<RestrictedScanResult> {
  const limitations: string[] = [];
  const segments: TextSegment[] = [];
  let task: ReturnType<typeof getDocument> | null = null;
  let doc: PDFDocumentProxy | null = null;
  try {
    task = getDocument({ data: Uint8Array.from(bytes), ...PDF_LOAD_PARAMS });
    doc = await task.promise;
  } catch (caught) {
    const detail = `restricted terms could not be checked: the PDF could not be parsed (${errorMessage(caught)}).`;
    if (task) await task.destroy().catch(() => undefined);
    return limitationResult(meta, detail);
  }

  try {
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
        segments.push({ locator: `page ${pageIndex}`, text });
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
        `restricted terms were verified against ${segments.length} of ${pageCount} page(s) only`,
      );
    }
  } finally {
    await task.destroy().catch(() => undefined);
  }

  const findings = scanSegments(meta, segments, terms);
  if (limitations.length > 0) {
    findings.push(makeLimitationFinding(meta, limitations.join("; ")));
  }
  return { findings, limitations };
}

/* ------------------------------- OOXML ------------------------------- */

const OOXML_WORD = new Set(["docx", "docm"]);
const OOXML_PRESENTATION = new Set(["pptx", "pptm"]);
const OOXML_WORKBOOK = new Set(["xlsx", "xlsm"]);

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

function paragraphSegments(
  root: XmlElement,
  partName: string,
): TextSegment[] {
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

function sharedStringsSegments(
  root: XmlElement,
  partName: string,
): TextSegment[] {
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

function worksheetCellSegments(
  root: XmlElement,
  partName: string,
): TextSegment[] {
  const out: TextSegment[] = [];
  let anonymous = 0;
  for (const element of walk(root)) {
    if (element.localName !== "c") continue;
    // A shared-string cell holds only an index — its text lives in
    // sharedStrings.xml and is scanned there.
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

function genericTextSegments(
  root: XmlElement,
  partName: string,
): TextSegment[] {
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

async function scanOoxml(
  bytes: Uint8Array,
  meta: RestrictedScanMeta,
  extension: string,
  terms: readonly PreparedTerm[],
): Promise<RestrictedScanResult> {
  const limitations: string[] = [];
  const segments: TextSegment[] = [];
  let zip;
  try {
    zip = await openZipFromBuffer(bytes);
  } catch (caught) {
    return limitationResult(
      meta,
      `restricted terms could not be checked: the package could not be read as a ZIP/OOXML container (${errorMessage(caught)}).`,
    );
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
        `no text-bearing parts matching the ${extension} layout were found; restricted terms were not verified against the package`,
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
        const why = parsed.error?.message ?? (parsed.truncated ? "element cap reached" : "no root element");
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
  } finally {
    await zip.close().catch(() => undefined);
  }

  const findings = scanSegments(meta, segments, terms);
  if (limitations.length > 0) {
    findings.push(makeLimitationFinding(meta, limitations.join("; ")));
  }
  return { findings, limitations };
}

/* ---------------------------- plain text ----------------------------- */

const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "ndjson",
  "xml", "xsl", "xslt", "xsd", "html", "htm", "xhtml", "css", "scss", "less",
  "js", "mjs", "cjs", "ts", "mts", "jsx", "tsx", "vue", "svelte",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "env",
  "tex", "srt", "vtt", "ics", "log", "rtf",
]);

function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, Math.min(bytes.byteLength, 8192));
  for (const byte of head) {
    if (byte === 0) return true;
  }
  return false;
}

async function scanPlainText(
  bytes: Uint8Array,
  meta: RestrictedScanMeta,
  extension: string,
  terms: readonly PreparedTerm[],
): Promise<RestrictedScanResult> {
  const limitations: string[] = [];
  if (extension === "rtf") {
    limitations.push(
      "RTF control words and formatting are not stripped; matches may include formatting artifacts and text inside fields/pictures is not decoded",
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
    return limitationResult(
      meta,
      "restricted terms could not be checked: the file is not valid UTF-8 text.",
      limitations,
    );
  }
  const segments: TextSegment[] = [];
  const lines = source.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim().length > 0) {
      segments.push({ locator: `line ${index + 1}`, text: line });
    }
  }
  const findings = scanSegments(meta, segments, terms);
  if (limitations.length > 0) {
    findings.push(makeLimitationFinding(meta, limitations.join("; ")));
  }
  return { findings, limitations };
}

/* ---------------------------- entry point ---------------------------- */

/**
 * Scan one delivery file for the given restricted terms. Never throws: any
 * failure is reported as a limitation finding, never as a silent pass.
 */
export async function scanRestrictedTerms(
  bytes: Uint8Array,
  meta: RestrictedScanMeta,
  terms: readonly string[],
): Promise<RestrictedScanResult> {
  if (terms.length === 0) {
    return { findings: [], limitations: [] };
  }
  const { terms: prepared, skipped } = prepareTerms(terms);
  const limitations: string[] = [];
  if (skipped.length > 0) {
    limitations.push(
      `${skipped.length} restricted term(s) are too short to check after normalization (minimum 2 characters): ${skipped.join(", ")}`,
    );
  }
  if (prepared.length === 0) {
    if (limitations.length > 0) {
      return {
        findings: [makeLimitationFinding(meta, limitations.join("; "))],
        limitations,
      };
    }
    return { findings: [], limitations: [] };
  }

  const extension = (meta.extension ?? "")
    .toLowerCase()
    .replace(/^\./, "");

  let result: RestrictedScanResult;
  try {
    if (extension === "pdf") {
      result = await scanPdf(bytes, meta, prepared);
    } else if (
      OOXML_WORD.has(extension) ||
      OOXML_PRESENTATION.has(extension) ||
      OOXML_WORKBOOK.has(extension)
    ) {
      result = await scanOoxml(bytes, meta, extension, prepared);
    } else if (extension === "svg") {
      result = await scanSvg(bytes, meta, prepared);
    } else if (TEXT_EXTENSIONS.has(extension)) {
      result = await scanPlainText(bytes, meta, extension, prepared);
    } else if (
      ["doc", "xls", "ppt", "msg", "mpp", "vsd", "pub"].includes(extension)
    ) {
      result = limitationResult(
        meta,
        `restricted terms could not be checked: "${extension}" is a legacy binary or proprietary container whose text is not reliably extractable.`,
      );
    } else if (looksBinary(bytes)) {
      result = limitationResult(
        meta,
        `restricted terms could not be checked: "${extension || "no extension"}" appears to be a binary format with no deterministic text extraction.`,
      );
    } else if (extension === "") {
      result = limitationResult(
        meta,
        "restricted terms could not be checked: the file has no extension, so its type could not be determined.",
      );
    } else {
      result = limitationResult(
        meta,
        `restricted terms could not be checked: no deterministic text extraction exists for ".${extension}" files.`,
      );
    }
  } catch (caught) {
    result = limitationResult(
      meta,
      `restricted terms could not be checked: the scan failed (${errorMessage(caught)}).`,
    );
  }

  if (limitations.length > 0) {
    // Skipped-term notes belong on the file record; when no other limitation
    // finding exists they must also be a finding so the limitation is visible
    // in the decision workflow.
    result = {
      limitations: [...limitations, ...result.limitations],
      findings: result.findings.some(
        (finding) => finding.ruleId === RESTRICTED_SCAN_RULE,
      )
        ? result.findings
        : [
            ...result.findings,
            makeLimitationFinding(meta, limitations.join("; ")),
          ],
    };
  }
  return result;
}
