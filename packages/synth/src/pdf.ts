/**
 * Synthetic PDF builder for inspector fixtures and the demo delivery
 * (docs/DECISIONS.md D10, D11).
 *
 * `buildPdf(spec)` emits a spec-conforming PDF with a real cross-reference
 * table, then applies the requested structural or content overrides. Fixtures
 * are built in code, never shipped as binary blobs, so every adversarial case
 * in the inspector tests is explicit and reviewable.
 *
 * Scope:
 * - Content: pages, text, annotations (including FileAttachment / hidden /
 *   scripted), AcroForm fields, embedded files, document/catalog/page
 *   JavaScript, XMP metadata, OpenAction variants.
 * - Structure: missing EOF, missing/broken startxref, leading/trailing bytes,
 *   incremental revision, orphan object stream, dangling Info reference.
 * - Encryption: real R3/V2 (128-bit RC4) with an empty user password, plus a
 *   deliberately invalid encryption dictionary for the fail-closed path.
 *
 * The encryption fixture intentionally supports password-protected documents
 * with no strings or streams outside the encryption dictionary. Combining
 * `encryption` with content that would need per-object encryption throws,
 * rather than emitting a PDF that lies about being encrypted.
 */
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";

export interface SimplePdfOptions {
  /** Document title, written to the Info dictionary (/Title). */
  title?: string;
  /** Producer string, written to the Info dictionary (/Producer). */
  producer?: string;
}

export type PdfOpenActionSpec =
  | { kind: "destination"; page?: number }
  | { kind: "javascript"; js: string }
  | { kind: "launch"; file: string }
  | { kind: "uri"; uri: string }
  | { kind: "named"; name: string };

export interface PdfAnnotationSpec {
  /** PDF annotation subtype, e.g. "Text", "Square", "FileAttachment", "Screen". */
  subtype: string;
  rect?: readonly [number, number, number, number];
  contents?: string;
  title?: string;
  /** Sets the Hidden annotation flag (bit 2). */
  hidden?: boolean;
  /** JavaScript action(s) attached to the annotation. Defaults to the "U" event. */
  javascript?: string | readonly { event: string; js: string }[];
  /** FileAttachment payload: names and content are synthetic, never executed. */
  attachment?: { name: string; description?: string; content?: string };
}

export interface PdfFormFieldSpec {
  name: string;
  value?: string;
  /** Keystroke (/K) JavaScript action. */
  keystrokeJs?: string;
}

export interface PdfInfoSpec {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: string;
  modDate?: string;
}

export interface PdfEncryptionSpec {
  /** User password; empty means "opens without a password". */
  userPassword?: string;
  ownerPassword?: string;
  /** PDF permission flags (/P). Defaults to -44. */
  permissions?: number;
}

export interface PdfSpec {
  /** Text drawn on the first page. */
  text?: string;
  /** Number of pages. Defaults to 1. */
  pages?: number;
  /** Emit page content streams. Set false for string-free documents. */
  content?: boolean;
  /** Info dictionary fields. Omit for a document without an Info dictionary. */
  info?: PdfInfoSpec;
  openAction?: PdfOpenActionSpec;
  /** JavaScript in the catalog /AA /WC (will-close) additional action. */
  catalogJs?: string;
  /** Named scripts in the catalog /Names/JavaScript name tree. */
  javascriptNames?: readonly { name: string; js: string }[];
  /** Files attached through the catalog /Names/EmbeddedFiles name tree. */
  embeddedFiles?: readonly { name: string; description?: string; content?: string }[];
  /** Raw XMP packet written to the catalog /Metadata stream. */
  xmp?: string;
  /** Annotations on the first page. */
  annotations?: readonly PdfAnnotationSpec[];
  /** Interactive AcroForm text fields on the first page. */
  formFields?: readonly PdfFormFieldSpec[];
  /** Raw XFA XML written to the AcroForm /XFA entry. */
  xfa?: string;
  /** An embedded-file stream not referenced by any file spec (lexical-only marker). */
  orphanEmbeddedFile?: { content?: string };
  /** Additional action on the first page (/O = open, /C = close). */
  pageAction?: { event: "O" | "C"; js: string };

