/**
 * Programmatic package fixtures for Phase 4 integration tests.
 *
 * Each scenario is a complete synthetic delivery (files + delivery record +
 * requirements) built entirely in memory — no binary fixtures are committed.
 * The scenarios are named after the behaviour they pin:
 *
 *   consistent          a coherent package; no package finding is expected
 *   client-mismatch     two labeled clients in one delivery
 *   conflicting-dates   one deadline stated two ways
 *   competing-finals    two files claim to be the final version
 *   duplicate-content   two files with near-identical text
 *   unexpected-file     an unmapped note and an executable
 *   encrypted-gap       one unreadable PDF; the rest must still be analyzed
 *   false-positive-traps placeholders, footers, formatting variants
 *   large-package       enough text to reach the aggregate analysis budget
 *
 * Builders are deterministic: identical calls produce byte-identical files, so
 * a rescan of the same scenario produces the same findings and fingerprints.
 */
import { buildDocx, type CorePropertiesSpec, type ExtendedPropertiesSpec } from "./ooxml.js";
import { buildPdf } from "./pdf.js";

export type SynthScenarioId =
  | "consistent"
  | "client-mismatch"
  | "conflicting-dates"
  | "competing-finals"
  | "duplicate-content"
  | "unexpected-file"
  | "encrypted-gap"
  | "false-positive-traps"
  | "large-package";

export interface SynthScenarioFile {
  /** Delivery-relative path, as an uploader would submit it. */
  path: string;
  bytes: Uint8Array;
  /** Lower-case extension without a dot. */
  extension: string;
  /** MIME declared at ingest (format is sniffed independently). */
  format: string;
}

export interface SynthScenarioRequirement {
  label: string;
  description?: string;
  required?: boolean;
}

export interface SynthScenarioDelivery {
  name: string;
  recipient: string;
  brief: string;
}

export interface SynthScenario {
  id: SynthScenarioId;
  description: string;
  delivery: SynthScenarioDelivery;
  requirements: SynthScenarioRequirement[];
  files: SynthScenarioFile[];
}

/* ------------------------------------------------------------------ */
/* builders                                                            */
/* ------------------------------------------------------------------ */

interface DocxOptions {
  core?: CorePropertiesSpec | null;
  app?: ExtendedPropertiesSpec | null;
}

