/**
 * Requirement completion accounting. Pure functions over snapshot requirements.
 */
import type {
  ReleasePolicy,
} from "./policy.js";
import type {
  RequirementCompletion,
  RequirementGroupCompletion,
  SnapshotRequirement,
} from "./types.js";

function groupOf(
  requirements: SnapshotRequirement[],
  allowWaived: boolean,
): RequirementGroupCompletion {
  const group: RequirementGroupCompletion = {
    total: requirements.length,
    matched: 0,
    waived: 0,
    missing: 0,
    needsReview: 0,
    unverified: 0,
    satisfied: 0,
  };
  for (const req of requirements) {
    switch (req.status) {
      case "matched":
        group.matched += 1;
        group.satisfied += 1;
        break;
      case "waived":
        group.waived += 1;
        if (allowWaived) group.satisfied += 1;
        break;
      case "missing":
        group.missing += 1;
        break;
      case "needs_review":
        group.needsReview += 1;
        break;
      case "unverified":
        group.unverified += 1;
        break;
    }
  }
  return group;
}

export function requirementCompletionOf(
  requirements: SnapshotRequirement[],
  policy: ReleasePolicy,
): RequirementCompletion {
  const required = requirements.filter((req) => req.required);
  const optional = requirements.filter((req) => !req.required);
  return {
    total: requirements.length,
    required: groupOf(required, policy.allowWaivedMandatory),
    optional: groupOf(optional, policy.allowWaivedMandatory),
  };
}
