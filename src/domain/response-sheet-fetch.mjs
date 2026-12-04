// Fetch an official response-sheet page without turning the calculator into an
// open proxy.
//
// The host is resolved once, every returned address is checked against the
// private/reserved ranges, and the socket is then pinned to the validated
// address. Re-resolving during the request would allow DNS rebinding (a public
// answer on the first lookup, an internal address on the second). Redirects are
// re-validated the same way. Responses are size/time limited.
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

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

/**
 * Validate a URL and resolve it to one pinned address.
 * @returns {Promise<{url:URL,address:string,family:number}>}
 */
async function resolveSafe(raw) {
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

  const literalFamily = net.isIP(hostname);
  if (literalFamily) {
    if (isBlockedAddress(hostname)) throw badRequest("That host is not allowed.");
    return { url, address: hostname, family: literalFamily };
  }

  let records;
  try {
    records = await dnsLookup(hostname, { all: true, verbatim: true });
  } catch {
    throw badRequest("Could not resolve the response-sheet host. Check the link and try again.");
  }
  if (!records.length || records.some((record) => isBlockedAddress(record.address))) {
    throw badRequest("That host is not allowed.");
  }
  const chosen = records[0];
  return { url, address: chosen.address, family: chosen.family || net.isIP(chosen.address) };
}

function decoderFor(headers) {
  const encoding = String(headers["content-encoding"] || "").trim().toLowerCase();
  if (!encoding || encoding === "identity") return null;
  if (encoding === "gzip" || encoding === "x-gzip") return zlib.createGunzip();
  if (encoding === "deflate") return zlib.createInflate();
  if (encoding === "br") return zlib.createBrotliDecompress();
  return false;
}

/** Read a response body with both compressed and decoded size limits. */
function readLimited(stream, headers) {
  const length = Number(headers["content-length"] || 0);
  if (length > MAX_BYTES) {
    stream.destroy();
    return Promise.reject(badRequest("The response-sheet page is too large to process."));
  }
  const decoder = decoderFor(headers);
  if (decoder === false) {
    stream.destroy();
    return Promise.reject(badRequest("The response-sheet page uses an unsupported compression format."));
  }

  const source = decoder ? stream.pipe(decoder) : stream;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const fail = (message) => {
      if (settled) return;
      stream.destroy();
      decoder?.destroy();
      finish(reject, badRequest(message));
    };
    const timer = setTimeout(
      () => fail("The response-sheet server took too long to answer. Please try again."),
      REQUEST_TIMEOUT_MS,
    );

    stream.on("error", () => fail("Could not read the response-sheet page."));
    decoder?.on("error", () => fail("Could not read the response-sheet page."));
    source.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        fail("The response-sheet page is too large to process.");
        return;
      }
      chunks.push(chunk);
    });
    source.on("end", () => finish(resolve, Buffer.concat(chunks).toString("utf8")));
    source.on("error", () => fail("Could not read the response-sheet page."));
  });
}

/** Open one request to the already-validated address. */
function requestPinned({ url, address, family }) {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === "https:";
    const hostname = cleanHostname(url.hostname);
    const options = {
      protocol: url.protocol,
      hostname,
      port: url.port || (secure ? 443 : 80),
      path: `${url.pathname || "/"}${url.search}`,
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 ExamIntelligenceAnswerKey/1.0",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-IN,en;q=0.9",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
      // Pin the socket to the address validated above. The Host header still
      // carries the original host name because options.hostname is unchanged.
      lookup: (_host, _options, callback) => callback(null, address, family),
    };
    if (secure && !net.isIP(hostname)) options.servername = hostname;

    const request = (secure ? https : http).request(options, (response) => {
      resolve({
        status: Number(response.statusCode) || 0,
        headers: response.headers,
        stream: response,
      });
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      const timeout = new Error("response-sheet request timed out");
      timeout.code = "ETIMEDOUT";
      request.destroy(timeout);
    });
    request.on("error", (error) => {
      reject(badRequest(error?.code === "ETIMEDOUT"
        ? "The response-sheet server took too long to answer. Please try again."
        : "Could not open the response-sheet link. Check the URL and try again."));
    });
    request.end();
  });
}

async function fetchOnce(rawUrl) {
  let target = await resolveSafe(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await requestPinned(target);

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      response.stream.resume();
      const location = response.headers.location;
      if (!location) throw badRequest("The response-sheet link redirected without a destination.");
      target = await resolveSafe(new URL(String(location), target.url).href);
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      response.stream.resume();
      const error = new Error(`The response-sheet link returned HTTP ${response.status}.`);
      error.status = response.status;
      error.retryable = RETRYABLE_STATUS.has(response.status);
      throw error;
    }

    const html = await readLimited(response.stream, response.headers);
    if (!html.trim()) throw badRequest("The response-sheet page was empty.");
    return { html, url: target.url.href };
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
