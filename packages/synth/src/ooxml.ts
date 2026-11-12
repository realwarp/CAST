import { buildZip, type ZipEntrySpec, type ZipSpec } from "./zip.js";

/**
 * Synthetic Office Open XML packages (DOCX / XLSX / PPTX).
 *
 * The default output of `buildDocx` / `buildXlsx` / `buildPptx` is a structurally
 * honest OPC package: content types, package relationships, a main part and (for
 * the spreadsheet/presentation formats) the parts the main part points at.
 *
 * The `parts`, `removeParts`, `duplicateParts`, `mainRelationships`, macro and
 * embedded-object options let a fixture inject *real* conditions — a comment,
 * a tracked change, a hidden sheet, an external link, a macro project, a
 * duplicate entry — so the inspectors discover them instead of tests asserting
 * on hand-written findings. `zip` exposes the raw writer's overrides for
 * container-level abuse (trailing garbage, missing EOCD, encrypted entries).
 */

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const NS = {
  contentTypes: "http://schemas.openxmlformats.org/package/2006/content-types",
  relationships: "http://schemas.openxmlformats.org/package/2006/relationships",
  officeDocument: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  core: "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
  dc: "http://purl.org/dc/elements/1.1/",
  dcterms: "http://purl.org/dc/terms/",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
  word: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  sheet: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  presentation: "http://schemas.openxmlformats.org/presentationml/2006/main",
  drawing: "http://schemas.openxmlformats.org/drawingml/2006/main",
  extended: "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
  vt: "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes",
} as const;

const CT = {
  rels: "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
  core: "application/vnd.openxmlformats-package.core-properties+xml",
  app: "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  docxMain: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  docxMainMacro: "application/vnd.ms-word.document.macroEnabled.main+xml",
  docxComments: "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml",
  docxHeader: "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml",
  xlsxMain: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  xlsxMainMacro: "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
  xlsxSheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
  xlsxComments: "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml",
  xlsxThreadedComments:
    "application/vnd.ms-excel.threadedcomments+xml",
  xlsxPerson: "application/vnd.ms-excel.person+xml",
  pptxMain:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
  pptxMainMacro: "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
  pptxSlide: "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
  pptxNotes: "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
  pptxComments: "application/vnd.openxmlformats-officedocument.presentationml.comments+xml",
  pptxAuthors:
    "application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml",
  oleObject: "application/vnd.openxmlformats-officedocument.oleObject",
} as const;

/** Relationship type suffixes used by the fixtures. */
export const REL = {
  officeDocument: `${NS.officeDocument}/officeDocument`,
  core: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  app: `${NS.officeDocument}/extended-properties`,
  worksheet: `${NS.officeDocument}/worksheet`,
  slide: `${NS.officeDocument}/slide`,
  notesSlide: `${NS.officeDocument}/notesSlide`,
  comments: `${NS.officeDocument}/comments`,
  threadedComment: "http://schemas.microsoft.com/office/2017/10/relationships/threadedComment",
  person: "http://schemas.microsoft.com/office/2017/10/relationships/person",
  hyperlink: `${NS.officeDocument}/hyperlink`,
  header: `${NS.officeDocument}/header`,
  oleObject: `${NS.officeDocument}/oleObject`,
  package: `${NS.officeDocument}/package`,
  aFChunk: `${NS.officeDocument}/aFChunk`,
  vbaProject: `${NS.officeDocument}/vbaProject`,
  image: `${NS.officeDocument}/image`,
} as const;

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

export interface SynthPart {
  name: string;
  data: string | Uint8Array;
}

export interface SynthRelationship {
  id?: string;
  type: string;
  target: string;
  external?: boolean;
}

export interface SynthContentType {
  part: string;
  type: string;
}

export interface CorePropertiesSpec {
  creator?: string;
  lastModifiedBy?: string;
  created?: string;
  modified?: string;
  revision?: string;
  title?: string;
  subject?: string;
  keywords?: string;
  description?: string;
  category?: string;
  lastPrinted?: string;
}

export interface ExtendedPropertiesSpec {
  application?: string;
  appVersion?: string;
  company?: string;
  manager?: string;
  template?: string;
  totalTime?: string;
  pages?: string;
  words?: string;
  characters?: string;
}