function docx(
  path: string,
  text: string,
  options: DocxOptions = {},
): SynthScenarioFile {
  return {
    path,
    bytes: new Uint8Array(
      buildDocx({
        text,
        core: options.core === undefined ? null : options.core,
        app: options.app === undefined ? null : options.app,
      }),
    ),
    extension: "docx",
    format:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
}

function pdf(path: string, text: string, fakeEncrypt = false): SynthScenarioFile {
  return {
    path,
    bytes: new Uint8Array(buildPdf({ text, fakeEncrypt })),
    extension: "pdf",
    format: "application/pdf",
  };
}

function textFile(path: string, text: string): SynthScenarioFile {
  return {
    path,
    bytes: new Uint8Array(Buffer.from(text, "utf8")),
    extension: "txt",
    format: "text/plain",
  };
}

/** Deterministic filler text with a per-file vocabulary, so files never collide. */
function filler(prefix: string, chars: number): string {
  const words: string[] = [];
  let index = 0;
  let length = 0;
  while (length < chars) {
    const word = `${prefix}${index.toString(36)}x${(index * 7919) % 100000}`;
    words.push(word);
    length += word.length + 1;
    index += 1;
  }
  return words.join(" ");
}

const NORTHWIND_CORE: CorePropertiesSpec = {
  creator: "Northwind Studio",
  lastModifiedBy: "Northwind Studio",
  created: "2026-11-01T09:00:00Z",
  modified: "2026-11-02T10:00:00Z",
};

const NORTHWIND_APP: ExtendedPropertiesSpec = {
  application: "CAST synth",
  company: "Northwind Traders Ltd.",
};

/* ------------------------------------------------------------------ */
/* scenarios                                                           */
/* ------------------------------------------------------------------ */

const PROPOSAL_TEXT = [
  "Prepared for: Northwind Traders",
  "Project: Aurora Refresh",
  "Deadline: 2026-12-01",
  "Total: $12,500.00",
  "Email: hello@northwind.example",
  "Phone: +1 555 0100",
  "",
  "This proposal describes the Aurora Refresh brand programme for Northwind Traders, covering discovery interviews, naming exploration, typography selection, colour studies, packaging concepts, photography direction, and a phased rollout across retail signage, store windows, printed catalogues, and the online shop. Each stage includes a review window so the client team can approve direction before production begins.",
].join("\n");

const ESTIMATE_TEXT = [
  "Prepared for: Northwind Traders",
  "Project: Aurora Refresh",
  "Deadline: 2026-12-01",
  "Total: $12,500.00",
  "Email: hello@northwind.example",
  "Phone: +1 555 0100",
  "",
  "The estimate covers strategy workshops, design development, production artwork, proofreading, and delivery of final files. Costs assume two revision rounds per deliverable, scheduled photography, and licensed typefaces purchased in the client's name. Travel, printing, media buying, and third party licensing are excluded and would be quoted separately if requested.",
].join("\n");

/**
 * Scenario A — a coherent package. Every claim that can be compared agrees,
 * so this scenario pins "zero findings" without hiding coverage gaps.
 */
function consistent(): SynthScenario {
  return {
    id: "consistent",
    description: "coherent delivery: matching client, project, deadline, total and contacts",
    delivery: {
      name: "Aurora Refresh",
      recipient: "Northwind Traders",
      brief:
        "Aurora Refresh proposal, estimate and cover sheet for the Northwind Traders account.",
    },
    requirements: [
      { label: "Proposal" },
      { label: "Estimate" },
      { label: "Cover" },
    ],
    files: [
      docx("proposal.docx", PROPOSAL_TEXT, {
        core: NORTHWIND_CORE,
        app: NORTHWIND_APP,
      }),
      docx("estimate.docx", ESTIMATE_TEXT, {
        core: NORTHWIND_CORE,
        app: NORTHWIND_APP,
      }),
      pdf(
        "cover.pdf",
        "Aurora Refresh cover sheet prepared for Northwind Traders.",
      ),
    ],
  };
}

/**
 * Scenario B — one file names a different client. Both the cross-file conflict
 * and the disagreement with the declared recipient are expected.
 */
function clientMismatch(): SynthScenario {
  return {
    id: "client-mismatch",
    description: "two labeled clients in one delivery",
    delivery: {
      name: "Aurora Refresh",
      recipient: "Northwind Traders",
      brief: "",
    },
    requirements: [],
    files: [
      docx(
        "proposal.docx",
        [
          "Prepared for: Northwind Traders",
          "Project: Aurora Refresh",
          "",
          "The enclosed proposal responds to the Northwind Traders brief for the Aurora Refresh programme, with scope, schedule, staffing and budget notes for the coming quarter.",
        ].join("\n"),
      ),
      docx(
        "cost-summary.docx",
        [
          "Client: Contoso Ltd",
          "Project: Aurora Refresh",
          "Total: $9,800.00",
          "Email: studio@contoso.example",
          "",
          "This cost summary sets out production hours, licensing charges, and delivery dates for the Contoso Ltd refresh programme, prepared by the studio finance team.",
        ].join("\n"),
      ),
    ],
  };
}

/** Scenario C — the same deadline stated two different ways. */
function conflictingDates(): SynthScenario {
  return {
    id: "conflicting-dates",
    description: "one deadline stated as two different calendar dates",
    delivery: { name: "Aurora Refresh", recipient: "Northwind Traders", brief: "" },
    requirements: [],
    files: [
      docx(
        "schedule.docx",
        [
          "Client: Northwind Traders",
          "Deadline: 2026-12-01",
          "",
          "The milestone schedule lists discovery, concepts, production artwork and final handover for the Aurora Refresh programme, with review windows between each stage.",
        ].join("\n"),
      ),
      docx(
        "memo.docx",
        [
          "Client: Northwind Traders",
          "Delivery date: 2026-12-15",
          "",
          "Internal memo confirming extended review time for the packaging concepts and the revised photography schedule requested by the client team.",
        ].join("\n"),
      ),
    ],
  };
}

/** Scenario D — two names claim to be the final version of the same deliverable. */
function competingFinals(): SynthScenario {
  return {
    id: "competing-finals",
    description: "two files claim to be the final brand guide",
    delivery: { name: "Aurora Refresh", recipient: "Northwind Traders", brief: "" },
    requirements: [],
    files: [
      docx(
        "brand-guide-final.docx",
        [
          "Client: Northwind Traders",
          "",
          "Final brand guide covering the logo suite, clear space rules, typography hierarchy, colour palette, photographic treatment, icon construction and accessible contrast guidance for print and screen.",
        ].join("\n"),
      ),
      docx(
        "brand-guide-final-v2.docx",
        [
          "Client: Northwind Traders",
          "",
          "Second issue of the final brand guide, revising the logo suite, expanding the colour palette, adding packaging examples, and documenting motion principles alongside the existing print specifications.",
        ].join("\n"),
      ),
    ],
  };
}

/** Scenario E — two stored files contain the same body text. */
function duplicateContent(): SynthScenario {
  const body = [
    "Client: Northwind Traders",
    "",
    "Aurora Refresh summary of approved direction: the wordmark keeps its existing proportions, the palette adds a deep green and warm sand, typography moves to a geometric sans for headings, photography favours natural light, and packaging uses uncoated stock with a single foil detail. Signage, window graphics, catalogue covers and the online shop all reuse the same approved layout system, with clear space rules and minimum sizes documented for each application.",
  ].join("\n");
  return {
    id: "duplicate-content",
    description: "two stored files with near-identical text",
    delivery: { name: "Aurora Refresh", recipient: "Northwind Traders", brief: "" },
    requirements: [],
    files: [
      docx("summary.docx", body, {
        core: { ...NORTHWIND_CORE, modified: "2026-11-02T10:00:00Z" },
      }),
      docx("archive/summary-copy.docx", body, {
        core: { ...NORTHWIND_CORE, modified: "2026-11-03T10:00:00Z" },
      }),
    ],
  };
}

/** Scenario F — a file nothing accounts for, plus an unexpected file type. */
function unexpectedFile(): SynthScenario {
  return {
    id: "unexpected-file",
    description: "unmapped notes and an executable in a document delivery",
    delivery: {
      name: "Aurora Refresh",
      recipient: "Northwind Traders",
      brief: "Proposal and estimate for the Northwind Traders refresh programme.",
    },
    requirements: [{ label: "Proposal" }, { label: "Estimate" }],
    files: [
      textFile(
        "notes.txt",
        "Lunch order for the studio kitchen: soup, salad, bread, fruit and coffee for the Friday review.",
      ),
      {
        path: "tools/installer.exe",
        // A minimal, inert DOS header — never executed, only inspected.
        bytes: new Uint8Array(
          Buffer.concat([
            Buffer.from("MZ", "ascii"),
            Buffer.alloc(126, 0),
            Buffer.from("This program cannot be run in DOS mode.", "ascii"),
          ]),
        ),
        extension: "exe",
        format: "application/octet-stream",
      },
    ],
  };
}

/** Scenario G — one file that cannot be read; the rest must still be analyzed. */
function encryptedGap(): SynthScenario {
  return {
    id: "encrypted-gap",
    description: "an encrypted PDF alongside a readable document",
    delivery: { name: "Aurora Refresh", recipient: "Northwind Traders", brief: "" },
    requirements: [],
    files: [
      pdf(
        "locked.pdf",
        "Prepared for: Northwind Traders. This page is encrypted and cannot be read without a password.",
        true,
      ),
      docx(
        "schedule.docx",
        [
          "Client: Northwind Traders",
          "Project: Aurora Refresh",
          "",
          "Readable schedule covering discovery, concept development, production artwork and handover dates for the refresh programme.",
        ].join("\n"),
      ),
    ],
  };
}

/** Scenario H — everything that must *not* become a finding. */
function falsePositiveTraps(): SynthScenario {
  return {
    id: "false-positive-traps",
    description:
      "placeholders, disclaimers, formatting variants and ambiguous dates that must not raise findings",
    delivery: {
      name: "Aurora Refresh",
      recipient: "Northwind Traders",
      brief: "",
    },
    requirements: [],
    files: [
      docx(
        "brief-response.docx",
        [
          "Client: [Client name]",
          "Deadline: TBD",
          "Total: Amount",
          "Total: 12,500",
          "",
          "Reply form for the brand refresh brief. Placeholder values are replaced once the client returns the signed scope document.",
        ].join("\n"),
      ),
      docx(
        "invoice-a.docx",
        [
          "Client: Northwind Traders Ltd.",
          "Email: accounts@northwind.example",
          "Phone: +1 555 0100",
          "Total: $12,500.00",
          "",
          "Invoice for design services rendered during the Aurora Refresh programme, including workshop facilitation, concept development and production artwork.",
        ].join("\n"),
      ),
      docx(
        "invoice-b.docx",
        [
          "Customer: northwind traders",
          "Contact email: billing@northwind.example",
          "Tel: 001 555 0100",
          "Grand total: USD 12,500",
          "Delivery date: 03/04/2026",
          "",
          "Statement of account for the Aurora Refresh programme, listing design hours, production support and final asset preparation.",
        ].join("\n"),
      ),
      docx(
        "footer.docx",
        [
          "Confidential. Intended for the addressee only. This page carries no client, deadline or billing statement.",
          "",
          "Aurora Refresh cover sheet for the Northwind Traders account.",
        ].join("\n"),
      ),
    ],
  };
}

/** Scenario I — enough text to exhaust the aggregate package-analysis budget. */
function largePackage(): SynthScenario {
  const files: SynthScenarioFile[] = [];
  for (let index = 0; index < 11; index += 1) {
    const letter = String.fromCharCode(97 + index);
    files.push(
      docx(
        `volume-${letter}.docx`,
        [
          "Client: Northwind Traders",
          "",
          filler(letter, 220_000),
        ].join("\n"),
        { app: NORTHWIND_APP },
      ),
    );
  }
  return {
    id: "large-package",
    description: "11 large documents that exceed the aggregate analysis budget",
    delivery: { name: "Aurora Refresh", recipient: "Northwind Traders", brief: "" },
    requirements: [],
    files,
  };
}

/* ------------------------------------------------------------------ */
/* registry                                                            */
/* ------------------------------------------------------------------ */

const BUILDERS: Readonly<Record<SynthScenarioId, () => SynthScenario>> = {
  consistent,
  "client-mismatch": clientMismatch,
  "conflicting-dates": conflictingDates,
  "competing-finals": competingFinals,
  "duplicate-content": duplicateContent,
  "unexpected-file": unexpectedFile,
  "encrypted-gap": encryptedGap,
  "false-positive-traps": falsePositiveTraps,
  "large-package": largePackage,
};

export const SYNTH_SCENARIO_IDS = Object.keys(BUILDERS).sort() as SynthScenarioId[];

/** Build one named scenario. A fresh object is returned on every call. */
export function buildScenario(id: SynthScenarioId): SynthScenario {
  return BUILDERS[id]();
}

/** Build every scenario, in id order (deterministic). */
export function buildAllScenarios(): SynthScenario[] {
  return SYNTH_SCENARIO_IDS.map((id) => buildScenario(id));
}
