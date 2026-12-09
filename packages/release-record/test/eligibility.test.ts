import { describe, expect, test } from "bun:test";
import { exportEligibility, type EligibilityContext } from "../src/index.js";
import { decision } from "./fixtures.js";

const ok: EligibilityContext = {
  deliveryExists: true,
  scanActive: false,
  decision: decision(),
  decisionFresh: true,
};

describe("exportEligibility", () => {
  test("allows ready, needs_review and blocked", () => {
    for (const status of ["ready", "needs_review", "blocked"] as const) {
      expect(exportEligibility({ ...ok, decision: decision({ status }) })).toEqual({ ok: true, status });
    }
  });

  test("one case per refusal row", () => {
    expect(exportEligibility({ ...ok, deliveryExists: false })).toMatchObject({ ok: false, httpStatus: 404, code: "not_found" });
    expect(exportEligibility({ ...ok, scanActive: true })).toMatchObject({ httpStatus: 409, code: "scan_in_progress" });
    expect(exportEligibility({ ...ok, decision: null })).toMatchObject({ httpStatus: 409, code: "no_decision" });
    expect(exportEligibility({ ...ok, decision: decision({ status: "not_evaluated" }) })).toMatchObject({ httpStatus: 422, code: "export_not_available" });
    expect(exportEligibility({ ...ok, decisionFresh: false })).toMatchObject({ httpStatus: 409, code: "decision_stale" });
  });

  test("precedence: missing delivery > scan running > no decision > not evaluated > stale", () => {
    const worst: EligibilityContext = { deliveryExists: false, scanActive: true, decision: null, decisionFresh: false };
    expect(exportEligibility(worst)).toMatchObject({ code: "not_found" });
    expect(exportEligibility({ ...worst, deliveryExists: true })).toMatchObject({ code: "scan_in_progress" });
    expect(exportEligibility({ ...worst, deliveryExists: true, scanActive: false })).toMatchObject({ code: "no_decision" });
    expect(
      exportEligibility({ ...worst, deliveryExists: true, scanActive: false, decision: decision({ status: "not_evaluated" }) }),
    ).toMatchObject({ code: "export_not_available" });
    expect(
      exportEligibility({ ...worst, deliveryExists: true, scanActive: false, decision: decision() }),
    ).toMatchObject({ code: "decision_stale" });
  });
});
