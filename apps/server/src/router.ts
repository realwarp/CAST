import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "./config";

/**
 * Minimal typed router over node:http. Runs identically under Bun and Node.
 *
 * Handlers receive (req, params, query, body) and return a JSON-serializable result
 * or a ResponseInit-style object { status, body }.
 */

export type RouteHandler = (
  req: IncomingMessage,
  params: Record<string, string>,
  query: URLSearchParams,
  body: unknown,
) => Promise<unknown> | unknown;

interface Route {
  method: string;
  segments: string[];
  handler: RouteHandler;
}

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, handler: RouteHandler): this {
    const segments = path
      .split("/")
      .filter((s) => s.length > 0)
      .map((s) => (s.startsWith(":") ? `:${s.slice(1)}` : s));
    this.routes.push({ method, segments, handler });
    return this;
  }

  get(path: string, handler: RouteHandler): this {
    return this.add("GET", path, handler);
  }
  post(path: string, handler: RouteHandler): this {
    return this.add("POST", path, handler);
  }
  patch(path: string, handler: RouteHandler): this {
    return this.add("PATCH", path, handler);
  }
  put(path: string, handler: RouteHandler): this {
    return this.add("PUT", path, handler);
  }
  delete(path: string, handler: RouteHandler): this {
    return this.add("DELETE", path, handler);
  }

  /** Match a request; returns the handler + params, or 404/405 signals. */
  match(
    method: string,
    pathname: string,
  ): { handler: RouteHandler; params: Record<string, string> } | "404" | "405" {
    const parts = pathname.split("/").filter((s) => s.length > 0);
    let sawPathMatch = false;

    for (const route of this.routes) {
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < route.segments.length; i++) {
        const seg = route.segments[i]!;
        const part = parts[i]!;
        if (seg.startsWith(":")) {
          try {
            params[seg.slice(1)] = decodeURIComponent(part);
          } catch {
            throw new HttpError(400, "bad_request", "Malformed percent-escape in the request path");
          }
        } else if (seg !== part) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      sawPathMatch = true;
      if (route.method === method || (route.method === "GET" && method === "HEAD")) {
        return { handler: route.handler, params };
      }
    }
    return sawPathMatch ? "405" : "404";
  }
}

/** Read and parse a JSON body with a size guard. */
export async function readJsonBody(
  req: IncomingMessage,
  maxBytes = 1024 * 1024,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, "payload_too_large", "Request body too large");
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "bad_request", "Request body is not valid JSON");
  }
}

/** No other site may embed the UI or API responses (SECURITY-REVIEW F6). */
export const FRAME_HEADERS = {
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
} as const;

/** Send a JSON response with the correct status. */
export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "x-content-type-options": "nosniff",
    ...FRAME_HEADERS,
  });
  res.end(payload);
}

/** A non-JSON response (file download). Returned by a handler, sent by the dispatcher. */
export class RawResponse {
  constructor(
    readonly status: number,
    readonly headers: Record<string, string>,
    readonly body: Buffer,
  ) {}
}

/** Send raw bytes with explicit headers. */
export function sendBytes(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: Buffer,
): void {
  res.writeHead(status, { ...FRAME_HEADERS, ...headers, "content-length": body.length });
  res.end(body);
}
