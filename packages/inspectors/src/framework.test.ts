import { describe, expect, test } from "bun:test";
import {
  type CapabilityDeclaration,
  CheckStatus,
  type FindingInput,
} from "@cast/shared";
import {
  BufferFile,
  computeCoverage,
  EVIDENCE_EXCERPT_MAX,
  type FileInspection,
  InspectorProgrammingError,
  InspectionRecorder,
  type Inspector,
  type InspectableFile,
  pickInspector,
  sanitizeExcerpt,
} from "./framework.js";

/**
 * The coverage model exists so a file with zero findings can never be mistaken
 * for a file that passed every check. These tests pin the rules that enforce
 * that guarantee inside the recorder/coverage engine, independent of any
 * concrete inspector.
 */

const PARSE: CapabilityDeclaration = {
  id: "test.parse",
  label: "Parses",
  securityRelevant: true,
};
const JAVASCRIPT: CapabilityDeclaration = {
  id: "test.javascript",
  label: "Scripts",
  securityRelevant: true,
};
const TYPOGRAPHY: CapabilityDeclaration = {
  id: "test.typography",
  label: "Typography",
  securityRelevant: false,
};

function testFile(): InspectableFile {
  return new BufferFile(
    { fileId: "file-1", fileName: "doc.pdf", extension: "pdf", size: 4 },
    new Uint8Array([1, 2, 3, 4]),
  );
}

function recorderWith(capabilities: readonly CapabilityDeclaration[]): InspectionRecorder {
  return new InspectionRecorder("test", "Test inspector", capabilities, testFile(), "test-parser@1");
}

function draft(capability: string, ruleId = "test.rule"): {
  capability: string;
  ruleId: string;
  category: "integrity";
  severity: "low";
  title: string;
  explanation: string;
  recommendedAction: string;
  evidence: { locator: string }[];
} {
  return {
    capability,
    ruleId,
    category: "integrity",
    severity: "low",
    title: "Test finding",
    explanation: "Recorded by a test.",
    recommendedAction: "None.",
    evidence: [{ locator: "locator" }],
  };
}

describe("recorder: statuses and coverage", () => {
  test("every declared capability yields exactly one result, in declaration order", () => {
    const recorder = recorderWith([PARSE, JAVASCRIPT, TYPOGRAPHY]);
    recorder.passed(PARSE.id);
    recorder.found(JAVASCRIPT.id);
    recorder.passed(TYPOGRAPHY.id);

    const result = recorder.finish();
    expect(result.checks.map((check) => check.capability)).toEqual([
      PARSE.id,
      JAVASCRIPT.id,
      TYPOGRAPHY.id,
    ]);
    expect(result.coverage).toEqual({
      declared: 3,
      counts: {
        [CheckStatus.Passed]: 2,
        [CheckStatus.Findings]: 1,
        [CheckStatus.Unsupported]: 0,
        [CheckStatus.Skipped]: 0,
        [CheckStatus.Failed]: 0,
      },
      unverified: [],
      complete: true,
    });
  });

  test("a declared capability the implementation never reports becomes SKIPPED, never PASSED", () => {
    const recorder = recorderWith([PARSE, JAVASCRIPT]);
    recorder.passed(PARSE.id);

    const result = recorder.finish();
    const javascript = result.checks.find((check) => check.capability === JAVASCRIPT.id);
    expect(javascript?.status).toBe(CheckStatus.Skipped);
    expect(javascript?.detail).toContain("no result reported");
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified).toEqual([
      {
        capability: JAVASCRIPT.id,
        status: CheckStatus.Skipped,
        detail: "no result reported by the inspector implementation",
      },
    ]);
  });

  test("an unsupported security-relevant check blocks completion and appears in unverified", () => {
    const recorder = recorderWith([PARSE, JAVASCRIPT]);
    recorder.passed(PARSE.id);
    recorder.unsupported(JAVASCRIPT.id, "encrypted content cannot be inspected");

    const result = recorder.finish();
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified).toEqual([
      {
        capability: JAVASCRIPT.id,
        status: CheckStatus.Unsupported,
        detail: "encrypted content cannot be inspected",
      },
    ]);
    expect(result.limitations).toContain(
      `${JAVASCRIPT.id}: encrypted content cannot be inspected`,
    );
  });

  test("a failed check is a coverage gap, not a validation result", () => {
    const recorder = recorderWith([PARSE]);
    recorder.failed(PARSE.id, "parser threw");

    const result = recorder.finish();
    expect(result.coverage.counts[CheckStatus.Failed]).toBe(1);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified[0]?.status).toBe(CheckStatus.Failed);
  });

  test("a non-security skip blocks completion but leaves unverified empty", () => {
    const recorder = recorderWith([PARSE, TYPOGRAPHY]);
    recorder.passed(PARSE.id);
    recorder.skipped(TYPOGRAPHY.id, "font resource cap reached");

    const result = recorder.finish();
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified).toEqual([]);
    expect(result.coverage.counts[CheckStatus.Skipped]).toBe(1);
  });
});