export interface OoxmlCommonSpec {
  /** Core properties. `null` omits docProps/core.xml entirely. */
  core?: CorePropertiesSpec | null;
  /** Extended properties. `null` omits docProps/app.xml entirely. */
  app?: ExtendedPropertiesSpec | null;
  /** Extra parts, or replacements for default parts with the same name. */
  parts?: SynthPart[];
  /** Default part names to omit (case-insensitive). */
  removeParts?: string[];
  /** Duplicate a part; the copy is appended to the archive after the original. */
  duplicateParts?: { name: string; data?: string | Uint8Array }[];
  /** Extra relationships attached to the main part's relationship part. */
  mainRelationships?: SynthRelationship[];
  /** Extra content-type overrides. */
  contentTypes?: SynthContentType[];
  /** Override the main document content type (e.g. to pretend it is a different format). */
  mainContentType?: string;
  /** Replace [Content_Types].xml with arbitrary bytes (malformed-XML fixtures). */
  contentTypesXml?: string;
  /** Omit [Content_Types].xml. */
  omitContentTypes?: boolean;
  /** Omit the package root relationships part. */
  omitRootRels?: boolean;
  /** Point the package officeDocument relationship at a different target. */
  officeDocumentTarget?: string;
  /** Add a VBA project part (and declare the package as macro-enabled). */
  macros?: boolean;
  /** Add a VBA macro-metadata (vbaData.xml) part. */
  vbaData?: boolean;
  /** Add an ActiveX control part. */
  activeX?: boolean;
  /** Add an embedded OLE object part plus its relationship. */
  embeddedObject?: boolean;
  /** Add an altChunk (embedded document block) part plus its relationship. */
  altChunk?: boolean;
  /** Raw ZIP entry specs written after the assembled parts (duplicates, etc). */
  extraEntries?: ZipEntrySpec[];
  /** Per-part ZIP header overrides (encryption flag, lying sizes, foreign method). */
  zipEntryOverrides?: Record<string, Partial<ZipEntrySpec>>;
  /** ZIP-level overrides. */
  zip?: Omit<ZipSpec, "entries">;
}

/* ------------------------------------------------------------------ */
/* Metadata parts                                                      */
/* ------------------------------------------------------------------ */

function coreXml(spec: CorePropertiesSpec): string {
  const values: string[] = [];
  if (spec.title !== undefined) values.push(`<dc:title>${escapeText(spec.title)}</dc:title>`);
  if (spec.subject !== undefined) values.push(`<dc:subject>${escapeText(spec.subject)}</dc:subject>`);
  if (spec.creator !== undefined) values.push(`<dc:creator>${escapeText(spec.creator)}</dc:creator>`);
  if (spec.keywords !== undefined) values.push(`<cp:keywords>${escapeText(spec.keywords)}</cp:keywords>`);
  if (spec.description !== undefined) {
    values.push(`<dc:description>${escapeText(spec.description)}</dc:description>`);
  }
  if (spec.lastModifiedBy !== undefined) {
    values.push(`<cp:lastModifiedBy>${escapeText(spec.lastModifiedBy)}</cp:lastModifiedBy>`);
  }
  if (spec.revision !== undefined) {
    values.push(`<cp:revision>${escapeText(spec.revision)}</cp:revision>`);
  }
  if (spec.created !== undefined) {
    values.push(`<dcterms:created>${escapeText(spec.created)}</dcterms:created>`);
  }
  if (spec.modified !== undefined) {
    values.push(`<dcterms:modified>${escapeText(spec.modified)}</dcterms:modified>`);
  }
  if (spec.lastPrinted !== undefined) {
    values.push(`<cp:lastPrinted>${escapeText(spec.lastPrinted)}</cp:lastPrinted>`);
  }
  if (spec.category !== undefined) values.push(`<cp:category>${escapeText(spec.category)}</cp:category>`);
  return (
    `${XML_HEADER}\n` +
    `<cp:coreProperties xmlns:cp="${NS.core}" xmlns:dc="${NS.dc}" xmlns:dcterms="${NS.dcterms}" xmlns:xsi="${NS.xsi}">` +
    values.join("") +
    `</cp:coreProperties>`
  );
}

