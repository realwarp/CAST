import { z } from "zod";
import type { ApiError } from "@cast/shared";

/**
 * Server-wide configuration. All values come from environment variables with safe
 * defaults so the app runs with zero configuration (docs/DEVELOPMENT.md).
 */

const EnvSchema = z.object({
  CAST_DATA_DIR: z.string().optional(),
  CAST_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  CAST_HOST: z.string().optional(),
  CAST_WEB_DIR: z.string().optional(),
  CAST_MAX_FILE_MB: z.coerce.number().positive().max(2048).optional(),
  CAST_MAX_FILES_PER_DELIVERY: z.coerce.number().int().positive().optional(),
  CAST_MAX_PACKAGE_MB: z.coerce.number().positive().optional(),
});

/**
 * Measured (docs/GAP-ANALYSIS.md G5): scanning uses about 25x the file size in
 * RAM (57 MB file: 1.78 GB peak; 107 MB: 2.75 GB). 64 MB keeps one scan near
 * 1.6 GB. Raise with CAST_MAX_FILE_MB only on a machine with the memory.
 */
export const DEFAULT_MAX_FILE_MB = 64;

export interface ServerConfig {
  /** Root data directory (SQLite db + stored files). */
  dataDir: string;
  /** Absolute path to the SQLite database file. */
  dbPath: string;
  /** Root directory for imported file storage. */
  filesDir: string;
  host: string;
  port: number;
  /** Built web app to serve next to the API (`bun run start`). Unset: API only. */
  webDir?: string;
  /** Max bytes for a single uploaded file. */
  maxFileBytes: number;
  /** Max number of files accepted per delivery. */
  maxFilesPerDelivery: number;
  /** Max total stored bytes per delivery. */
  maxPackageBytes: number;
}

/** CAST has no sign-in, so it only ever listens on this computer (SECURITY-REVIEW F5). */
export function assertLoopbackHost(host: string): void {
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host.toLowerCase())) {
    throw new Error(
      `CAST_HOST=${host} is refused: CAST has no sign-in and only listens on a loopback address (127.0.0.1, localhost, ::1).`,
    );
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(env);
  const envVals = parsed.success ? parsed.data : {};
  assertLoopbackHost(envVals.CAST_HOST ?? "127.0.0.1");

  const repoRoot = resolveRepoRoot();
  const dataDir =
    envVals.CAST_DATA_DIR ?? process.env.CAST_DATA_DIR ?? `${repoRoot}/.cast-data`;
  const maxFileMb = envVals.CAST_MAX_FILE_MB ?? DEFAULT_MAX_FILE_MB;

  return {
    dataDir,
    dbPath: `${dataDir}/cast.db`,
    filesDir: `${dataDir}/files`,
    host: envVals.CAST_HOST ?? "127.0.0.1",
    port: envVals.CAST_PORT ?? 4318,
    ...(envVals.CAST_WEB_DIR ? { webDir: envVals.CAST_WEB_DIR } : {}),
    maxFileBytes: Math.round(maxFileMb * 1024 * 1024),
    maxFilesPerDelivery: envVals.CAST_MAX_FILES_PER_DELIVERY ?? 500,
    maxPackageBytes: Math.round((envVals.CAST_MAX_PACKAGE_MB ?? 2048) * 1024 * 1024),
  };
}

/**
 * Locate the monorepo root (where package.json has `workspaces`) so the default data
 * directory is stable regardless of which process cwd we were launched from.
 */
function resolveRepoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = require("node:path").join(dir, "package.json");
      const fs = require("node:fs");
      if (fs.existsSync(pkg)) {
        const json = JSON.parse(fs.readFileSync(pkg, "utf8"));
        if (json.workspaces) return dir;
      }
    } catch {
      /* keep walking */
    }
    const parent = require("node:path").dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/* -------------------------- error helpers -------------------------- */

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
  toEnvelope(): ApiError {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export const badRequest = (msg: string, details?: unknown) =>
  new HttpError(400, "bad_request", msg, details);
export const notFound = (msg: string) => new HttpError(404, "not_found", msg);
export const payloadTooLarge = (msg: string) =>
  new HttpError(413, "payload_too_large", msg);
export const unsupportedMedia = (msg: string) =>
  new HttpError(415, "unsupported_media_type", msg);
export const internal = (msg = "Internal server error") =>
  new HttpError(500, "internal_error", msg);
