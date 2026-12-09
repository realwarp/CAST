import type { IncomingMessage } from "node:http";
import { HttpError } from "./config";

/**
 * Request boundary for every /api route. CAST is a no-auth local tool, so a page
 * on another origin (or a DNS-rebinding host name) must not reach it.
 */

function hostnameOf(hostHeader: string): string | null {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isLoopbackName(name: string): boolean {
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}

/** Reject requests whose Host or Origin is not this machine (or the configured host). */
export function assertLocalRequest(req: IncomingMessage, configuredHost: string): void {
  const allowed = (name: string | null): boolean =>
    name !== null &&
    (isLoopbackName(name) ||
      name === configuredHost.toLowerCase() ||
      name === `[${configuredHost.toLowerCase()}]`);

  const host = req.headers.host;
  if (typeof host !== "string" || !allowed(hostnameOf(host))) {
    throw new HttpError(403, "forbidden_host", "This host name is not allowed.");
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let originHost: string | null = null;
    try {
      originHost = new URL(String(origin)).hostname.toLowerCase();
    } catch {
      originHost = null;
    }
    if (!allowed(originHost)) {
      throw new HttpError(403, "forbidden_origin", "This origin is not allowed.");
    }
  }
}

/**
 * A request that carries a body must declare it as JSON. `text/plain` is a
 * "simple" cross-site content type that browsers send without a preflight.
 */
export function assertJsonBody(req: IncomingMessage): void {
  const hasBody =
    req.headers["transfer-encoding"] !== undefined ||
    (req.headers["content-length"] !== undefined && req.headers["content-length"] !== "0");
  if (!hasBody) return;
  const type = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") {
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Request bodies must be sent as application/json.",
    );
  }
}
