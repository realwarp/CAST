/**
 * The package rule catalog, in declaration order.
 *
 * Rules are added here by checkpoint (C–E). The list is static (no
 * module-global mutation) so the engine stays pure and every evaluation
 * starts from the same catalog.
 *
 * A rule that has a declaration in `PACKAGE_CHECKS` but no entry here
 * resolves to UNSUPPORTED with an explicit detail — never a silent pass.
 */
import type { PackageRule } from "../types.js";
import { ANOMALY_RULES } from "./anomalies.js";
import { BRIEF_RULES } from "./brief.js";
import { CONTACT_RULES } from "./contacts.js";
import { DATES_RULES } from "./dates.js";
import { DUPLICATE_RULES } from "./duplicates.js";
import { FINANCIAL_RULES } from "./financial.js";
import { IDENTITY_RULES } from "./identity.js";
import { VERSION_RULES } from "./versions.js";

/** All implemented package rules, in stable catalog order. */
export const PACKAGE_RULE_LIST: readonly PackageRule[] = [
  ...BRIEF_RULES,
  ...VERSION_RULES,
  ...IDENTITY_RULES,
  ...DATES_RULES,
  ...CONTACT_RULES,
  ...FINANCIAL_RULES,
  ...DUPLICATE_RULES,
  ...ANOMALY_RULES,
];

/** Lookup of the implemented rules by check id. */
export function packageRulesById(): ReadonlyMap<string, PackageRule> {
  return new Map(PACKAGE_RULE_LIST.map((rule) => [rule.declaration.id, rule]));
}