describe("recorder: findings", () => {
  test("a capability with findings and no explicit status becomes FINDINGS", () => {
    const recorder = recorderWith([JAVASCRIPT]);
    recorder.recordFinding(draft(JAVASCRIPT.id, "test.js"));

    const result = recorder.finish();
    expect(result.checks[0]).toEqual({
      capability: JAVASCRIPT.id,
      status: CheckStatus.Findings,
      findingRules: ["test.js"],
    });
    expect(result.coverage.complete).toBe(true);
    expect(result.findings).toHaveLength(1);
  });

  test("findings recorded against a SKIPPED check still surface and never upgrade the status", () => {
    const recorder = recorderWith([JAVASCRIPT]);
    recorder.recordFinding(draft(JAVASCRIPT.id, "test.partial"));
    recorder.skipped(JAVASCRIPT.id, "only the first 10 pages were walked");

    const result = recorder.finish();
    expect(result.checks[0]?.status).toBe(CheckStatus.Skipped);
    expect(result.checks[0]?.findingRules).toEqual(["test.partial"]);
    expect(result.findings).toHaveLength(1);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.unverified[0]?.status).toBe(CheckStatus.Skipped);
  });

  test("findings recorded against an UNSUPPORTED check still surface", () => {
    const recorder = recorderWith([JAVASCRIPT]);
    recorder.recordFinding(draft(JAVASCRIPT.id, "test.partial"));
    recorder.unsupported(JAVASCRIPT.id, "capability gap");

    const result = recorder.finish();
    expect(result.checks[0]?.status).toBe(CheckStatus.Unsupported);
    expect(result.findings).toHaveLength(1);
  });

  test("rule ids are de-duplicated per capability", () => {
    const recorder = recorderWith([JAVASCRIPT]);
    recorder.recordFinding(draft(JAVASCRIPT.id, "test.same"));
    recorder.recordFinding(draft(JAVASCRIPT.id, "test.same"));
    recorder.recordFinding(draft(JAVASCRIPT.id, "test.other"));

    const result = recorder.finish();
    expect(result.checks[0]?.findingRules).toEqual(["test.same", "test.other"]);
    expect(result.findings).toHaveLength(3);
  });

  test("evidence is bound to the file, given the default source, and truncated", () => {
    const recorder = recorderWith([PARSE]);
    const finding = draft(PARSE.id);
    finding.evidence = [{ locator: "Info /Author", excerpt: "x".repeat(500) } as never];
    recorder.recordFinding(finding);

    const stored: FindingInput = recorder.finish().findings[0]!;
    expect(stored.evidence[0]?.fileId).toBe("file-1");
    expect(stored.evidence[0]?.source).toBe("test-parser@1");
    expect(stored.evidence[0]?.excerpt?.length).toBeLessThanOrEqual(EVIDENCE_EXCERPT_MAX);
    expect(stored.kind).toBe("verified");
    expect(stored.confidence).toBe(1);
  });
});

