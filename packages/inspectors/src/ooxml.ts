/**
 * Deterministic Office Open XML inspectors (DOCX / XLSX / PPTX).
 *
 * Ground rules:
 * - The package is read through `@cast/archive`, which enforces ZIP safety
 *   (bounds, entry caps, compression-ratio caps, encrypted-entry refusal) before
 *   any byte reaches this module. Encrypted or malformed containers fail closed.
 * - XML parts are parsed by the bounded reader in `xml.ts`. It refuses DOCTYPEs,
 *   resolves only predefined/numeric entities, and reports syntax errors instead
 *   of silently recovering. A malformed part can never be reported as clean.
 * - Nothing is executed or fetched: no macros run, no embedded objects are
 *   opened, no external relationship target is contacted. Only names, structural
 *   facts and text values are read.
 * - Every declared capability gets a PASSED/FINDINGS/UNSUPPORTED/SKIPPED/FAILED
 *   result through the shared recorder. If a package cannot be verified as the
 *   claimed format, all content checks are UNSUPPORTED - never PASSED.
 *
 * Coverage boundaries that are recorded rather than hidden:
 * - Parts larger than the per-part / total XML budget are not parsed; the
 *   dependent checks are SKIPPED with a limitation.
 * - Duplicate entry names make it impossible to say which copy is authoritative;
 *   content checks are SKIPPED (the structure check still reports the duplicate).
 * - OOXML rendering semantics (fields, altChunk rendering, chart data caches) are
 *   not evaluated. The checks report stored constructs, not what an editor would
 *   draw.
 */
import {
  ArchiveError,
  openZipFromBuffer,
  type ZipArchive,
  type ZipEntry,
} from "@cast/archive";
import { type CapabilityDeclaration, type FindingCategory, type Severity } from "@cast/shared";
import {
  type FileInspection,
  type Inspector,
  type InspectableFile,
  InspectionRecorder,
} from "./framework.js";
import {
  attributeOf,
  decodeXmlBytes,
  findFirst,
  findText,
  joinTextOf,
  parseXml,
  textContent,
  walk,
  xmlBoolean,
  type XmlElement,
} from "./xml.js";

/** Evidence source for values read from the OPC package and its XML parts. */
export const OOXML_SOURCE = "ooxml-package-reader";

/** Per-part XML size ceiling. Larger parts are not parsed. */
export const OOXML_XML_PART_MAX_BYTES = 8 * 1024 * 1024;
/** Sum of XML bytes parsed for one file. */
export const OOXML_XML_TOTAL_MAX_BYTES = 64 * 1024 * 1024;
/** Maximum number of XML parts parsed for the well-formedness check. */
export const OOXML_XML_PART_CAP = 256;

const COMMENT_FINDING_CAP = 100;
const PART_FINDING_CAP = 50;
const XML_FINDING_CAP = 8;
const STRUCTURE_FINDING_CAP = 40;
const RELATIONSHIP_FINDING_CAP = 100;

export type OoxmlFormatId = "docx" | "xlsx" | "pptx";

interface FormatDescriptor {
  id: OoxmlFormatId;
  /** Display name used in the inspector title. */
  display: string;
  extensions: readonly string[];
  mainPart: string;
  mainContentType: RegExp;
  contentCapabilities: readonly string[];
}

const CAP = {
  parse: (id: OoxmlFormatId) => `${id}.parse`,
  structure: (id: OoxmlFormatId) => `${id}.structure`,
  metadata: (id: OoxmlFormatId) => `${id}.metadata`,
  comments: (id: OoxmlFormatId) => `${id}.comments`,
  revisions: (id: OoxmlFormatId) => `${id}.revisions`,
  hiddenContent: (id: OoxmlFormatId) => `${id}.hidden_content`,
  notes: (id: OoxmlFormatId) => `${id}.notes`,
  externalLinks: (id: OoxmlFormatId) => `${id}.external_links`,
  embeddedObjects: (id: OoxmlFormatId) => `${id}.embedded_objects`,
  macros: (id: OoxmlFormatId) => `${id}.macros`,
  xml: (id: OoxmlFormatId) => `${id}.xml`,
} as const;

function capabilitiesFor(format: FormatDescriptor): readonly CapabilityDeclaration[] {
  const id = format.id;
  const declared: CapabilityDeclaration[] = [
    {
      id: CAP.parse(id),
      label: `${format.display} package parses (OPC container and main part)`,
      securityRelevant: true,
    },
    {
      id: CAP.structure(id),
      label: "Package structure and internal relationships",
      securityRelevant: true,
    },
    {
      id: CAP.metadata(id),
      label: "Document properties (author, company, software, timestamps)",
      securityRelevant: true,
    },
    { id: CAP.comments(id), label: "Comments and review notes", securityRelevant: true },
  ];
  if (id === "docx") {
    declared.push({ id: CAP.revisions(id), label: "Tracked changes", securityRelevant: true });
  }
  declared.push({
    id: CAP.hiddenContent(id),
    label: id === "docx" ? "Hidden text" : id === "xlsx" ? "Hidden sheets, rows and columns" : "Hidden slides",
    securityRelevant: true,
  });
  if (id === "pptx") {
    declared.push({ id: CAP.notes(id), label: "Speaker notes", securityRelevant: true });
  }
  declared.push(
    { id: CAP.externalLinks(id), label: "External relationships", securityRelevant: true },
    { id: CAP.embeddedObjects(id), label: "Embedded objects and packages", securityRelevant: true },
    { id: CAP.macros(id), label: "VBA macros and ActiveX controls", securityRelevant: true },
    { id: CAP.xml(id), label: "XML well-formedness of inspected parts", securityRelevant: true },
  );
  return declared;
}

export interface OoxmlRules {
  parseNotZip: string;
  parseNotPackage: string;
  parseEncrypted: string;
  parseInvalidContentTypes: string;
  parseMissingContentType: string;
  parseWrongContentType: string;
  parseMissingMainPart: string;
  parseAmbiguousMainPart: string;
  structureMissingPart: string;
  structureDuplicateEntry: string;
  structureMalformedRelationships: string;
  structureRelationshipEscape: string;
  structureMissingTarget: string;
  structureOfficeDocumentTarget: string;
  metadataAuthor: string;
  metadataLastModifiedBy: string;
  metadataCompany: string;
  metadataManager: string;
  metadataApplication: string;
  metadataTimestamps: string;
  commentsComment: string;
  revisionsTrackedChanges: string;
  hiddenText: string;
  hiddenSheet: string;
  hiddenRows: string;
  hiddenColumns: string;
  hiddenSlide: string;
  notesSpeakerNotes: string;
  externalRelationship: string;
  embeddedObject: string;
  embeddedAltChunk: string;
  macroVbaProject: string;
  macroVbaData: string;
  macroActiveX: string;
  xmlMalformed: string;
  xmlUnreadable: string;
}

function makeRules(prefix: OoxmlFormatId): OoxmlRules {
  const rule = (suffix: string): string => `${prefix}.${suffix}`;
  return {
    parseNotZip: rule("parse.not_zip"),
    parseNotPackage: rule("parse.unreadable_container"),
    parseEncrypted: rule("parse.encrypted"),
    parseInvalidContentTypes: rule("parse.invalid_content_types"),
    parseMissingContentType: rule("parse.missing_content_type"),
    parseWrongContentType: rule("parse.wrong_content_type"),
    parseMissingMainPart: rule("parse.missing_main_part"),
    parseAmbiguousMainPart: rule("parse.ambiguous_main_part"),
    structureMissingPart: rule("structure.missing_part"),
    structureDuplicateEntry: rule("structure.duplicate_entry"),
    structureMalformedRelationships: rule("structure.malformed_relationships"),
    structureRelationshipEscape: rule("structure.relationship_escape"),
    structureMissingTarget: rule("structure.missing_relationship_target"),
    structureOfficeDocumentTarget: rule("structure.office_document_target"),
    metadataAuthor: rule("metadata.author"),
    metadataLastModifiedBy: rule("metadata.last_modified_by"),
    metadataCompany: rule("metadata.company"),
    metadataManager: rule("metadata.manager"),
    metadataApplication: rule("metadata.application"),
    metadataTimestamps: rule("metadata.timestamps"),
    commentsComment: rule("comments.comment"),
    revisionsTrackedChanges: rule("revisions.tracked_change"),
    hiddenText: rule("hidden_content.hidden_text"),
    hiddenSheet: rule("hidden_content.hidden_sheet"),
    hiddenRows: rule("hidden_content.hidden_rows"),
    hiddenColumns: rule("hidden_content.hidden_columns"),
    hiddenSlide: rule("hidden_content.hidden_slide"),
    notesSpeakerNotes: rule("notes.speaker_notes"),
    externalRelationship: rule("external_links.relationship"),
    embeddedObject: rule("embedded_objects.object"),
    embeddedAltChunk: rule("embedded_objects.alt_chunk"),
    macroVbaProject: rule("macros.vba_project"),
    macroVbaData: rule("macros.vba_data"),
    macroActiveX: rule("macros.active_x"),
    xmlMalformed: rule("xml.malformed"),
    xmlUnreadable: rule("xml.unreadable"),
  };
}

export const DOCX_RULES = makeRules("docx");
export const XLSX_RULES = makeRules("xlsx");
export const PPTX_RULES = makeRules("pptx");