  /** Write a startxref offset that does not point at the xref table. */
  corruptStartXref?: boolean;
  /** Omit the final %%EOF marker. */
  omitEof?: boolean;
  /** Omit the startxref line entirely. */
  omitStartxref?: boolean;
  /** Non-whitespace bytes appended after the final %%EOF. */
  trailingGarbage?: string;
  /** Bytes prepended before the %PDF- header. */
  leadingGarbage?: string;
  /** Add an invalid /Encrypt dictionary so the parser demands a password. */
  fakeEncrypt?: boolean;
  /** Point the trailer /Info at a nonexistent object. */
  brokenInfo?: boolean;
  /** Add an unreferenced compressed object stream while keeping a classic xref. */
  orphanObjStm?: boolean;
  /** Append a valid incremental-update section with a second %%EOF. */
  incrementalRevision?: boolean;
  /** Real R3/V2 encryption with an empty user password. */
  encryption?: PdfEncryptionSpec;
}

/** PDF literal-string escaping: parentheses, backslash, CR and LF. */
function escapePdfString(s: string): string {
  let out = "";
  for (const ch of s) {
    if (ch === "(" || ch === ")") out += `\\${ch}`;
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\n") out += "\\n";
    else out += ch;
  }
  return out;
}

function literal(value: string): string {
  return `(${escapePdfString(value)})`;
}

/** One PDF object body; Buffers carry binary streams unchanged. */
type PdfObjectBody = string | Buffer;

class PdfBuilder {
  private readonly objects: (PdfObjectBody | null)[] = [];

  alloc(): number {
    this.objects.push(null);
    return this.objects.length;
  }

  set(objectNumber: number, body: PdfObjectBody): void {
    this.objects[objectNumber - 1] = body;
  }

  ref(objectNumber: number): string {
    return `${objectNumber} 0 R`;
  }

