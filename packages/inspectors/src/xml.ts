/**
 * Minimal, bounded XML reader for Office Open XML parts.
 *
 * This is deliberately NOT a general-purpose XML implementation. It exists so
 * the OOXML inspectors can:
 *
 * - prove a part is well-formed (balanced elements, quoted attributes, valid
 *   entity references) before any property extracted from it is trusted, and
 * - walk element names/attributes/text with hard caps on depth and node count.
 *
 * It never resolves external entities, never processes a DOCTYPE (refused), and
 * never evaluates anything. Duplicate attributes, unknown entities, multiple
 * roots and unterminated markup are reported as syntax errors instead of being
 * silently recovered — a recovered document must be recorded as a limitation,
 * never as a clean parse.
 *
 * Namespace prefixes are preserved on `name`; `localName` is the part after the
 * last colon, which is what OOXML inspection matches on (docx uses `w:`, pptx
 * uses `p:`/`a:`, while xlsx parts often use a default namespace).
 */

export interface XmlAttribute {
  /** Qualified name, e.g. `w:val` or `TargetMode`. */
  name: string;
  /** Name after the last colon, e.g. `val` or `TargetMode`. */
  localName: string;
  /** Decoded value (entities resolved). */
  value: string;
}

export interface XmlElement {
  /** Qualified name, e.g. `w:comment`. */
  name: string;
  /** Name after the last colon, e.g. `comment`. */
  localName: string;
  attributes: XmlAttribute[];
  children: XmlElement[];
  /** Direct text content only (not descendants). */
  text: string;
  /** Byte/character offset of the `<` that opened this element. */
  offset: number;
}

export interface XmlSyntaxErrorDetail {
  message: string;
  offset: number;
  /** Short window of the source around the error, for evidence. */
  snippet: string;
}

export interface XmlParseResult {
  root: XmlElement | null;
  /** First syntax error, or null when the document is well-formed. */
  error: XmlSyntaxErrorDetail | null;
  elementCount: number;
  /**
   * True when a hard cap stopped parsing. The tree is partial: callers must
   * treat the part as not fully inspected, never as parsed successfully.
   */
  truncated: boolean;
}

export interface XmlParseOptions {
  /** Maximum elements materialized. Default 200 000. */
  maxElements?: number;
  /** Maximum element nesting depth. Default 512. */
  maxDepth?: number;
}

class XmlSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
    this.name = "XmlSyntaxError";
  }
}

export function localNameOf(name: string): string {
  const colon = name.lastIndexOf(":");
  return colon >= 0 ? name.slice(colon + 1) : name;
}

function isNameStart(ch: string): boolean {
  return (
    (ch >= "A" && ch <= "Z") ||
    (ch >= "a" && ch <= "z") ||
    ch === "_" ||
    ch === ":"
  );
}

function isNamePart(ch: string): boolean {
  return (
    isNameStart(ch) ||
    (ch >= "0" && ch <= "9") ||
    ch === "-" ||
    ch === "."
  );
}

/** Characters XML 1.0 forbids in text. Tab, LF and CR are allowed. */
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

function validateCharacters(value: string, offset: number): void {
  const match = INVALID_XML_CHARS.exec(value);
  if (match) {
    const code = match[0].charCodeAt(0).toString(16).padStart(4, "0");
    throw new XmlSyntaxError(`invalid XML character U+${code}`, offset + match.index);
  }
}

/**
 * Decode the five predefined entities and numeric character references.
 * Unknown named entities are a syntax error: without a DTD there is no way to
 * resolve them, and guessing would let content hide behind an entity name.
 */
function decodeEntities(raw: string, baseOffset: number): string {
  if (!raw.includes("&")) {
    validateCharacters(raw, baseOffset);
    return raw;
  }
  let out = "";
  let cursor = 0;
  while (cursor < raw.length) {
    const amp = raw.indexOf("&", cursor);
    if (amp < 0) {
      out += raw.slice(cursor);
      break;
    }
    out += raw.slice(cursor, amp);
    const semi = raw.indexOf(";", amp + 1);
    if (semi < 0) throw new XmlSyntaxError("unterminated entity reference", baseOffset + amp);
    const body = raw.slice(amp + 1, semi);
    if (body === "amp") out += "&";
    else if (body === "lt") out += "<";
    else if (body === "gt") out += ">";
    else if (body === "quot") out += '"';
    else if (body === "apos") out += "'";
    else if (/^#[0-9]+$/.test(body)) {
      const code = Number(body.slice(1));
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        throw new XmlSyntaxError(`invalid character reference "&${body};"`, baseOffset + amp);
      }
      out += String.fromCodePoint(code);
    } else if (/^#x[0-9a-fA-F]+$/.test(body)) {
      const code = Number.parseInt(body.slice(2), 16);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        throw new XmlSyntaxError(`invalid character reference "&${body};"`, baseOffset + amp);
      }
      out += String.fromCodePoint(code);
    } else {
      throw new XmlSyntaxError(`unknown entity "&${body};"`, baseOffset + amp);
    }
    cursor = semi + 1;
  }
  validateCharacters(out, baseOffset);
  return out;
}

