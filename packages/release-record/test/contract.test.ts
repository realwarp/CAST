import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FindingCategory,
  FileStatus,
  InspectionKind,
  RECORD_FILE_STATUS_VALUES,
  RECORD_FINDING_CATEGORY_VALUES,
  RECORD_INSPECTION_KIND_VALUES,
  RECORD_SEVERITY_VALUES,
  SEVERITY_ORDER,
} from "@cast/shared";

describe("contract", () => {
  test("record enums mirror the shared enums", () => {
    expect([...RECORD_SEVERITY_VALUES]).toEqual([...SEVERITY_ORDER]);
    expect([...RECORD_FINDING_CATEGORY_VALUES].sort()).toEqual(Object.values(FindingCategory).sort());
    expect([...RECORD_INSPECTION_KIND_VALUES].sort()).toEqual(Object.values(InspectionKind).sort());
    expect([...RECORD_FILE_STATUS_VALUES].sort()).toEqual(Object.values(FileStatus).sort());
  });
});

describe("purity", () => {
  test("src imports no fs, http, sqlite, bun, core or engine module", () => {
    const dir = join(import.meta.dir, "..", "src");
    const banned = /(node:fs|node:http|node:sqlite|bun:|@cast\/core|@cast\/release-engine)/;
    const hits: string[] = [];
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".ts")) continue;
      const text = readFileSync(join(dir, name), "utf8");
      text.split("\n").forEach((line, i) => {
        if (banned.test(line)) hits.push(`${name}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });

  test("src has no clock, random or env access", () => {
    const dir = join(import.meta.dir, "..", "src");
    const hits: string[] = [];
    for (const name of readdirSync(dir)) {
      const text = readFileSync(join(dir, name), "utf8");
      if (/Date\.now\(|new Date\(|Math\.random|randomUUID|process\.env/.test(text)) hits.push(name);
    }
    expect(hits).toEqual([]);
  });
});