const FORMATS: Record<OoxmlFormatId, FormatDescriptor> = {
  docx: {
    id: "docx",
    display: "Word document",
    extensions: ["docx", "docm", "dotx", "dotm"],
    mainPart: "word/document.xml",
    mainContentType:
      /^application\/vnd\.(openxmlformats-officedocument\.wordprocessingml\.(document|template)|ms-word\.(document|template)\.macroEnabled(?:Template)?)\.main\+xml$/i,
    contentCapabilities: [
      CAP.metadata("docx"),
      CAP.comments("docx"),
      CAP.revisions("docx"),
      CAP.hiddenContent("docx"),
      CAP.externalLinks("docx"),
      CAP.embeddedObjects("docx"),
      CAP.macros("docx"),
    ],
  },
  xlsx: {
    id: "xlsx",
    display: "Excel workbook",
    extensions: ["xlsx", "xlsm", "xltx", "xltm"],
    mainPart: "xl/workbook.xml",
    mainContentType:
      /^application\/vnd\.(openxmlformats-officedocument\.spreadsheetml\.(sheet|template)|ms-excel\.(sheet|template)\.macroEnabled(?:Template)?)\.main\+xml$/i,
    contentCapabilities: [
      CAP.metadata("xlsx"),
      CAP.comments("xlsx"),
      CAP.hiddenContent("xlsx"),
      CAP.externalLinks("xlsx"),
      CAP.embeddedObjects("xlsx"),
      CAP.macros("xlsx"),
    ],
  },
  pptx: {
    id: "pptx",
    display: "PowerPoint presentation",
    extensions: ["pptx", "pptm", "potx", "potm"],
    mainPart: "ppt/presentation.xml",
    mainContentType:
      /^application\/vnd\.(openxmlformats-officedocument\.presentationml\.(presentation|template)|ms-powerpoint\.(presentation|template)\.macroEnabled(?:Template)?)\.main\+xml$/i,
    contentCapabilities: [
      CAP.metadata("pptx"),
      CAP.comments("pptx"),
      CAP.hiddenContent("pptx"),
      CAP.notes("pptx"),
      CAP.externalLinks("pptx"),
      CAP.embeddedObjects("pptx"),
      CAP.macros("pptx"),
    ],
  },
};

/* ------------------------------------------------------------------ */
/* Package reader                                                     */
/* ------------------------------------------------------------------ */

type XmlRead =
  | { kind: "ok"; root: XmlElement; source: string }
  | { kind: "missing" }
  | { kind: "too_large"; size: number | null }
  | { kind: "unreadable"; message: string }
  | { kind: "malformed"; message: string; excerpt: string }
  | { kind: "truncated"; elements: number };

function describeXmlRead(part: string, read: XmlRead): string {
  switch (read.kind) {
    case "missing":
      return `${part} is missing`;
    case "too_large":
      return `${part} exceeds the XML inspection budget${read.size === null ? "" : ` (${read.size} bytes declared)`}`;
    case "unreadable":
      return `${part} could not be read: ${read.message}`;
    case "malformed":
      return `${part} is not well-formed XML: ${read.message}`;
    case "truncated":
      return `${part} exceeds the element cap (${read.elements} elements read)`;
    case "ok":
      return `${part} parsed`;
  }
}

function errorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function isXmlPartName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".xml") || lower.endsWith(".rels");
}

class PackageReader {
  private readonly byName = new Map<string, ZipEntry>();
  private readonly xmlCache = new Map<string, Promise<XmlRead>>();
  private xmlBytesRead = 0;

  constructor(
    private readonly zip: ZipArchive,
    readonly duplicateNames: ReadonlySet<string>,
  ) {
    for (const entry of zip.entries) {
      if (entry.isDirectory) continue;
      const key = entry.name.toLowerCase();
      if (!this.byName.has(key)) this.byName.set(key, entry);
    }
  }

  /** OPC part names are compared case-insensitively. */
  find(name: string): ZipEntry | null {
    return this.byName.get(name.toLowerCase()) ?? null;
  }

  names(): string[] {
    return this.zip.entries.filter((entry) => !entry.isDirectory).map((entry) => entry.name);
  }

  async readXml(name: string): Promise<XmlRead> {
    const key = name.toLowerCase();
    const cached = this.xmlCache.get(key);
    if (cached) return cached;
    const pending = this.loadXml(name);
    this.xmlCache.set(key, pending);
    return pending;
  }

  private async loadXml(name: string): Promise<XmlRead> {
    const entry = this.find(name);
    if (!entry) return { kind: "missing" };

    if (entry.uncompressedSize > OOXML_XML_PART_MAX_BYTES) {
      return { kind: "too_large", size: entry.uncompressedSize };
    }
    if (this.xmlBytesRead + entry.uncompressedSize > OOXML_XML_TOTAL_MAX_BYTES) {
      return { kind: "too_large", size: entry.uncompressedSize };
    }

    let bytes: Buffer | null;
    try {
      bytes = await this.zip.readEntryIfSmall(entry, OOXML_XML_PART_MAX_BYTES);
    } catch (caught) {
      return { kind: "unreadable", message: errorMessage(caught) };
    }
    if (!bytes) return { kind: "too_large", size: entry.uncompressedSize };
    this.xmlBytesRead += bytes.length;

    let source: string;
    try {
      source = decodeXmlBytes(bytes);
    } catch (caught) {
      return {
        kind: "malformed",
        message: `not valid XML text: ${errorMessage(caught)}`,
        excerpt: rawExcerpt(bytes),
      };
    }

    const result = parseXml(source);
    if (result.error) {
      return { kind: "malformed", message: result.error.message, excerpt: result.error.snippet };
    }
    if (result.truncated || !result.root) {
      return { kind: "truncated", elements: result.elementCount };
    }
    return { kind: "ok", root: result.root, source };
  }
}

function rawExcerpt(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes.subarray(0, 120)) {
    text += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".";
  }
  return text;
}

function headerExcerpt(bytes: Uint8Array): string {
  return rawExcerpt(bytes.subarray(0, 48));
}

function looksLikeZip(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x05 && bytes[3] === 0x06)
  );
}

/** Normalize a Content_Types PartName (`/word/document.xml`) to a package path. */
function normalizePartName(partName: string): string {
  let value = partName.trim();
  if (value.startsWith("/")) value = value.slice(1);
  return value.toLowerCase();
}

function contentTypesOf(root: XmlElement): Map<string, string> {
  const map = new Map<string, string>();
  for (const element of walk(root)) {
    if (element.localName !== "Override") continue;
    const partName = attributeOf(element, "PartName");
    const contentType = attributeOf(element, "ContentType");
    if (!partName || !contentType) continue;
    map.set(normalizePartName(partName), contentType.trim());
  }
  return map;
}

interface PackageState {
  parsed: boolean;
  contentTypes: ReadonlyMap<string, string>;
  duplicateNames: ReadonlySet<string>;
}

/* ------------------------------------------------------------------ */
/* Relationship helpers                                               */
/* ------------------------------------------------------------------ */

interface Relationship {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

function relationshipsOf(root: XmlElement): Relationship[] {
  const relationships: Relationship[] = [];
  for (const element of walk(root)) {
    if (element.localName !== "Relationship") continue;
    const id = attributeOf(element, "Id") ?? "";
    const type = attributeOf(element, "Type") ?? "";
    const target = attributeOf(element, "Target") ?? "";
    const targetMode = (attributeOf(element, "TargetMode") ?? "").toLowerCase();
    relationships.push({
      id,
      type,
      target,
      external: targetMode === "external" || isAbsoluteTarget(target),
    });
  }
  return relationships;
}

/** Directory that relative relationship targets in a `.rels` part resolve against. */
function relationshipBaseDir(relsPart: string): string {
  const slash = relsPart.lastIndexOf("/");
  const dir = slash >= 0 ? relsPart.slice(0, slash) : "";
  if (!dir.endsWith("_rels")) return "";
  return dir.slice(0, -"_rels".length).replace(/\/$/, "");
}

function isAbsoluteTarget(target: string): boolean {
  const value = target.trim();
  return (
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) ||
    value.startsWith("//") ||
    value.startsWith("\\\\")
  );
}

