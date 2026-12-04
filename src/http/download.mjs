// Shared helpers for routes that send generated files as attachments.
import { requestIsSecure } from "./cookies.mjs";

const FALLBACK_ORIGIN = "https://examintelligence.vercel.app";

/** Header value that keeps non-ASCII file names readable in every browser. */
export function downloadFileName(name) {
  const ascii = String(name || "app-download")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name || "app-download")}`;
}

/** Public origin used inside generated download helpers. */
export function publicOrigin(req) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim();
  if (!/^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i.test(host)) {
    return FALLBACK_ORIGIN;
  }
  return `${requestIsSecure(req) ? "https" : "http"}://${host}`;
}
