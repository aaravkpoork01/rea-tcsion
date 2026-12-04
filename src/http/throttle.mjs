// Small in-process sign-in throttle.
//
// A serverless instance cannot share counters, but this still stops password
// spraying and brute force within one process without adding a database write
// to every login. Both the identity and the source address are limited so one
// noisy IP cannot lock out every account and one account cannot be hammered
// from many addresses.
import { tooManyRequests } from "../core/errors.mjs";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IDENTITY = 8;
const MAX_PER_ADDRESS = 40;
const buckets = new Map();

function recent(key, now) {
  return (buckets.get(key) || []).filter((time) => now - time < WINDOW_MS);
}

function record(key, now) {
  const hits = recent(key, now);
  hits.push(now);
  buckets.set(key, hits);
}

function sweep(now) {
  if (buckets.size <= 5000) return;
  for (const [key, times] of buckets) {
    if (!times.some((time) => now - time < WINDOW_MS)) buckets.delete(key);
  }
}

const addressOf = (ip) => String(ip || "unknown").trim() || "unknown";
const identityOf = (login) => String(login || "").trim().toLowerCase().slice(0, 80);

/** Throw 429 when this address/login pair has tried too often. */
export function throttleLogin({ ip, login } = {}) {
  const now = Date.now();
  const address = addressOf(ip);
  const identity = identityOf(login);
  const identityKey = `identity|${address}|${identity}`;
  const addressKey = `address|${address}`;

  if (recent(identityKey, now).length >= MAX_PER_IDENTITY) {
    throw tooManyRequests("Too many sign-in attempts. Wait a few minutes and try again.");
  }
  if (recent(addressKey, now).length >= MAX_PER_ADDRESS) {
    throw tooManyRequests("Too many sign-in attempts from this network. Wait a few minutes and try again.");
  }

  record(identityKey, now);
  record(addressKey, now);
  sweep(now);
}

/** A successful sign-in clears the identity counter for that address. */
export function clearLoginThrottle({ ip, login } = {}) {
  const address = addressOf(ip);
  const identity = identityOf(login);
  buckets.delete(`identity|${address}|${identity}`);
}