/** Decode XML bytes. UTF-8 (default), UTF-16LE/BE (BOM). Throws on invalid bytes. */
export function decodeXmlBytes(bytes: Uint8Array): string {
  let encoding: "utf-8" | "utf-16le" | "utf-16be" = "utf-8";
  let offset = 0;
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      encoding = "utf-16le";
      offset = 2;
    } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      encoding = "utf-16be";
      offset = 2;
    } else if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      offset = 3;
    }
  }
  let text = new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(offset));
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  return text;
}

function snippetAround(source: string, offset: number): string {
  const start = Math.max(0, offset - 40);
  const end = Math.min(source.length, offset + 80);
  return source.slice(start, end).replace(/\s+/g, " ").trim();
}

export function parseXml(source: string, options: XmlParseOptions = {}): XmlParseResult {
  const maxElements = options.maxElements ?? 200_000;
  const maxDepth = options.maxDepth ?? 512;

  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  let elementCount = 0;
  let truncated = false;
  let error: XmlSyntaxErrorDetail | null = null;
  let cursor = 0;

  // Explicit function type (not an inferred arrow) so control-flow analysis
  // understands that `fail(...)` never returns and narrows the code after it.
  const fail: (message: string, offset: number) => never = (message, offset) => {
    throw new XmlSyntaxError(message, offset);
  };

  const appendText = (raw: string, offset: number): void => {
    if (raw.length === 0) return;
    const decoded = decodeEntities(raw, offset);
    const top = stack[stack.length - 1];
    if (!top) {
      if (decoded.trim().length > 0) fail("text outside the root element", offset);
      return;
    }
    top.text += decoded;
  };

  try {
    while (cursor < source.length) {
      const lt = source.indexOf("<", cursor);
      if (lt < 0) {
        appendText(source.slice(cursor), cursor);
        cursor = source.length;
        break;
      }
      if (lt > cursor) appendText(source.slice(cursor, lt), cursor);
      cursor = lt;

      if (source.startsWith("<!--", cursor)) {
        const end = source.indexOf("-->", cursor + 4);
        if (end < 0) fail("unterminated comment", cursor);
        cursor = end + 3;
        continue;
      }
      if (source.startsWith("<![CDATA[", cursor)) {
        const end = source.indexOf("]]>", cursor + 9);
        if (end < 0) fail("unterminated CDATA section", cursor);
        const raw = source.slice(cursor + 9, end);
        validateCharacters(raw, cursor + 9);
        const top = stack[stack.length - 1];
        if (!top) {
          if (raw.trim().length > 0) fail("CDATA outside the root element", cursor);
        } else {
          top.text += raw;
        }
        cursor = end + 3;
        continue;
      }
      if (source.startsWith("<?", cursor)) {
        const end = source.indexOf("?>", cursor + 2);
        if (end < 0) fail("unterminated processing instruction", cursor);
        cursor = end + 2;
        continue;
      }
      if (/^<!doctype/i.test(source.slice(cursor, cursor + 9))) {
        fail("DOCTYPE declarations are refused (no external entities are resolved)", cursor);
      }
      if (source.startsWith("<!", cursor)) {
        fail("unsupported markup declaration", cursor);
      }
      if (source.startsWith("</", cursor)) {
        const start = cursor;
        cursor += 2;
        const nameStart = cursor;
        while (cursor < source.length && isNamePart(source[cursor]!)) cursor += 1;
        const name = source.slice(nameStart, cursor);
        if (!name) fail("empty closing tag name", start);
        while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;
        if (source[cursor] !== ">") fail(`unterminated closing tag </${name}>`, start);
        cursor += 1;
        const top = stack.pop();
        if (!top) fail(`closing tag </${name}> has no open element`, start);
        if (top.name !== name) {
          fail(`closing tag </${name}> does not match <${top.name}>`, start);
        }
        continue;
      }

      // Start tag.
      const start = cursor;
      cursor += 1;
      if (cursor >= source.length) fail("unterminated start tag", start);
      if (!isNameStart(source[cursor]!)) fail("invalid start of element name", cursor);
      const nameStart = cursor;
      while (cursor < source.length && isNamePart(source[cursor]!)) cursor += 1;
      const name = source.slice(nameStart, cursor);
      const attributes: XmlAttribute[] = [];
      const attributeNames = new Set<string>();
      let selfClosing = false;

      while (true) {
        while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;
        if (cursor >= source.length) fail(`unterminated start tag <${name}>`, start);
        if (source[cursor] === ">") {
          cursor += 1;
          break;
        }
        if (source[cursor] === "/" && source[cursor + 1] === ">") {
          cursor += 2;
          selfClosing = true;
          break;
        }
        const attrStart = cursor;
        if (!isNameStart(source[cursor]!)) fail(`invalid attribute in <${name}>`, cursor);
        while (cursor < source.length && isNamePart(source[cursor]!)) cursor += 1;
        const attrName = source.slice(attrStart, cursor);
        while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;
        if (source[cursor] !== "=") fail(`attribute "${attrName}" has no value`, cursor);
        cursor += 1;
        while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;
        const quote = source[cursor]!;
        if (quote !== '"' && quote !== "'") {
          fail(`value of attribute "${attrName}" is not quoted`, cursor);
        }
        cursor += 1;
        const valueStart = cursor;
        const end = source.indexOf(quote, cursor);
        if (end < 0) fail(`unterminated value for attribute "${attrName}"`, valueStart);
        const rawValue = source.slice(valueStart, end);
        if (rawValue.includes("<")) fail(`"<" inside value of attribute "${attrName}"`, valueStart);
        const value = decodeEntities(rawValue, valueStart);
        cursor = end + 1;
        if (attributeNames.has(attrName)) fail(`duplicate attribute "${attrName}"`, attrStart);
        attributeNames.add(attrName);
        attributes.push({ name: attrName, localName: localNameOf(attrName), value });
      }

      const element: XmlElement = {
        name,
        localName: localNameOf(name),
        attributes,
        children: [],
        text: "",
        offset: start,
      };
      elementCount += 1;

      if (stack.length === 0) {
        if (root !== null) fail("multiple root elements", start);
        root = element;
      } else {
        stack[stack.length - 1]!.children.push(element);
      }

      if (!selfClosing) {
        if (stack.length >= maxDepth) {
          fail(`element nesting exceeds the ${maxDepth}-level limit`, start);
        }
        stack.push(element);
      }

      if (elementCount > maxElements) {
        truncated = true;
        cursor = source.length;
        break;
      }
    }

    if (!truncated && stack.length > 0) {
      const top = stack[stack.length - 1]!;
      fail(`unexpected end of document inside <${top.name}>`, source.length);
    }
    if (!truncated && root === null) fail("document has no root element", source.length);
  } catch (caught) {
    if (caught instanceof XmlSyntaxError) {
      error = {
        message: caught.message,
        offset: caught.offset,
        snippet: snippetAround(source, caught.offset),
      };
    } else {
      throw caught;
    }
  }

  return { root, error, elementCount, truncated };
}