function appXml(spec: ExtendedPropertiesSpec): string {
  const values: string[] = [];
  if (spec.template !== undefined) values.push(`<Template>${escapeText(spec.template)}</Template>`);
  if (spec.totalTime !== undefined) values.push(`<TotalTime>${escapeText(spec.totalTime)}</TotalTime>`);
  if (spec.pages !== undefined) values.push(`<Pages>${escapeText(spec.pages)}</Pages>`);
  if (spec.words !== undefined) values.push(`<Words>${escapeText(spec.words)}</Words>`);
  if (spec.characters !== undefined) {
    values.push(`<Characters>${escapeText(spec.characters)}</Characters>`);
  }
  if (spec.application !== undefined) {
    values.push(`<Application>${escapeText(spec.application)}</Application>`);
  }
  if (spec.appVersion !== undefined) values.push(`<AppVersion>${escapeText(spec.appVersion)}</AppVersion>`);
  if (spec.company !== undefined) values.push(`<Company>${escapeText(spec.company)}</Company>`);
  if (spec.manager !== undefined) values.push(`<Manager>${escapeText(spec.manager)}</Manager>`);
  return (
    `${XML_HEADER}\n` +
    `<Properties xmlns="${NS.extended}" xmlns:vt="${NS.vt}">` +
    values.join("") +
    `</Properties>`
  );
}

/* ------------------------------------------------------------------ */
/* Assembly                                                            */
/* ------------------------------------------------------------------ */

interface AssemblyInput {
  mainPart: string;
  mainContentType: string;
  /** Default parts, in writing order. */
  parts: SynthPart[];
  /** Content types declared with Override elements. */
  overrides: SynthContentType[];
  rootRels: SynthRelationship[];
  mainRels: SynthRelationship[];
  /** Relationship part that owns `mainRels`. */
  mainRelsPart: string;
}

function relationshipXml(id: string, relationship: SynthRelationship): string {
  const mode = relationship.external ? ' TargetMode="External"' : "";
  return `<Relationship Id="${escapeAttribute(id)}" Type="${escapeAttribute(relationship.type)}" Target="${escapeAttribute(relationship.target)}"${mode}/>`;
}

function relsXml(relationships: SynthRelationship[]): string {
  const body = relationships
    .map((relationship, index) => relationshipXml(relationship.id ?? `rId${index + 1}`, relationship))
    .join("");
  return `${XML_HEADER}\n<Relationships xmlns="${NS.relationships}">${body}</Relationships>`;
}

function contentTypesXml(
  overrides: SynthContentType[],
  mainPart: string,
  mainContentType: string,
): string {
  const seen = new Set<string>();
  const body: string[] = [];
  for (const override of overrides) {
    const key = override.part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    body.push(
      `<Override PartName="/${escapeAttribute(override.part)}" ContentType="${escapeAttribute(override.type)}"/>`,
    );
  }
  if (!seen.has(mainPart.toLowerCase())) {
    body.push(
      `<Override PartName="/${escapeAttribute(mainPart)}" ContentType="${escapeAttribute(mainContentType)}"/>`,
    );
  }
  return (
    `${XML_HEADER}\n` +
    `<Types xmlns="${NS.contentTypes}">` +
    `<Default Extension="rels" ContentType="${CT.rels}"/>` +
    `<Default Extension="xml" ContentType="${CT.xml}"/>` +
    `<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>` +
    body.join("") +
    `</Types>`
  );
}

