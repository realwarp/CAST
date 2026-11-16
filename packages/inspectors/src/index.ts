/**
 * @cast/inspectors - deterministic content inspectors.
 *
 * Every inspector declares its capabilities up front, reports one status per
 * capability through the shared recorder, and can only claim coverage for what
 * it actually ran. Findings carry evidence read from the file itself.
 *
 * Nothing in this package executes file content or consults an AI provider.
 */
export const INSPECTORS_PACKAGE_VERSION = "0.1.0";

export {
  IMAGE_RULES,
  IMAGE_SOURCE,
  imageInspector,
} from "./image.js";
export {
  BufferFile,
  computeCoverage,
  DiskFile,
  EVIDENCE_EXCERPT_MAX,
  fileFromDisk,
  fileFromReader,
  InspectorProgrammingError,
  InspectionRecorder,
  pickInspector,
  sanitizeExcerpt,
  type EvidenceDraft,
  type FileInspection,
  type FindingDraft,
  type InspectableFile,
  type InspectableFileMeta,
  type Inspector,
} from "./framework.js";

export { PDF_PAGE_WALK_CAP, PDF_RULES, pdfInspector } from "./pdf.js";
export {
  DOCX_RULES,
  OOXML_SOURCE,
  OOXML_XML_PART_CAP,
  OOXML_XML_PART_MAX_BYTES,
  OOXML_XML_TOTAL_MAX_BYTES,
  PPTX_RULES,
  XLSX_RULES,
  docxInspector,
  pptxInspector,
  xlsxInspector,
  type OoxmlFormatId,
  type OoxmlRules,
} from "./ooxml.js";
export {
  RESTRICTED_SCAN_PARSER_SOURCE,
  RESTRICTED_SCAN_RULE,
  RESTRICTED_SCAN_SOURCE,
  RESTRICTED_TERM_RULE,
  normalizeForRestrictedScan,
  scanRestrictedTerms,
  type RestrictedScanMeta,
  type RestrictedScanResult,
} from "./restricted.js";
export {
  PDF_TEXT_PAGE_CAP,
  PLAIN_TEXT_MAX_BYTES,
  TEXT_EXTRACTION_PARSER_SOURCE,
  XML_PART_MAX_BYTES,
  XML_TOTAL_MAX_BYTES,
  extractText,
  type TextExtractionLimits,
  type TextExtractionMeta,
  type TextExtractionResult,
  type TextMetadata,
  type TextSegment,
} from "./text.js";
export {
  attributeOf,
  decodeXmlBytes,
  findFirst,
  findText,
  joinTextOf,
  localNameOf,
  parseXml,
  textContent,
  walk,
  xmlBoolean,
  type XmlElement,
  type XmlParseOptions,
  type XmlParseResult,
  type XmlSyntaxErrorDetail,
} from "./xml.js";

/** All inspectors, in claim order for `pickInspector`. */
import { imageInspector } from "./image.js";
import { pdfInspector } from "./pdf.js";
import { docxInspector, pptxInspector, xlsxInspector } from "./ooxml.js";
import type { Inspector } from "./framework.js";

export const inspectors: readonly Inspector[] = [
  pdfInspector,
  docxInspector,
  xlsxInspector,
  pptxInspector,
  imageInspector,
];
