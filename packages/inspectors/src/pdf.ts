/**
 * Deterministic PDF inspector.
 *
 * Ground rules:
 * - PDF JavaScript and embedded content are NEVER executed. Scripts are read as
 *   text for evidence; attachments are never opened (only names/metadata are
 *   collected, never `getAttachmentContent`).
 * - Parsed truth comes from pdf.js (pinned build) with evaluation disabled.
 *   Raw-byte (lexical) checks supplement it for structural facts pdf.js does not
 *   expose, and for actions pdf.js does not surface (URI/Launch OpenActions).
 * - Whenever the parser cannot establish a property — encrypted content, a
 *   recovered/damaged structure, an unreadable Info object — the corresponding
 *   check is recorded as UNSUPPORTED, SKIPPED or FAILED with a limitation. It is
 *   never reported as a clean pass.
 *
 * Verified against pdfjs-dist@6.5.438 sources:
 * - doc.getJSActions(): /JavaScript name tree + OpenAction scripts + catalog
 *   /AA events + catalog /A. Values are arrays of code strings.
 * - page.getJSActions(): page /AA (PageOpen/PageClose) + page /A (JS only).
 * - annotation `.actions`: annotation/widget /AA + /A (JS only).
 * - doc.getOpenAction(): only explicit destinations and /Named actions; URI,
 *   Launch and GoToR OpenActions are NOT surfaced — hence the lexical check.
 * - doc.getAttachments(): file names/specs from /Names/EmbeddedFiles only; it
 *   does not include /AF associated files or FileAttachment annotations, and
 *   never carries content. Lexical `/EmbeddedFile` counts expose the gap.
 */
import { constants, inflateSync } from "node:zlib";
import { type CapabilityDeclaration, type FindingCategory } from "@cast/shared";
import {
  getDocument,
  InvalidPDFException,
  PasswordException,
  version as pdfjsVersion,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from "pdfjs-dist";
import {
  type FileInspection,
  type Inspector,
  type InspectableFile,
  InspectionRecorder,
} from "./framework.js";

export const PDF_PARSER_SOURCE = `pdfjs-dist@${pdfjsVersion}`;
const LEXICAL_SOURCE = "pdf.raw-byte-scan";

/** Upper bound on pages walked for annotation/action collection. */
export const PDF_PAGE_WALK_CAP = 300;

/** pdf.js flags chosen so parsing can never evaluate or render anything. */
const PDF_LOAD_PARAMS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  verbosity: 0,
} as const;

const CAP = {
  parse: "pdf.parse",
  structure: "pdf.structure",
  encryption: "pdf.encryption",
  pages: "pdf.pages",
  annotations: "pdf.annotations",
  javascript: "pdf.javascript",
  autoActions: "pdf.auto_actions",
  embeddedFiles: "pdf.embedded_files",
  forms: "pdf.forms",
  metadata: "pdf.metadata",
  xmp: "pdf.xmp",
} as const;

export const PDF_CAPABILITIES: readonly CapabilityDeclaration[] = [
  { id: CAP.parse, label: "Document parses as a PDF", securityRelevant: true },
  { id: CAP.structure, label: "Header, cross-reference table and EOF integrity", securityRelevant: true },
  { id: CAP.encryption, label: "Encryption and permission restrictions", securityRelevant: true },
  { id: CAP.pages, label: "Every page walked", securityRelevant: true },
  { id: CAP.annotations, label: "Annotations and their content", securityRelevant: true },
  { id: CAP.javascript, label: "Embedded JavaScript actions", securityRelevant: true },
  { id: CAP.autoActions, label: "Automatic actions (open/close/save/print)", securityRelevant: true },
  { id: CAP.embeddedFiles, label: "Embedded file attachments", securityRelevant: true },
  { id: CAP.forms, label: "Interactive form fields (AcroForm/XFA)", securityRelevant: true },
  { id: CAP.metadata, label: "Document information dictionary", securityRelevant: true },
  { id: CAP.xmp, label: "XMP metadata packet", securityRelevant: true },
];

/** Capabilities that depend on pdf.js having parsed the document. */
const PARSER_DEPENDENT: readonly string[] = [
  CAP.encryption,
  CAP.pages,
  CAP.annotations,
  CAP.javascript,
  CAP.autoActions,
  CAP.embeddedFiles,
  CAP.forms,
  CAP.metadata,
  CAP.xmp,
];

export const PDF_RULES = {
  parseNotPdf: "pdf.parse.not_pdf",
  parseInvalid: "pdf.parse.invalid",
  structureHeaderOffset: "pdf.structure.header_offset",
  structureNoEof: "pdf.structure.no_eof",
  structureTrailingData: "pdf.structure.trailing_data",
  structureStartxref: "pdf.structure.startxref_invalid",
  structureRevisions: "pdf.structure.incremental_updates",
  structureOrphanObjectStream: "pdf.structure.orphan_object_stream",
  encryptionPasswordProtected: "pdf.encryption.password_protected",
  encryptionEmptyUserPassword: "pdf.encryption.empty_user_password",
  encryptionOrphanEncrypt: "pdf.encryption.orphan_encrypt",
  javascriptDocument: "pdf.javascript.document",
  javascriptOpenAction: "pdf.javascript.open_action",
  javascriptPageAction: "pdf.javascript.page_action",
  javascriptAnnotation: "pdf.javascript.annotation",
  javascriptUnexposedAction: "pdf.javascript.unexposed_action",
  autoActionOpenJavascript: "pdf.auto_actions.open_javascript",
  autoActionOpenNamed: "pdf.auto_actions.open_named",
  autoActionOpenUnresolved: "pdf.auto_actions.open_unresolved",
  autoActionCatalog: "pdf.auto_actions.catalog",
  autoActionPage: "pdf.auto_actions.page",
  embeddedNamed: "pdf.embedded_files.named",
  embeddedAnnotation: "pdf.embedded_files.annotation",
  embeddedUnaccounted: "pdf.embedded_files.unaccounted",
  annotationsComment: "pdf.annotations.comment",
  annotationsHidden: "pdf.annotations.hidden",
  annotationsMedia: "pdf.annotations.media",
  formsAcroForm: "pdf.forms.acroform",
  formsXfa: "pdf.forms.xfa",
  metadataAuthor: "pdf.metadata.author",
  metadataSoftware: "pdf.metadata.software",
  metadataDates: "pdf.metadata.dates",
  xmpCreator: "pdf.xmp.creator",
  xmpSoftware: "pdf.xmp.software",
  xmpGeolocation: "pdf.xmp.geolocation",
} as const;

/* ------------------------------------------------------------------ */
/* Raw-byte (lexical) scan                                             */
/* ------------------------------------------------------------------ */

interface LexicalReport {
  headerOffset: number;
  eofCount: number;
  /** Non-whitespace bytes after the final %%EOF. */
  trailingBytes: number;
  hasStartxref: boolean;
  startxrefValue: number;
  startxrefValid: boolean;
  /** startxref points at a classic `xref` table (not an xref stream). */
  classicXref: boolean;
  encryptTokens: number;
  embeddedFileTokens: number;
  openActionTokens: number;
  acroFormTokens: number;
  xfaTokens: number;
  objStmTokens: number;
  aaTokens: number;
  infoTokens: number;
  /** Trailer /Info reference, when present. */
  infoReference: { objectNumber: number; generation: number } | null;
  /** Whether the /Info target object definition exists in raw bytes. */
  infoReferenceResolvable: boolean;
  /** Byte offsets of `/S /JavaScript` action dictionaries (deterministic lexical truth). */
  javascriptActionOffsets: number[];
  xpacketIndex: number;
}

function decodeLatin1(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
}

/** Count `/Token` occurrences that are not prefixes of longer names. */
function countToken(text: string, token: string): number {
  const pattern = new RegExp(`/${token}(?![A-Za-z0-9_])`, "g");
  let count = 0;
  while (pattern.exec(text) !== null) count += 1;
  return count;
}

