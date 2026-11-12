import { createApp } from "./app";
import { loadConfig } from "./config";

/**
 * CAST API server entrypoint.
 *
 *   bun run dev        (watch mode)
 *   CAST_PORT=4318 bun start
 *
 * Binds 127.0.0.1 by default — CAST is a local tool and does not listen on
 * external interfaces unless CAST_HOST is set explicitly.
 */

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await createApp(config);

  app.server.listen(config.port, config.host, () => {
    console.log(`CAST server listening on http://${config.host}:${config.port}`);
    console.log(`Data directory: ${config.dataDir}`);
  });

  const shutdown = (signal: string) => {
    console.log(`\n${signal} received — shutting down.`);
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Failed to start CAST server:", err);
  process.exit(1);
});
