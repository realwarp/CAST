import { describe, expect, test } from "bun:test";
import { buildManifest, renderReportHtml } from "../src/index.js";
import { allStrings, blockedInput, failedRunInput, needsReviewInput, readyInput } from "./fixtures.js";

/** Hand-built input: every withheld free-text field holds a SECRET-* token. */
describe("masked mode (hand-built input)", () => {
  const cases = {
    needsReview: needsReviewInput({ evidenceDetail: "masked" }),
    blocked: blockedInput({ evidenceDetail: "masked" }),
    failedRun: failedRunInput({ evidenceDetail: "masked" }),
    ready: readyInput({ evidenceDetail: "masked" }),
  };

  for (const [name, input] of Object.entries(cases)) {
    test(`${name}: no SECRET token appears in any string of the manifest or HTML`, () => {
      const { manifest, manifestJson } = buildManifest(input);
      const strings = allStrings(manifest);
      expect(strings.filter((s) => s.includes("SECRET"))).toEqual([]);
      expect(manifestJson).not.toContain("SECRET");
      expect(renderReportHtml(manifest)).not.toContain("SECRET");
    });
  }

  test("full mode keeps the same tokens, so the test above can fail", () => {
    const { manifestJson } = buildManifest(needsReviewInput());
    for (const token of [
      "SECRET-title", "SECRET-excerpt", "SECRET-review-message", "SECRET-gap-detail",
      "SECRET-check-detail", "SECRET-package-detail", "SECRET-brief", "SECRET-term-1",
    ]) {
      expect(manifestJson).toContain(token);
    }
  });

  test("operator reasons are kept as written and the record says so", () => {
    const m = buildManifest(readyInput({ evidenceDetail: "masked" })).manifest;
    expect(m.operator.triage[0]?.reason).toBe("KEPT-operator-reason");
    expect(m.operator.requirements[1]?.waiverReason).toBe("KEPT-waiver-reason");
    expect(m.masking?.notApplied).toContain("operator.triage[].reason");
    expect(m.masking?.notApplied).toContain("operator.requirements[].waiverReason");
    expect(m.masking?.applied).toContain("findings[].fingerprint");
    expect(m.masking?.warning).toContain("typed by the operator");
  });

  test("finding fingerprint is present only in full mode; masked joins on findingId", () => {
    const masked = buildManifest(readyInput({ evidenceDetail: "masked" })).manifest;
    const full = buildManifest(readyInput()).manifest;
    expect(masked.findings.every((f) => f.fingerprint === null)).toBe(true);
    expect(masked.operator.triage.every((t) => t.fingerprint === null && t.findingId !== "")).toBe(true);
    expect(full.findings.every((f) => typeof f.fingerprint === "string")).toBe(true);
    expect(full.operator.triage[0]?.fingerprint).not.toBeNull();
  });

  test("masked keeps ids, codes, counts, statuses, file names and sha256", () => {
    const m = buildManifest(needsReviewInput({ evidenceDetail: "masked" })).manifest;
    expect(m.decision.reviewItems[0]?.code).toBe("open_review_finding");
    expect(m.decision.reviewItems[0]?.message).toBeNull();
    expect(m.delivery.restrictedTermsCount).toBe(2);
    expect(m.delivery.restrictedTerms).toBeNull();
    expect(m.files[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(m.findings[0]?.ruleId).toBe("pdf.metadata.author");
    expect(m.findings[0]?.evidence[0]?.locator).toBe("/Info/Author");
    expect(m.findings[0]?.evidence[0]?.excerpt).toBeNull();
    expect(m.run.limitationCount).toBe(0);
  });

  test("failed run: limitation count survives masking", () => {
    const m = buildManifest(failedRunInput({ evidenceDetail: "masked" })).manifest;
    expect(m.run.limitations).toBeNull();
    expect(m.run.limitationCount).toBe(1);
    expect(m.run.error).toBeNull();
  });
});
