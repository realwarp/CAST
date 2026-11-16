/**
 * Package engine foundation tests (Checkpoint B).
 *
 * These pin down the contract every later rule relies on:
 *   - the Zod boundary rejects malformed input (never coerces),
 *   - every declared check resolves to exactly one honest status,
 *   - unimplemented checks are UNSUPPORTED (silence is never success),
 *   - deterministic ordering / determinism under shuffled input,
 *   - un-extractable files reduce coverage and are recorded as limitations,
 *   - a failing rule becomes FAILED + limitation, never a crash,
 *   - package invariants (fileId null, non-critical, reviewRequired, evidence).
 */
import { describe, expect, test } from "bun:test";
import { CheckStatus, FindingCategory, Severity } from "@cast/shared";
import {
  PACKAGE_CHECKS,
  PACKAGE_RULE_LIST,
  analyzePackage,
  makePackageFinding,
  type PackageAnalysisInputRaw,
  type PackageRule,
  type PackageRuleOutcome,
} from "../src/index.js";
import { PackageRuleId } from "../src/types.js";

/** Declared checks that no rule implements yet (must report UNSUPPORTED). */
const UNIMPLEMENTED = PACKAGE_CHECKS.filter(
  (check) =>
    !PACKAGE_RULE_LIST.some((rule) => rule.declaration.id === check.id),
);

/* ------------------------------------------------------------------ */
/* fixtures                                                            */
/* ------------------------------------------------------------------ */

function file(
  id: string,
  name: string,
  overrides: Partial<NonNullable<PackageAnalysisInputRaw["files"]>[number]> = {},
) {
  return {
    id,
    name,
    path: name,
    extension: name.includes(".") ? name.split(".").pop()! : null,
    format: "application/octet-stream",
    size: 100,
    sha256: `sha-${id}`,
    status: "stored" as const,
    position: 0,
    ...overrides,
  };
}

function extracted(
  fileId: string,
  text: string,
  overrides: Partial<
    NonNullable<PackageAnalysisInputRaw["extracted"]>[number]
  > = {},
) {
  return {
    fileId,
    extractable: true,
    limitations: [] as string[],
    segments: [{ locator: "page 1", text }],
    metadata: {
      company: null,
      author: null,
      lastModifiedBy: null,
      created: null,
      modified: null,
    },
    ...overrides,
  };
}

function baseInput(
  overrides: Partial<PackageAnalysisInputRaw> = {},
): PackageAnalysisInputRaw {
  return {
    runId: "run-1",
    delivery: {
      id: "delivery-1",
      name: "Website refresh",
      recipient: "Northwind Traders",
      brief: "Deliver the final brand guidelines and the website design files.",
    },
    requirements: [
      {
        id: "req-1",
        label: "Brand guidelines",
        description: "",
        required: true,
        matchedFileIds: ["f1"],
        confirmed: true,
        status: "matched" as const,
      },
    ],
    files: [
      file("f1", "brand-guidelines.docx", { position: 0 }),
      file("f2", "proposal-final.pdf", { position: 1 }),
    ],
    extracted: [
      extracted("f1", "Brand guidelines for Northwind Traders"),
      extracted("f2", "Proposal for Northwind Traders"),
    ],
    limits: {},
    ...overrides,
  };
}

function stubRule(
  id: PackageRuleId,
  evaluate: (ctx: Parameters<PackageRule["evaluate"]>[0]) => PackageRuleOutcome,
): PackageRule {
  const declaration = PACKAGE_CHECKS.find((check) => check.id === id);
  if (!declaration) throw new Error(`no declaration for ${id}`);
  return { declaration, evaluate };
}

function checkOf(
  result: ReturnType<typeof analyzePackage>,
  id: PackageRuleId,
) {
  const check = result.checks.find((entry) => entry.checkId === id);
  if (!check) throw new Error(`no check result for ${id}`);
  return check;
}

/* ------------------------------------------------------------------ */
/* boundary                                                            */
/* ------------------------------------------------------------------ */

