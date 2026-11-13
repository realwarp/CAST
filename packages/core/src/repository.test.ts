import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { DeliveryRepository } from "./repository";
import { DeliveryState, FindingCategory, InspectionKind, Severity } from "@cast/shared";

let repo: DeliveryRepository;

beforeEach(async () => {
  repo = await DeliveryRepository.memory();
});

afterEach(() => {
  repo.close();
});

describe("deliveries", () => {
  test("creates and reads a delivery", () => {
    const d = repo.createDelivery({
      name: "ACME branding",
      recipient: "ACME Corp",
      brief: "Deliver the final brand identity package.",
      restrictedTerms: ["internal pricing"],
    });
    expect(d.state).toBe(DeliveryState.Draft);
    const fetched = repo.getDelivery(d.id);
    expect(fetched?.name).toBe("ACME branding");
    expect(fetched?.restrictedTerms).toEqual(["internal pricing"]);
    expect(fetched?.releaseState).toBeNull();
  });

  test("lists deliveries newest first", async () => {
    const a = repo.createDelivery({ name: "A", recipient: "x" });
    await new Promise((r) => setTimeout(r, 5));
    const b = repo.createDelivery({ name: "B", recipient: "y" });
    const list = repo.listDeliveries();
    expect(list.map((d) => d.id)).toEqual([b.id, a.id]);
  });

  test("updates a delivery and bumps updatedAt", async () => {
    const d = repo.createDelivery({ name: "Old", recipient: "x" });
    await new Promise((r) => setTimeout(r, 5));
    const updated = repo.updateDelivery(d.id, { name: "New" });
    expect(updated?.name).toBe("New");
    expect(updated!.updatedAt >= d.updatedAt).toBe(true);
  });

  test("deletes a delivery", () => {
    const d = repo.createDelivery({ name: "X", recipient: "y" });
    expect(repo.deleteDelivery(d.id)).toBe(true);
    expect(repo.getDelivery(d.id)).toBeNull();
    expect(repo.deleteDelivery(d.id)).toBe(false);
  });
});

describe("files", () => {
  test("adds and lists files", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    repo.addFile(d.id, {
      name: "logo.png",
      path: "logo.png",
      format: "image/png",
      extension: "png",
      size: 100,
      sha256: "a".repeat(64),
      status: "stored",
      error: null,
      importedAt: new Date().toISOString(),
    });
    const files = repo.listFiles(d.id);
    expect(files).toHaveLength(1);
    expect(files[0]?.name).toBe("logo.png");
  });

  test("detects duplicate content by sha256", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const ts = new Date().toISOString();
    const add = (name: string, sha: string) =>
      repo.addFile(d.id, {
        name,
        path: name,
        format: null,
        extension: null,
        size: 10,
        sha256: sha,
        status: "stored",
        error: null,
        importedAt: ts,
      });
    add("a.txt", "same-hash");
    add("b.txt", "same-hash");
    add("c.txt", "other-hash");
    const dupes = repo.findDuplicates(d.id);
    expect(dupes).toHaveLength(1);
    expect(dupes[0]?.map((f) => f.name).sort()).toEqual(["a.txt", "b.txt"]);
  });

  test("updates file format/status", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const f = repo.addFile(d.id, {
      name: "x.pdf",
      path: "x.pdf",
      format: null,
      extension: "pdf",
      size: 5,
      sha256: "b".repeat(64),
      status: "stored",
      error: null,
      importedAt: new Date().toISOString(),
    });
    repo.updateFile(f.id, { format: "application/pdf", status: "inspected" });
    const after = repo.getFile(f.id);
    expect(after?.format).toBe("application/pdf");
    expect(after?.status).toBe("inspected");
  });
});

describe("requirements", () => {
  test("adds and lists requirements", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    repo.addRequirements(d.id, [
      { label: "Brand guidelines", description: "", required: true },
      { label: "Colour palette", description: "", required: true },
    ]);
    const reqs = repo.listRequirements(d.id);
    expect(reqs).toHaveLength(2);
    expect(reqs[0]?.required).toBe(true);
    expect(reqs[0]?.matchedFileIds).toEqual([]);
  });

  test("updates requirement match and confirmation", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const [req] = repo.addRequirements(d.id, [
      { label: "Logo", description: "", required: true },
    ]);
    const updated = repo.updateRequirement(req!.id, {
      matchedFileIds: ["file_1"],
      confirmed: true,
    });
    expect(updated?.matchedFileIds).toEqual(["file_1"]);
    expect(updated?.confirmed).toBe(true);
  });
});

describe("findings", () => {
  const makeFinding = (title: string) => ({
    ruleId: "test.rule",
    fileId: null,
    fileName: null,
    category: FindingCategory.Anomaly,
    severity: Severity.Low,
    confidence: 0.5,
    title,
    explanation: "ex",
    evidence: [],
    recommendedAction: "act",
    reviewRequired: false,
    kind: InspectionKind.Verified,
    limitation: null,
  });

  test("appendFindings then list (findings are append-only across runs)", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    const inserted = repo.appendFindings(
      d.id,
      [makeFinding("one"), makeFinding("two")],
      "run-1",
    );
    expect(inserted).toHaveLength(2);
    expect(inserted[0]?.status).toBe("open");
    expect(inserted[0]?.runId).toBe("run-1");
    // A second run appends; nothing is deleted.
    const second = repo.appendFindings(d.id, [makeFinding("three")], "run-2");
    expect(second[0]?.runId).toBe("run-2");
    expect(repo.listFindings(d.id)).toHaveLength(3);
    expect(repo.listFindingsByRun("run-1")).toHaveLength(2);
    expect(repo.listFindingsByRun("run-2")).toHaveLength(1);
  });

  test("findings from multiple runs are all listed and never deleted", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    repo.appendFindings(d.id, [makeFinding("keep-me")], "run-1");
    repo.appendFindings(d.id, [makeFinding("new_one")], "run-2");
    const all = repo.listFindings(d.id);
    expect(all).toHaveLength(2);
    expect(all.map((f) => f.title).sort()).toEqual(["keep-me", "new_one"]);
  });
});

describe("scan summary", () => {
  test("upsert and get", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    repo.upsertScan(d.id, {
      deliveryId: d.id,
      startedAt: "t0",
      completedAt: "t1",
      filesInspected: 3,
      filesTotal: 4,
      findingsTotal: 2,
      limitations: ["pptx: embedded objects not parsed"],
      rulesApplied: ["pdf.metadata.author"],
    });
    const scan = repo.getScan(d.id);
    expect(scan?.filesInspected).toBe(3);
    expect(scan?.limitations).toHaveLength(1);
    // Upsert overwrites.
    repo.upsertScan(d.id, {
      deliveryId: d.id,
      startedAt: "t2",
      completedAt: "t3",
      filesInspected: 4,
      filesTotal: 4,
      findingsTotal: 5,
      limitations: [],
      rulesApplied: [],
    });
    expect(repo.getScan(d.id)?.findingsTotal).toBe(5);
  });
});

describe("audit", () => {
  test("records and lists events in order", () => {
    const d = repo.createDelivery({ name: "D", recipient: "r" });
    repo.recordAudit(d.id, "created", "delivery created");
    repo.recordAudit(d.id, "file_imported", "logo.png");
    repo.recordAudit(d.id, "finding_resolved", "rule x");
    const events = repo.listAudit(d.id);
    expect(events.map((e) => e.action)).toEqual([
      "created",
      "file_imported",
      "finding_resolved",
    ]);
  });
});
