import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { DeliveryRepository, FileStore } from "@cast/core";
import { FileStatus } from "@cast/shared";
import { IngestService } from "./ingest";
import { HttpError } from "./config";

let dir: string;
let repo: DeliveryRepository;
let store: FileStore;
let service: IngestService;
let deliveryId: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cast-ingest-"));
  repo = await DeliveryRepository.memory();
  store = new FileStore({ root: dir, maxFileBytes: 1024 * 1024 });
  await store.init();
  service = new IngestService(repo, store, {
    maxFileBytes: 1024 * 1024,
    maxFilesPerDelivery: 3,
    maxPackageBytes: 2 * 1024 * 1024,
  });
  const d = repo.createDelivery({ name: "Test", recipient: "ACME" });
  deliveryId = d.id;
});

afterEach(async () => {
  repo.close();
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

function streamOf(content: string | Buffer): Readable {
  return Readable.from([Buffer.isBuffer(content) ? content : Buffer.from(content)]);
}

const PDF_BYTES = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, ...Buffer.alloc(64, 0x20)]);
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 0x00),
]);
const ZIP_BYTES = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.alloc(64, 0x00),
]);

describe("IngestService.ingestFile", () => {
  test("stores a PDF with detected format and audit trail", async () => {
    const result = await service.ingestFile(deliveryId, "Proposal.pdf", streamOf(PDF_BYTES));
    expect(result.file.format).toBe("application/pdf");
    expect(result.file.status).toBe(FileStatus.Stored);
    expect(result.duplicate).toBe(false);
    const audit = repo.listAudit(deliveryId);
    expect(audit.some((e) => e.action === "file_imported")).toBe(true);
  });

  test("detects zip container refined by extension", async () => {
    const result = await service.ingestFile(deliveryId, "Guide.docx", streamOf(ZIP_BYTES));
    expect(result.file.format).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(result.file.extension).toBe("docx");
  });

  test("stores PNG with image format", async () => {
    const result = await service.ingestFile(deliveryId, "Logo.png", streamOf(PNG_BYTES));
    expect(result.file.format).toBe("image/png");
  });

  test("flags duplicate content instead of storing a second copy entry", async () => {
    await service.ingestFile(deliveryId, "a.pdf", streamOf(PDF_BYTES));
    const second = await service.ingestFile(deliveryId, "b.pdf", streamOf(PDF_BYTES));
    expect(second.duplicate).toBe(true);
    expect(second.file.status).toBe(FileStatus.Rejected);
    expect(second.file.error).toContain("Duplicate");
  });

  test("sanitizes traversal file paths", async () => {
    const result = await service.ingestFile(deliveryId, "../../escape.pdf", streamOf(PDF_BYTES));
    expect(result.file.path).toBe("escape.pdf");
    expect(result.nameSanitized).toBe(true);
    // Stored inside delivery subtree.
    const stored = await store.read(`${deliveryId}/escape.pdf`);
    expect(stored).not.toBeNull();
  });

  test("rejects files beyond per-delivery count limit", async () => {
    await service.ingestFile(deliveryId, "1.pdf", streamOf(PDF_BYTES));
    await service.ingestFile(deliveryId, "2.png", streamOf(PNG_BYTES));
    await service.ingestFile(deliveryId, "3.docx", streamOf(ZIP_BYTES));
    await expect(
      service.ingestFile(deliveryId, "4.pdf", streamOf(PDF_BYTES)),
    ).rejects.toBeInstanceOf(HttpError);
    expect(repo.listFiles(deliveryId)).toHaveLength(3);
  });

  test("rejects oversized files with a clean error and no partial file", async () => {
    const big = Buffer.alloc(2 * 1024 * 1024, 0x61);
    let err: unknown;
    try {
      await service.ingestFile(deliveryId, "big.bin", streamOf(big));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(413);
    expect(await store.size(`${deliveryId}/big.bin`)).toBeNull();
  });

  test("enforces the package total-size cap with rollback", async () => {
    // maxPackageBytes = 2MB; two ~0.75MB PDFs fit, a third tips over after storing.
    const chunk = Buffer.alloc(750 * 1024, 0x61);
    chunk.set([0x25, 0x50, 0x44, 0x46], 0);
    await service.ingestFile(deliveryId, "one.pdf", streamOf(chunk));
    await service.ingestFile(deliveryId, "two.pdf", streamOf(chunk));
    let err: unknown;
    try {
      await service.ingestFile(deliveryId, "three.pdf", streamOf(chunk));
    } catch (e) {
      err = e;
    }
    expect((err as HttpError).status).toBe(413);
    // The third file was rolled back.
    expect(await store.size(`${deliveryId}/three.pdf`)).toBeNull();
    expect(repo.listFiles(deliveryId)).toHaveLength(2);
  });

  test("rejects unknown delivery", async () => {
    await expect(
      service.ingestFile("missing-id", "x.pdf", streamOf(PDF_BYTES)),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("IngestService.removeFile", () => {
  test("removes file content and record", async () => {
    const { file } = await service.ingestFile(deliveryId, "rm.pdf", streamOf(PDF_BYTES));
    const ok = await service.removeFile(deliveryId, file.id);
    expect(ok).toBe(true);
    expect(repo.listFiles(deliveryId)).toHaveLength(0);
    expect(await store.size(`${deliveryId}/rm.pdf`)).toBeNull();
    expect(repo.listAudit(deliveryId).some((e) => e.action === "file_removed")).toBe(true);
  });

  test("refuses to remove a file from another delivery", async () => {
    const other = repo.createDelivery({ name: "Other", recipient: "X" });
    const { file } = await service.ingestFile(deliveryId, "mine.pdf", streamOf(PDF_BYTES));
    const ok = await service.removeFile(other.id, file.id);
    expect(ok).toBe(false);
    expect(repo.listFiles(deliveryId)).toHaveLength(1);
  });
});