function assemble(input: AssemblyInput, spec: OoxmlCommonSpec): Buffer {
  const parts: SynthPart[] = [];
  const byName = new Map<string, number>();
  const push = (part: SynthPart): void => {
    const key = part.name.toLowerCase();
    const existing = byName.get(key);
    if (existing !== undefined) {
      parts[existing] = part;
      return;
    }
    byName.set(key, parts.length);
    parts.push(part);
  };

  const overrides: SynthContentType[] = [...input.overrides];
  const rootRels = [...input.rootRels];
  const mainRels = [...input.mainRels];

  for (const part of input.parts) push(part);

  if (spec.core !== null) {
    push({ name: "docProps/core.xml", data: coreXml(spec.core ?? DEFAULT_CORE) });
    overrides.push({ part: "docProps/core.xml", type: CT.core });
    rootRels.push({ id: "rIdCore", type: REL.core, target: "docProps/core.xml" });
  }
  if (spec.app !== null) {
    push({ name: "docProps/app.xml", data: appXml(spec.app ?? DEFAULT_APP) });
    overrides.push({ part: "docProps/app.xml", type: CT.app });
    rootRels.push({ id: "rIdApp", type: REL.app, target: "docProps/app.xml" });
  }

  if (spec.macros) {
    const macroPart = input.mainPart.startsWith("xl/")
      ? "xl/vbaProject.bin"
      : input.mainPart.startsWith("ppt/")
        ? "ppt/vbaProject.bin"
        : "word/vbaProject.bin";
    push({ name: macroPart, data: Buffer.from("SYNTHETIC-VBA-PROJECT", "utf8") });
    overrides.push({ part: macroPart, type: "application/vnd.ms-office.vbaProject" });
    mainRels.push({ id: "rIdVba", type: REL.vbaProject, target: macroPart.split("/").pop()! });
  }
  if (spec.vbaData) {
    const dataPart = input.mainPart.startsWith("xl/")
      ? "xl/vbaData.xml"
      : "word/vbaData.xml";
    push({
      name: dataPart,
      data: `${XML_HEADER}\n<wne:vbaSuppData xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml"/>`,
    });
    overrides.push({ part: dataPart, type: "application/vnd.ms-word.vbaData+xml" });
  }
  if (spec.activeX) {
    const activeXPart = input.mainPart.startsWith("xl/")
      ? "xl/activeX/activeX1.xml"
      : "word/activeX/activeX1.xml";
    push({
      name: activeXPart,
      data: `${XML_HEADER}\n<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX" classid="{00000000-0000-0000-0000-000000000000}"/>`,
    });
    overrides.push({ part: activeXPart, type: "application/vnd.ms-office.activeX+xml" });
  }
  if (spec.embeddedObject) {
    const dir = input.mainPart.startsWith("xl/")
      ? "xl/embeddings"
      : input.mainPart.startsWith("ppt/")
        ? "ppt/embeddings"
        : "word/embeddings";
    const part = `${dir}/oleObject1.bin`;
    push({ name: part, data: Buffer.from("SYNTHETIC-OLE-OBJECT", "utf8") });
    overrides.push({ part, type: CT.oleObject });
    mainRels.push({ id: "rIdOle", type: REL.oleObject, target: `embeddings/oleObject1.bin` });
  }
  if (spec.altChunk) {
    push({ name: "word/chunk1.html", data: "<html><body>chunk</body></html>" });
    overrides.push({ part: "word/chunk1.html", type: "text/html" });
    mainRels.push({ id: "rIdChunk", type: REL.aFChunk, target: "chunk1.html" });
  }

  for (const relationship of spec.mainRelationships ?? []) mainRels.push(relationship);
  for (const part of spec.parts ?? []) push(part);
  for (const override of spec.contentTypes ?? []) overrides.push(override);

  const removed = new Set((spec.removeParts ?? []).map((name) => name.toLowerCase()));

  // Relationship parts are generated last so caller relationships are included.
  push({ name: input.mainRelsPart, data: relsXml(mainRels) });
  push({ name: "_rels/.rels", data: relsXml(rootRels) });

  const mainContentType = spec.mainContentType ?? input.mainContentType;
  if (spec.contentTypesXml !== undefined) {
    push({ name: "[Content_Types].xml", data: spec.contentTypesXml });
  } else if (!spec.omitContentTypes) {
    push({
      name: "[Content_Types].xml",
      data: contentTypesXml(overrides, input.mainPart, mainContentType),
    });
  }

  if (spec.omitRootRels) {
    removed.add("_rels/.rels");
  }

  const written: SynthPart[] = [];
  for (const part of parts) {
    if (removed.has(part.name.toLowerCase())) continue;
    written.push(part);
  }

  const entries: ZipEntrySpec[] = written.map((part) => {
    const override = spec.zipEntryOverrides?.[part.name];
    return override ? { name: part.name, data: part.data, ...override } : { name: part.name, data: part.data };
  });

  for (const duplicate of spec.duplicateParts ?? []) {
    const existing = written.find(
      (part) => part.name.toLowerCase() === duplicate.name.toLowerCase(),
    );
    const data = duplicate.data ?? existing?.data ?? "";
    entries.push({ name: duplicate.name, data });
  }
  for (const extra of spec.extraEntries ?? []) entries.push(extra);

  return buildZip({ entries, ...(spec.zip ?? {}) });
}

const DEFAULT_CORE: CorePropertiesSpec = {
  creator: "CAST Synth",
  created: "2024-01-01T00:00:00Z",
  modified: "2024-01-01T00:00:00Z",
};

const DEFAULT_APP: ExtendedPropertiesSpec = {
  application: "CAST Synth",
  appVersion: "1.0",
};

