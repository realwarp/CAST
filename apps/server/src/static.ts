import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { FRAME_HEADERS } from "./router";
import { extname, join, normalize, resolve, sep } from "node:path";

/**
 * Serve the built web app (apps/web/dist) from the API port. Used only when
 * `config.webDir` is set (`bun run start`). GET/HEAD only; paths cannot leave
 * the directory; unknown extension-less paths get index.html (SPA routes).
 */

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

async function fileIn(root: string, rel: string): Promise<string | null> {
  const full = resolve(join(root, normalize(rel)));
  if (full !== root && !full.startsWith(root + sep)) return null;
  try {
    return (await stat(full)).isFile() ? full : null;
  } catch {
    return null;
  }
}

/** Returns true when it wrote a response. */
export async function serveStatic(
  webDir: string,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const root = resolve(webDir);
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (rel.includes("\0")) return false;
  let file = await fileIn(root, rel === "/" ? "index.html" : rel.replace(/^[/\\]+/, ""));
  if (!file && extname(rel) === "") file = await fileIn(root, "index.html");
  if (!file) return false;
  const body = await readFile(file);
  res.writeHead(200, {
    "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "content-length": body.length,
    "x-content-type-options": "nosniff",
    ...FRAME_HEADERS,
    "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
  });
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}
