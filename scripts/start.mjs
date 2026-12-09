// One-port production start: serves the built web app (apps/web/dist) and the
// API from 127.0.0.1. Usage: bun run build && bun run start
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webDir = join(root, "apps", "web", "dist");

if (!existsSync(join(webDir, "index.html"))) {
  console.error("The web app is not built. Run `bun run build` first, then `bun run start`.");
  process.exit(1);
}

const host = (process.env.CAST_HOST ?? "127.0.0.1").toLowerCase();
if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  console.error(
    `bun run start only listens on this computer. CAST_HOST=${host} is refused.\n` +
      "CAST has no sign-in, so do not expose it to a network.",
  );
  process.exit(1);
}

process.env.CAST_HOST = host;
process.env.CAST_WEB_DIR = webDir;
await import("../apps/server/src/main.ts");