/* ------------------------------------------------------------------ */
/* DOCX                                                                */
/* ------------------------------------------------------------------ */

export interface DocxCommentSpec {
  id?: number;
  author?: string;
  date?: string;
  text: string;
}

export interface DocxTrackedChangeSpec {
  author?: string;
  date?: string;
  insertedText?: string;
  deletedText?: string;
}

export interface DocxSpec extends OoxmlCommonSpec {
  /** Body text (a plain paragraph). */
  text?: string;
  /** Number of body paragraphs to write. */
  paragraphs?: number;
  hiddenText?: string;
  trackedChange?: DocxTrackedChangeSpec;
  comments?: DocxCommentSpec[];
  /** Add a header part carrying this text. */
  headerText?: string;
  /** Kill the document.xml well-formedness (injection fixtures). */
  documentXml?: string;
}

export function buildDocx(spec: DocxSpec = {}): Buffer {
  const paragraphs: string[] = [];
  const count = spec.paragraphs ?? 1;
  for (let index = 0; index < count; index += 1) {
    const text = index === 0 && spec.text !== undefined ? spec.text : `Paragraph ${index + 1}`;
    paragraphs.push(`<w:p><w:r><w:t>${escapeText(text)}</w:t></w:r></w:p>`);
  }
  if (spec.hiddenText !== undefined) {
    paragraphs.push(
      `<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>${escapeText(spec.hiddenText)}</w:t></w:r></w:p>`,
    );
  }
  if (spec.trackedChange) {
    const change = spec.trackedChange;
    const author = escapeAttribute(change.author ?? "Synth Author");
    const date = escapeAttribute(change.date ?? "2024-02-03T04:05:06Z");
    const runs: string[] = [];
    if (change.insertedText !== undefined) {
      runs.push(
        `<w:ins w:id="1" w:author="${author}" w:date="${date}"><w:r><w:t>${escapeText(change.insertedText)}</w:t></w:r></w:ins>`,
      );
    }
    if (change.deletedText !== undefined) {
      runs.push(
        `<w:del w:id="2" w:author="${author}" w:date="${date}"><w:r><w:delText>${escapeText(change.deletedText)}</w:delText></w:r></w:del>`,
      );
    }
    if (runs.length === 0) {
      runs.push(
        `<w:ins w:id="1" w:author="${author}" w:date="${date}"><w:r><w:t>inserted</w:t></w:r></w:ins>`,
      );
    }
    paragraphs.push(`<w:p>${runs.join("")}</w:p>`);
  }

  const documentXml =
    spec.documentXml ??
    `${XML_HEADER}\n` +
      `<w:document xmlns:w="${NS.word}"><w:body>` +
      paragraphs.join("") +
      `<w:sectPr/></w:body></w:document>`;

  const parts: SynthPart[] = [{ name: "word/document.xml", data: documentXml }];
  const mainRels: SynthRelationship[] = [];
  const overrides: SynthContentType[] = [];

  if (spec.headerText !== undefined) {
    parts.push({
      name: "word/header1.xml",
      data:
        `${XML_HEADER}\n` +
        `<w:hdr xmlns:w="${NS.word}"><w:p><w:r><w:t>${escapeText(spec.headerText)}</w:t></w:r></w:p></w:hdr>`,
    });
    overrides.push({ part: "word/header1.xml", type: CT.docxHeader });
    mainRels.push({ id: "rIdHeader", type: REL.header, target: "header1.xml" });
  }

  if (spec.comments && spec.comments.length > 0) {
    const comments = spec.comments
      .map((comment, index) => {
        const id = comment.id ?? index;
        const author = escapeAttribute(comment.author ?? "Synth Reviewer");
        const date = escapeAttribute(comment.date ?? "2024-02-03T04:05:06Z");
        return `<w:comment w:id="${id}" w:author="${author}" w:date="${date}"><w:p><w:r><w:t>${escapeText(comment.text)}</w:t></w:r></w:p></w:comment>`;
      })
      .join("");
    parts.push({
      name: "word/comments.xml",
      data: `${XML_HEADER}\n<w:comments xmlns:w="${NS.word}">${comments}</w:comments>`,
    });
    overrides.push({ part: "word/comments.xml", type: CT.docxComments });
    mainRels.push({ id: "rIdComments", type: REL.comments, target: "comments.xml" });
  }

  return assemble(
    {
      mainPart: "word/document.xml",
      mainContentType: spec.macros ? CT.docxMainMacro : CT.docxMain,
      parts,
      overrides,
      rootRels: [
        {
          id: "rId1",
          type: REL.officeDocument,
          target: spec.officeDocumentTarget ?? "word/document.xml",
        },
      ],
      mainRels,
      mainRelsPart: "word/_rels/document.xml.rels",
    },
    spec,
  );
}

