/**
 * Inspector framework: capability declaration, deterministic per-file
 * recording, and coverage computation.
 *
 * Rules enforced here so individual inspectors cannot fake them:
 *
 * - An inspector declares its capabilities before any inspection runs.
 * - Only declared capabilities can be reported; anything else throws.
 * - Each declared capability resolves to exactly one final status. A declared
 *   capability the implementation never reports becomes SKIPPED — never PASSED.
 * - Findings attach to capabilities. Findings recorded against a SKIPPED,
 *   UNSUPPORTED or FAILED check still surface to the user, but the check never
 *   upgrades to a pass: unverified stays unverified.
 * - Coverage is computed here from declarations + recorded statuses. An
 *   inspector cannot self-declare coverage.
 *
 * Nothing in this module consults an AI provider. Coverage is a deterministic
 * function of what the engine did and did not execute.
 */
import { FileReader, type ByteReader } from "@cast/archive";
import {
  type CapabilityDeclaration,
  CheckStatus,
  type CheckResult,
  type CoverageSummary,
  type Evidence,
  type FindingCategory,
  type FindingInput,
  InspectionKind,
  type Severity,
  type UnverifiedCapability,
} from "@cast/shared";

/** Max characters kept in an evidence excerpt. Untrusted display text. */
export const EVIDENCE_EXCERPT_MAX = 200;

/** Thrown for inspector implementation mistakes. Never thrown for file problems. */
export class InspectorProgrammingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InspectorProgrammingError";
  }
}

/* ------------------------------------------------------------------ */
/* Inspectable files                                                   */
/* ------------------------------------------------------------------ */

export interface InspectableFileMeta {
  /** Delivery-relative file id (stable across inspections). */
  fileId: string;
  /** Display name; untrusted. */
  fileName: string;
  /** Lowercased extension without the dot, or null. */
  extension: string | null;
  /** True byte length of the content. */
  size: number;
}

/**
 * A file handed to an inspector. Bytes have already passed the archive safety
 * layer (size caps, decompression ratio, structure); inspectors treat the
 * content as hostile data, never as something to execute.
 */
export interface InspectableFile extends InspectableFileMeta {
  /** Full raw bytes. Cached after the first read. */
  read(): Promise<Uint8Array>;
}

export class BufferFile implements InspectableFile {
  readonly fileId: string;
  readonly fileName: string;
  readonly extension: string | null;
  readonly size: number;
  private readonly bytes: Uint8Array;

  constructor(meta: InspectableFileMeta, data: Uint8Array) {
    this.fileId = meta.fileId;
    this.fileName = meta.fileName;
    this.extension = meta.extension;
    this.bytes = data;
    this.size = data.byteLength;
  }

  async read(): Promise<Uint8Array> {
    return this.bytes;
  }
}

/** Disk-backed file; reads bounded bytes through the archive's positional reader. */
export class DiskFile implements InspectableFile {
  readonly fileId: string;
  readonly fileName: string;
  readonly extension: string | null;
  size: number;
  private cached: Uint8Array | null = null;

  constructor(
    meta: Omit<InspectableFileMeta, "size">,
    private readonly path: string,
  ) {
    this.fileId = meta.fileId;
    this.fileName = meta.fileName;
    this.extension = meta.extension;
    this.size = 0;
  }

  async read(): Promise<Uint8Array> {
    if (!this.cached) {
      const reader = await FileReader.open(this.path);
      try {
        const bytes = await reader.read(0, reader.size);
        this.cached = new Uint8Array(bytes);
        this.size = this.cached.byteLength;
      } finally {
        await reader.close();
      }
    }
    return this.cached;
  }
}

/** Adopt an already-open bounded reader as an inspectable file, then close it. */
export async function fileFromReader(
  meta: Omit<InspectableFileMeta, "size">,
  reader: ByteReader,
): Promise<InspectableFile> {
  try {
    const bytes = await reader.read(0, reader.size);
    return new BufferFile({ ...meta, size: bytes.byteLength }, new Uint8Array(bytes));
  } finally {
    await reader.close();
  }
}

/** Open a file from disk for inspection. */
export async function fileFromDisk(
  meta: Omit<InspectableFileMeta, "size">,
  path: string,
): Promise<InspectableFile> {
  return new DiskFile(meta, path);
}

/* ------------------------------------------------------------------ */
/* Inspector contract                                                  */
/* ------------------------------------------------------------------ */

export interface Inspector {
  /** Stable inspector id, e.g. "pdf". */
  readonly id: string;
  /** Human-readable name. */
  readonly name: string;
  /** Every capability this inspector intends to establish, declared up front. */
  readonly capabilities: readonly CapabilityDeclaration[];
  /** Cheap claim test (extension / magic bytes). Must not deep-parse. */
  accepts(file: InspectableFile): Promise<boolean>;
  /** Deterministic inspection. Never executes file content. */
  inspect(file: InspectableFile): Promise<FileInspection>;
}

