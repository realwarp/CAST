/**
 * Test-support builders for package analysis.
 *
 * Not part of the public surface (not re-exported from `index.ts`): these
 * exist so rule tests describe a package instead of hand-writing the
 * normalized input shape. Production callers build the input in
 * `apps/server` from persisted state.
 */
import { FileStatus } from "@cast/shared";
import { CheckStatus } from "@cast/shared";
import { analyzePackage } from "./engine.js";
import {
  PackageRuleId,
  declarationFor,
  type PackageAnalysisInputRaw,
  type PackageFileView,
  type PackageRule,
} from "./types.js";

type RawFile = NonNullable<PackageAnalysisInputRaw["files"]>[number];
type RawExtraction = NonNullable<PackageAnalysisInputRaw["extracted"]>[number];

export interface FileSeed {
  id: string;
  name: string;
  status?: FileStatus;
  position?: number;
  sha256?: string;
  size?: number;
  extension?: string | null;
  format?: string | null;
  path?: string;
}

export function pkgFile(seed: FileSeed): RawFile {
  const extension =
    seed.extension !== undefined
      ? seed.extension
      : seed.name.includes(".")
        ? seed.name.split(".").pop()!.toLowerCase()
        : null;
  return {
    id: seed.id,
    name: seed.name,
    path: seed.path ?? seed.name,
    extension,
    format: seed.format ?? "application/octet-stream",
    size: seed.size ?? 100,
    sha256: seed.sha256 ?? `sha-${seed.id}`,
    status: seed.status ?? FileStatus.Stored,
    position: seed.position ?? 0,
  };
}

export interface ExtractionSeed {
  fileId: string;
  text?: string;
  extractable?: boolean;
  limitations?: string[];
  metadata?: Partial<NonNullable<RawExtraction["metadata"]>> | null;
}

export function pkgExtracted(seed: ExtractionSeed): RawExtraction {
  const text = seed.text ?? "";
  return {
    fileId: seed.fileId,
    extractable: seed.extractable ?? true,
    limitations: seed.limitations ?? [],
    segments: text.length > 0 ? [{ locator: "page 1", text }] : [],
    metadata:
      seed.metadata === null
        ? null
        : {
            company: null,
            author: null,
            lastModifiedBy: null,
            created: null,
            modified: null,
            ...(seed.metadata ?? {}),
          },
  };
}

export interface PackageSeed {
  runId?: string;
  name?: string;
  recipient?: string;
  brief?: string;
  files: FileSeed[];
  extracted?: ExtractionSeed[];
  requirements?: NonNullable<PackageAnalysisInputRaw["requirements"]>;
  limits?: NonNullable<PackageAnalysisInputRaw["limits"]>;
}

/** Build a complete package-analysis input from terse seeds. */
export function pkgInput(seed: PackageSeed): PackageAnalysisInputRaw {
  return {
    runId: seed.runId ?? "run-1",
    delivery: {
      id: "delivery-1",
      name: seed.name ?? "Website refresh",
      recipient: seed.recipient ?? "Northwind Traders",
      brief:
        seed.brief ??
        "Deliver the final brand guidelines and the website design files.",
    },
    requirements: seed.requirements ?? [],
    files: seed.files.map((file, index) =>
      pkgFile({ position: index, ...file }),
    ),
    extracted: (seed.extracted ?? []).map(pkgExtracted),
    limits: seed.limits ?? {},
  };
}

/** Deterministic body text of roughly `tokens` distinct words. */
export function bodyText(tokens: number, label = "body"): string {
  return Array.from({ length: tokens }, (_, index) => `${label}${index}`).join(
    " ",
  );
}

/**
 * Build normalized file views for unit tests that exercise a single rule's
 * inputs (labels, tokens, filename parsing). Uses the real engine
 * normalization, so tests never hand-roll a view that production could
 * never produce.
 */
export function pkgViews(seed: PackageSeed): PackageFileView[] {
  let captured: PackageFileView[] = [];
  const capture: PackageRule = {
    declaration: declarationFor(PackageRuleId.AnomalyUnexpectedType),
    evaluate(ctx) {
      captured = [...ctx.files];
      return {
        status: CheckStatus.Passed,
        findings: [],
        detail: "capture",
        limitations: [],
      };
    },
  };
  analyzePackage(pkgInput(seed), { rules: [capture] });
  return captured;
}