/* ------------------------------------------------------------------ */
/* XLSX                                                                */
/* ------------------------------------------------------------------ */

export interface XlsxSheetSpec {
  name?: string;
  /** "hidden" or "veryHidden". */
  state?: "hidden" | "veryHidden";
  text?: string;
  hiddenRows?: number[];
  hiddenColumns?: { min: number; max?: number }[];
}

export interface XlsxCommentSpec {
  ref: string;
  author?: string;
  text: string;
}

export interface XlsxSpec extends OoxmlCommonSpec {
  sheets?: XlsxSheetSpec[];
  comments?: XlsxCommentSpec[];
  /** Write comments as modern threaded comments instead of legacy notes. */
  threadedComments?: { ref: string; person: string; text: string }[];
  /** Kill the workbook.xml well-formedness. */
  workbookXml?: string;
}

function worksheetXml(sheet: XlsxSheetSpec): string {
  const cols: string[] = [];
  for (const column of sheet.hiddenColumns ?? []) {
    cols.push(
      `<col min="${column.min}" max="${column.max ?? column.min}" hidden="1"/>`,
    );
  }
  const rows: string[] = [];
  const hidden = new Set(sheet.hiddenRows ?? []);
  const rowCount = hidden.size > 0 ? Math.max(...hidden) : 1;
  for (let row = 1; row <= rowCount; row += 1) {
    const attributes = hidden.has(row) ? ` hidden="1"` : "";
    const value = row === 1 && sheet.text !== undefined ? sheet.text : `Cell ${row}`;
    rows.push(
      `<row r="${row}"${attributes}><c r="A${row}" t="inlineStr"><is><t>${escapeText(value)}</t></is></c></row>`,
    );
  }
  return (
    `${XML_HEADER}\n` +
    `<worksheet xmlns="${NS.sheet}">` +
    (cols.length > 0 ? `<cols>${cols.join("")}</cols>` : "") +
    `<sheetData>${rows.join("")}</sheetData>` +
    `</worksheet>`
  );
}

