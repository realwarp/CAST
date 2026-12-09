import { mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { DeliveryRepository, FileStore } from "@cast/core";
import type { ServerConfig } from "./config";
import { assertLoopbackHost, loadConfig } from "./config";
import { IngestService } from "./ingest";
import { createRequestHandler, type AppContext } from "./routes";
import { ScanService } from "./scan";

/**
 * Assemble the CAST API server from a config. Kept separate from main.ts so
 * integration tests can boot a real server on an ephemeral port with isolated
 * storage.
 */

export interface AppHandle {
  server: Server;
  config: ServerConfig;
  /** Stop accepting connections and close the database. */
  close(): Promise<void>;
}

export async function createApp(
  config: ServerConfig = loadConfig(),
): Promise<AppHandle> {
  assertLoopbackHost(config.host);
  await mkdir(config.dataDir, { recursive: true });

  const repo = await DeliveryRepository.open(config.dbPath);
  const store = new FileStore({
    root: config.filesDir,
    maxFileBytes: config.maxFileBytes,
  });
  await store.init();

  const ingest = new IngestService(repo, store, {
    maxFileBytes: config.maxFileBytes,
    maxFilesPerDelivery: config.maxFilesPerDelivery,
    maxPackageBytes: config.maxPackageBytes,
  });

  const scan = new ScanService(repo, store);

  // Scans left QUEUED/SCANNING by a previous process (crash, restart) can never
  // finish; settle them as FAILED rather than letting the UI wait forever.
  const interrupted = repo.recoverInterruptedScans();
  if (interrupted > 0) {
    console.warn(
      `[cast-server] settled ${interrupted} interrupted scan run(s) from a previous process as FAILED`,
    );
  }

  const ctx: AppContext = { repo, store, ingest, scan, config };
  const server = createServer(createRequestHandler(ctx));

  return {
    server,
    config,
    close: async () => {
      // Cut lingering keep-alive connections so close() resolves promptly.
      (server as unknown as { closeAllConnections?: () => void })
        .closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      repo.close();
    },
  };
}