  /** Serialize document objects with a classic cross-reference table. */
  serialize(
    trailer: string,
    options: { omitEof?: boolean; omitStartxref?: boolean; corruptStartXref?: boolean },
  ): { buffer: Buffer; xrefOffset: number } {
    const chunks: Buffer[] = [];
    let length = 0;
    const push = (data: string | Buffer): void => {
      const buffer = typeof data === "string" ? Buffer.from(data, "latin1") : data;
      chunks.push(buffer);
      length += buffer.length;
    };

    const offsets: number[] = [];
    push("%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n");
    this.objects.forEach((body, index) => {
      if (body === null) throw new Error(`object ${index + 1} was allocated but never set`);
      offsets.push(length);
      push(`${index + 1} 0 obj\n`);
      push(body);
      push("\nendobj\n");
    });

    const xrefOffset = length;
    let xref = `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
      xref += `${offset.toString().padStart(10, "0")} 00000 n \n`;
    }
    push(xref);
    push(`trailer\n<< /Size ${this.objects.length + 1}${trailer} >>\n`);
    if (!options.omitStartxref) {
      const pointer = options.corruptStartXref ? xrefOffset + 17 : xrefOffset;
      push(`startxref\n${pointer}\n`);
    }
    if (!options.omitEof) push("%%EOF\n");
    return { buffer: Buffer.concat(chunks), xrefOffset };
  }
}

/* ------------------------------------------------------------------ */
/* R3/V2 (128-bit RC4) encryption for fixtures                         */
/* ------------------------------------------------------------------ */

const PASSWORD_PADDING = Buffer.from(
  "28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A",
  "hex",
);

function padPassword(password: string): Buffer {
  const raw = Buffer.from(password, "latin1").subarray(0, 32);
  const padded = Buffer.alloc(32);
  raw.copy(padded, 0);
  PASSWORD_PADDING.copy(padded, raw.length, 0, 32 - raw.length);
  return padded;
}

function md5(...parts: Buffer[]): Buffer {
  const hash = createHash("md5");
  for (const part of parts) hash.update(part);
  return hash.digest();
}

function int32le(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32LE(value, 0);
  return buffer;
}

function rc4(key: Buffer, data: Buffer): Buffer {
  const state = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) state[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + state[i]! + key[i % key.length]!) & 0xff;
    const swap = state[i]!;
    state[i] = state[j]!;
    state[j] = swap;
  }
  const output = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let n = 0; n < data.length; n += 1) {
    i = (i + 1) & 0xff;
    j = (j + state[i]!) & 0xff;
    const swap = state[i]!;
    state[i] = state[j]!;
    state[j] = swap;
    output[n] = data[n]! ^ state[(state[i]! + state[j]!) & 0xff]!;
  }
  return output;
}

interface EncryptionArtifacts {
  dictionary: string;
  id: Buffer;
}

function buildEncryption(spec: PdfEncryptionSpec): EncryptionArtifacts {
  const permissions = spec.permissions ?? -44;
  const ownerPassword = spec.ownerPassword ?? "cast-synth-owner";
  const userPassword = spec.userPassword ?? "";
  const id = md5(Buffer.from("cast-synth-document-id", "latin1"));

  // Algorithm 3 (revision >= 3): iterated owner-key derivation and 20 RC4 rounds.
  let ownerHash = md5(padPassword(ownerPassword));
  for (let round = 0; round < 50; round += 1) ownerHash = md5(ownerHash.subarray(0, 16));
  const ownerKey = ownerHash.subarray(0, 16);
  let ownerValue = padPassword(userPassword);
  for (let round = 0; round < 20; round += 1) {
    ownerValue = rc4(xorKey(ownerKey, round), ownerValue);
  }

  // Algorithm 2 (revision >= 3): 50 MD5 rounds over password + O + P + file id.
  let keyHash = md5(padPassword(userPassword), ownerValue, int32le(permissions), id);
  for (let round = 0; round < 50; round += 1) keyHash = md5(keyHash.subarray(0, 16));
  const fileKey = keyHash.subarray(0, 16);

  // Algorithm 5: 20 RC4 rounds over MD5(padding + file id), then 16 free bytes.
  let userValue = rc4(fileKey, md5(PASSWORD_PADDING, id));
  for (let round = 1; round < 20; round += 1) {
    userValue = rc4(xorKey(fileKey, round), userValue);
  }
  userValue = Buffer.concat([userValue, Buffer.alloc(16)]);

  const dictionary =
    `<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${permissions} ` +
    `/O <${ownerValue.toString("hex")}> /U <${userValue.toString("hex")}> >>`;

  return { dictionary, id };
}

function xorKey(key: Buffer, value: number): Buffer {
  const output = Buffer.alloc(key.length);
  for (let index = 0; index < key.length; index += 1) {
    output[index] = key[index]! ^ value;
  }
  return output;
}

/* ------------------------------------------------------------------ */
/* Builder                                                             */
/* ------------------------------------------------------------------ */

/**
 * Build a PDF from a declarative spec. Object numbering is assigned in build
 * order; every cross-reference offset is computed from the real byte layout.
 */
export function buildPdf(spec: PdfSpec = {}): Buffer {
  const pages = Math.max(1, spec.pages ?? 1);
  const withContent = spec.content !== false;
  const builder = new PdfBuilder();

  if (spec.encryption && (spec.info || spec.xmp || spec.embeddedFiles || spec.orphanEmbeddedFile || spec.xfa || spec.javascriptNames || spec.catalogJs || spec.openAction || spec.annotations || spec.formFields || spec.pageAction || spec.text || withContent)) {
    throw new Error(
      "buildPdf: the encryption fixture supports only string-free, stream-free documents " +
        "(pass content:false and omit text/metadata/actions); per-object encryption is not implemented",
    );
  }

  const catalog = builder.alloc();
  const pagesObject = builder.alloc();
  const font = builder.alloc();

  const pageObjects: number[] = [];
  for (let index = 0; index < pages; index += 1) pageObjects.push(builder.alloc());

  const pageAnnots: number[][] = pageObjects.map(() => []);

  /* Content streams ------------------------------------------------- */
  const contentObjects: number[] = [];
  if (withContent) {
    for (let index = 0; index < pages; index += 1) {
      const content =
        index === 0 && spec.text ? `BT /F1 12 Tf 72 720 Td ${literal(spec.text)} Tj ET` : "q Q";
      const contentObject = builder.alloc();
      builder.set(
        contentObject,
        `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
      );
      contentObjects.push(contentObject);
    }
  }
  builder.set(font, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  /* Embedded files -------------------------------------------------- */
  interface FileSpecObject {
    objectNumber: number;
    name: string;
    description?: string;
  }

  const fileSpecs: FileSpecObject[] = [];
  const buildFileSpec = (
    name: string,
    content: string,
    description?: string,
    registerInNameTree = true,
  ): number => {
    const embedded = builder.alloc();
    const bytes = Buffer.from(content, "latin1");
    builder.set(
      embedded,
      Buffer.concat([
        Buffer.from(`<< /Type /EmbeddedFile /Length ${bytes.length} >>\nstream\n`, "latin1"),
        bytes,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
    const fileSpec = builder.alloc();
    const descriptionEntry = description ? ` /Desc ${literal(description)}` : "";
    builder.set(
      fileSpec,
      `<< /Type /Filespec /F ${literal(name)} /UF ${literal(name)} /EF << /F ${builder.ref(embedded)} >>${descriptionEntry} >>`,
    );
    if (registerInNameTree) {
      fileSpecs.push({ objectNumber: fileSpec, ...(description ? { description } : {}), name });
    }
    return fileSpec;
  };

  if (spec.embeddedFiles) {
    for (const file of spec.embeddedFiles) {
      buildFileSpec(file.name, file.content ?? `synthetic attachment: ${file.name}`, file.description);
    }
  }

  if (spec.orphanEmbeddedFile) {
    const orphan = builder.alloc();
    const bytes = Buffer.from(spec.orphanEmbeddedFile.content ?? "unreferenced payload", "latin1");
    builder.set(
      orphan,
      Buffer.concat([
        Buffer.from(`<< /Type /EmbeddedFile /Length ${bytes.length} >>\nstream\n`, "latin1"),
        bytes,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
  }

  /* Annotations ----------------------------------------------------- */
  for (const [index, annotation] of (spec.annotations ?? []).entries()) {
    const object = builder.alloc();
    const rect = annotation.rect ?? [72, 600 - index * 24, 320, 620 - index * 24];
    let body =
      `<< /Type /Annot /Subtype /${annotation.subtype} ` +
      `/Rect [${rect.join(" ")}] /P ${builder.ref(pageObjects[0]!)} /F ${annotation.hidden ? 2 : 4}`;
    if (annotation.contents) body += ` /Contents ${literal(annotation.contents)}`;
    if (annotation.title) body += ` /T ${literal(annotation.title)}`;

    if (annotation.javascript) {
      const actions =
        typeof annotation.javascript === "string"
          ? [{ event: "U", js: annotation.javascript }]
          : annotation.javascript;
      body += " /AA <<";
      for (const action of actions) {
        body += ` /${action.event} << /S /JavaScript /JS ${literal(action.js)} >>`;
      }
      body += " >>";
    }

    if (annotation.attachment) {
      const attachment = annotation.attachment;
      const fileSpec = buildFileSpec(
        attachment.name,
        attachment.content ?? `synthetic attachment: ${attachment.name}`,
        attachment.description,
        false,
      );
      body += ` /FS ${builder.ref(fileSpec)} /Name /${attachment.name.replace(/[^\w.-]/g, "_")}`;
    }

    body += " >>";
    builder.set(object, body);
    pageAnnots[0]?.push(object);
  }

  /* Form fields ----------------------------------------------------- */
  const formFieldObjects: number[] = [];
  let acroFormObject: number | null = null;
  for (const [index, field] of (spec.formFields ?? []).entries()) {
    const object = builder.alloc();
    const rect = [72, 520 - index * 28, 280, 540 - index * 28];
    let body =
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T ${literal(field.name)} ` +
      `/Rect [${rect.join(" ")}] /P ${builder.ref(pageObjects[0]!)} /F 4`;
    if (field.value) body += ` /V ${literal(field.value)}`;
    if (field.keystrokeJs) {
      body += ` /AA << /K << /S /JavaScript /JS ${literal(field.keystrokeJs)} >> >>`;
    }
    body += " >>";
    builder.set(object, body);
    formFieldObjects.push(object);
    pageAnnots[0]?.push(object);
  }

  if (formFieldObjects.length > 0 || spec.xfa) {
    acroFormObject = builder.alloc();
    const fields = formFieldObjects.map((object) => builder.ref(object)).join(" ");
    const xfa = spec.xfa ? ` /XFA ${literal(spec.xfa)}` : "";
    builder.set(
      acroFormObject,
      `<< /Fields [${fields}]${xfa} ` +
        `/DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv ${builder.ref(font)} >> >> >>`,
    );
  }

  /* Pages ----------------------------------------------------------- */
  for (let index = 0; index < pages; index += 1) {
    let body =
      `<< /Type /Page /Parent ${builder.ref(pagesObject)} /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 ${builder.ref(font)} >> >>`;
    const contentObject = contentObjects[index];
    if (contentObject) body += ` /Contents ${builder.ref(contentObject)}`;
    const annots = pageAnnots[index] ?? [];
    if (annots.length > 0) {
      body += ` /Annots [${annots.map((object) => builder.ref(object)).join(" ")}]`;
    }
    if (index === 0 && spec.pageAction) {
      body += ` /AA << /${spec.pageAction.event} << /S /JavaScript /JS ${literal(spec.pageAction.js)} >> >>`;
    }
    body += " >>";
    builder.set(pageObjects[index]!, body);
  }
  builder.set(
    pagesObject,
    `<< /Type /Pages /Kids [${pageObjects.map((object) => builder.ref(object)).join(" ")}] /Count ${pages} >>`,
  );

  /* Catalog --------------------------------------------------------- */
  let catalogBody = `<< /Type /Catalog /Pages ${builder.ref(pagesObject)}`;

  if (spec.openAction) {
    const action = spec.openAction;
    switch (action.kind) {
      case "destination": {
        const page = pageObjects[Math.min(Math.max(action.page ?? 1, 1), pages) - 1]!;
        catalogBody += ` /OpenAction [${builder.ref(page)} /Fit]`;
        break;
      }
      case "javascript":
        catalogBody += ` /OpenAction << /S /JavaScript /JS ${literal(action.js)} >>`;
        break;
      case "launch":
        catalogBody += ` /OpenAction << /S /Launch /F ${literal(action.file)} >>`;
        break;
      case "uri":
        catalogBody += ` /OpenAction << /S /URI /URI ${literal(action.uri)} >>`;
        break;
      case "named":
        catalogBody += ` /OpenAction << /S /Named /N /${action.name} >>`;
        break;
    }
  }

  if (spec.catalogJs) {
    catalogBody += ` /AA << /WC << /S /JavaScript /JS ${literal(spec.catalogJs)} >> >>`;
  }

  const namespaceParts: string[] = [];
  if (spec.javascriptNames && spec.javascriptNames.length > 0) {
    const entries: string[] = [];
    for (const script of spec.javascriptNames) {
      const action = builder.alloc();
      builder.set(action, `<< /S /JavaScript /JS ${literal(script.js)} >>`);
      entries.push(`${literal(script.name)} ${builder.ref(action)}`);
    }
    namespaceParts.push(`/JavaScript << /Names [${entries.join(" ")}] >>`);
  }
  if (fileSpecs.length > 0) {
    const entries = fileSpecs.map((file) => `${literal(file.name)} ${builder.ref(file.objectNumber)}`);
    namespaceParts.push(`/EmbeddedFiles << /Names [${entries.join(" ")}] >>`);
  }
  if (namespaceParts.length > 0) {
    catalogBody += ` /Names << ${namespaceParts.join(" ")} >>`;
  }

  if (acroFormObject) {
    catalogBody += ` /AcroForm ${builder.ref(acroFormObject)}`;
  }

  if (spec.xmp) {
    const metadata = builder.alloc();
    // XMP is an XML packet: encode as UTF-8, not latin-1, so stringToUTF8String
    // in the parser can recover it.
    const bytes = Buffer.from(spec.xmp, "utf8");
    builder.set(
      metadata,
      Buffer.concat([
        Buffer.from(
          `<< /Type /Metadata /Subtype /XML /Length ${bytes.length} >>\nstream\n`,
          "latin1",
        ),
        bytes,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
    catalogBody += ` /Metadata ${builder.ref(metadata)}`;
  }

  catalogBody += " >>";
  builder.set(catalog, catalogBody);

  /* Info ------------------------------------------------------------ */
  let infoObject: number | null = null;
  if (spec.info) {
    infoObject = builder.alloc();
    const fields: string[] = [];
    const add = (key: string, value: string | undefined): void => {
      if (value !== undefined) fields.push(`/${key} ${literal(value)}`);
    };
    add("Title", spec.info.title);
    add("Author", spec.info.author);
    add("Subject", spec.info.subject);
    add("Keywords", spec.info.keywords);
    add("Creator", spec.info.creator);
    add("Producer", spec.info.producer);
    add("CreationDate", spec.info.creationDate);
    add("ModDate", spec.info.modDate);
    builder.set(infoObject, `<< ${fields.join(" ")} >>`);
  }

  /* Orphan compressed object stream -------------------------------- */
  if (spec.orphanObjStm) {
    const header = "1 0\n";
    const raw = Buffer.from(`${header}<< /Type /Orphan /Note (unreachable object) >>`, "latin1");
    const deflated = deflateSync(raw);
    const stream = builder.alloc();
    builder.set(
      stream,
      Buffer.concat([
        Buffer.from(
          `<< /Type /ObjStm /N 1 /First ${header.length} /Filter /FlateDecode /Length ${deflated.length} >>\nstream\n`,
          "latin1",
        ),
        deflated,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
  }

  /* Encryption dictionary ------------------------------------------ */
  let encryptObject: number | null = null;
  let encryptionId: Buffer | null = null;
  if (spec.fakeEncrypt) {
    encryptObject = builder.alloc();
    builder.set(
      encryptObject,
      "<< /Filter /Standard /V 1 /R 2 /P -44 " +
        `/O <${"00".repeat(32)}> /U <${"00".repeat(32)}> >>`,
    );
    encryptionId = md5(Buffer.from("cast-synth-fake-encrypt", "latin1"));
  } else if (spec.encryption) {
    const artifacts = buildEncryption(spec.encryption);
    encryptObject = builder.alloc();
    builder.set(encryptObject, artifacts.dictionary);
    encryptionId = artifacts.id;
  }

  /* Trailer --------------------------------------------------------- */
  let trailer = ` /Root ${builder.ref(catalog)}`;
  if (infoObject !== null && !spec.brokenInfo) trailer += ` /Info ${builder.ref(infoObject)}`;
  if (spec.brokenInfo) trailer += ` /Info 9999 0 R`;
  if (encryptObject !== null) trailer += ` /Encrypt ${builder.ref(encryptObject)}`;
  if (encryptionId) {
    const hex = encryptionId.toString("hex");
    trailer += ` /ID [<${hex}> <${hex}>]`;
  }

  let output = builder.serialize(trailer, {
    omitEof: spec.omitEof,
    omitStartxref: spec.omitStartxref,
    corruptStartXref: spec.corruptStartXref,
  });

  if (spec.incrementalRevision) {
    const base = output.buffer;
    let length = base.length;
    const updateOffset = length;
    const update = Buffer.from("999 0 obj\n(second revision)\nendobj\n", "latin1");
    length += update.length;
    const updateXref = length;
    const info = infoObject !== null && !spec.brokenInfo ? ` /Info ${builder.ref(infoObject)}` : "";
    const section = Buffer.from(
      `xref\n999 1\n${updateOffset.toString().padStart(10, "0")} 00000 n \n` +
        `trailer\n<< /Size 1000 /Root ${builder.ref(catalog)}${info} /Prev ${output.xrefOffset} >>\n` +
        `startxref\n${updateXref}\n%%EOF\n`,
      "latin1",
    );
    output = { buffer: Buffer.concat([base, update, section]), xrefOffset: output.xrefOffset };
  }

  let buffer = output.buffer;
  if (spec.trailingGarbage) {
    buffer = Buffer.concat([buffer, Buffer.from(spec.trailingGarbage, "latin1")]);
  }
  if (spec.leadingGarbage) {
    buffer = Buffer.concat([Buffer.from(spec.leadingGarbage, "latin1"), buffer]);
  }
  return buffer;
}

/**
 * Backwards-compatible single-page text PDF used by the PDF.js canary.
 * Delegates to `buildPdf` so there is one PDF writer to maintain.
 */
export function buildSimplePdf(text: string, options: SimplePdfOptions = {}): Buffer {
  return buildPdf({
    text,
    info: {
      title: options.title ?? "",
      producer: options.producer ?? "cast-synth",
    },
  });
}
