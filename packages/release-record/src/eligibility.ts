import type { EligibilityContext, EligibilityResult } from "./types.js";

/** Which decisions may become a record. First matching row decides. */
export function exportEligibility(ctx: EligibilityContext): EligibilityResult {
  if (!ctx.deliveryExists) {
    return {
      ok: false,
      httpStatus: 404,
      code: "not_found",
      message: "Delivery not found.",
    };
  }
  if (ctx.scanActive) {
    return {
      ok: false,
      httpStatus: 409,
      code: "scan_in_progress",
      message: "A scan is running. Wait for it to finish.",
    };
  }
  if (ctx.decision === null) {
    return {
      ok: false,
      httpStatus: 409,
      code: "no_decision",
      message: "Evaluate this delivery first.",
    };
  }
  if (ctx.decision.status === "not_evaluated") {
    return {
      ok: false,
      httpStatus: 422,
      code: "export_not_available",
      message: "No verdict exists yet, so there is nothing to record.",
    };
  }
  if (!ctx.decisionFresh) {
    return {
      ok: false,
      httpStatus: 409,
      code: "decision_stale",
      message:
        "The delivery changed after the last decision. Evaluate again.",
    };
  }
  return { ok: true, status: ctx.decision.status };
}