function scanLexical(text: string): LexicalReport {
  const headerOffset = text.indexOf("%PDF-");

  let eofCount = 0;
  let lastEof = -1;
  for (let at = text.indexOf("%%EOF"); at >= 0; at = text.indexOf("%%EOF", at + 5)) {
    eofCount += 1;
    lastEof = at;
  }

  let trailingBytes = 0;
  if (lastEof >= 0) {
    trailingBytes = text.slice(lastEof + 5).replace(/[\s\u0000]/g, "").length;
  }

  const startxrefAt = text.lastIndexOf("startxref");
  const hasStartxref = startxrefAt >= 0;
  let startxrefValue = -1;
  if (hasStartxref) {
    const match = /^startxref\s+(\d+)/.exec(text.slice(startxrefAt, startxrefAt + 40));
    if (match) startxrefValue = Number(match[1]);
  }
  const atTarget = startxrefValue >= 0 ? text.slice(startxrefValue, startxrefValue + 32) : "";
  const classicXref = atTarget.startsWith("xref");
  const startxrefValid = classicXref || /^\d+\s+\d+\s+obj/.test(atTarget);

  const javascriptActionOffsets: number[] = [];
  const actionPattern = /\/S\s*\/JavaScript(?![A-Za-z0-9_])/g;
  for (let match = actionPattern.exec(text); match; match = actionPattern.exec(text)) {
    javascriptActionOffsets.push(match.index);
  }

  const infoMatch = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(text);
  let infoReference: { objectNumber: number; generation: number } | null = null;
  let infoReferenceResolvable = false;
  if (infoMatch) {
    const objectNumber = Number(infoMatch[1]);
    const generation = Number(infoMatch[2]);
    infoReference = { objectNumber, generation };
    infoReferenceResolvable = new RegExp(
      `(?:^|[^0-9])${objectNumber}\\s+${generation}\\s+obj\\b`,
    ).test(text);
  }

  return {
    headerOffset,
    eofCount,
    trailingBytes,
    hasStartxref,
    startxrefValue,
    startxrefValid,
    classicXref,
    encryptTokens: countToken(text, "Encrypt"),
    embeddedFileTokens: countToken(text, "EmbeddedFile"),
    openActionTokens: countToken(text, "OpenAction"),
    acroFormTokens: countToken(text, "AcroForm"),
    xfaTokens: countToken(text, "XFA"),
    objStmTokens: countToken(text, "ObjStm"),
    aaTokens: countToken(text, "AA"),
    infoTokens: countToken(text, "Info"),
    infoReference,
    infoReferenceResolvable,
    javascriptActionOffsets,
    xpacketIndex: text.indexOf("<?xpacket"),
  };
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function strField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") return "";
  return value.trim();
}

function normalizeJsMap(value: unknown): Map<string, string[]> | null {
  if (!value) return null;
  const entries: [string, string[]][] = [];
  const push = (key: unknown, raw: unknown): void => {
    const codes = Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === "string" && item.length > 0)
      : typeof raw === "string" && raw.length > 0
        ? [raw]
        : [];
    if (codes.length) entries.push([String(key), codes]);
  };
  if (value instanceof Map) {
    for (const [key, raw] of value) push(key, raw);
  } else if (typeof value === "object") {
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) push(key, raw);
  }
  return entries.length ? new Map(entries) : null;
}

function countUnknown(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value instanceof Map) return value.size;
  if (value && typeof value === "object") return Object.keys(value as Record<string, unknown>).length;
  return 0;
}

/**
 * Read the text of an XMP element by qualified name, e.g. `xmp:CreatorTool`.
 * Handles both element text and rdf:li values; returns null when absent or empty.
 */