describe("recorder: programming errors", () => {
  test("a finding without evidence is rejected", () => {
    const recorder = recorderWith([PARSE]);
    expect(() =>
      recorder.recordFinding({ ...draft(PARSE.id), evidence: [] }),
    ).toThrow(InspectorProgrammingError);
  });

  test("reporting an undeclared capability is rejected", () => {
    const recorder = recorderWith([PARSE]);
    expect(() => recorder.passed("test.undeclared")).toThrow(InspectorProgrammingError);
    expect(() => recorder.recordFinding(draft("test.undeclared"))).toThrow(
      InspectorProgrammingError,
    );
  });

  test("reporting a capability twice is rejected", () => {
    const recorder = recorderWith([PARSE]);
    recorder.passed(PARSE.id);
    expect(() => recorder.found(PARSE.id)).toThrow(InspectorProgrammingError);
  });

  test("duplicate capability declarations are rejected", () => {
    expect(() => recorderWith([PARSE, { ...PARSE }])).toThrow(InspectorProgrammingError);
  });

  test("the recorder cannot be used after finish", () => {
    const recorder = recorderWith([PARSE]);
    recorder.passed(PARSE.id);
    recorder.finish();
    expect(() => recorder.passed(PARSE.id)).toThrow(InspectorProgrammingError);
    expect(() => recorder.finish()).toThrow(InspectorProgrammingError);
  });
});

describe("computeCoverage", () => {
  const capabilities = [PARSE, TYPOGRAPHY];

  test("rejects a check for an undeclared capability", () => {
    expect(() =>
      computeCoverage(capabilities, [
        { capability: "test.other", status: CheckStatus.Passed, findingRules: [] },
      ]),
    ).toThrow(InspectorProgrammingError);
  });

  test("rejects duplicate check results", () => {
    expect(() =>
      computeCoverage(capabilities, [
        { capability: PARSE.id, status: CheckStatus.Passed, findingRules: [] },
        { capability: PARSE.id, status: CheckStatus.Findings, findingRules: [] },
      ]),
    ).toThrow(InspectorProgrammingError);
  });

  test("rejects a missing check result for a declared capability", () => {
    expect(() =>
      computeCoverage(capabilities, [
        { capability: PARSE.id, status: CheckStatus.Passed, findingRules: [] },
      ]),
    ).toThrow(InspectorProgrammingError);
  });

  test("unverified entries follow declaration order", () => {
    const summary = computeCoverage(
      [JAVASCRIPT, PARSE],
      [
        { capability: PARSE.id, status: CheckStatus.Unsupported, findingRules: [] },
        { capability: JAVASCRIPT.id, status: CheckStatus.Failed, findingRules: [] },
      ],
    );
    expect(summary.unverified.map((entry) => entry.capability)).toEqual([
      JAVASCRIPT.id,
      PARSE.id,
    ]);
  });
});

describe("sanitizeExcerpt", () => {
  test("strips control characters and caps length with an ellipsis", () => {
    const sanitized = sanitizeExcerpt(`a\u0000b\u001Fc`, 10);
    expect(sanitized).toBe("a b c");

    const capped = sanitizeExcerpt("x".repeat(50), 10);
    expect(capped.length).toBe(10);
    expect(capped.endsWith("…")).toBe(true);
  });
});

describe("pickInspector", () => {
  function fake(id: string, claims: boolean): Inspector {
    return {
      id,
      name: id,
      capabilities: [],
      accepts: async () => claims,
      inspect: async (): Promise<FileInspection> => {
        throw new Error("not used");
      },
    };
  }

  test("returns the first inspector that claims the file", async () => {
    const picked = await pickInspector(
      [fake("first", false), fake("second", true), fake("third", true)],
      testFile(),
    );
    expect(picked?.id).toBe("second");
  });

  test("returns null when no inspector claims the file", async () => {
    expect(await pickInspector([fake("first", false)], testFile())).toBeNull();
  });
});