export function buildXlsx(spec: XlsxSpec = {}): Buffer {
  const sheets = spec.sheets ?? [{ name: "Sheet1", text: "Hello" }];
  const parts: SynthPart[] = [];
  const mainRels: SynthRelationship[] = [];
  const overrides: SynthContentType[] = [];

  const sheetXml: string[] = [];
  for (let index = 0; index < sheets.length; index += 1) {
    const sheet = sheets[index]!;
    const part = `xl/worksheets/sheet${index + 1}.xml`;
    parts.push({ name: part, data: worksheetXml(sheet) });
    overrides.push({ part, type: CT.xlsxSheet });
    mainRels.push({
      id: `rId${index + 1}`,
      type: REL.worksheet,
      target: `worksheets/sheet${index + 1}.xml`,
    });
    const state = sheet.state ? ` state="${sheet.state}"` : "";
    sheetXml.push(
      `<sheet name="${escapeAttribute(sheet.name ?? `Sheet${index + 1}`)}" sheetId="${index + 1}"${state} r:id="rId${index + 1}"/>`,
    );
  }

  const workbookXml =
    spec.workbookXml ??
    `${XML_HEADER}\n` +
      `<workbook xmlns="${NS.sheet}" xmlns:r="${NS.officeDocument}"><sheets>${sheetXml.join("")}</sheets></workbook>`;
  parts.unshift({ name: "xl/workbook.xml", data: workbookXml });

  if (spec.comments && spec.comments.length > 0) {
    const authors: string[] = [];
    const authorIndex = new Map<string, number>();
    const commentXml: string[] = [];
    for (const comment of spec.comments) {
      const author = comment.author ?? "Synth Reviewer";
      let index = authorIndex.get(author);
      if (index === undefined) {
        index = authors.length;
        authorIndex.set(author, index);
        authors.push(author);
      }
      commentXml.push(
        `<comment ref="${escapeAttribute(comment.ref)}" authorId="${index}"><text><r><t>${escapeText(comment.text)}</t></r></text></comment>`,
      );
    }
    parts.push({
      name: "xl/comments1.xml",
      data:
        `${XML_HEADER}\n` +
        `<comments xmlns="${NS.sheet}"><authors>${authors.map((author) => `<author>${escapeText(author)}</author>`).join("")}</authors>` +
        `<commentList>${commentXml.join("")}</commentList></comments>`,
    });
    overrides.push({ part: "xl/comments1.xml", type: CT.xlsxComments });
    mainRels.push({ id: "rIdComments", type: REL.comments, target: "comments1.xml" });
  }

  if (spec.threadedComments && spec.threadedComments.length > 0) {
    const people = [...new Set(spec.threadedComments.map((comment) => comment.person))];
    const personIdOf = (person: string): string => {
      const index = people.indexOf(person);
      const suffix = (index + 1).toString(16).padStart(12, "0");
      return `{11111111-2222-3333-4444-${suffix}}`;
    };
    parts.push({
      name: "xl/threadedComments/threadedComment1.xml",
      data:
        `${XML_HEADER}\n` +
        `<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">` +
        spec.threadedComments
          .map(
            (comment) =>
              `<threadedComment ref="${escapeAttribute(comment.ref)}" personId="${personIdOf(comment.person)}" dT="2024-02-03T04:05:06Z" id="{aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee}"><text>${escapeText(comment.text)}</text></threadedComment>`,
          )
          .join("") +
        `</ThreadedComments>`,
    });
    parts.push({
      name: "xl/persons/person.xml",
      data:
        `${XML_HEADER}\n` +
        `<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">` +
        people
          .map(
            (person) =>
              `<person displayName="${escapeAttribute(person)}" id="${personIdOf(person)}" userId="${escapeAttribute(person)}" providerId="None"/>`,
          )
          .join("") +
        `</personList>`,
    });
    overrides.push({
      part: "xl/threadedComments/threadedComment1.xml",
      type: CT.xlsxThreadedComments,
    });
    overrides.push({ part: "xl/persons/person.xml", type: CT.xlsxPerson });
    mainRels.push({
      id: "rIdThreadedComments",
      type: REL.threadedComment,
      target: "threadedComments/threadedComment1.xml",
    });
    mainRels.push({ id: "rIdPersons", type: REL.person, target: "persons/person.xml" });
  }

  return assemble(
    {
      mainPart: "xl/workbook.xml",
      mainContentType: spec.macros ? CT.xlsxMainMacro : CT.xlsxMain,
      parts,
      overrides,
      rootRels: [
        {
          id: "rId1",
          type: REL.officeDocument,
          target: spec.officeDocumentTarget ?? "xl/workbook.xml",
        },
      ],
      mainRels,
      mainRelsPart: "xl/_rels/workbook.xml.rels",
    },
    spec,
  );
}

/* ------------------------------------------------------------------ */
/* PPTX                                                                */
/* ------------------------------------------------------------------ */

export interface PptxCommentSpec {
  author?: string;
  text: string;
  date?: string;
}

export interface PptxSlideSpec {
  text?: string;
  hidden?: boolean;
  notes?: string;
  comments?: PptxCommentSpec[];
}

export interface PptxSpec extends OoxmlCommonSpec {
  slides?: PptxSlideSpec[];
  /** Kill the presentation.xml well-formedness. */
  presentationXml?: string;
}

function textBody(text: string): string {
  return (
    `<p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeText(text)}</a:t></a:r></a:p></p:txBody>`
  );
}

function slideXml(slide: PptxSlideSpec): string {
  const show = slide.hidden ? ' show="0"' : "";
  return (
    `${XML_HEADER}\n` +
    `<p:sld xmlns:a="${NS.drawing}" xmlns:p="${NS.presentation}"${show}>` +
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>` +
    textBody(slide.text ?? "Slide text") +
    `</p:sp></p:spTree></p:cSld></p:sld>`
  );
}

function notesSlideXml(text: string): string {
  return (
    `${XML_HEADER}\n` +
    `<p:notes xmlns:a="${NS.drawing}" xmlns:p="${NS.presentation}">` +
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>` +
    textBody(text) +
    `</p:sp>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Slide Number"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>` +
    `<p:txBody><a:bodyPr/><a:p><a:fld id="{00000000-0000-0000-0000-000000000000}" type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody>` +
    `</p:sp></p:spTree></p:cSld></p:notes>`
  );
}