function extractXmpTag(xml: string, qualifiedName: string): string | null {
  const escaped = qualifiedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`);
  const match = pattern.exec(xml);
  if (!match) return null;
  const inner = match[1] ?? "";
  const li = /<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/.exec(inner);
  const value = (li ? (li[1] ?? "") : inner).trim();
  return value.length > 0 ? value : null;
}

/** Catalog-level additional action events exposed by pdf.js. */
const DOCUMENT_ACTION_EVENTS = new Set(["WillClose", "WillSave", "DidSave", "WillPrint", "DidPrint", "Action"]);

const MEDIA_ANNOTATION_SUBTYPES = new Set(["SCREEN", "MOVIE", "SOUND", "RICHMEDIA", "3D"]);

interface ParsedAnnotation {
  id?: unknown;
  subtype?: unknown;
  annotationFlags?: unknown;
  contentsObj?: { str?: unknown } | null;
  contents?: unknown;
  titleObj?: { str?: unknown } | null;
  title?: unknown;
  actions?: unknown;
  file?: { filename?: unknown; rawFilename?: unknown; description?: unknown } | null;
}

interface PageWalk {
  pageCount: number;
  walked: number;
  capped: boolean;
  error: string | null;
  annotationCount: number;
  widgetCount: number;
  fileAttachmentAnnotations: number;
  /** JavaScript action entries exposed on widget annotations. */
  widgetJsActions: number;
  pageActions: { page: number; event: string; codes: string[] }[];
  incomplete: boolean;
}

/**
 * Document-level action surfaces collected before any status is settled, so the
 * JavaScript and automatic-action checks can both report on the same truth.
 */
interface DocumentActions {
  /** Event/name -> script codes. Includes "OpenAction", catalog /AA events, name-tree scripts. */
  actions: Map<string, string[]>;
  error: string | null;
  /** OpenAction destination/named action as exposed by the parser; null when none or not exposed. */
  openAction: Map<unknown, unknown> | null;
  openActionError: string | null;
}

/* ------------------------------------------------------------------ */
/* Decompression budget                                                */
/* ------------------------------------------------------------------ */

/** Total bytes all Flate streams of one PDF may expand to before parsing is refused. */
export const PDF_INFLATE_CAP_BYTES = 32 * 1024 * 1024;

/**
 * True when the Flate streams found in the raw bytes would expand past the
 * budget. Each stream is inflated with a hard output limit, so this scan itself
 * never holds more than the cap. Truncated streams still count what they yield.
 *
 * shortcut: only streams whose data is directly `stream ... endstream` Flate
 * are measured; a stream behind a filter chain (e.g. ASCII85 then Flate) is not.
 * Upgrade by running pdf.js in a child process with a memory limit.
 */
function exceedsInflateBudget(bytes: Uint8Array): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let remaining = PDF_INFLATE_CAP_BYTES;
  let at = 0;
  for (;;) {
    const keyword = buf.indexOf("stream", at, "latin1");
    if (keyword < 0) return false;
    at = keyword + 6;
    if (keyword >= 3 && buf.toString("latin1", keyword - 3, keyword) === "end") continue;
    let start = at;
    if (buf[start] === 0x0d) start += 1;
    if (buf[start] === 0x0a) start += 1;
    let end = buf.indexOf("endstream", start, "latin1");
    if (end < 0) end = buf.length;
    try {
      remaining -= inflateSync(buf.subarray(start, end), {
        maxOutputLength: remaining + 1,
        finishFlush: constants.Z_SYNC_FLUSH,
      }).length;
    } catch (error) {
      if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") return true;
      continue; // not Flate data, or damaged: pdf.js reports that itself
    }
    if (remaining < 0) return true;
    at = end;
  }
}

/* ------------------------------------------------------------------ */
/* Inspector                                                           */
/* ------------------------------------------------------------------ */

class PdfInspector implements Inspector {
  readonly id = "pdf";
  readonly name = "PDF";
  readonly capabilities = PDF_CAPABILITIES;

  async accepts(file: InspectableFile): Promise<boolean> {
    if (file.extension === "pdf") return true;
    const bytes = await file.read();
    const head = decodeLatin1(bytes.subarray(0, Math.min(bytes.byteLength, 1024)));
    return head.includes("%PDF-");
  }

  async inspect(file: InspectableFile): Promise<FileInspection> {
    const recorder = new InspectionRecorder(
      this.id,
      this.name,
      this.capabilities,
      file,
      PDF_PARSER_SOURCE,
    );

    const bytes = await file.read();
    const text = decodeLatin1(bytes);
    const lexical = scanLexical(text);
    recorder.declareFormat(lexical.headerOffset >= 0 ? "pdf" : null);

    if (lexical.headerOffset < 0) {
      this.recordNotPdf(recorder, text, file);
      return recorder.finish();
    }

    if (exceedsInflateBudget(bytes)) {
      this.recordInflateLimit(recorder, text, lexical);
      return recorder.finish();
    }

    let task: PDFDocumentLoadingTask | null = null;
    let doc: PDFDocumentProxy | null = null;
    try {
      task = getDocument({ data: Uint8Array.from(bytes), ...PDF_LOAD_PARAMS });
      doc = await task.promise;
    } catch (error) {
      this.recordLoadFailure(recorder, error, text, lexical);
    }

    if (doc) {
      await this.inspectParsedDocument(recorder, doc, text, lexical);
    }

    if (task) {
      try {
        await task.destroy();
      } catch {
        /* teardown is best-effort; document content is no longer needed */
      }
    }

    return recorder.finish();
  }

  /* ---------------------------------------------------------------- */
  /* Failure paths                                                     */
  /* ---------------------------------------------------------------- */

  private recordNotPdf(recorder: InspectionRecorder, text: string, file: InspectableFile): void {
    recorder.recordFinding({
      capability: CAP.parse,
      ruleId: PDF_RULES.parseNotPdf,
      category: "format",
      severity: "low",
      title: "File content is not a PDF",
      explanation:
        "No %PDF- signature was found in the file content, so the .pdf extension does not match the bytes. Nothing in this file was inspected.",
      evidence: [
        { locator: "bytes 0-64", excerpt: text.slice(0, 64), source: LEXICAL_SOURCE },
        ...(file.extension ? [{ locator: "file name", excerpt: file.fileName }] : []),
      ],
      recommendedAction: "Confirm the file is actually a PDF, or remove it from the delivery.",
    });
    recorder.failed(CAP.parse, "no PDF header found; the document was not parsed");
    for (const capability of PARSER_DEPENDENT) {
      recorder.unsupported(capability, "file is not a PDF; this check cannot run");
    }
    recorder.unsupported(CAP.structure, "file is not a PDF; no PDF structure to validate");
  }

  private recordInflateLimit(recorder: InspectionRecorder, text: string, lexical: LexicalReport): void {
    const mb = PDF_INFLATE_CAP_BYTES / (1024 * 1024);
    recorder.failed(CAP.parse, `compressed streams expand past the ${mb} MB limit; the document was not parsed`);
    recorder.recordFinding({
      capability: CAP.parse,
      ruleId: PDF_RULES.parseInvalid,
      category: "format",
      severity: "medium",
      title: "PDF was not fully inspected: compressed data is too large",
      explanation: `The compressed streams in this PDF expand to more than ${mb} MB. To protect the engine, the content was not opened. Only the raw-byte structure checks ran.`,
      evidence: [{ locator: "whole file", excerpt: text.slice(0, 64), source: LEXICAL_SOURCE }],
      recommendedAction: "Review this file by other means, or obtain a smaller copy, before releasing the delivery.",
      reviewRequired: true,
      limitation: `not fully inspected: decompressed size exceeds the ${mb} MB limit`,
    });
    this.inspectStructure(recorder, text, lexical, { docLoaded: false });
    for (const capability of PARSER_DEPENDENT) {
      recorder.unsupported(capability, "decompression limit reached; content is not inspectable");
    }
  }

  private recordLoadFailure(
    recorder: InspectionRecorder,
    error: unknown,
    text: string,
    lexical: LexicalReport,
  ): void {
    if (error instanceof PasswordException) {
      recorder.recordFinding({
        capability: CAP.encryption,
        ruleId: PDF_RULES.encryptionPasswordProtected,
        category: "integrity",
        severity: "high",
        title: "PDF is encrypted and requires a password",
        explanation:
          "The document is encrypted with a password the engine does not have. Its content, actions and attachments could not be parsed, so every content check remains unverified.",
        evidence: [
          {
            locator: "trailer /Encrypt",
            excerpt: lexical.encryptTokens > 0 ? "raw /Encrypt entry present" : undefined,
            source: PDF_PARSER_SOURCE,
          },
        ],
        recommendedAction: "Request an unencrypted copy of this file before releasing the delivery.",
        reviewRequired: true,
        limitation:
          "encrypted content was not decrypted; password recovery and decryption of unknown passwords are out of scope for the deterministic engine",
      });
      recorder.found(CAP.encryption, `encrypted document (${errorMessage(error)})`);
      recorder.unsupported(CAP.parse, "document is encrypted; its structure could not be walked");
      this.inspectStructure(recorder, text, lexical, { docLoaded: false });
      for (const capability of PARSER_DEPENDENT) {
        if (capability === CAP.encryption) continue;
        recorder.unsupported(capability, "document is encrypted; content is not accessible");
      }
      return;
    }

    const known = error instanceof InvalidPDFException;
    const detail = errorMessage(error);
    recorder.failed(CAP.parse, known ? `parser rejected the document: ${detail}` : `unexpected parser error: ${detail}`);
    recorder.recordFinding({
      capability: CAP.parse,
      ruleId: PDF_RULES.parseInvalid,
      category: "format",
      severity: "medium",
      title: "PDF did not parse",
      explanation: known
        ? `The PDF parser rejected the document (${detail}). Content in this file could not be inspected.`
        : `The PDF parser failed unexpectedly (${detail}). Content in this file could not be inspected.`,
      evidence: [{ locator: "whole file", excerpt: text.slice(0, 64), source: PDF_PARSER_SOURCE }],
      recommendedAction: "Obtain a valid copy of the file; a damaged delivery file cannot be verified.",
      reviewRequired: true,
    });
    this.inspectStructure(recorder, text, lexical, { docLoaded: false });
    for (const capability of PARSER_DEPENDENT) {
      recorder.unsupported(capability, "document did not parse; content is not inspectable");
    }
  }

  /* ---------------------------------------------------------------- */
  /* Structure (raw bytes; works even when content is encrypted)       */
  /* ---------------------------------------------------------------- */

  private inspectStructure(
    recorder: InspectionRecorder,
    text: string,
    lexical: LexicalReport,
    context: { docLoaded: boolean },
  ): void {
    let findings = 0;
    const base = { capability: CAP.structure, category: "integrity" as FindingCategory };

    if (lexical.headerOffset > 0) {
      findings += 1;
      recorder.recordFinding({
        ...base,
        ruleId: PDF_RULES.structureHeaderOffset,
        severity: "low",
        title: "PDF header is not at the start of the file",
        explanation: `The %PDF- signature appears at byte ${lexical.headerOffset}. Data before the header is not covered by the document format and may hide content.`,
        evidence: [
          {
            locator: "bytes 0-" + String(lexical.headerOffset),
            excerpt: text.slice(0, Math.min(lexical.headerOffset, 64)),
            source: LEXICAL_SOURCE,
          },
        ],
        recommendedAction: "Regenerate the PDF from the authoring application so the file starts with its header.",
      });
    }

    if (lexical.eofCount === 0) {
      findings += 1;
      recorder.recordFinding({
        ...base,
        ruleId: PDF_RULES.structureNoEof,
        severity: "medium",
        title: "Missing %%EOF marker",
        explanation:
          "The file has no %%EOF marker, which indicates truncation or a non-conforming writer. Readers may silently accept a partial document.",
        evidence: [{ locator: "end of file", source: LEXICAL_SOURCE }],
        recommendedAction: "Regenerate the PDF; do not release a truncated document.",
      });
    } else if (lexical.trailingBytes > 0) {
      findings += 1;
      recorder.recordFinding({
        ...base,
        ruleId: PDF_RULES.structureTrailingData,
        severity: "medium",
        title: "Data present after the final %%EOF marker",
        explanation: `The file contains ${lexical.trailingBytes} byte(s) after the final %%EOF marker. Trailing data is not part of the declared document and may carry hidden content.`,
        evidence: [{ locator: "after final %%EOF", source: LEXICAL_SOURCE }],
        recommendedAction: "Regenerate or re-save the PDF so it ends at its final %%EOF marker.",
        reviewRequired: true,
      });
    }

    const startxrefBroken = !lexical.hasStartxref || !lexical.startxrefValid;
    if (startxrefBroken) {
      findings += 1;
      recorder.recordFinding({
        ...base,
        ruleId: PDF_RULES.structureStartxref,
        severity: "medium",
        title: lexical.hasStartxref
          ? "Cross-reference pointer is invalid"
          : "Cross-reference table is missing",
        explanation: lexical.hasStartxref
          ? `startxref points to byte ${lexical.startxrefValue}, which does not begin a cross-reference table or stream.`
          : "The file has no startxref entry, so the cross-reference structure is missing.",
        evidence: [
          {
            locator: lexical.hasStartxref ? `startxref -> byte ${lexical.startxrefValue}` : "trailer",
            source: LEXICAL_SOURCE,
          },
        ],
        recommendedAction: "Regenerate the PDF with a conforming writer before release.",
        reviewRequired: true,
        limitation: context.docLoaded
          ? "the parser reconstructed the cross-reference structure after invalid offsets; some objects may be unreachable and the object graph may be incomplete"
          : "the document was not walked, so whether its structure could be recovered is unknown",
      });
    }

    if (lexical.eofCount > 1) {
      findings += 1;
      recorder.recordFinding({
        ...base,
        category: "hidden_content" as FindingCategory,
        ruleId: PDF_RULES.structureRevisions,
        severity: "medium",
        title: "Incremental update revisions present",
        explanation: `The file contains ${lexical.eofCount - 1} incremental update revision(s). Superseded objects can remain in the file and may retain content that the current view no longer shows.`,
        evidence: [{ locator: `${lexical.eofCount} %%EOF markers`, source: LEXICAL_SOURCE }],
        recommendedAction: "Save a flattened copy of the PDF so only the current revision remains.",
        reviewRequired: true,
      });
    }

    if (lexical.objStmTokens > 0 && lexical.classicXref) {
      findings += 1;
      recorder.recordFinding({
        ...base,
        category: "hidden_content" as FindingCategory,
        ruleId: PDF_RULES.structureOrphanObjectStream,
        severity: "medium",
        title: "Object stream present with a classic cross-reference table",
        explanation:
          "The file contains at least one compressed object stream, but its cross-reference table cannot reference objects inside one. That content is invisible to ordinary readers and to raw-byte scanning.",
        evidence: [{ locator: "/ObjStm stream", source: LEXICAL_SOURCE }],
        recommendedAction: "Regenerate the PDF; investigate any compressed objects the document does not reference.",
        reviewRequired: true,
        limitation:
          "content inside the object stream could not be enumerated; unreferenced compressed data is not inspectable",
      });
    }

    if (findings === 0) {
      recorder.passed(CAP.structure, "header, cross-reference table and EOF markers are consistent");
    } else {
      recorder.found(CAP.structure, `${findings} structural finding(s)`);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Parsed document                                                   */
  /* ---------------------------------------------------------------- */

  private async inspectParsedDocument(
    recorder: InspectionRecorder,
    doc: PDFDocumentProxy,
    text: string,
    lexical: LexicalReport,
  ): Promise<void> {
    recorder.passed(CAP.parse, `document parsed (${doc.numPages} page(s))`);
    this.inspectStructure(recorder, text, lexical, { docLoaded: true });

    await this.inspectEncryption(recorder, doc, lexical);

    const metadata = await this.readMetadata(doc);
    this.inspectMetadata(recorder, metadata, lexical);
    this.inspectXmp(recorder, metadata, lexical);

    const walk = await this.walkPages(recorder, doc);
    const documentActions = await this.collectDocumentActions(doc);

    this.recordJavascript(recorder, walk, lexical, text, documentActions);
    this.inspectAutoActions(recorder, walk, lexical, documentActions);
    await this.inspectEmbeddedFiles(recorder, doc, walk, lexical);
    await this.inspectForms(recorder, doc, walk, lexical);

    this.recordPageStatus(recorder, walk);
    this.recordAnnotationStatus(recorder, walk);
  }

  private async inspectEncryption(
    recorder: InspectionRecorder,
    doc: PDFDocumentProxy,
    lexical: LexicalReport,
  ): Promise<void> {
    let permissions: Set<number> | null = null;
    try {
      permissions = await doc.getPermissions();
    } catch (error) {
      recorder.failed(CAP.encryption, `permission query failed: ${errorMessage(error)}`);
      return;
    }

    if (permissions !== null) {
      recorder.recordFinding({
        capability: CAP.encryption,
        ruleId: PDF_RULES.encryptionEmptyUserPassword,
        category: "integrity",
        severity: "medium",
        title: "PDF is encrypted but opens without a password",
        explanation:
          "The document is encrypted while its user password is empty, so any reader can open it. Encryption here only restricts permissions, and content checks ran on decrypted data.",
        evidence: [
          {
            locator: "trailer /Encrypt",
            excerpt: `permission flags: ${[...permissions].join(", ") || "none"}`,
            source: PDF_PARSER_SOURCE,
          },
        ],
        recommendedAction: "Re-export the PDF without encryption unless the permission restrictions are intentional.",
      });
      recorder.found(CAP.encryption, `encrypted; opened without a password (${permissions.size} permission flag(s))`);
      return;
    }

    if (lexical.encryptTokens > 0) {
      recorder.recordFinding({
        capability: CAP.encryption,
        ruleId: PDF_RULES.encryptionOrphanEncrypt,
        category: "integrity",
        severity: "low",
        title: "Unreferenced /Encrypt entry present",
        explanation:
          "Raw bytes contain an /Encrypt entry, but the parser did not treat the document as encrypted. The entry is outside the reachable document structure.",
        evidence: [{ locator: "/Encrypt token", source: LEXICAL_SOURCE }],
        recommendedAction: "Regenerate the PDF; an orphaned encryption entry suggests a damaged or tampered file.",
        reviewRequired: true,
        limitation: "the effect of the unreachable /Encrypt entry is unknown",
      });
      recorder.found(CAP.encryption, "raw /Encrypt token present; document not treated as encrypted by the parser");
      return;
    }

    recorder.passed(CAP.encryption, "document is not encrypted");
  }

  private async readMetadata(doc: PDFDocumentProxy): Promise<{
    info: Record<string, unknown> | null;
    xmp: string | null;
    error: string | null;
  }> {
    try {
      const metadata = await doc.getMetadata();
      const rawInfo = (metadata as { info?: unknown }).info;
      const info =
        rawInfo && typeof rawInfo === "object" && !Array.isArray(rawInfo)
          ? (rawInfo as Record<string, unknown>)
          : null;
      const xmpClass = (metadata as { metadata?: unknown }).metadata;
      let xmp: string | null = null;
      if (xmpClass && typeof (xmpClass as { getRaw?: unknown }).getRaw === "function") {
        const raw = (xmpClass as { getRaw(): unknown }).getRaw();
        if (typeof raw === "string" && raw.length > 0) xmp = raw;
      }
      return { info, xmp, error: null };
    } catch (error) {
      return { info: null, xmp: null, error: errorMessage(error) };
    }
  }

  private inspectMetadata(
    recorder: InspectionRecorder,
    metadata: { info: Record<string, unknown> | null; xmp: string | null; error: string | null },
    lexical: LexicalReport,
  ): void {
    if (metadata.error) {
      recorder.failed(CAP.metadata, `metadata retrieval failed: ${metadata.error}`);
      return;
    }

    const info = metadata.info ?? {};
    const author = strField(info, "Author");
    const creator = strField(info, "Creator");
    const producer = strField(info, "Producer");
    const created = strField(info, "CreationDate");
    const modified = strField(info, "ModDate");

    let findings = 0;
    if (author) {
      findings += 1;
      recorder.recordFinding({
        capability: CAP.metadata,
        ruleId: PDF_RULES.metadataAuthor,
        category: "personal_data",
        severity: "medium",
        title: "Author name in document properties",
        explanation: "The Info dictionary names a person as the document author. This travels with the file when it is sent.",
        evidence: [{ locator: "Info /Author", excerpt: author, source: PDF_PARSER_SOURCE }],
        recommendedAction: "Clear the Author field in the authoring application before export.",
      });
    }
    if (creator || producer) {
      findings += 1;
      recorder.recordFinding({
        capability: CAP.metadata,
        ruleId: PDF_RULES.metadataSoftware,
        category: "personal_data",
        severity: "low",
        title: "Authoring software recorded in document properties",
        explanation: "The Info dictionary records the software that produced the file, which fingerprints the authoring environment.",
        evidence: [
          { locator: "Info /Creator", excerpt: creator || "(empty)", source: PDF_PARSER_SOURCE },
          { locator: "Info /Producer", excerpt: producer || "(empty)", source: PDF_PARSER_SOURCE },
        ],
        recommendedAction: "Clear Creator/Producer fields when the delivery should not reveal its toolchain.",
      });
    }
    if (created || modified) {
      findings += 1;
      recorder.recordFinding({
        capability: CAP.metadata,
        ruleId: PDF_RULES.metadataDates,
        category: "metadata",
        severity: "low",
        title: "Creation and modification timestamps recorded",
        explanation: "The Info dictionary records when the document was created and last modified.",
        evidence: [
          { locator: "Info /CreationDate", excerpt: created || "(empty)", source: PDF_PARSER_SOURCE },
          { locator: "Info /ModDate", excerpt: modified || "(empty)", source: PDF_PARSER_SOURCE },
        ],
        recommendedAction: "Accept if timestamps are expected; otherwise strip them during export.",
      });
    }

    if (findings > 0) {
      recorder.found(CAP.metadata, `${findings} metadata finding(s)`);
      return;
    }

    if (lexical.infoReference && !lexical.infoReferenceResolvable) {
      recorder.skipped(
        CAP.metadata,
        `trailer /Info references object ${lexical.infoReference.objectNumber} ${lexical.infoReference.generation}, which is not present in the file; whether metadata was removed or lost could not be established`,
      );
      return;
    }

    if (Object.keys(info).length === 0 && lexical.infoTokens > 0) {
      recorder.skipped(
        CAP.metadata,
        "an Info dictionary is referenced by the trailer, but no fields could be read; the parser may have skipped or recovered a damaged object",
      );
      return;
    }

    recorder.passed(CAP.metadata, Object.keys(info).length === 0 ? "no Info dictionary" : "no personal metadata fields");
  }

  private inspectXmp(
    recorder: InspectionRecorder,
    metadata: { info: Record<string, unknown> | null; xmp: string | null; error: string | null },
    lexical: LexicalReport,
  ): void {
    if (metadata.error) {
      recorder.failed(CAP.xmp, `XMP retrieval failed: ${metadata.error}`);
      return;
    }

    if (!metadata.xmp) {
      if (lexical.xpacketIndex >= 0) {
        recorder.skipped(
          CAP.xmp,
          "XMP packet bytes are present in the file but the parser did not expose them; the packet may be compressed or malformed",
        );
        return;
      }
      recorder.passed(CAP.xmp, "no XMP metadata packet");
      return;
    }

    const xmp = metadata.xmp;
    const locator =
      lexical.xpacketIndex >= 0
        ? `bytes ${lexical.xpacketIndex}-${lexical.xpacketIndex + xmp.length}`
        : "XMP metadata stream";

    const creators: string[] = [];
    const creatorPattern = /<dc:creator>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g;
    for (let match = creatorPattern.exec(xmp); match; match = creatorPattern.exec(xmp)) {
      const value = (match[1] ?? "").trim();
      if (value) creators.push(value);
    }
    const tools = [extractXmpTag(xmp, "xmp:CreatorTool"), extractXmpTag(xmp, "pdf:Producer")]
      .filter((value): value is string => Boolean(value));
    const credit = extractXmpTag(xmp, "photoshop:Credit");
    const gps = extractXmpTag(xmp, "exif:GPSLatitude") ?? extractXmpTag(xmp, "exif:GPSLongitude");

    let findings = 0;
    if (creators.length > 0) {
      findings += 1;
      recorder.recordFinding({
        capability: CAP.xmp,
        ruleId: PDF_RULES.xmpCreator,
        category: "personal_data",
        severity: "medium",
        title: "Creator names in XMP metadata",
        explanation: "The XMP packet names one or more people as creators of the document.",
        evidence: [{ locator, excerpt: creators.join(" | "), source: PDF_PARSER_SOURCE }],
        recommendedAction: "Strip XMP creator fields before release.",
      });
    }
    if (tools.length > 0 || credit) {
      findings += 1;
      recorder.recordFinding({
        capability: CAP.xmp,
        ruleId: PDF_RULES.xmpSoftware,
        category: "personal_data",
        severity: "low",
        title: "Toolchain identifiers in XMP metadata",
        explanation: "The XMP packet records authoring software and/or a credit line.",
        evidence: [
          { locator, excerpt: [...tools, credit ?? ""].filter(Boolean).join(" | "), source: PDF_PARSER_SOURCE },
        ],
        recommendedAction: "Strip XMP tool and credit fields when the toolchain should not be revealed.",
      });
    }
    if (gps) {
      findings += 1;
      recorder.recordFinding({
        capability: CAP.xmp,
        ruleId: PDF_RULES.xmpGeolocation,
        category: "geolocation",
        severity: "medium",
        title: "Geolocation coordinates in XMP metadata",
        explanation: "The XMP packet carries EXIF GPS fields, which can identify where the document was produced or photographed.",
        evidence: [{ locator, excerpt: gps, source: PDF_PARSER_SOURCE }],
        recommendedAction: "Remove GPS fields from the source image or strip XMP before release.",
      });
    }

    if (findings > 0) {
      recorder.found(CAP.xmp, `${findings} XMP finding(s)`);
    } else {
      recorder.passed(CAP.xmp, "XMP packet present; no personal fields matched");
    }
  }

  /* ---------------------------------------------------------------- */
  /* Page walk: annotations + page actions                             */
  /* ---------------------------------------------------------------- */

  private async walkPages(recorder: InspectionRecorder, doc: PDFDocumentProxy): Promise<PageWalk> {
    const pageCount = doc.numPages;
    const capped = pageCount > PDF_PAGE_WALK_CAP;
    const toWalk = Math.min(pageCount, PDF_PAGE_WALK_CAP);
    const walk: PageWalk = {
      pageCount,
      walked: 0,
      capped,
      error: null,
      annotationCount: 0,
      widgetCount: 0,
      fileAttachmentAnnotations: 0,
      widgetJsActions: 0,
      pageActions: [],
      incomplete: false,
    };

    for (let pageIndex = 1; pageIndex <= toWalk; pageIndex += 1) {
      try {
        const page = await doc.getPage(pageIndex);
        const annotations = await page.getAnnotations({ intent: "any" });
        for (const annotation of annotations as ParsedAnnotation[]) {
          this.recordAnnotation(recorder, walk, pageIndex, annotation);
        }
        const pageActions = normalizeJsMap(await page.getJSActions());
        if (pageActions) {
          for (const [event, codes] of pageActions) {
            walk.pageActions.push({ page: pageIndex, event, codes });
          }
        }
        walk.walked = pageIndex;
      } catch (error) {
        walk.error = `page ${pageIndex}: ${errorMessage(error)}`;
        break;
      }
    }

    walk.incomplete = walk.error !== null || walk.capped || pageCount === 0;
    return walk;
  }

  private recordAnnotation(
    recorder: InspectionRecorder,
    walk: PageWalk,
    pageIndex: number,
    annotation: ParsedAnnotation,
  ): void {
    walk.annotationCount += 1;

    const subtype =
      typeof annotation.subtype === "string" && annotation.subtype.length > 0
        ? annotation.subtype
        : "Unknown";
    const id = annotation.id === undefined || annotation.id === null ? null : String(annotation.id);
    const locator = `page ${pageIndex} annotation /${subtype}${id ? ` (${id})` : ""}`;
    const contentsRaw = annotation.contentsObj?.str ?? annotation.contents;
    const contents = typeof contentsRaw === "string" ? contentsRaw.trim() : "";
    const authorRaw = annotation.titleObj?.str ?? annotation.title;
    const author = typeof authorRaw === "string" ? authorRaw.trim() : "";
    const flags = typeof annotation.annotationFlags === "number" ? annotation.annotationFlags : 0;
    const hidden = (flags & 2) !== 0;

    if (contents) {
      recorder.recordFinding({
        capability: CAP.annotations,
        ruleId: PDF_RULES.annotationsComment,
        category: "comments",
        severity: "medium",
        title: `Annotation comment on page ${pageIndex}`,
        explanation: author
          ? `A /${subtype} annotation by "${author}" carries comment text that renders with the document.`
          : `A /${subtype} annotation carries comment text that renders with the document.`,
        evidence: [
          { locator, excerpt: contents, source: PDF_PARSER_SOURCE },
          ...(author ? [{ locator: `${locator} /T (author)`, excerpt: author, source: PDF_PARSER_SOURCE }] : []),
        ],
        recommendedAction: "Remove or flatten reviewer comments before releasing the file.",
      });
    }

    if (hidden) {
      recorder.recordFinding({
        capability: CAP.annotations,
        ruleId: PDF_RULES.annotationsHidden,
        severity: "medium",
        category: "hidden_content",
        title: `Hidden annotation on page ${pageIndex}`,
        explanation: `A /${subtype} annotation sets the Hidden flag (${flags}), so ordinary viewers do not display it although its data is present in the file.`,
        evidence: [{ locator, excerpt: `AnnotationFlags ${flags}`, source: PDF_PARSER_SOURCE }],
        recommendedAction: "Remove hidden annotations or explain why they are part of the delivery.",
        reviewRequired: true,
      });
    }

    if (MEDIA_ANNOTATION_SUBTYPES.has(subtype.toUpperCase())) {
      recorder.recordFinding({
        capability: CAP.annotations,
        ruleId: PDF_RULES.annotationsMedia,
        category: "hidden_content",
        severity: "medium",
        title: `Embedded media annotation on page ${pageIndex}`,
        explanation: `A /${subtype} annotation can carry embedded media content that is not visible on the page.`,
        evidence: [{ locator, source: PDF_PARSER_SOURCE }],
        recommendedAction: "Remove embedded media annotations unless they are part of the intended delivery.",
        reviewRequired: true,
      });
    }

    if (subtype === "Widget") {
      walk.widgetCount += 1;
    }

    if (subtype === "FileAttachment") {
      walk.fileAttachmentAnnotations += 1;
      const file = annotation.file ?? {};
      const name =
        typeof file.filename === "string"
          ? file.filename
          : typeof file.rawFilename === "string"
            ? file.rawFilename
            : "(unnamed)";
      recorder.recordFinding({
        capability: CAP.embeddedFiles,
        ruleId: PDF_RULES.embeddedAnnotation,
        category: "hidden_content",
        severity: "medium",
        title: `Embedded file annotation on page ${pageIndex}`,
        explanation: "A FileAttachment annotation embeds another file inside the PDF. The embedded content was not opened or executed.",
        evidence: [
          { locator, excerpt: name, source: PDF_PARSER_SOURCE },
          ...(typeof file.description === "string" && file.description
            ? [{ locator: `${locator} /Desc`, excerpt: file.description, source: PDF_PARSER_SOURCE }]
            : []),
        ],
        recommendedAction: "Remove embedded attachments or send the files separately.",
      });
    }

    const actions = normalizeJsMap(annotation.actions);
    if (actions) {
      if (subtype === "Widget") walk.widgetJsActions += actions.size;
      for (const [event, codes] of actions) {
        recorder.recordFinding({
          capability: CAP.javascript,
          ruleId: PDF_RULES.javascriptAnnotation,
          category: "hidden_content",
          severity: "high",
          title: `JavaScript on a /${subtype} annotation (page ${pageIndex})`,
          explanation: `The annotation defines a "${event}" action that runs embedded JavaScript when a reader interacts with it. The script was read as text and never executed.`,
          evidence: [{ locator: `${locator} /AA (${event})`, excerpt: codes[0], source: PDF_PARSER_SOURCE }],
          recommendedAction: "Remove annotation scripts before release; never open this file in a reader with scripting enabled.",
          reviewRequired: true,
        });
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* JavaScript                                                        */
  /* ---------------------------------------------------------------- */

  private async collectDocumentActions(doc: PDFDocumentProxy): Promise<DocumentActions> {
    let actions = new Map<string, string[]>();
    let error: string | null = null;
    try {
      actions = normalizeJsMap(await doc.getJSActions()) ?? new Map();
    } catch (caught) {
      error = errorMessage(caught);
    }

    let openAction: Map<unknown, unknown> | null = null;
    let openActionError: string | null = null;
    try {
      openAction = (await doc.getOpenAction()) as Map<unknown, unknown> | null;
    } catch (caught) {
      openActionError = errorMessage(caught);
    }

    return { actions, error, openAction, openActionError };
  }

  /**
   * Record every JavaScript location, then settle the javascript capability.
   * Automatic execution of the same script is reported separately by the
   * automatic-actions check: the two answer different risk questions.
   */
  private recordJavascript(
    recorder: InspectionRecorder,
    walk: PageWalk,
    lexical: LexicalReport,
    text: string,
    document: DocumentActions,
  ): void {
    for (const action of walk.pageActions) {
      recorder.recordFinding({
        capability: CAP.javascript,
        ruleId: PDF_RULES.javascriptPageAction,
        category: "hidden_content",
        severity: "high",
        title: `JavaScript page action on page ${action.page}`,
        explanation: `Page ${action.page} defines a "${action.event}" action that runs embedded JavaScript automatically. The script was read as text and never executed.`,
        evidence: [
          {
            locator: `page ${action.page} /AA (${action.event})`,
            excerpt: action.codes[0],
            source: PDF_PARSER_SOURCE,
          },
        ],
        recommendedAction: "Remove page actions before release; never open this file in a reader with scripting enabled.",
        reviewRequired: true,
      });
    }

    const openActionJs = document.actions.get("OpenAction") ?? null;

    for (const [event, codes] of document.actions) {
      if (event === "OpenAction") continue;
      const isAutoEvent = DOCUMENT_ACTION_EVENTS.has(event);
      recorder.recordFinding({
        capability: CAP.javascript,
        ruleId: PDF_RULES.javascriptDocument,
        category: "hidden_content",
        severity: "high",
        title: isAutoEvent
          ? `Document JavaScript additional action ("${event}")`
          : `Document JavaScript entry ("${event}")`,
        explanation: isAutoEvent
          ? `The document defines a "${event}" additional action that runs embedded JavaScript automatically. The script was read as text and never executed.`
          : `A named document script ("${event}") is stored in the JavaScript name tree and can be invoked by other actions. The script was read as text and never executed.`,
        evidence: [
          {
            locator: isAutoEvent ? `catalog /AA (${event})` : `catalog /Names/JavaScript (${event})`,
            excerpt: codes[0],
            source: PDF_PARSER_SOURCE,
          },
        ],
        recommendedAction: "Remove document scripts before release; never open this file in a reader with scripting enabled.",
        reviewRequired: true,
      });
    }

    if (openActionJs) {
      recorder.recordFinding({
        capability: CAP.javascript,
        ruleId: PDF_RULES.javascriptOpenAction,
        category: "hidden_content",
        severity: "high",
        title: "JavaScript executes when the document opens",
        explanation: "The document OpenAction runs embedded JavaScript as soon as a reader opens the file. The script was read as text and never executed.",
        evidence: [{ locator: "catalog /OpenAction", excerpt: openActionJs[0], source: PDF_PARSER_SOURCE }],
        recommendedAction: "Remove the OpenAction script before release; never open this file in a reader with scripting enabled.",
        reviewRequired: true,
      });
    }

    if (document.error) {
      recorder.failed(CAP.javascript, `document action collection failed: ${document.error}`);
      return;
    }
    if (walk.incomplete) {
      recorder.skipped(
        CAP.javascript,
        `page-level actions were collected for ${walk.walked} of ${walk.pageCount} pages only${walk.error ? ` (${walk.error})` : " (page cap)"}`,
      );
      return;
    }

    // pdf.js does not surface /AA actions on non-widget annotations. Compare the
    // deterministic raw-byte action count with what the parser attributed; any
    // surplus is a script we found but could not place, never a silent pass.
    const surfacedActions =
      document.actions.size + walk.pageActions.length + walk.widgetJsActions;
    const offsets = lexical.javascriptActionOffsets;
    const unexposed = offsets.length - surfacedActions;
    if (unexposed > 0) {
      const firstUncovered = offsets[surfacedActions] ?? offsets[offsets.length - 1] ?? 0;
      const window = text.slice(firstUncovered, firstUncovered + 240);
      const jsLiteral = /\/JS\s*(\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>)/.exec(window)?.[0] ?? window;
      recorder.recordFinding({
        capability: CAP.javascript,
        ruleId: PDF_RULES.javascriptUnexposedAction,
        category: "hidden_content",
        severity: "high",
        title: "JavaScript action not exposed by the parser",
        explanation:
          `Raw bytes contain ${offsets.length} JavaScript action dictionary(ies), but the parser exposed ${surfacedActions}. ` +
          `Actions on non-widget annotations (and actions outside the reachable object graph) are not surfaced by pdf.js, ` +
          `so ${unexposed} script(s) could not be attributed to a page, annotation or form field. The script text below was read from raw bytes and never executed.`,
        evidence: [
          { locator: `byte offset ${firstUncovered}`, excerpt: jsLiteral, source: LEXICAL_SOURCE },
        ],
        recommendedAction:
          "Inspect this file with a PDF structure tool and remove JavaScript actions that are not part of the delivery.",
        reviewRequired: true,
        limitation:
          "annotation-level JavaScript actions are not exposed by the deterministic parser; surplus scripts were read as raw bytes only",
      });
      recorder.skipped(
        CAP.javascript,
        `${unexposed} JavaScript action(s) found in raw bytes could not be attributed to a page, annotation or form field`,
      );
      return;
    }

    const count = recorder.findingsFor(CAP.javascript);
    if (count > 0) {
      recorder.found(CAP.javascript, `${count} embedded script location(s)`);
      return;
    }
    recorder.passed(CAP.javascript, "no JavaScript actions in the document, pages, forms or annotations");
  }

  /* ---------------------------------------------------------------- */
  /* Automatic actions                                                 */
  /* ---------------------------------------------------------------- */

  private inspectAutoActions(
    recorder: InspectionRecorder,
    walk: PageWalk,
    lexical: LexicalReport,
    document: DocumentActions,
  ): void {
    const openActionJs = document.actions.get("OpenAction") ?? null;
    const hasDestination = document.openAction?.has("dest") ?? false;
    const namedAction = document.openAction?.has("action")
      ? String(document.openAction.get("action"))
      : null;

    // Catalog-level additional actions (close/save/print) that run JavaScript.
    for (const [event, codes] of document.actions) {
      if (event === "OpenAction" || !DOCUMENT_ACTION_EVENTS.has(event)) continue;
      recorder.recordFinding({
        capability: CAP.autoActions,
        ruleId: PDF_RULES.autoActionCatalog,
        category: "hidden_content",
        severity: "high",
        title: `Document JavaScript runs automatically on "${event}"`,
        explanation: `The document catalog defines a "${event}" additional action that runs embedded JavaScript without a user action.`,
        evidence: [{ locator: `catalog /AA (${event})`, excerpt: codes[0], source: PDF_PARSER_SOURCE }],
        recommendedAction: "Remove catalog additional actions before release.",
        reviewRequired: true,
      });
    }

    if (openActionJs) {
      recorder.recordFinding({
        capability: CAP.autoActions,
        ruleId: PDF_RULES.autoActionOpenJavascript,
        category: "hidden_content",
        severity: "high",
        title: "Document runs JavaScript automatically on open",
        explanation: "Opening this document triggers embedded JavaScript through /OpenAction.",
        evidence: [{ locator: "catalog /OpenAction", excerpt: openActionJs[0], source: PDF_PARSER_SOURCE }],
        recommendedAction: "Strip the OpenAction entry before release.",
        reviewRequired: true,
      });
    } else if (namedAction) {
      recorder.recordFinding({
        capability: CAP.autoActions,
        ruleId: PDF_RULES.autoActionOpenNamed,
        category: "hidden_content",
        severity: "low",
        title: `Document runs a named action on open ("${namedAction}")`,
        explanation: "The OpenAction invokes a viewer named action when the document opens, which can surprise the recipient.",
        evidence: [{ locator: "catalog /OpenAction /S /Named", excerpt: namedAction, source: PDF_PARSER_SOURCE }],
        recommendedAction: "Remove the OpenAction unless the behavior is intended.",
      });
    } else if (!document.openActionError && !document.openAction && lexical.openActionTokens > 0) {
      recorder.recordFinding({
        capability: CAP.autoActions,
        ruleId: PDF_RULES.autoActionOpenUnresolved,
        category: "hidden_content",
        severity: "high",
        title: "OpenAction present but not resolvable by the parser",
        explanation:
          "Raw bytes contain an /OpenAction entry, but the parser exposed neither a destination nor a JavaScript action. This is typical for Launch or URI open actions, which can run external programs or open links; the action kind could not be determined.",
        evidence: [{ locator: "/OpenAction", source: LEXICAL_SOURCE }],
        recommendedAction: "Open this file only in an isolated environment and inspect or strip the OpenAction entry.",
        reviewRequired: true,
        limitation: "the OpenAction kind (Launch/URI/GoToR) is not exposed by the deterministic parser",
      });
    } else if (hasDestination) {
      recorder.limitation("the document opens at a destination (no automatic action)");
    }

    // pdf.js surfaces only JavaScript-valued additional actions. When raw bytes
    // carry more /AA references than were surfaced, non-JavaScript additional
    // actions remain uninspected — record the gap, never claim an action exists.
    const surfacedActions =
      [...document.actions.keys()].filter((event) => DOCUMENT_ACTION_EVENTS.has(event)).length +
      walk.pageActions.length;
    if (lexical.aaTokens > surfacedActions) {
      recorder.limitation(
        `${lexical.aaTokens} /AA additional-action reference(s) are present in raw bytes and only ${surfacedActions} JavaScript additional action(s) were surfaced; additional actions carrying non-JavaScript actions are not exposed by the parser`,
      );
    }

    for (const action of walk.pageActions) {
      recorder.recordFinding({
        capability: CAP.autoActions,
        ruleId: PDF_RULES.autoActionPage,
        category: "hidden_content",
        severity: "medium",
        title: `Page action runs automatically on page ${action.page}`,
        explanation: `Page ${action.page} defines a "${action.event}" action that runs when the page is opened or closed.`,
        evidence: [
          {
            locator: `page ${action.page} /AA (${action.event})`,
            excerpt: action.codes[0],
            source: PDF_PARSER_SOURCE,
          },
        ],
        recommendedAction: "Remove page actions before release.",
        reviewRequired: true,
      });
    }

    if (document.error) {
      recorder.failed(CAP.autoActions, `document action collection failed: ${document.error}`);
      return;
    }
    if (walk.incomplete) {
      recorder.skipped(
        CAP.autoActions,
        `automatic page actions were collected for ${walk.walked} of ${walk.pageCount} pages only${walk.error ? ` (${walk.error})` : " (page cap)"}`,
      );
      return;
    }
    if (document.openActionError) {
      recorder.failed(CAP.autoActions, `OpenAction query failed: ${document.openActionError}`);
      return;
    }
    const count = recorder.findingsFor(CAP.autoActions);
    if (count > 0) {
      recorder.found(CAP.autoActions, `${count} automatic-action finding(s)`);
      return;
    }
    recorder.passed(CAP.autoActions, "no automatic actions");
  }

  /* ---------------------------------------------------------------- */
  /* Embedded files                                                    */
  /* ---------------------------------------------------------------- */

  private async inspectEmbeddedFiles(
    recorder: InspectionRecorder,
    doc: PDFDocumentProxy,
    walk: PageWalk,
    lexical: LexicalReport,
  ): Promise<void> {
    let attachments: Map<string, unknown> | null = null;
    let error: string | null = null;
    try {
      attachments = (await doc.getAttachments()) as Map<string, unknown> | null;
    } catch (caught) {
      error = errorMessage(caught);
    }

    if (error) {
      recorder.failed(CAP.embeddedFiles, `attachment listing failed: ${error}`);
      return;
    }

    for (const [name, raw] of attachments ?? new Map<string, unknown>()) {
      const spec = (raw ?? {}) as { filename?: unknown; rawFilename?: unknown; description?: unknown };
      const display = [spec.filename, spec.rawFilename, spec.description]
        .filter((value): value is string => typeof value === "string" && value.length > 0)
        .join(" | ");
      recorder.recordFinding({
        capability: CAP.embeddedFiles,
        ruleId: PDF_RULES.embeddedNamed,
        category: "hidden_content",
        severity: "medium",
        title: "Embedded file attachment",
        explanation: `The document embeds a file named "${name}" in its attachment name tree. The embedded content was not opened or executed.`,
        evidence: [
          { locator: "catalog /Names/EmbeddedFiles", excerpt: name, source: PDF_PARSER_SOURCE },
          ...(display ? [{ locator: "embedded file spec", excerpt: display, source: PDF_PARSER_SOURCE }] : []),
        ],
        recommendedAction: "Remove embedded attachments or deliver the files separately.",
      });
    }

    const parsedCount = (attachments?.size ?? 0) + walk.fileAttachmentAnnotations;
    if (lexical.embeddedFileTokens > parsedCount) {
      recorder.recordFinding({
        capability: CAP.embeddedFiles,
        ruleId: PDF_RULES.embeddedUnaccounted,
        category: "hidden_content",
        severity: "medium",
        title: "Embedded file markers not accounted for by the parser",
        explanation: `Raw bytes contain ${lexical.embeddedFileTokens} /EmbeddedFile marker(s), but the parser exposed ${parsedCount}. The difference may be associated files (/AF) or content the name tree does not reach.`,
        evidence: [{ locator: "/EmbeddedFile streams", source: LEXICAL_SOURCE }],
        recommendedAction: "Inspect this file with a PDF structure tool before release.",
        reviewRequired: true,
        limitation:
          "embedded streams outside the attachment name tree and FileAttachment annotations were not enumerated",
      });
    }

    if (walk.incomplete) {
      recorder.skipped(
        CAP.embeddedFiles,
        `annotations were collected for ${walk.walked} of ${walk.pageCount} pages only${walk.error ? ` (${walk.error})` : " (page cap)"}`,
      );
      return;
    }
    if (recorder.findingsFor(CAP.embeddedFiles) > 0) {
      recorder.found(CAP.embeddedFiles, `${recorder.findingsFor(CAP.embeddedFiles)} embedded-file finding(s)`);
      return;
    }
    recorder.passed(CAP.embeddedFiles, "no embedded files");
  }

  /* ---------------------------------------------------------------- */
  /* Forms                                                             */
  /* ---------------------------------------------------------------- */

  private async inspectForms(
    recorder: InspectionRecorder,
    doc: PDFDocumentProxy,
    walk: PageWalk,
    lexical: LexicalReport,
  ): Promise<void> {
    if (lexical.xfaTokens > 0) {
      recorder.recordFinding({
        capability: CAP.forms,
        ruleId: PDF_RULES.formsXfa,
        category: "hidden_content",
        severity: "medium",
        title: "XFA form data present",
        explanation:
          "The document embeds an XFA form. XFA is XML-based and can carry scripts and hidden fields that the deterministic engine does not resolve.",
        evidence: [{ locator: "AcroForm /XFA", source: LEXICAL_SOURCE }],
        recommendedAction: "Flatten or remove the XFA form before release; inspect the XFA XML with a form-aware tool.",
        reviewRequired: true,
        limitation: "XFA content (including XFA scripts) is not parsed by the deterministic engine and remains unverified",
      });
      recorder.unsupported(
        CAP.forms,
        "XFA forms are not resolved by the deterministic engine; form fields and XFA scripts remain unverified",
      );
      return;
    }

    let fields: unknown = null;
    let fieldsError: string | null = null;
    try {
      fields = await doc.getFieldObjects();
    } catch (error) {
      fieldsError = errorMessage(error);
    }

    let calculationOrder: unknown = null;
    try {
      calculationOrder = await doc.getCalculationOrderIds();
    } catch {
      calculationOrder = null;
    }

    if (fieldsError) {
      recorder.failed(CAP.forms, `form field query failed: ${fieldsError}`);
      return;
    }

    const fieldCount = countUnknown(fields);
    const calcCount = countUnknown(calculationOrder);
    const acroFormPresent = lexical.acroFormTokens > 0;
    if (fieldCount > 0 || walk.widgetCount > 0) {
      const parts = [`${fieldCount} field object(s)`, `${walk.widgetCount} widget annotation(s)`];
      if (calcCount > 0) parts.push(`${calcCount} calculated field(s)`);
      recorder.recordFinding({
        capability: CAP.forms,
        ruleId: PDF_RULES.formsAcroForm,
        category: "hidden_content",
        severity: "medium",
        title: "Interactive form fields present",
        explanation: `The document contains an interactive form (${parts.join(", ")}). Field values and formulas may carry data the recipient can see or change.`,
        evidence: [
          { locator: "AcroForm /Fields", excerpt: parts.join(", "), source: PDF_PARSER_SOURCE },
          ...(calcCount > 0 ? [{ locator: "AcroForm /CO", excerpt: `${calcCount} field(s) in calculation order`, source: PDF_PARSER_SOURCE }] : []),
        ],
        recommendedAction: "Flatten the form or confirm that interactive fields are acceptable for this delivery.",
      });
      recorder.found(CAP.forms, parts.join(", "));
      return;
    }

    if (walk.incomplete) {
      recorder.skipped(
        CAP.forms,
        `widget annotations were collected for ${walk.walked} of ${walk.pageCount} pages only${walk.error ? ` (${walk.error})` : " (page cap)"}`,
      );
      return;
    }

    recorder.passed(
      CAP.forms,
      acroFormPresent ? "AcroForm dictionary present but no field objects were exposed" : "no interactive form fields",
    );
  }

  /* ---------------------------------------------------------------- */
  /* Page / annotation status                                          */
  /* ---------------------------------------------------------------- */

  private recordPageStatus(recorder: InspectionRecorder, walk: PageWalk): void {
    if (walk.pageCount === 0) {
      recorder.failed(CAP.pages, "document reports zero pages");
      return;
    }
    if (walk.error) {
      recorder.skipped(CAP.pages, `page walk stopped after ${walk.walked} of ${walk.pageCount} pages: ${walk.error}`);
      return;
    }
    if (walk.capped) {
      recorder.skipped(
        CAP.pages,
        `inspected ${walk.walked} of ${walk.pageCount} pages (cap ${PDF_PAGE_WALK_CAP}); remaining pages are unverified`,
      );
      return;
    }
    recorder.passed(CAP.pages, `${walk.walked} page(s) inspected`);
  }

  private recordAnnotationStatus(recorder: InspectionRecorder, walk: PageWalk): void {
    if (walk.pageCount === 0) {
      recorder.unsupported(CAP.annotations, "document has no pages");
      return;
    }
    if (walk.incomplete) {
      recorder.skipped(
        CAP.annotations,
        `annotations were collected for ${walk.walked} of ${walk.pageCount} pages only${walk.error ? ` (${walk.error})` : " (page cap)"}`,
      );
      return;
    }
    if (recorder.findingsFor(CAP.annotations) > 0) {
      recorder.found(CAP.annotations, `${recorder.findingsFor(CAP.annotations)} annotation finding(s)`);
      return;
    }
    recorder.passed(
      CAP.annotations,
      `${walk.annotationCount} annotation(s) inspected; none carried comments, hidden flags or embedded media`,
    );
  }
}

export const pdfInspector: Inspector = new PdfInspector();