export interface FileInspection {
  inspectorId: string;
  inspectorName: string;
  /** Format verified by parsing (e.g. "pdf"); null when the file did not parse as the format. */
  verifiedFormat: string | null;
  /** One result per declared capability, in declaration order. */
  checks: CheckResult[];
  coverage: CoverageSummary;
  /** Deterministic findings, ready for persistence (ids assigned at save). */
  findings: FindingInput[];
  /** Human-readable limitations encountered while inspecting this file. */
  limitations: string[];
}

/* ------------------------------------------------------------------ */
/* Recording                                                           */
/* ------------------------------------------------------------------ */

export interface EvidenceDraft {
  /** Location inside the file: byte range, page, object, metadata key. */
  locator?: string;
  /** Short excerpt of the actual observed value (truncated and sanitized). */
  excerpt?: string;
  /** How this evidence was obtained; defaults to the inspector's parser source. */
  source?: string;
}

export interface FindingDraft {
  /** Declared capability this finding belongs to. */
  capability: string;
  /** Rule id, e.g. "pdf.javascript.open_action". */
  ruleId: string;
  category: FindingCategory;
  severity: Severity;
  title: string;
  explanation: string;
  recommendedAction: string;
  evidence: EvidenceDraft[];
  /** True when a human must look at the file to settle the question. */
  reviewRequired?: boolean;
  /** Set when the finding itself carries an unresolved limitation. */
  limitation?: string;
}