/** First attribute whose local name matches (case-sensitive). */
export function attributeOf(element: XmlElement, localName: string): string | null {
  for (const attribute of element.attributes) {
    if (attribute.localName === localName) return attribute.value;
  }
  return null;
}

/** Concatenated text of an element and all of its descendants. */
export function textContent(element: XmlElement): string {
  const parts: string[] = [];
  const stack: XmlElement[] = [element];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.text) parts.push(current.text);
    for (let index = current.children.length - 1; index >= 0; index -= 1) {
      stack.push(current.children[index]!);
    }
  }
  return parts.join("");
}

/** Depth-first walk including the element itself. */
export function* walk(element: XmlElement): Generator<XmlElement> {
  const stack: XmlElement[] = [element];
  while (stack.length > 0) {
    const current = stack.pop()!;
    yield current;
    for (let index = current.children.length - 1; index >= 0; index -= 1) {
      stack.push(current.children[index]!);
    }
  }
}

/** First element with a matching local name, starting at `root`. */
export function findFirst(root: XmlElement, localName: string): XmlElement | null {
  for (const element of walk(root)) {
    if (element.localName === localName) return element;
  }
  return null;
}

/** First non-empty text of the first matching element. */
export function findText(root: XmlElement, localName: string): string | null {
  for (const element of walk(root)) {
    if (element.localName !== localName) continue;
    const text = textContent(element).trim();
    if (text.length > 0) return text;
  }
  return null;
}

/** Text of descendant leaf elements with any of the given local names, joined by spaces. */
export function joinTextOf(root: XmlElement, localNames: ReadonlySet<string>): string {
  const values: string[] = [];
  for (const element of walk(root)) {
    if (element === root || !localNames.has(element.localName)) continue;
    const text = element.text.trim();
    if (text.length > 0) values.push(text);
  }
  return values.join(" ");
}

/** Interpret an OOXML boolean attribute (`true`/`1`/`on` are true; absent is `fallback`). */
export function xmlBoolean(value: string | null, fallback = false): boolean {
  if (value === null) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "on") return true;
  if (normalized === "false" || normalized === "0" || normalized === "off") return false;
  return fallback;
}
