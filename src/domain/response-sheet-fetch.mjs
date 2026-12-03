// Fetch an official response-sheet page without turning the calculator into an
// open proxy. Only HTTP(S) URLs on public addresses are allowed, redirects are
// re-validated, and responses are size/time limited.
import { lookup } from "node:dns/promises";
import net from "node:net";

import { badRequest } from "../core/errors.mjs";

const MAX_BYTES = 6 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

const blockedAddresses = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]) {
  blockedAddresses.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
]) {
  blockedAddresses.addSubnet(address, prefix, "ipv6");
}

const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain", "ip6-localhost"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function cleanHostname(hostname) {
  return String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function mappedIpv4(address) {
  const lower = String(address || "").toLowerCase();
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex) return "";
  const high = Number.parseInt(hex[1], 16);
  const low = Number.parseInt(hex[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function isBlockedAddress(address) {
  const value = String(address || "").replace(/%.*$/, "");
  const family = net.isIP(value);
  if (!family) return true;
  const v4 = mappedIpv4(value);
  if (v4) return blockedAddresses.check(v4, "ipv4");
  return blockedAddresses.check(value, family === 6 ? "ipv6" : "ipv4");
}

async function assertSafeUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || "").trim());
  } catch {
    throw badRequest("Enter a valid response-sheet URL starting with http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw badRequest("Only http:// and https:// response-sheet links are supported.");
  }
  if (url.username || url.password) {
    throw badRequest("Response-sheet links must not contain a username or password.");
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw badRequest("Response-sheet links on non-standard ports are not supported.");
  }
  const hostname = cleanHostname(url.hostname);
  if (!hostname) throw badRequest("The response-sheet link is missing a host name.");
  if (BLOCKED_HOSTS.has(hostname) || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw badRequest("That host is not allowed.");
  }
  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw badRequest("That host is not allowed.");
    return url;
  }
  let records;
  try {
    records = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw badRequest("Could not resolve the response-sheet host. Check the link and try again.");
  }
  if (!records.length || records.some((record) => isBlockedAddress(record.address))) {
    throw badRequest("That host is not allowed.");
  }
  return url;
}

async function readLimited(response) {
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_BYTES) throw badRequest("The response-sheet page is too large to process.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw badRequest("The response-sheet page is too large to process.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchOnce(rawUrl) {
  let url = await assertSafeUrl(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 ExamIntelligenceAnswerKey/1.0",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-IN,en;q=0.9",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        },
      });
    } catch (error) {
      if (error?.name === "AbortError") {
        throw badRequest("The response-sheet server took too long to answer. Please try again.");
      }
      throw badRequest("Could not open the response-sheet link. Check the URL and try again.");
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw badRequest("The response-sheet link redirected without a destination.");
      url = await assertSafeUrl(new URL(location, url).href);
      continue;
    }

    if (!response.ok) {
      const error = new Error(`The response-sheet link returned HTTP ${response.status}.`);
      error.status = response.status;
      error.retryable = RETRYABLE_STATUS.has(response.status);
      throw error;
    }

    const html = await readLimited(response);
    if (!html.trim()) throw badRequest("The response-sheet page was empty.");
    return { html, url: url.href };
  }
  throw badRequest("The response-sheet link redirected too many times.");
}

/**
 * Fetch a response sheet. A direct server fetch works for TCS iON/Eduquity
 * pages; if a `*.digialm.com` host refuses the request, retry the same path on
 * the CDN host that serves official answer keys.
 */
export async function fetchResponseSheet(rawUrl) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetchOnce(rawUrl);
    } catch (error) {
      lastError = error;
      if (!error?.retryable) break;
      await new Promise((resolve) => setTimeout(resolve, 900 * (attempt + 1)));
    }
  }

  try {
    const parsed = new URL(String(rawUrl || "").trim());
    const host = cleanHostname(parsed.hostname);
    if (host.endsWith(".digialm.com") && host !== "cdn.digialm.com") {
      const cdn = new URL(parsed.href);
      cdn.hostname = "cdn.digialm.com";
      return await fetchOnce(cdn.href);
    }
  } catch {
    // Keep the original error below.
  }

  throw lastError?.status
    ? badRequest("The response-sheet link could not be opened. Open the link in your browser, copy the full address and try again.")
    : lastError || badRequest("Could not open the response-sheet link.");
}