function unreservedPath(target: string): string {
  const cut = target.search(/[#?]/);
  const withoutFragment = cut >= 0 ? target.slice(0, cut) : target;
  try {
    return decodeURIComponent(withoutFragment);
  } catch {
    return withoutFragment;
  }
}

/** Resolve an internal relationship target; report targets that escape the package. */
function resolveRelationshipTarget(
  baseDir: string,
  target: string,
): { path: string; escaped: boolean } {
  let value = unreservedPath(target.trim());
  if (value.includes("\\")) return { path: "", escaped: true };
  if (value.startsWith("/")) value = value.slice(1);
  const segments = baseDir.length > 0 ? baseDir.split("/").filter(Boolean) : [];
  for (const segment of value.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return { path: "", escaped: true };
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return { path: segments.join("/"), escaped: false };
}

/* ------------------------------------------------------------------ */
/* Inspector                                                          */
/* ------------------------------------------------------------------ */

class OoxmlInspector implements Inspector {
  readonly id: OoxmlFormatId;
  readonly name: string;
  readonly capabilities: readonly CapabilityDeclaration[];
  private readonly rules: OoxmlRules;

  constructor(private readonly format: FormatDescriptor) {
    this.id = format.id;
    this.name = `${format.display} inspector`;
    this.capabilities = capabilitiesFor(format);
    this.rules =
      format.id === "docx" ? DOCX_RULES : format.id === "xlsx" ? XLSX_RULES : PPTX_RULES;
  }

  async accepts(file: InspectableFile): Promise<boolean> {
    const extension = (file.extension ?? "").toLowerCase();
    if (this.format.extensions.includes(extension)) return true;
    if (extension !== "") return false;

    // Extensionless file: claim only when the OPC content types declare this
    // format's main part. This is a bounded, read-only sniff, never a full parse.
    try {
      const bytes = await file.read();
      if (!looksLikeZip(bytes)) return false;
      const zip = await openZipFromBuffer(bytes);
      try {
        const archive = new PackageReader(zip, new Set());
        const contentTypes = await archive.readXml("[Content_Types].xml");
        if (contentTypes.kind !== "ok") return false;
        const declared = contentTypesOf(contentTypes.root).get(this.format.mainPart.toLowerCase());
        return declared !== undefined && this.format.mainContentType.test(declared);
      } finally {
        await zip.close();
      }
    } catch {
      return false;
    }
  }

  async inspect(file: InspectableFile): Promise<FileInspection> {
    const recorder = new InspectionRecorder(
      this.id,
      this.name,
      this.capabilities,
      file,
      OOXML_SOURCE,
    );

    let bytes: Uint8Array;
    try {
      bytes = await file.read();
    } catch (caught) {
      this.recordFinding(recorder, {
        capability: CAP.parse(this.id),
        ruleId: this.rules.parseNotPackage,
        category: "integrity",
        severity: "high",
        title: "File content could not be read",
        explanation: `The file bytes could not be read for inspection: ${errorMessage(caught)}.`,
        evidence: [{ locator: "file content" }],
        recommendedAction: "Re-upload the file and inspect it again.",
      });
      recorder.failed(CAP.parse(this.id), `file bytes could not be read: ${errorMessage(caught)}`);
      this.settleUnsupported(recorder, this.capabilities.map((capability) => capability.id));
      return recorder.finish();
    }

    if (!looksLikeZip(bytes)) {
      this.recordFinding(recorder, {
        capability: CAP.parse(this.id),
        ruleId: this.rules.parseNotZip,
        category: "format",
        severity: "high",
        title: `File is not a ${this.format.display} package`,
        explanation:
          "A ZIP local-file header is required at byte 0 for an Office Open XML package. None was found, so no OOXML part could be read. The file extension does not make the content a package.",
        evidence: [{ locator: "file header", excerpt: headerExcerpt(bytes) }],
        recommendedAction: `Confirm the file is a real .${this.format.id} document and re-export it from its source application.`,
      });
      recorder.failed(CAP.parse(this.id), "no ZIP local-file header at byte 0");
      this.settleUnsupported(
        recorder,
        this.capabilities.map((capability) => capability.id).filter((id) => id !== CAP.parse(this.id)),
      );
      return recorder.finish();
    }

    let zip: ZipArchive;
    try {
      zip = await openZipFromBuffer(bytes);
    } catch (caught) {
      const archiveError = caught instanceof ArchiveError ? caught : null;
      const encrypted =
        archiveError !== null &&
        (archiveError.code === "encrypted" ||
          (archiveError.code === "unsupported_method" && /AES encryption/i.test(archiveError.message)));
      const detail = archiveError
        ? `archive rejected (${archiveError.code}): ${archiveError.message}`
        : errorMessage(caught);
      this.recordFinding(recorder, {
        capability: CAP.parse(this.id),
        ruleId: encrypted ? this.rules.parseEncrypted : this.rules.parseNotPackage,
        category: encrypted ? "format" : "integrity",
        severity: "high",
        title: encrypted
          ? `Encrypted ${this.format.display} package cannot be inspected`
          : `Package container could not be opened`,
        explanation: encrypted
          ? "At least one package entry is encrypted. Its content cannot be verified without a password, and the inspector never guesses or decrypts by force."
          : `The ZIP container failed safety validation before any part was parsed: ${detail}`,
        evidence: [{ locator: "ZIP container", excerpt: headerExcerpt(bytes) }],
        recommendedAction: encrypted
          ? "Remove the password from the document before delivery, or inspect the decrypted copy outside CAST."
          : "Re-export the document; do not hand-edit the package.",
        reviewRequired: true,
        limitation: encrypted ? "encrypted package content is unverified" : undefined,
      });
      recorder.failed(CAP.parse(this.id), detail);
      this.settleUnsupported(
        recorder,
        this.capabilities.map((capability) => capability.id).filter((id) => id !== CAP.parse(this.id)),
      );
      return recorder.finish();
    }

    try {
      const duplicateNames = new Set(zip.stats.duplicateNames.map((name) => name.toLowerCase()));
      const archive = new PackageReader(zip, duplicateNames);
      const state = await this.verifyIdentity(recorder, archive, duplicateNames);

      await this.inspectStructure(recorder, archive, state);

      if (!state.parsed) {
        this.settleRestricted(
          recorder,
          this.format.contentCapabilities,
          "unsupported",
          `the package could not be verified as a ${this.format.display}`,
        );
      } else if (state.duplicateNames.size > 0) {
        this.settleRestricted(
          recorder,
          this.format.contentCapabilities,
          "skipped",
          `the package contains duplicate entry names (${[...state.duplicateNames].slice(0, 5).join(", ")}); which copy is authoritative cannot be established`,
        );
      } else {
        await this.inspectContent(recorder, archive, state);
      }

      await this.inspectXml(recorder, archive, state);
      return recorder.finish();
    } finally {
      await zip.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* Identity: is this really the claimed format?                     */
  /* ---------------------------------------------------------------- */

  private async verifyIdentity(
    recorder: InspectionRecorder,
    archive: PackageReader,
    duplicateNames: ReadonlySet<string>,
  ): Promise<PackageState> {
    const capability = CAP.parse(this.id);
    const fail = (
      ruleId: string,
      title: string,
      explanation: string,
      evidence: { locator?: string; excerpt?: string }[],
      detail: string,
    ): PackageState => {
      this.recordFinding(recorder, {
        capability,
        ruleId,
        category: "format",
        severity: "high",
        title,
        explanation,
        evidence,
        recommendedAction: `Re-export the file as a valid .${this.format.id} document.`,
        reviewRequired: true,
      });
      recorder.failed(capability, detail);
      return { parsed: false, contentTypes: new Map(), duplicateNames };
    };

    const contentTypesEntry = archive.find("[Content_Types].xml");
    if (!contentTypesEntry) {
      return fail(
        this.rules.parseInvalidContentTypes,
        "Package has no [Content_Types].xml",
        "An Office Open XML package must declare its part content types. Without that declaration the file cannot be verified as this format.",
        [{ locator: "[Content_Types].xml", excerpt: packageEntryList(archive) }],
        "[Content_Types].xml is missing",
      );
    }

    const contentTypesRead = await archive.readXml("[Content_Types].xml");
    if (contentTypesRead.kind !== "ok") {
      return fail(
        this.rules.parseInvalidContentTypes,
        "Package content types are unreadable",
        `${describeXmlRead("[Content_Types].xml", contentTypesRead)}. The package format cannot be established.`,
        [
          {
            locator: "[Content_Types].xml",
            ...(contentTypesRead.kind === "malformed" ? { excerpt: contentTypesRead.excerpt } : {}),
          },
        ],
        describeXmlRead("[Content_Types].xml", contentTypesRead),
      );
    }

    const contentTypes = contentTypesOf(contentTypesRead.root);
    const mainPart = this.format.mainPart;
    const mainType = contentTypes.get(mainPart.toLowerCase());
    if (!mainType) {
      return fail(
        this.rules.parseMissingContentType,
        `Package does not declare ${mainPart}`,
        `No content type is declared for the expected main part. The package is not a ${this.format.display} with a readable main document.`,
        [
          {
            locator: "[Content_Types].xml",
            excerpt: contentTypesRead.source.slice(0, 200),
          },
        ],
        `[Content_Types].xml has no Override for ${mainPart}`,
      );
    }
    if (!this.format.mainContentType.test(mainType)) {
      return fail(
        this.rules.parseWrongContentType,
        "Declared main content type belongs to a different format",
        `The package declares "${mainType}" for ${mainPart}, which is not a ${this.format.display} main content type.`,
        [{ locator: `${mainPart} content type`, excerpt: mainType }],
        `unexpected content type "${mainType}"`,
      );
    }
    if (duplicateNames.has(mainPart.toLowerCase())) {
      return fail(
        this.rules.parseAmbiguousMainPart,
        "Main document part appears more than once",
        `The package stores multiple entries named ${mainPart}. A reader may open a different copy than the one inspected, so the document cannot be verified.`,
        [{ locator: "ZIP central directory", excerpt: mainPart }],
        `${mainPart} is duplicated in the package`,
      );
    }
    if (!archive.find(mainPart)) {
      return fail(
        this.rules.parseMissingMainPart,
        "Main document part is missing",
        `${mainPart} is declared in the content types but is not present in the package.`,
        [{ locator: mainPart }],
        `${mainPart} is not present`,
      );
    }

    recorder.passed(capability, `OPC container and ${mainPart} verified`);
    recorder.declareFormat(this.id);
    return { parsed: true, contentTypes, duplicateNames };
  }

  /* ---------------------------------------------------------------- */
  /* Structure                                                         */
  /* ---------------------------------------------------------------- */

  private async inspectStructure(
    recorder: InspectionRecorder,
    archive: PackageReader,
    state: PackageState,
  ): Promise<void> {
    const capability = CAP.structure(this.id);
    let findings = 0;
    const report = (
      ruleId: string,
      severity: Severity,
      title: string,
      explanation: string,
      evidence: { locator?: string; excerpt?: string }[],
    ): void => {
      if (findings >= STRUCTURE_FINDING_CAP) return;
      findings += 1;
      this.recordFinding(recorder, {
        capability,
        ruleId,
        category: "archive",
        severity,
        title,
        explanation,
        evidence,
        recommendedAction: "Rebuild the package from its source application instead of editing ZIP entries.",
        reviewRequired: true,
      });
    };

    for (const name of [...state.duplicateNames].slice(0, 20)) {
      report(
        this.rules.structureDuplicateEntry,
        "high",
        "Duplicate entry name in package",
        `The ZIP central directory contains more than one entry named "${name}". Different readers may resolve the duplicate differently, so package content is ambiguous.`,
        [{ locator: "ZIP central directory", excerpt: name }],
      );
    }
    if (state.duplicateNames.size > 20) {
      recorder.limitation(
        `${state.duplicateNames.size} duplicate entry names were found; only the first 20 are listed`,
      );
    }

    const required = ["[Content_Types].xml", "_rels/.rels", this.format.mainPart];
    for (const part of required) {
      if (archive.find(part)) continue;
      report(
        this.rules.structureMissingPart,
        "medium",
        "Required package part is missing",
        `The OPC package does not contain the required part ${part}.`,
        [{ locator: part }],
      );
    }

    const rootRels = await archive.readXml("_rels/.rels");
    if (rootRels.kind === "missing") {
      report(
        this.rules.structureMissingPart,
        "medium",
        "Package relationship part is missing",
        "The package root relationships (_rels/.rels) are missing, so the main document relationship cannot be established.",
        [{ locator: "_rels/.rels" }],
      );
    } else if (rootRels.kind !== "ok") {
      report(
        this.rules.structureMalformedRelationships,
        "medium",
        "Package relationship part is unreadable",
        describeXmlRead("_rels/.rels", rootRels),
        [
          {
            locator: "_rels/.rels",
            ...(rootRels.kind === "malformed" ? { excerpt: rootRels.excerpt } : {}),
          },
        ],
      );
    } else {
      const relationships = relationshipsOf(rootRels.root);
      const office = relationships.find((relationship) => /\/officeDocument$/i.test(relationship.type));
      if (!office) {
        report(
          this.rules.structureMissingPart,
          "medium",
          "Package does not declare an office document relationship",
          "No relationship of type officeDocument is present in _rels/.rels, so the main document is not connected to the package root.",
          [{ locator: "_rels/.rels (officeDocument)" }],
        );
      } else if (!office.external) {
        const resolved = resolveRelationshipTarget(relationshipBaseDir("_rels/.rels"), office.target);
        if (resolved.escaped || resolved.path.length === 0) {
          report(
            this.rules.structureRelationshipEscape,
            "high",
            "Office document relationship escapes the package",
            `The root officeDocument relationship targets "${office.target}", which does not resolve inside the package.`,
            [{ locator: "_rels/.rels (officeDocument)", excerpt: office.target }],
          );
        } else if (!archive.find(resolved.path)) {
          report(
            this.rules.structureOfficeDocumentTarget,
            "high",
            "Office document relationship target is missing",
            `The root officeDocument relationship targets ${resolved.path}, which is not present in the package.`,
            [{ locator: "_rels/.rels (officeDocument)", excerpt: office.target }],
          );
        }
      }
    }

    const relsParts = archive
      .names()
      .filter((name) => name.toLowerCase().endsWith(".rels"))
      .sort();
    let relationshipFindings = 0;
    let relationshipOverflow = false;
    for (const part of relsParts) {
      if (part === "_rels/.rels") continue;
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        report(
          this.rules.structureMalformedRelationships,
          "medium",
          "Relationship part is unreadable",
          describeXmlRead(part, read),
          [
            {
              locator: part,
              ...(read.kind === "malformed" ? { excerpt: read.excerpt } : {}),
            },
          ],
        );
        continue;
      }
      const baseDir = relationshipBaseDir(part);
      for (const relationship of relationshipsOf(read.root)) {
        if (relationship.external) continue;
        if (relationship.target.trim().length === 0) {
          report(
            this.rules.structureMissingTarget,
            "medium",
            "Relationship has no target",
            `${part} declares relationship ${relationship.id} without a Target value.`,
            [{ locator: `${part} (${relationship.id})` }],
          );
          continue;
        }
        const resolved = resolveRelationshipTarget(baseDir, relationship.target);
        if (resolved.escaped) {
          report(
            this.rules.structureRelationshipEscape,
            "high",
            "Relationship target escapes the package",
            `${part} declares relationship ${relationship.id} with target "${relationship.target}", which resolves outside the package root.`,
            [{ locator: `${part} (${relationship.id})`, excerpt: relationship.target }],
          );
          continue;
        }
        if (resolved.path.length === 0) continue;
        if (archive.find(resolved.path)) continue;
        if (relationshipFindings >= RELATIONSHIP_FINDING_CAP) {
          relationshipOverflow = true;
          continue;
        }
        relationshipFindings += 1;
        report(
          this.rules.structureMissingTarget,
          "medium",
          "Relationship target is missing",
          `${part} relationship ${relationship.id} points at ${resolved.path}, which is not present in the package.`,
          [{ locator: `${part} (${relationship.id})`, excerpt: relationship.target }],
        );
      }
    }
    if (relationshipOverflow) {
      recorder.limitation(
        `more than ${RELATIONSHIP_FINDING_CAP} dangling relationship targets were found; not all are listed`,
      );
    }

    if (findings > 0) {
      recorder.found(capability, `${findings} package structure finding(s)`);
    } else {
      recorder.passed(capability, "package parts and internal relationship targets are consistent");
    }
  }

  /* ---------------------------------------------------------------- */
  /* Content orchestration                                             */
  /* ---------------------------------------------------------------- */

  private async inspectContent(
    recorder: InspectionRecorder,
    archive: PackageReader,
    state: PackageState,
  ): Promise<void> {
    await this.inspectMetadata(recorder, archive);
    await this.inspectComments(recorder, archive);
    if (this.id === "docx") await this.inspectRevisions(recorder, archive);
    if (this.id === "docx") await this.inspectHiddenText(recorder, archive);
    if (this.id === "xlsx") await this.inspectHiddenSpreadsheet(recorder, archive);
    if (this.id === "pptx") await this.inspectHiddenSlides(recorder, archive);
    if (this.id === "pptx") await this.inspectSpeakerNotes(recorder, archive);
    await this.inspectExternalLinks(recorder, archive);
    await this.inspectEmbeddedObjects(recorder, archive, state);
    await this.inspectMacros(recorder, archive, state);
  }

  /* ---------------------------------------------------------------- */
  /* Metadata                                                          */
  /* ---------------------------------------------------------------- */

  private async inspectMetadata(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.metadata(this.id);
    const coreRead = await archive.readXml("docProps/core.xml");
    const appRead = await archive.readXml("docProps/app.xml");

    if (coreRead.kind === "missing" && appRead.kind === "missing") {
      recorder.passed(capability, "the package carries no document property parts");
      return;
    }

    const problems: string[] = [];
    let core: XmlElement | null = null;
    let app: XmlElement | null = null;
    if (coreRead.kind === "ok") core = coreRead.root;
    else if (coreRead.kind !== "missing") problems.push(describeXmlRead("docProps/core.xml", coreRead));
    if (appRead.kind === "ok") app = appRead.root;
    else if (appRead.kind !== "missing") problems.push(describeXmlRead("docProps/app.xml", appRead));

    let findings = 0;
    const report = (
      ruleId: string,
      severity: Severity,
      title: string,
      explanation: string,
      locator: string,
      excerpt: string,
      reviewRequired = false,
    ): void => {
      findings += 1;
      this.recordFinding(recorder, {
        capability,
        ruleId,
        category: "metadata",
        severity,
        title,
        explanation,
        evidence: [{ locator, excerpt }],
        recommendedAction:
          "Remove or replace personal and organizational properties in the source application before release.",
        reviewRequired,
      });
    };

    if (core) {
      const author = findText(core, "creator");
      if (author) {
        report(
          this.rules.metadataAuthor,
          "medium",
          "Document author recorded",
          "The core properties name the person who created the document. Author metadata travels with the file and can identify contributors who are not otherwise visible.",
          "docProps/core.xml (dc:creator)",
          author,
        );
      }
      const lastModifiedBy = findText(core, "lastModifiedBy");
      if (lastModifiedBy) {
        report(
          this.rules.metadataLastModifiedBy,
          "medium",
          "Last editor recorded",
          "The core properties name the account that last saved the document. This can expose an internal user or machine identity.",
          "docProps/core.xml (cp:lastModifiedBy)",
          lastModifiedBy,
        );
      }
      const created = findText(core, "created");
      const modified = findText(core, "modified");
      const revision = findText(core, "revision");
      if (created || modified || revision) {
        const parts = [
          created ? `created ${created}` : null,
          modified ? `modified ${modified}` : null,
          revision ? `revision ${revision}` : null,
        ].filter((value): value is string => value !== null);
        report(
          this.rules.metadataTimestamps,
          "low",
          "Document timestamps and revision number recorded",
          "The core properties record when the document was created or changed. Timestamps may reveal working hours, project cadence, or that a document was edited after the stated version.",
          "docProps/core.xml (dcterms/cp)",
          parts.join("; "),
        );
      }
    }

    if (app) {
      const company = findText(app, "Company");
      if (company) {
        report(
          this.rules.metadataCompany,
          "low",
          "Company name recorded",
          "Extended properties embed the organization name from the authoring installation.",
          "docProps/app.xml (Company)",
          company,
        );
      }
      const manager = findText(app, "Manager");
      if (manager) {
        report(
          this.rules.metadataManager,
          "medium",
          "Manager name recorded",
          "Extended properties embed a manager name, which is personal information about an identifiable person.",
          "docProps/app.xml (Manager)",
          manager,
        );
      }
      const application = findText(app, "Application");
      const version = findText(app, "AppVersion");
      if (application || version) {
        report(
          this.rules.metadataApplication,
          "low",
          "Authoring application recorded",
          "Extended properties identify the application and version that produced the file, which can reveal unpatched software or an internal toolchain.",
          "docProps/app.xml (Application/AppVersion)",
          [application, version].filter((value): value is string => value !== null).join(" "),
        );
      }
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; metadata could not be fully established`);
      return;
    }
    if (findings > 0) {
      recorder.found(capability, `${findings} metadata finding(s)`);
      return;
    }
    recorder.passed(capability, "document properties present without personal fields");
  }

  /* ---------------------------------------------------------------- */
  /* Comments                                                          */
  /* ---------------------------------------------------------------- */

  private async inspectComments(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    if (this.id === "docx") await this.inspectWordComments(recorder, archive);
    else if (this.id === "xlsx") await this.inspectExcelComments(recorder, archive);
    else await this.inspectPowerPointComments(recorder, archive);
  }

  private commentsStatus(
    recorder: InspectionRecorder,
    capability: string,
    problems: readonly string[],
    count: number,
    cleanDetail: string,
  ): void {
    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; comments could not be fully inspected`);
      return;
    }
    if (count > 0) {
      recorder.found(capability, `${count} comment(s) present`);
      return;
    }
    recorder.passed(capability, cleanDetail);
  }

  private recordComment(
    recorder: InspectionRecorder,
    capability: string,
    part: string,
    locator: string,
    text: string,
    author: string | null,
    date: string | null,
  ): void {
    const evidence: { locator: string; excerpt?: string }[] = [
      { locator: `${part} (${locator})`, excerpt: text.length > 0 ? text : "(empty comment text)" },
    ];
    if (author) evidence.push({ locator: `${part} (comment author)`, excerpt: author });
    if (date) evidence.push({ locator: `${part} (comment date)`, excerpt: date });
    this.recordFinding(recorder, {
      capability,
      ruleId: this.rules.commentsComment,
      category: "comments",
      severity: "medium",
      title: author ? `Comment by ${author}` : "Comment stored in the document",
      explanation:
        "A review comment is stored inside the file. Comments travel with the document and are visible to anyone who opens it, even when the comment is resolved in the author's view.",
      evidence,
      recommendedAction: "Delete or resolve comments and re-save the file before delivery.",
      reviewRequired: true,
    });
  }

  private async inspectWordComments(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.comments("docx");
    const parts = archive
      .names()
      .filter((name) => /^word\/comments[^/]*\.xml$/i.test(name))
      .sort();
    if (parts.length === 0) {
      recorder.passed(capability, "the document contains no comment part");
      return;
    }

    const problems: string[] = [];
    let total = 0;
    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      for (const element of walk(read.root)) {
        if (element.localName !== "comment") continue;
        total += 1;
        if (total > COMMENT_FINDING_CAP) continue;
        const id = attributeOf(element, "id");
        const text = joinTextOf(element, WORD_TEXT_ELEMENTS) || textContent(element).trim();
        this.recordComment(
          recorder,
          capability,
          part,
          id ? `comment #${id}` : "comment",
          text,
          attributeOf(element, "author"),
          attributeOf(element, "date"),
        );
      }
    }
    if (total > COMMENT_FINDING_CAP) {
      recorder.limitation(
        `${total} comments were found; only the first ${COMMENT_FINDING_CAP} are listed`,
      );
    }
    this.commentsStatus(recorder, capability, problems, total, "no comments in the package");
  }

  private async inspectExcelComments(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.comments("xlsx");
    const legacyParts = archive
      .names()
      .filter((name) => /^xl\/comments[^/]*\.xml$/i.test(name))
      .sort();
    const threadedParts = archive
      .names()
      .filter((name) => /^xl\/threadedComments\/.+\.xml$/i.test(name))
      .sort();
    if (legacyParts.length === 0 && threadedParts.length === 0) {
      recorder.passed(capability, "the workbook contains no comment part");
      return;
    }

    const problems: string[] = [];
    const seen = new Set<string>();
    let total = 0;

    for (const part of legacyParts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      const authorsElement = findFirst(read.root, "authors");
      const authors = authorsElement
        ? authorsElement.children
            .filter((child) => child.localName === "author")
            .map((child) => textContent(child).trim())
        : [];
      for (const element of walk(read.root)) {
        if (element.localName !== "comment") continue;
        const ref = attributeOf(element, "ref") ?? "";
        const authorId = Number(attributeOf(element, "authorId") ?? Number.NaN);
        const author = Number.isInteger(authorId) ? authors[authorId] ?? null : null;
        const text = joinTextOf(element, EXCEL_TEXT_ELEMENTS) || textContent(element).trim();
        const key = `${ref}|${author ?? ""}|${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        total += 1;
        if (total > COMMENT_FINDING_CAP) continue;
        this.recordComment(
          recorder,
          capability,
          part,
          ref ? `comment at ${ref}` : "comment",
          text,
          author,
          null,
        );
      }
    }

    if (threadedParts.length > 0) {
      const persons = await this.readPersonDirectory(archive, "xl/persons/person.xml");
      for (const part of threadedParts) {
        const read = await archive.readXml(part);
        if (read.kind !== "ok") {
          if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
          continue;
        }
        for (const element of walk(read.root)) {
          if (element.localName !== "threadedComment") continue;
          const ref = attributeOf(element, "ref") ?? "";
          const personId = attributeOf(element, "personId");
          const author = personId ? persons.get(personId) ?? null : null;
          const text = textContent(element).trim();
          const key = `${ref}|${author ?? ""}|${text}`;
          if (seen.has(key)) continue;
          seen.add(key);
          total += 1;
          if (total > COMMENT_FINDING_CAP) continue;
          this.recordComment(
            recorder,
            capability,
            part,
            ref ? `threaded comment at ${ref}` : "threaded comment",
            text,
            author,
            attributeOf(element, "dT") ?? attributeOf(element, "date"),
          );
        }
      }
    }

    if (total > COMMENT_FINDING_CAP) {
      recorder.limitation(
        `${total} comments were found; only the first ${COMMENT_FINDING_CAP} are listed`,
      );
    }
    this.commentsStatus(recorder, capability, problems, total, "no comments in the workbook");
  }

  private async inspectPowerPointComments(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.comments("pptx");
    const parts = archive
      .names()
      .filter((name) => /^ppt\/comments\/.+\.xml$/i.test(name))
      .sort();
    if (parts.length === 0) {
      recorder.passed(capability, "the presentation contains no comment part");
      return;
    }

    const authors = await this.readPersonDirectory(archive, "ppt/commentAuthors.xml", "cmAuthor", "id", "name");
    for (const [id, name] of await this.readPersonDirectory(
      archive,
      "ppt/persons/person.xml",
      "person",
      "id",
      "displayName",
    )) {
      if (!authors.has(id)) authors.set(id, name);
    }

    const problems: string[] = [];
    const seen = new Set<string>();
    let total = 0;
    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      for (const element of walk(read.root)) {
        if (element.localName !== "cm" && element.localName !== "threadedComment") continue;
        const authorId = attributeOf(element, "authorId") ?? attributeOf(element, "personId");
        const author = authorId ? authors.get(authorId) ?? null : null;
        const text = joinTextOf(element, POWERPOINT_TEXT_ELEMENTS) || textContent(element).trim();
        const key = `${part}|${author ?? ""}|${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        total += 1;
        if (total > COMMENT_FINDING_CAP) continue;
        this.recordComment(
          recorder,
          capability,
          part,
          author ? `comment by ${author}` : "comment",
          text,
          author,
          attributeOf(element, "dt"),
        );
      }
    }
    if (total > COMMENT_FINDING_CAP) {
      recorder.limitation(
        `${total} comments were found; only the first ${COMMENT_FINDING_CAP} are listed`,
      );
    }
    this.commentsStatus(recorder, capability, problems, total, "no comments in the presentation");
  }

  private async readPersonDirectory(
    archive: PackageReader,
    part: string,
    elementName = "person",
    idAttribute = "id",
    nameAttribute = "displayName",
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const read = await archive.readXml(part);
    if (read.kind !== "ok") return map;
    for (const element of walk(read.root)) {
      if (element.localName !== elementName) continue;
      const id = attributeOf(element, idAttribute);
      const name = attributeOf(element, nameAttribute);
      if (id && name) map.set(id, name);
    }
    return map;
  }

  /* ---------------------------------------------------------------- */
  /* DOCX: tracked changes and hidden text                             */
  /* ---------------------------------------------------------------- */

  private async inspectRevisions(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.revisions("docx");
    const parts = archive.names().filter((name) => WORD_STORY_PART.test(name)).sort();
    if (parts.length === 0) {
      recorder.skipped(capability, "no Word story parts were found to inspect for tracked changes");
      return;
    }

    const problems: string[] = [];
    let partsWithRevisions = 0;
    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      const revisions = [...walk(read.root)].filter((element) =>
        TRACKED_CHANGE_ELEMENTS.has(element.localName),
      );
      if (revisions.length === 0) continue;
      partsWithRevisions += 1;

      const firstDeleted = revisions.find((element) => element.localName === "del");
      const first = firstDeleted ?? revisions[0]!;
      const deletedText = firstDeleted
        ? joinTextOf(firstDeleted, WORD_DELETED_TEXT_ELEMENTS)
        : "";
      const anyText = deletedText || joinTextOf(first, WORD_TEXT_ELEMENTS);
      const author = attributeOf(first, "author");
      const date = attributeOf(first, "date");
      const evidence: { locator: string; excerpt?: string }[] = [
        {
          locator: `${part} (${first.name})`,
          excerpt:
            deletedText.length > 0
              ? `deleted: ${deletedText}`
              : anyText.length > 0
                ? `inserted: ${anyText}`
                : author ?? first.localName,
        },
      ];
      if (author) evidence.push({ locator: `${part} (revision author)`, excerpt: author });
      if (date) evidence.push({ locator: `${part} (revision date)`, excerpt: date });

      this.recordFinding(recorder, {
        capability,
        ruleId: this.rules.revisionsTrackedChanges,
        category: "tracked_changes",
        severity: "medium",
        title: `Tracked changes in ${storyLabel(part)}`,
        explanation:
          `${revisions.length} tracked change(s) are stored in this part. Insertions and deletions remain in the file until they are accepted or rejected, and deleted text can still be recovered from the package.`,
        evidence,
        recommendedAction:
          "Accept or reject all tracked changes, then re-save the document before release.",
        reviewRequired: true,
      });
    }

    if (problems.length > 0) {
      recorder.skipped(
        capability,
        `${problems.join("; ")}; tracked changes could not be fully inspected`,
      );
      return;
    }
    if (partsWithRevisions > 0) {
      recorder.found(capability, `tracked changes in ${partsWithRevisions} part(s)`);
      return;
    }
    recorder.passed(capability, "no tracked changes in the document");
  }

  private async inspectHiddenText(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.hiddenContent("docx");
    const parts = archive.names().filter((name) => WORD_STORY_PART.test(name)).sort();
    if (parts.length === 0) {
      recorder.skipped(capability, "no Word story parts were found to inspect for hidden text");
      return;
    }

    const problems: string[] = [];
    let partsWithHiddenText = 0;
    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      const hidden = collectHiddenTextRuns(read.root);
      if (hidden.length === 0) continue;
      partsWithHiddenText += 1;
      this.recordFinding(recorder, {
        capability,
        ruleId: this.rules.hiddenText,
        category: "hidden_content",
        severity: "medium",
        title: `Hidden text in ${storyLabel(part)}`,
        explanation:
          `${hidden.length} run(s) are marked with the hidden-text property. Hidden text is not shown in normal editing or printing but remains stored in the document and can be revealed by the recipient.`,
        evidence: [
          {
            locator: `${part} (w:vanish)`,
            excerpt: hidden[0]!.text.length > 0 ? hidden[0]!.text : "(hidden run has no text)",
          },
        ],
        recommendedAction: "Remove hidden text formatting or delete the hidden runs before release.",
        reviewRequired: true,
      });
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; hidden text could not be fully inspected`);
      return;
    }
    if (partsWithHiddenText > 0) {
      recorder.found(capability, `hidden text in ${partsWithHiddenText} part(s)`);
      return;
    }
    recorder.passed(capability, "no hidden text in the document");
  }

  /* ---------------------------------------------------------------- */
  /* XLSX: hidden sheets, rows and columns                             */
  /* ---------------------------------------------------------------- */

  private async inspectHiddenSpreadsheet(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.hiddenContent("xlsx");
    const problems: string[] = [];
    let findings = 0;
    const sheetNameByPart = new Map<string, string>();

    const workbook = await archive.readXml("xl/workbook.xml");
    if (workbook.kind !== "ok") {
      if (workbook.kind !== "missing") problems.push(describeXmlRead("xl/workbook.xml", workbook));
    } else {
      const rels = await archive.readXml("xl/_rels/workbook.xml.rels");
      const partByRelationship = new Map<string, string>();
      if (rels.kind === "ok") {
        for (const relationship of relationshipsOf(rels.root)) {
          if (relationship.external) continue;
          const resolved = resolveRelationshipTarget(relationshipBaseDir("xl/_rels/workbook.xml.rels"), relationship.target);
          if (!resolved.escaped) partByRelationship.set(relationship.id, resolved.path);
        }
      }

      for (const element of walk(workbook.root)) {
        if (element.localName !== "sheet") continue;
        const name = attributeOf(element, "name") ?? "";
        const state = (attributeOf(element, "state") ?? "").toLowerCase();
        const relId = attributeOf(element, "id");
        if (relId) {
          const target = partByRelationship.get(relId);
          if (target) sheetNameByPart.set(target.toLowerCase(), name);
        }
        if (state !== "hidden" && state !== "veryhidden") continue;
        findings += 1;
        if (findings > PART_FINDING_CAP) continue;
        this.recordFinding(recorder, {
          capability,
          ruleId: this.rules.hiddenSheet,
          category: "hidden_content",
          severity: state === "veryhidden" ? "high" : "medium",
          title: `${state === "veryhidden" ? "Very hidden" : "Hidden"} worksheet "${name || "(unnamed)"}"`,
          explanation:
            state === "veryhidden"
              ? `Worksheet "${name}" is marked veryHidden: it is not listed in the normal unhide menu, so a recipient may not know it exists.`
              : `Worksheet "${name}" is hidden. Its content travels with the workbook and can be revealed by the recipient.`,
          evidence: [{ locator: `xl/workbook.xml (sheet "${name}")`, excerpt: `state="${state}"` }],
          recommendedAction: "Delete the worksheet or make it visible so the delivery matches what the recipient sees.",
          reviewRequired: true,
        });
      }
      if (findings > PART_FINDING_CAP) {
        recorder.limitation(
          `${findings} hidden worksheets were found; only the first ${PART_FINDING_CAP} are listed`,
        );
      }
    }

    const worksheetParts = archive
      .names()
      .filter((name) => /^xl\/worksheets\/[^/]+\.xml$/i.test(name))
      .sort();
    for (const part of worksheetParts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      const hiddenRows: string[] = [];
      const hiddenColumns: string[] = [];
      for (const element of walk(read.root)) {
        if (element.localName === "row" && xmlBoolean(attributeOf(element, "hidden"), false)) {
          hiddenRows.push(attributeOf(element, "r") ?? "row");
        } else if (element.localName === "col" && xmlBoolean(attributeOf(element, "hidden"), false)) {
          const min = attributeOf(element, "min");
          const max = attributeOf(element, "max");
          hiddenColumns.push(min && max && min !== max ? `${min}-${max}` : min ?? "column");
        }
      }
      const sheetName = sheetNameByPart.get(part.toLowerCase()) ?? part;
      if (hiddenRows.length > 0) {
        findings += 1;
        this.recordFinding(recorder, {
          capability,
          ruleId: this.rules.hiddenRows,
          category: "hidden_content",
          severity: "low",
          title: `Hidden rows in ${sheetName}`,
          explanation: `${hiddenRows.length} row(s) are hidden in this worksheet. Their cell values remain in the file and can be revealed by the recipient.`,
          evidence: [{ locator: `${part} (row hidden)`, excerpt: `row ${hiddenRows.slice(0, 5).join(", ")}` }],
          recommendedAction: "Unhide or delete hidden rows before delivery if they contain anything not meant for the recipient.",
          reviewRequired: true,
        });
      }
      if (hiddenColumns.length > 0) {
        findings += 1;
        this.recordFinding(recorder, {
          capability,
          ruleId: this.rules.hiddenColumns,
          category: "hidden_content",
          severity: "low",
          title: `Hidden columns in ${sheetName}`,
          explanation: `${hiddenColumns.length} column range(s) are hidden in this worksheet. Their cell values remain in the file and can be revealed by the recipient.`,
          evidence: [
            {
              locator: `${part} (col hidden)`,
              excerpt: `columns ${hiddenColumns.slice(0, 5).join(", ")}`,
            },
          ],
          recommendedAction: "Unhide or delete hidden columns before delivery if they contain anything not meant for the recipient.",
          reviewRequired: true,
        });
      }
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; hidden content could not be fully inspected`);
      return;
    }
    if (findings > 0) {
      recorder.found(capability, `${findings} hidden-content finding(s)`);
      return;
    }
    recorder.passed(capability, "no hidden worksheets, rows or columns");
  }

  /* ---------------------------------------------------------------- */
  /* PPTX: hidden slides and speaker notes                             */
  /* ---------------------------------------------------------------- */

  private async inspectHiddenSlides(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.hiddenContent("pptx");
    const parts = archive
      .names()
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort(naturalCompare);
    if (parts.length === 0) {
      recorder.passed(capability, "the presentation declares no slide parts");
      return;
    }

    const problems: string[] = [];
    let findings = 0;
    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      if (xmlBoolean(attributeOf(read.root, "show"), true)) continue;
      findings += 1;
      if (findings > PART_FINDING_CAP) continue;
      const number = slideNumber(part);
      this.recordFinding(recorder, {
        capability,
        ruleId: this.rules.hiddenSlide,
        category: "hidden_content",
        severity: "medium",
        title: `Hidden slide ${number}`,
        explanation: `Slide ${number} is marked hidden. It is skipped in a slide show but remains in the file, so its text, notes and media travel with the delivery.`,
        evidence: [{ locator: `${part} (p:sld/@show)`, excerpt: 'show="0"' }],
        recommendedAction: "Delete hidden slides before delivery unless the recipient is meant to have them.",
        reviewRequired: true,
      });
    }
    if (findings > PART_FINDING_CAP) {
      recorder.limitation(
        `${findings} hidden slides were found; only the first ${PART_FINDING_CAP} are listed`,
      );
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; hidden slides could not be fully inspected`);
      return;
    }
    if (findings > 0) {
      recorder.found(capability, `${findings} hidden slide(s)`);
      return;
    }
    recorder.passed(capability, "no hidden slides");
  }

  private async inspectSpeakerNotes(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.notes("pptx");
    const parts = archive
      .names()
      .filter((name) => /^ppt\/notesSlides\/notesSlide\d*\.xml$/i.test(name))
      .sort(naturalCompare);
    if (parts.length === 0) {
      recorder.passed(capability, "the presentation contains no speaker-notes parts");
      return;
    }

    const problems: string[] = [];
    let findings = 0;
    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      const values = collectTextExcluding(read.root, POWERPOINT_TEXT_ELEMENTS, NOTE_SKIP_ELEMENTS)
        .map((value) => value.replace(/\s+/g, " ").trim())
        .filter((value) => value.length > 0 && !/^\d+$/.test(value));
      if (values.length === 0) continue;
      findings += 1;
      if (findings > PART_FINDING_CAP) continue;
      const number = notesNumber(part);
      this.recordFinding(recorder, {
        capability,
        ruleId: this.rules.notesSpeakerNotes,
        category: "hidden_content",
        severity: "medium",
        title: `Speaker notes on notes slide ${number}`,
        explanation:
          "Speaker notes are stored in the file but are not shown on the slide during a presentation. They often carry internal context, reminders or wording that was not meant for the audience.",
        evidence: [{ locator: part, excerpt: values.join(" ") }],
        recommendedAction: "Review the notes and remove anything not meant for the recipient before delivery.",
        reviewRequired: true,
      });
    }
    if (findings > PART_FINDING_CAP) {
      recorder.limitation(
        `${findings} notes slides contain text; only the first ${PART_FINDING_CAP} are listed`,
      );
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; speaker notes could not be fully inspected`);
      return;
    }
    if (findings > 0) {
      recorder.found(capability, `speaker notes on ${findings} notes slide(s)`);
      return;
    }
    recorder.passed(capability, "no speaker-notes text");
  }

  /* ---------------------------------------------------------------- */
  /* External relationships                                            */
  /* ---------------------------------------------------------------- */

  private async inspectExternalLinks(
    recorder: InspectionRecorder,
    archive: PackageReader,
  ): Promise<void> {
    const capability = CAP.externalLinks(this.id);
    const parts = archive
      .names()
      .filter((name) => name.toLowerCase().endsWith(".rels"))
      .sort();
    const problems: string[] = [];
    const seen = new Set<string>();
    let total = 0;

    for (const part of parts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      for (const relationship of relationshipsOf(read.root)) {
        if (!relationship.external) continue;
        if (relationship.target.trim().length === 0) continue;
        const key = `${part}|${relationship.id}|${relationship.target}`;
        if (seen.has(key)) continue;
        seen.add(key);
        total += 1;
        if (total > RELATIONSHIP_FINDING_CAP) continue;
        const typeLabel = relationshipTypeLabel(relationship.type);
        this.recordFinding(recorder, {
          capability,
          ruleId: this.rules.externalRelationship,
          category: "anomaly",
          severity: "medium",
          title: `External ${typeLabel} relationship`,
          explanation:
            `The package declares an external relationship${relationship.id ? ` (${relationship.id})` : ""} to "${relationship.target}". The target is recorded but was not opened or fetched during inspection. Opening the file may contact the target or resolve a path on the recipient's machine.`,
          evidence: [
            { locator: `${part} (${relationship.id || "relationship"})`, excerpt: relationship.target },
            { locator: `${part} (relationship type)`, excerpt: relationship.type },
          ],
          recommendedAction:
            "Remove external links and references that are not part of the delivery, or confirm the recipient should reach that target.",
          reviewRequired: true,
        });
      }
    }
    if (total > RELATIONSHIP_FINDING_CAP) {
      recorder.limitation(
        `${total} external relationships were found; only the first ${RELATIONSHIP_FINDING_CAP} are listed`,
      );
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; external relationships could not be fully inspected`);
      return;
    }
    if (total > 0) {
      recorder.found(capability, `${total} external relationship(s)`);
      return;
    }
    recorder.passed(capability, "no external relationships");
  }

  /* ---------------------------------------------------------------- */
  /* Embedded objects                                                  */
  /* ---------------------------------------------------------------- */

  private async inspectEmbeddedObjects(
    recorder: InspectionRecorder,
    archive: PackageReader,
    state: PackageState,
  ): Promise<void> {
    const capability = CAP.embeddedObjects(this.id);
    const candidates = new Map<string, { part: string; reason: string; contentType: string | null }>();

    const add = (part: string, reason: string, contentType: string | null = null): void => {
      const key = part.toLowerCase();
      if (candidates.has(key)) return;
      candidates.set(key, { part, reason, contentType });
    };

    for (const name of archive.names()) {
      const lower = name.toLowerCase();
      if (/(^|\/)embeddings\//.test(lower)) {
        add(name, "embedded OLE object or package");
      } else if (/(^|\/)oleobject[^/]*\.bin$/.test(lower)) {
        add(name, "embedded OLE object");
      } else if (/(^|\/)afchunk/.test(lower)) {
        add(name, "embedded document block (altChunk)");
      }
    }

    for (const [part, contentType] of state.contentTypes) {
      const lower = contentType.toLowerCase();
      if (lower.includes("oleobject") || lower.includes("vnd.ms-office.package")) {
        add(part, "embedded OLE object or package", contentType);
      } else if (lower.includes("altchunk")) {
        add(part, "embedded document block (altChunk)", contentType);
      }
    }

    const problems: string[] = [];
    const relsParts = archive
      .names()
      .filter((name) => name.toLowerCase().endsWith(".rels"))
      .sort();
    for (const part of relsParts) {
      const read = await archive.readXml(part);
      if (read.kind !== "ok") {
        if (read.kind !== "missing") problems.push(describeXmlRead(part, read));
        continue;
      }
      for (const relationship of relationshipsOf(read.root)) {
        const type = relationship.type.toLowerCase();
        if (!type.includes("oleobject") && !type.includes("afchunk")) continue;
        if (relationship.external) continue;
        const resolved = resolveRelationshipTarget(relationshipBaseDir(part), relationship.target);
        if (resolved.escaped || resolved.path.length === 0) continue;
        if (!archive.find(resolved.path)) continue;
        add(
          resolved.path,
          type.includes("afchunk")
            ? "embedded document block (altChunk)"
            : "embedded OLE object",
        );
      }
    }

    let findings = 0;
    for (const candidate of candidates.values()) {
      findings += 1;
      if (findings > PART_FINDING_CAP) continue;
      const altChunk = candidate.reason.includes("altChunk");
      this.recordFinding(recorder, {
        capability,
        ruleId: altChunk ? this.rules.embeddedAltChunk : this.rules.embeddedObject,
        category: "hidden_content",
        severity: "high",
        title: altChunk ? "Embedded document block present" : "Embedded object present",
        explanation:
          `${candidate.part} is ${candidate.reason}. Its content is not text and was not opened or executed, so what it contains is outside the inspected document body.` +
          (candidate.contentType ? ` Declared content type: ${candidate.contentType}.` : ""),
        evidence: [
          {
            locator: candidate.part,
            excerpt: candidate.contentType ?? candidate.part,
          },
        ],
        recommendedAction:
          "Remove embedded objects that are not part of the delivery, or inspect them separately in an isolated environment.",
        reviewRequired: true,
      });
    }
    if (candidates.size > PART_FINDING_CAP) {
      recorder.limitation(
        `${candidates.size} embedded objects were found; only the first ${PART_FINDING_CAP} are listed`,
      );
    }

    if (problems.length > 0) {
      recorder.skipped(capability, `${problems.join("; ")}; embedded objects could not be fully enumerated`);
      return;
    }
    if (findings > 0) {
      recorder.found(capability, `${findings} embedded object(s)`);
      return;
    }
    recorder.passed(capability, "no embedded OLE objects or altChunk blocks");
  }

  /* ---------------------------------------------------------------- */
  /* Macros and ActiveX                                                */
  /* ---------------------------------------------------------------- */

  private async inspectMacros(
    recorder: InspectionRecorder,
    archive: PackageReader,
    state: PackageState,
  ): Promise<void> {
    const capability = CAP.macros(this.id);
    const candidates = new Map<string, { part: string; kind: "vba" | "data" | "activex"; contentType: string | null }>();

    const add = (part: string, kind: "vba" | "data" | "activex", contentType: string | null = null): void => {
      const key = part.toLowerCase();
      if (!candidates.has(key)) candidates.set(key, { part, kind, contentType });
    };

    for (const name of archive.names()) {
      const lower = name.toLowerCase();
      if (/vbaProject\.bin$/.test(lower)) add(name, "vba");
      else if (/vbaProjectSignature\.bin$/.test(lower)) add(name, "vba");
      else if (/vbaData\.xml$/.test(lower)) add(name, "data");
      else if (/(^|\/)activex\//.test(lower)) add(name, "activex");
    }

    for (const [part, contentType] of state.contentTypes) {
      const lower = contentType.toLowerCase();
      if (lower.includes("vbaproject")) add(part, "vba", contentType);
      else if (lower.includes("macroenabled")) add(part, "data", contentType);
      else if (lower.includes("activex")) add(part, "activex", contentType);
    }

    let findings = 0;
    for (const candidate of candidates.values()) {
      findings += 1;
      if (findings > PART_FINDING_CAP) continue;
      const ruleId =
        candidate.kind === "activex"
          ? this.rules.macroActiveX
          : candidate.kind === "data"
            ? this.rules.macroVbaData
            : this.rules.macroVbaProject;
      this.recordFinding(recorder, {
        capability,
        ruleId,
        category: "hidden_content",
        severity: "high",
        title:
          candidate.kind === "activex"
            ? "ActiveX control part present"
            : candidate.kind === "data"
              ? "VBA macro metadata present"
              : "VBA macro project present",
        explanation:
          `${candidate.part} is a ${candidate.kind === "activex" ? "ActiveX control" : candidate.kind === "data" ? "macro metadata part" : "VBA macro project"}. Macros can run automatically when the file is opened, depending on the recipient's trust settings. Nothing was executed during inspection.` +
          (candidate.contentType ? ` Declared content type: ${candidate.contentType}.` : ""),
        evidence: [{ locator: candidate.part, excerpt: candidate.contentType ?? candidate.part }],
        recommendedAction:
          "Remove macros from files that do not need them, or deliver the macro-enabled file through a channel that expects it.",
        reviewRequired: true,
      });
    }
    if (candidates.size > PART_FINDING_CAP) {
      recorder.limitation(
        `${candidates.size} macro-related parts were found; only the first ${PART_FINDING_CAP} are listed`,
      );
    }

    if (findings > 0) {
      recorder.found(capability, `${findings} macro-related part(s)`);
      return;
    }
    recorder.passed(capability, "no VBA project or ActiveX parts");
  }

  /* ---------------------------------------------------------------- */
  /* XML well-formedness                                               */
  /* ---------------------------------------------------------------- */

  private async inspectXml(
    recorder: InspectionRecorder,
    archive: PackageReader,
    state: PackageState,
  ): Promise<void> {
    const capability = CAP.xml(this.id);
    const parts = archive.names().filter(isXmlPartName).sort();
    if (parts.length === 0) {
      recorder.skipped(capability, "the package contains no XML parts to verify");
      return;
    }

    let parsed = 0;
    let malformed = 0;
    let unreadable = 0;
    let skipped = 0;
    const targetXml = parts.slice(0, OOXML_XML_PART_CAP);
    if (parts.length > OOXML_XML_PART_CAP) {
      skipped += parts.length - OOXML_XML_PART_CAP;
      recorder.limitation(
        `the package contains ${parts.length} XML parts; only the first ${OOXML_XML_PART_CAP} were verified`,
      );
    }

    for (const part of targetXml) {
      if (state.duplicateNames.has(part.toLowerCase())) {
        skipped += 1;
        continue;
      }
      const read = await archive.readXml(part);
      if (read.kind === "ok") {
        parsed += 1;
        continue;
      }
      if (read.kind === "missing") {
        skipped += 1;
        continue;
      }
      if (read.kind === "too_large" || read.kind === "truncated") {
        skipped += 1;
        recorder.limitation(describeXmlRead(part, read));
        continue;
      }
      if (read.kind === "malformed") {
        malformed += 1;
        if (malformed > XML_FINDING_CAP) continue;
        this.recordFinding(recorder, {
          capability,
          ruleId: this.rules.xmlMalformed,
          category: "integrity",
          severity: "medium",
          title: `Malformed XML part: ${part}`,
          explanation:
            `${part} is not well-formed XML: ${read.message}. Properties that depend on this part are not trusted, and the part was not recovered silently.`,
          evidence: [{ locator: part, excerpt: read.excerpt }],
          recommendedAction: "Re-export the document; malformed package XML can be corruption or deliberate tampering.",
          reviewRequired: true,
          limitation: "malformed XML cannot be fully inspected",
        });
        continue;
      }
      unreadable += 1;
      if (unreadable > XML_FINDING_CAP) continue;
      this.recordFinding(recorder, {
        capability,
        ruleId: this.rules.xmlUnreadable,
        category: "integrity",
        severity: "medium",
        title: `XML part could not be read: ${part}`,
        explanation: `${describeXmlRead(part, read)}. The part was not inspected.`,
        evidence: [{ locator: part }],
        recommendedAction: "Re-export the document and inspect it again.",
        reviewRequired: true,
      });
    }

    if (malformed > 0 || unreadable > 0) {
      recorder.failed(
        capability,
        `${malformed + unreadable} XML part(s) could not be parsed (${parsed} parsed, ${skipped} skipped)`,
      );
      return;
    }
    if (skipped > 0) {
      recorder.skipped(capability, `${skipped} XML part(s) were not verified (size or count limit)`);
      return;
    }
    recorder.passed(capability, `${parsed} XML part(s) are well-formed`);
  }

  /* ---------------------------------------------------------------- */
  /* Small helpers                                                     */
  /* ---------------------------------------------------------------- */

  private recordFinding(
    recorder: InspectionRecorder,
    input: {
      capability: string;
      ruleId: string;
      category: FindingCategory;
      severity: Severity;
      title: string;
      explanation: string;
      evidence: { locator?: string; excerpt?: string }[];
      recommendedAction: string;
      reviewRequired?: boolean;
      limitation?: string;
    },
  ): void {
    recorder.recordFinding({
      capability: input.capability,
      ruleId: input.ruleId,
      category: input.category,
      severity: input.severity,
      title: input.title,
      explanation: input.explanation,
      evidence: input.evidence,
      recommendedAction: input.recommendedAction,
      reviewRequired: input.reviewRequired ?? false,
      ...(input.limitation !== undefined ? { limitation: input.limitation } : {}),
    });
  }

  private settleUnsupported(recorder: InspectionRecorder, capabilities: readonly string[]): void {
    for (const capability of capabilities) {
      recorder.unsupported(
        capability,
        `the package could not be read or verified as a ${this.format.display}; this check was not performed`,
      );
    }
  }

  private settleRestricted(
    recorder: InspectionRecorder,
    capabilities: readonly string[],
    status: "skipped" | "unsupported",
    detail: string,
  ): void {
    for (const capability of capabilities) {
      if (status === "skipped") recorder.skipped(capability, detail);
      else recorder.unsupported(capability, detail);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Format-specific constants and helpers                              */
/* ------------------------------------------------------------------ */

const WORD_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["t"]);
const WORD_DELETED_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["delText"]);
const EXCEL_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["t"]);
const POWERPOINT_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["t"]);
const NOTE_SKIP_ELEMENTS: ReadonlySet<string> = new Set(["fld", "sldNum"]);