describe("input boundary", () => {
  test("malformed input is rejected loudly, never coerced", () => {
    const bad = baseInput() as unknown as Record<string, unknown>;
    expect(() =>
      analyzePackage({ ...bad, files: "not-an-array" } as never),
    ).toThrow();
    expect(() =>
      analyzePackage({ ...bad, files: [{ ...file("x", "x.txt"), status: "bogus" }] } as never),
    ).toThrow();
    expect(() => analyzePackage({ ...bad, runId: "" } as never)).toThrow();
  });

  test("missing optional inputs default instead of failing", () => {
    const input = baseInput();
    const result = analyzePackage({
      ...input,
      requirements: undefined,
      extracted: undefined,
      limits: undefined,
    } as unknown as PackageAnalysisInputRaw);
    expect(result.checks).toHaveLength(PACKAGE_CHECKS.length);
  });
});

/* ------------------------------------------------------------------ */
/* coverage model                                                      */
/* ------------------------------------------------------------------ */

describe("check coverage", () => {
  test("every declared check gets exactly one result, in catalog order", () => {
    const result = analyzePackage(baseInput());
    expect(result.checks.map((check) => check.checkId)).toEqual(
      PACKAGE_CHECKS.map((check) => check.id),
    );
  });

  test("a declared check with no rule is UNSUPPORTED, never PASSED", () => {
    // Simulate a catalog where one check has no implementation yet.
    const present = PACKAGE_RULE_LIST.filter(
      (rule) => rule.declaration.id !== PackageRuleId.AnomalyUnexpectedType,
    );
    const result = analyzePackage(baseInput(), { rules: present });
    const check = checkOf(result, PackageRuleId.AnomalyUnexpectedType);
    expect(check.status).toBe(CheckStatus.Unsupported);
    expect(check.detail).toContain("no implemented rule");
    expect(check.findingRules).toEqual([]);
    expect(result.complete).toBe(false);
    expect(result.rulesApplied).not.toContain(
      PackageRuleId.AnomalyUnexpectedType,
    );
  });

  test("the shipped catalog implements every declared check exactly once", () => {
    expect(UNIMPLEMENTED).toEqual([]);
    expect(PACKAGE_RULE_LIST).toHaveLength(PACKAGE_CHECKS.length);
    expect(
      new Set(PACKAGE_RULE_LIST.map((rule) => rule.declaration.id)).size,
    ).toBe(PACKAGE_CHECKS.length);
  });

  test("package checks all declare inputs and an inherent limitation", () => {
    for (const check of PACKAGE_CHECKS) {
      expect(check.inputs.length).toBeGreaterThan(0);
      expect(check.limitation.length).toBeGreaterThan(20);
      expect(check.securityRelevant).toBe(false);
    }
  });

  test("PASSED means ran-and-found-nothing; FINDINGS means ran-and-found", () => {
    const passing = analyzePackage(baseInput(), {
      rules: [
        stubRule(PackageRuleId.IdentityClientConflict, () => ({
          status: CheckStatus.Passed,
          findings: [],
          detail: "compared 2 files; no conflict",
          limitations: [],
        })),
      ],
    });
    const passCheck = checkOf(passing, PackageRuleId.IdentityClientConflict);
    expect(passCheck.status).toBe(CheckStatus.Passed);
    expect(passCheck.findingRules).toEqual([]);
    expect(passing.rulesApplied).toContain(PackageRuleId.IdentityClientConflict);
    expect(passing.complete).toBe(false); // other checks still unimplemented

    const found = analyzePackage(baseInput(), {
      rules: [
        stubRule(PackageRuleId.IdentityClientConflict, () => ({
          status: CheckStatus.Findings,
          findings: [
            makePackageFinding({
              ruleId: PackageRuleId.IdentityClientConflict,
              category: FindingCategory.Consistency,
              severity: Severity.High,
              title: "Client names conflict",
              explanation: "Two files name different clients.",
              evidence: [
                { fileId: "f1", locator: "paragraph 1", excerpt: "Client: Alpha" },
                { fileId: "f2", locator: "page 1", excerpt: "Client: Beta" },
              ],
              recommendedAction: "Confirm which client this delivery is for.",
            }),
          ],
          detail: "compared 2 files",
          limitations: [],
        })),
      ],
    });
    const foundCheck = checkOf(found, PackageRuleId.IdentityClientConflict);
    expect(foundCheck.status).toBe(CheckStatus.Findings);
    expect(foundCheck.findingRules).toEqual([
      PackageRuleId.IdentityClientConflict,
    ]);
    expect(found.findings).toHaveLength(1);
    expect(found.findings[0]!.fileId).toBeNull();
    expect(found.findings[0]!.evidence.map((e) => e.fileId)).toEqual(["f1", "f2"]);
  });

  test("a throwing rule becomes FAILED with a recorded limitation", () => {
    const result = analyzePackage(baseInput(), {
      rules: [
        stubRule(PackageRuleId.DuplicateNearContent, () => {
          throw new Error("boom");
        }),
      ],
    });
    const check = checkOf(result, PackageRuleId.DuplicateNearContent);
    expect(check.status).toBe(CheckStatus.Failed);
    expect(check.detail).toContain("boom");
    expect(result.limitations.some((note) => note.includes("boom"))).toBe(true);
    expect(result.complete).toBe(false);
  });

  test("an undeclared rule id fails loudly (programming error)", () => {
    const rule = stubRule(PackageRuleId.IdentityClientConflict, () => ({
      status: CheckStatus.Passed,
      findings: [],
      detail: "",
      limitations: [],
    }));
    expect(() =>
      analyzePackage(baseInput(), {
        rules: [
          {
            declaration: { ...rule.declaration, id: "package.bogus.rule" as never },
            evaluate: rule.evaluate,
          },
        ],
      }),
    ).toThrow(/no matching declaration/);
  });

  test("a duplicated rule id fails loudly", () => {
    const rule = stubRule(PackageRuleId.IdentityClientConflict, () => ({
      status: CheckStatus.Passed,
      findings: [],
      detail: "",
      limitations: [],
    }));
    expect(() =>
      analyzePackage(baseInput(), { rules: [rule, rule] }),
    ).toThrow(/registered twice/);
  });
});

