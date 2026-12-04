// Signed, short-lived tokens for read-only result links.
//
// A result link used to contain only the candidate's Login ID, so anyone who
// knew (or guessed) a Login ID could read that candidate's answers. Links now
// carry an HMAC-signed payload that names the exact attempt. The token is
// validated on every open; it is not a session and grants nothing else.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { config } from "../../config/index.mjs";

const b64url = (value) => Buffer.from(value).toString("base64url");

const decode = (value) => Buffer.from(String(value || ""), "base64url").toString("utf8");

/** Stable fallback so links survive across serverless instances. */
function fallbackSecret() {
  const material = process.env.DATABASE_URL
    || `${config.paths.data}|${config.seed.orgId}`;
  return createHash("sha256").update(`ion-result-token|${material}`).digest("hex");
}

const secret = () => config.secrets.resultTokenSecret || fallbackSecret();

const sign = (body) => createHmac("sha256", secret()).update(body).digest("base64url");

/**
 * @param {{candidateId:string, assessmentId:string, attemptId:number, expiresAt?:number}} input
 * @returns {string} `payload.signature`
 */
export function createResultToken({ candidateId, assessmentId, attemptId, expiresAt } = {}) {
  const payload = {
    v: 1,
    c: String(candidateId || ""),
    a: String(assessmentId || ""),
    t: Number(attemptId) || 0,
    e: Number(expiresAt) || Math.floor(Date.now() / 1000) + Math.max(60, config.limits.resultTokenTtlSec),
  };
  if (!payload.c || !payload.a || !payload.t) return "";
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

/**
 * @param {string} token
 * @returns {{candidateId:string, assessmentId:string, attemptId:number, expiresAt:number}|null}
 */
export function verifyResultToken(token) {
  const raw = String(token || "").trim();
  const split = raw.lastIndexOf(".");
  if (split <= 0 || split === raw.length - 1) return null;
  const body = raw.slice(0, split);
  const signature = raw.slice(split + 1);
  const expected = sign(body);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) return null;
  if (!timingSafeEqual(actualBuffer, expectedBuffer)) return null;

  let payload;
  try {
    payload = JSON.parse(decode(body));
  } catch {
    return null;
  }
  if (!payload || payload.v !== 1) return null;
  const expiresAt = Number(payload.e) || 0;
  if (!expiresAt || expiresAt < Math.floor(Date.now() / 1000)) return null;
  const candidateId = String(payload.c || "");
  const assessmentId = String(payload.a || "");
  const attemptId = Number(payload.t) || 0;
  if (!candidateId || !assessmentId || !attemptId) return null;
  return { candidateId, assessmentId, attemptId, expiresAt };
}

/** Convenience helper for an attempt row. */
export const resultTokenForAttempt = (attempt) => attempt
  ? createResultToken({
      candidateId: attempt.candidate_id,
      assessmentId: attempt.assessment_id,
      attemptId: attempt.id,
    })
  : "";
