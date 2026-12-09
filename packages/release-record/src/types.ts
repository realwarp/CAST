import type {
  Delivery,
  DecisionRecord,
  EvidenceDetail,
  Finding,
  FindingDecisionRecord,
  Requirement,
  ScanRun,
  StoredFile,
} from "@cast/shared";

/** A finding as stored, plus its stable cross-run fingerprint. */
export type RecordFinding = Finding & { fingerprint: string };

/**
 * Everything the builder needs. The server reads it from persisted state in one
 * synchronous pass; the builder never reads clocks, ids or the filesystem.
 */
export interface ReleaseRecordInput {
  recordId: string;
  /** 1-based, never reused within a delivery. */
  sequence: number;
  createdAt: string;
  createdBy: string;
  evidenceDetail: EvidenceDetail;
  delivery: Delivery;
  decision: DecisionRecord;
  run: ScanRun;
  files: StoredFile[];
  requirements: Requirement[];
  findings: RecordFinding[];
  /** Effective triage decision per finding of this run. */
  triage: FindingDecisionRecord[];
}

export interface EligibilityContext {
  deliveryExists: boolean;
  scanActive: boolean;
  decision: DecisionRecord | null;
  /** Result of the freshness check (fingerprint equal and latest settled run). */
  decisionFresh: boolean;
}

export type EligibilityResult =
  | { ok: true; status: "ready" | "needs_review" | "blocked" }
  | {
      ok: false;
      httpStatus: 404 | 409 | 422;
      code: string;
      message: string;
    };

export class ReleaseRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseRecordError";
  }
}