/* ------------------------------------------------------------------ */
/* findings invariants + caps                                          */
/* ------------------------------------------------------------------ */

describe("package finding invariants", () => {
  test("critical severity is rejected by the builder", () => {
    expect(() =>
      makePackageFinding({
        ruleId: PackageRuleId.IdentityClientConflict,
        category: FindingCategory.Consistency,
        severity: Severity.Critical,
        title: "x",
        explanation: "x",
        evidence: [{ fileId: "f1" }],
        recommendedAction: "x",
      }),
    ).toThrow(/never hard-blocks/);
  });

  test("a finding that violates invariants is rejected, not persisted", () => {
    const result = analyzePackage(baseInput(), {
      rules: [
        stubRule(PackageRuleId.IdentityClientConflict, () => ({
          status: CheckStatus.Findings,
          findings: [
            {
              ...makePackageFinding({
                ruleId: PackageRuleId.IdentityClientConflict,
                category: FindingCategory.Consistency,
                severity: Severity.High,
                title: "bad finding",
                explanation: "x",
                evidence: [{ fileId: "f1" }],
                recommendedAction: "x",
              }),
              fileId: "f1", // package findings must be fileId null
            },
          ],
          detail: "",
          limitations: [],
        })),
      ],
    });
    expect(result.findings).toEqual([]);
    expect(result.limitations.some((n) => n.includes("rejected by package invariants"))).toBe(
      true,
    );
  });

  test("per-rule caps turn excess findings into a recorded limitation", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      makePackageFinding({
        ruleId: PackageRuleId.IdentityClientConflict,
        category: FindingCategory.Consistency,
        severity: Severity.High,
        title: `conflict ${index}`,
        explanation: "x",
        evidence: [{ fileId: "f1" }],
        recommendedAction: "x",
      }),
    );
    const result = analyzePackage(
      baseInput({ limits: { maxFindingsPerRule: 5 } }),
      {
        rules: [
          stubRule(PackageRuleId.IdentityClientConflict, () => ({
            status: CheckStatus.Findings,
            findings: many,
            detail: "",
            limitations: [],
          })),
        ],
      },
    );
    expect(result.findings).toHaveLength(5);
    expect(
      result.limitations.some(
        (note) => note.includes("7 additional finding(s)") && note.includes("cap"),
      ),
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* determinism                                                         */
/* ------------------------------------------------------------------ */

describe("determinism", () => {
  test("shuffled file order produces identical output", () => {
    const rules = [
      stubRule(PackageRuleId.DuplicateNearContent, (ctx) => {
        const names = ctx.files.map((view) => view.file.name);
        return {
          status: CheckStatus.Findings,
          findings: [
            makePackageFinding({
              ruleId: PackageRuleId.DuplicateNearContent,
              category: FindingCategory.Version,
              severity: Severity.Medium,
              title: names.join(" + "),
              explanation: "x",
              evidence: ctx.files.map((view) => ({ fileId: view.file.id })),
              recommendedAction: "x",
            }),
          ],
          detail: "",
          limitations: [],
        };
      }),
    ];

    const forward = baseInput();
    const shuffled = baseInput({
      // Same files, same declared positions, different array order: the
      // engine must normalize rather than trust caller ordering.
      files: [...forward.files].reverse(),
      extracted: [...(forward.extracted ?? [])].reverse(),
    });

    const a = JSON.stringify(analyzePackage(forward, { rules }));
    const b = JSON.stringify(analyzePackage(shuffled, { rules }));
    expect(a).toBe(b);
  });

  test("running twice on the same input yields byte-identical JSON", () => {
    const a = JSON.stringify(analyzePackage(baseInput()));
    const b = JSON.stringify(analyzePackage(baseInput()));
    expect(a).toBe(b);
  });
});

/* ------------------------------------------------------------------ */
/* limitations / coverage honesty                                      */
/* ------------------------------------------------------------------ */

describe("coverage honesty", () => {
  test("an un-extractable file is excluded and recorded as a limitation", () => {
    const result = analyzePackage(
      baseInput({
        extracted: [
          extracted("f1", "Brand guidelines for Northwind Traders"),
          {
            fileId: "f2",
            extractable: false,
            limitations: ["the PDF is encrypted"],
            segments: [],
            metadata: null,
          },
        ],
      }),
    );
    expect(result.limitations.some((n) => n.includes("proposal-final.pdf"))).toBe(
      true,
    );
    expect(result.limitations.some((n) => n.includes("encrypted"))).toBe(true);
    const textCheck = result.checks.find(
      (check) => check.checkId === PackageRuleId.IdentityClientConflict,
    )!;
    expect(textCheck.filesExcluded).toBe(1);
  });

  test("the per-file text cap is recorded, never applied silently", () => {
    const result = analyzePackage(
      baseInput({ limits: { maxTextCharsPerFile: 10 } }),
    );
    expect(
      result.limitations.some(
        (note) =>
          note.includes("per-file analysis cap") &&
          note.includes("brand-guidelines.docx"),
      ),
    ).toBe(true);
  });

  test("a file with no extraction entry at all is recorded, never ignored", () => {
    const input = baseInput();
    const result = analyzePackage({
      ...input,
      extracted: (input.extracted ?? []).filter((entry) => entry.fileId !== "f2"),
    });
    expect(
      result.limitations.some(
        (note) => note.includes("no extraction entry") && note.includes("proposal-final.pdf"),
      ),
    ).toBe(true);
  });

  test("an empty package still resolves every check honestly", () => {
    const result = analyzePackage(
      baseInput({ files: [], extracted: [], requirements: [] }),
    );
    expect(result.checks).toHaveLength(PACKAGE_CHECKS.length);
    for (const check of result.checks) {
      // Nothing to compare is never a finding, and never a silent pass for a
      // check that could not run.
      expect(check.status).not.toBe(CheckStatus.Findings);
      expect(check.detail.length).toBeGreaterThan(0);
    }
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
  });

  test("rejected duplicate files are visible for evidence but never rule targets", () => {
    const result = analyzePackage(
      baseInput({
        files: [
          ...baseInput().files,
          file("f3", "proposal-final (1).pdf", {
            position: 2,
            status: "rejected",
          }),
        ],
        extracted: [
          ...(baseInput().extracted ?? []),
          extracted("f3", "Proposal for Northwind Traders"),
        ],
      }),
    );
    const textCheck = result.checks.find(
      (check) => check.checkId === PackageRuleId.IdentityClientConflict,
    )!;
    expect(textCheck.filesConsidered).toBe(2);
  });
});