/** Sanitize untrusted text for evidence display: strip control characters, cap length. */
export function sanitizeExcerpt(text: string, max = EVIDENCE_EXCERPT_MAX): string {
  const cleaned = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1)}…`;
}

/**
 * Records check statuses and findings for one file, then computes coverage.
 * Construct one per (inspector, file) pair.
 */
export class InspectionRecorder {
  private readonly declared = new Map<string, CapabilityDeclaration>();
  private readonly order: string[] = [];
  private readonly statuses = new Map<string, { status: CheckStatus; detail?: string }>();
  private readonly findings: FindingInput[] = [];
  private readonly findingsByCapability = new Map<string, number>();
  private readonly findingRulesByCapability = new Map<string, string[]>();
  private readonly limitations: string[] = [];
  private verifiedFormat: string | null = null;
  private finished = false;

  constructor(
    readonly inspectorId: string,
    readonly inspectorName: string,
    capabilities: readonly CapabilityDeclaration[],
    private readonly file: InspectableFile,
    /** Evidence source used when a finding does not name one, e.g. "pdfjs-dist@6.5.438". */
    private readonly defaultSource: string,
  ) {
    for (const capability of capabilities) {
      if (this.declared.has(capability.id)) {
        throw new InspectorProgrammingError(`duplicate capability declaration "${capability.id}"`);
      }
      this.declared.set(capability.id, capability);
      this.order.push(capability.id);
    }
  }

  /** Record the format the inspector actually verified while parsing. */
  declareFormat(format: string | null): void {
    this.assertOpen();
    this.verifiedFormat = format;
  }

  /** The check ran to completion over its full scope and found nothing. */
  passed(capability: string, detail?: string): void {
    this.setStatus(capability, CheckStatus.Passed, detail);
  }

  /** The check ran to completion and produced findings. */
  found(capability: string, detail?: string): void {
    this.setStatus(capability, CheckStatus.Findings, detail);
  }

  /** The inspector cannot perform this check on this file. Detail is required. */
  unsupported(capability: string, detail: string): void {
    this.setStatus(capability, CheckStatus.Unsupported, detail);
  }

  /** The check was deliberately not run to completion. Detail is required. */
  skipped(capability: string, detail: string): void {
    this.setStatus(capability, CheckStatus.Skipped, detail);
  }

  /** The check was attempted but errored. Detail is required. */
  failed(capability: string, detail: string): void {
    this.setStatus(capability, CheckStatus.Failed, detail);
  }

  /** Record file-level limitation text (also auto-collected from non-verified statuses). */
  limitation(text: string): void {
    this.assertOpen();
    if (!this.limitations.includes(text)) this.limitations.push(text);
  }

  /** Number of findings recorded against a capability so far. */
  findingsFor(capability: string): number {
    this.assertDeclared(capability);
    return this.findingsByCapability.get(capability) ?? 0;
  }

  /**
   * Record a finding. The owning capability must be declared. Findings do not
   * imply a status on their own: at finish time a capability with findings and
   * no recorded status becomes FINDINGS; a capability recorded as SKIPPED /
   * UNSUPPORTED / FAILED keeps that status and its findings still surface.
   */
  recordFinding(draft: FindingDraft): void {
    this.assertOpen();
    this.assertDeclared(draft.capability);
    if (!draft.evidence.length) {
      throw new InspectorProgrammingError(
        `finding "${draft.ruleId}" has no evidence; deterministic findings must reference file content`,
      );
    }

    const evidence: Evidence[] = draft.evidence.map((item) => {
      const entry: Evidence = {
        fileId: this.file.fileId,
        source: item.source ?? this.defaultSource,
      };
      if (item.locator !== undefined) entry.locator = item.locator;
      if (item.excerpt !== undefined) entry.excerpt = sanitizeExcerpt(item.excerpt);
      return entry;
    });

    this.findings.push({
      ruleId: draft.ruleId,
      fileId: this.file.fileId,
      fileName: this.file.fileName,
      category: draft.category,
      severity: draft.severity,
      confidence: 1,
      title: draft.title,
      explanation: draft.explanation,
      evidence,
      recommendedAction: draft.recommendedAction,
      reviewRequired: draft.reviewRequired ?? false,
      kind: InspectionKind.Verified,
      limitation: draft.limitation ?? null,
    });

    const rules = this.findingRulesByCapability.get(draft.capability) ?? [];
    if (!rules.includes(draft.ruleId)) rules.push(draft.ruleId);
    this.findingRulesByCapability.set(draft.capability, rules);
    this.findingsByCapability.set(draft.capability, (this.findingsByCapability.get(draft.capability) ?? 0) + 1);
    if (draft.limitation) this.limitation(draft.limitation);
  }

  /** Finalize: synthesize missing results, compute coverage, return the inspection. */
  finish(): FileInspection {
    this.assertOpen();
    this.finished = true;

    const checks: CheckResult[] = this.order.map((capability) => {
      const rules = this.findingRulesByCapability.get(capability) ?? [];
      const recorded = this.statuses.get(capability);
      if (recorded) {
        const result: CheckResult = { capability, status: recorded.status, findingRules: [...rules] };
        if (recorded.detail !== undefined) result.detail = recorded.detail;
        return result;
      }
      if (rules.length) {
        return { capability, status: CheckStatus.Findings, findingRules: [...rules] };
      }
      // A declared capability the implementation never reported is a gap, not a pass.
      return {
        capability,
        status: CheckStatus.Skipped,
        detail: "no result reported by the inspector implementation",
        findingRules: [],
      };
    });

    const capabilities = this.order.map((id) => this.declared.get(id)!);
    return {
      inspectorId: this.inspectorId,
      inspectorName: this.inspectorName,
      verifiedFormat: this.verifiedFormat,
      checks,
      coverage: computeCoverage(capabilities, checks),
      findings: [...this.findings],
      limitations: [...this.limitations],
    };
  }

  private setStatus(capability: string, status: CheckStatus, detail?: string): void {
    this.assertOpen();
    this.assertDeclared(capability);
    if (this.statuses.has(capability)) {
      throw new InspectorProgrammingError(
        `capability "${capability}" already reported as ${this.statuses.get(capability)!.status}`,
      );
    }
    this.statuses.set(capability, detail === undefined ? { status } : { status, detail });
    if (status !== CheckStatus.Passed && status !== CheckStatus.Findings && detail) {
      this.limitation(`${capability}: ${detail}`);
    }
  }

  private assertDeclared(capability: string): void {
    if (!this.declared.has(capability)) {
      throw new InspectorProgrammingError(`capability "${capability}" was not declared by this inspector`);
    }
  }

  private assertOpen(): void {
    if (this.finished) throw new InspectorProgrammingError("recorder already finished");
  }
}

/**
 * Compute coverage from declarations and check results.
 *
 * - Every check must reference a declared capability, exactly once.
 * - Every declared capability must have a check result.
 * - `unverified` lists security-relevant capabilities not in {PASSED, FINDINGS}.
 * - `complete` is true only when every declared capability ran to completion.
 */
export function computeCoverage(
  capabilities: readonly CapabilityDeclaration[],
  checks: readonly CheckResult[],
): CoverageSummary {
  const byId = new Map(capabilities.map((capability) => [capability.id, capability]));
  const counts: Record<CheckStatus, number> = {
    [CheckStatus.Passed]: 0,
    [CheckStatus.Findings]: 0,
    [CheckStatus.Unsupported]: 0,
    [CheckStatus.Skipped]: 0,
    [CheckStatus.Failed]: 0,
  };
  const seen = new Map<string, CheckResult>();

  for (const check of checks) {
    if (!byId.has(check.capability)) {
      throw new InspectorProgrammingError(`check for undeclared capability "${check.capability}"`);
    }
    if (seen.has(check.capability)) {
      throw new InspectorProgrammingError(`duplicate check result for "${check.capability}"`);
    }
    seen.set(check.capability, check);
    counts[check.status] += 1;
  }

  const unverified: UnverifiedCapability[] = [];
  let verified = 0;
  for (const capability of capabilities) {
    const check = seen.get(capability.id);
    if (!check) {
      throw new InspectorProgrammingError(`declared capability "${capability.id}" has no check result`);
    }
    if (check.status === CheckStatus.Passed || check.status === CheckStatus.Findings) {
      verified += 1;
      continue;
    }
    if (!capability.securityRelevant) continue;
    const entry: UnverifiedCapability = { capability: capability.id, status: check.status };
    if (check.detail !== undefined) entry.detail = check.detail;
    unverified.push(entry);
  }

  return {
    declared: capabilities.length,
    counts,
    unverified,
    complete: verified === capabilities.length,
  };
}

/** First inspector that claims the file, or null. */
export async function pickInspector(
  inspectors: readonly Inspector[],
  file: InspectableFile,
): Promise<Inspector | null> {
  for (const inspector of inspectors) {
    if (await inspector.accepts(file)) return inspector;
  }
  return null;
}