/** Story parts that can carry visible text, revisions and hidden runs. */
const WORD_STORY_PART =
  /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/i;

/** Revision markers that mean content is still present as an unaccepted edit. */
const TRACKED_CHANGE_ELEMENTS: ReadonlySet<string> = new Set([
  "ins",
  "del",
  "moveFrom",
  "moveTo",
  "cellIns",
  "cellDel",
  "rPrChange",
  "pPrChange",
  "tblPrChange",
  "trPrChange",
  "tcPrChange",
  "sectPrChange",
  "numberingChange",
]);

function packageEntryList(archive: PackageReader): string {
  const names = archive.names().sort();
  const shown = names.slice(0, 8).join(", ");
  return names.length > 8 ? `${shown}, … (${names.length} entries)` : shown;
}

function storyLabel(part: string): string {
  return part.replace(/^word\//, "").replace(/\.xml$/i, "");
}

function relationshipTypeLabel(type: string): string {
  const slash = type.lastIndexOf("/");
  const tail = slash >= 0 ? type.slice(slash + 1) : type;
  return tail.length > 0 ? tail : "relationship";
}

function naturalCompare(left: string, right: string): number {
  return left.localeCompare(right, "en", { numeric: true });
}

function slideNumber(part: string): number {
  const match = /slide(\d+)\.xml$/i.exec(part);
  return match ? Number(match[1]) : 0;
}

function notesNumber(part: string): number {
  const match = /notesSlide(\d*)\.xml$/i.exec(part);
  return match && match[1] ? Number(match[1]) : 0;
}

/** Collect hidden-text runs with the text of the containing run. */
function collectHiddenTextRuns(root: XmlElement): { offset: number; text: string }[] {
  const hidden: { offset: number; text: string }[] = [];
  const visit = (element: XmlElement, runText: string): void => {
    const currentRunText = element.localName === "r" ? textContent(element) : runText;
    if (element.localName === "vanish" && xmlBoolean(attributeOf(element, "val"), true)) {
      hidden.push({ offset: element.offset, text: currentRunText });
      return;
    }
    for (const child of element.children) visit(child, currentRunText);
  };
  visit(root, "");
  return hidden;
}

/**
 * Text of descendant `textNames` elements, skipping subtrees whose local name
 * is in `skipNames` (used to ignore slide-number fields in notes).
 */
function collectTextExcluding(
  root: XmlElement,
  textNames: ReadonlySet<string>,
  skipNames: ReadonlySet<string>,
): string[] {
  const values: string[] = [];
  const stack: XmlElement[] = [root];
  while (stack.length > 0) {
    const element = stack.pop()!;
    if (skipNames.has(element.localName)) continue;
    if (textNames.has(element.localName)) {
      const text = element.text.trim();
      if (text.length > 0) values.push(text);
      continue;
    }
    for (let index = element.children.length - 1; index >= 0; index -= 1) {
      stack.push(element.children[index]!);
    }
  }
  return values;
}

/* ------------------------------------------------------------------ */
/* Public inspectors                                                 */
/* ------------------------------------------------------------------ */

export const docxInspector: Inspector = new OoxmlInspector(FORMATS.docx);
export const xlsxInspector: Inspector = new OoxmlInspector(FORMATS.xlsx);
export const pptxInspector: Inspector = new OoxmlInspector(FORMATS.pptx);