export function buildPptx(spec: PptxSpec = {}): Buffer {
  const slides = spec.slides ?? [{ text: "Slide one" }];
  const parts: SynthPart[] = [];
  const mainRels: SynthRelationship[] = [];
  const overrides: SynthContentType[] = [];
  const slideIds: string[] = [];

  let relationshipIndex = 1;
  for (let index = 0; index < slides.length; index += 1) {
    const slide = slides[index]!;
    const slidePart = `ppt/slides/slide${index + 1}.xml`;
    parts.push({ name: slidePart, data: slideXml(slide) });
    overrides.push({ part: slidePart, type: CT.pptxSlide });
    mainRels.push({
      id: `rId${relationshipIndex}`,
      type: REL.slide,
      target: `slides/slide${index + 1}.xml`,
    });
    slideIds.push(`<p:sldId id="${255 + index + 1}" r:id="rId${relationshipIndex}"/>`);
    relationshipIndex += 1;

    if (slide.notes !== undefined) {
      const notesPart = `ppt/notesSlides/notesSlide${index + 1}.xml`;
      parts.push({ name: notesPart, data: notesSlideXml(slide.notes) });
      overrides.push({ part: notesPart, type: CT.pptxNotes });
      mainRels.push({
        id: `rId${relationshipIndex}`,
        type: REL.notesSlide,
        target: `notesSlides/notesSlide${index + 1}.xml`,
      });
      relationshipIndex += 1;
    }
  }

  const presentationXml =
    spec.presentationXml ??
    `${XML_HEADER}\n` +
      `<p:presentation xmlns:a="${NS.drawing}" xmlns:r="${NS.officeDocument}" xmlns:p="${NS.presentation}">` +
      `<p:sldIdLst>${slideIds.join("")}</p:sldIdLst>` +
      `<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>` +
      `</p:presentation>`;
  parts.unshift({ name: "ppt/presentation.xml", data: presentationXml });

  const allComments: PptxCommentSpec[] = [];
  for (const slide of slides) {
    for (const comment of slide.comments ?? []) allComments.push(comment);
  }
  if (allComments.length > 0) {
    const authors: string[] = [];
    const authorIndex = new Map<string, number>();
    const commentXml: string[] = [];
    for (const comment of allComments) {
      const author = comment.author ?? "Synth Reviewer";
      let index = authorIndex.get(author);
      if (index === undefined) {
        index = authors.length;
        authorIndex.set(author, index);
        authors.push(author);
      }
      commentXml.push(
        `<p:cm authorId="${index}" dt="${escapeAttribute(comment.date ?? "2024-02-03T04:05:06Z")}" idx="1"><p:pos x="10" y="10"/><p:text>${escapeText(comment.text)}</p:text></p:cm>`,
      );
    }
    parts.push({
      name: "ppt/comments/comment1.xml",
      data: `${XML_HEADER}\n<p:cmLst xmlns:p="${NS.presentation}">${commentXml.join("")}</p:cmLst>`,
    });
    overrides.push({ part: "ppt/comments/comment1.xml", type: CT.pptxComments });
    mainRels.push({ id: "rIdComments", type: REL.comments, target: "comments/comment1.xml" });

    parts.push({
      name: "ppt/commentAuthors.xml",
      data:
        `${XML_HEADER}\n` +
        `<p:cmAuthorLst xmlns:p="${NS.presentation}">` +
        authors
          .map((author, index) => `<p:cmAuthor id="${index}" name="${escapeAttribute(author)}" initials="S" lastIdx="1" clrIdx="0"/>`)
          .join("") +
        `</p:cmAuthorLst>`,
    });
    overrides.push({ part: "ppt/commentAuthors.xml", type: CT.pptxAuthors });
    mainRels.push({ id: "rIdAuthors", type: REL.comments, target: "commentAuthors.xml" });
  }

  return assemble(
    {
      mainPart: "ppt/presentation.xml",
      mainContentType: spec.macros ? CT.pptxMainMacro : CT.pptxMain,
      parts,
      overrides,
      rootRels: [
        {
          id: "rId1",
          type: REL.officeDocument,
          target: spec.officeDocumentTarget ?? "ppt/presentation.xml",
        },
      ],
      mainRels,
      mainRelsPart: "ppt/_rels/presentation.xml.rels",
    },
    spec,
  );
}
