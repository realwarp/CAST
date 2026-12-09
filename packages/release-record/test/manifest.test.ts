import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ReleaseRecordManifestSchema } from "@cast/shared";
import { buildManifest, verifyManifest, ReleaseRecordError } from "../src/index.js";
import {
  blockedInput,
  decision,
  deepFreeze,
  failedRunInput,
  needsReviewInput,
  readyInput,
} from "./fixtures.js";

const GOLDEN = join(import.meta.dir, "golden");

function golden(name: string, actual: string): void {
  const path = join(GOLDEN, `${name}.manifest.json`);
  if (process.env["UPDATE_GOLDEN"] === "1" || !existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual);
  }
  // Normalize line endings: git autocrlf may rewrite the checked-out golden file.
  expect(actual).toBe(readFileSync(path, "utf8").replace(/\r\n/g, "\n"));
}

const CASES = {
  ready: () => readyInput(),
  "needs-review": () => needsReviewInput(),
  blocked: () => blockedInput(),
  "failed-run": () => failedRunInput(),
  masked: () => needsReviewInput({ evidenceDetail: "masked" }),
} as const;

describe("golden manifests", () => {
  for (const [name, make] of Object.entries(CASES)) {
    test(`${name} matches the committed golden file and verifies`, () => {
      const built = buildManifest(make());
      golden(name, built.manifestJson);
      expect(ReleaseRecordManifestSchema.safeParse(JSON.parse(built.manifestJson)).success).toBe(true);
      const check = verifyManifest(built.manifestJson);
      expect(check.problems).toEqual([]);
      expect(check.ok).toBe(true);
      expect(check.actualDigest).toBe(built.digest);
    });
  }
});

describe("banners", () => {
  test("READY uses the ruled wording and never claims approval", () => {
    const { manifest } = buildManifest(readyInput());
    expect(manifest.banner.title).toBe("Inspection record - READY");
    expect(manifest.banner.text).toBe(
      "CAST found no blocking condition and no open review item under policy 1.0.0 against inspection run #3. Operator waivers and accepted risks are listed below.",
    );
    expect(manifest.banner.flags).toContain("waivers_present");
  });

  test("needs review and blocked are labelled as not a release approval", () => {
    const nr = buildManifest(needsReviewInput()).manifest.banner;
    const bl = buildManifest(blockedInput()).manifest.banner;
    expect(nr.title).toBe("Inspection record - NEEDS REVIEW - NOT A RELEASE APPROVAL");
    expect(bl.title).toBe("Inspection record - BLOCKED - NOT A RELEASE APPROVAL");
    expect(nr.text).toContain("1 item(s)");
    expect(bl.text).toContain("1 blocking condition(s)");
    for (const b of [nr, bl]) {
      expect(`${b.title} ${b.text}`).not.toMatch(/READY|release record/i);
    }
  });

  test("flags: failed run, security gaps, absent package analysis, exceptions, masking", () => {
    const failed = buildManifest(failedRunInput()).manifest.banner.flags;
    expect(failed).toEqual(["run_failed", "coverage_incomplete", "package_analysis_absent", "waivers_present"]);
    expect(buildManifest(blockedInput()).manifest.banner.flags).toContain("exceptions_present");
    expect(buildManifest(needsReviewInput({ evidenceDetail: "masked" })).manifest.banner.flags).toContain("evidence_masked");
    const gaps = buildManifest(
      readyInput({
        run: { ...readyInput().run, complete: false, unverifiedSecurityFiles: 1 },
      }),
    ).manifest.banner.flags;
    expect(gaps).toContain("unverified_security_content");
  });
});

describe("builder contract", () => {
  test("does not mutate or alias a deep-frozen input", () => {
    const input = deepFreeze(needsReviewInput());
    const before = JSON.stringify(input);
    const built = buildManifest(input);
    expect(JSON.stringify(input)).toBe(before);
    // Arrays in the output are copies, not the input arrays.
    expect(built.manifest.decision.reviewItems[0]?.refs.findingIds).not.toBe(
      input.decision.reviewItems[0]?.refs.findingIds,
    );
    expect(built.manifest.run.rulesApplied).not.toBe(input.run.rulesApplied);
  });

  test("later mutation of the input leaves a built manifest unchanged", () => {
    const input = needsReviewInput();
    const built = buildManifest(input);
    const snapshot = built.manifestJson;
    input.delivery.name = "changed";
    input.decision.reviewItems[0]!.refs.findingIds.push("zzz");
    input.run.rulesApplied.push("zzz");
    expect(JSON.parse(JSON.stringify(built.manifest))).toEqual(JSON.parse(snapshot));
  });

  test("shuffled inputs give identical bytes", () => {
    const a = needsReviewInput();
    const b = needsReviewInput();
    b.files.reverse();
    b.findings.reverse();
    b.requirements.reverse();
    b.triage.reverse();
    expect(buildManifest(b).manifestJson).toBe(buildManifest(a).manifestJson);
    const withTriage = (r: boolean) => {
      const x = readyInput();
      x.triage = [
        ...x.triage,
        { ...x.triage[0]!, id: "t0", findingId: "0" },
      ];
      if (r) x.triage.reverse();
      return buildManifest(x).manifestJson;
    };
    expect(withTriage(true)).toBe(withTriage(false));
  });

  test("files and findings are sorted", () => {
    const m = buildManifest(readyInput()).manifest;
    expect(m.files.map((f) => f.path)).toEqual(["docs/brief.pdf", "logo.png"]);
  });

  test("refuses an input it cannot record honestly", () => {
    expect(() => buildManifest(readyInput({ decision: decision({ status: "not_evaluated" }) }))).toThrow(ReleaseRecordError);
    expect(() => buildManifest(readyInput({ decision: decision({ runId: "other" }) }))).toThrow(ReleaseRecordError);
    expect(() => buildManifest(readyInput({ sequence: 0 }))).toThrow(ReleaseRecordError);
    expect(() => buildManifest(readyInput({ findings: [{ ...readyInput().findings[0]!, runId: "other" }] }))).toThrow(ReleaseRecordError);
  });

  test("rejects values that cannot be hashed safely", () => {
    const bad = (confidence: number) =>
      buildManifest(readyInput({ findings: [{ ...readyInput().findings[0]!, confidence }] }));
    expect(() => bad(Number.NaN)).toThrow();
    expect(() => buildManifest(readyInput({ delivery: { ...readyInput().delivery, name: "x\uD800y" } }))).toThrow(/surrogate/);
    expect(() => buildManifest(readyInput({ files: [{ ...readyInput().files[0]!, size: 2 ** 60 }] }))).toThrow(/2\^53/);
  });
});
