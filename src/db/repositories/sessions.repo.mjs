import { one, run } from "../connection.mjs";

export const create = async (row) =>
  run(`INSERT INTO sessions(token, kind, subject_id, created_at, expires_at, absolute_expires_at)
    VALUES(?,?,?,?,?,?)`,
  row.token, row.kind, row.subjectId, row.createdAt, row.expiresAt, row.absoluteExpiresAt || row.expiresAt);

export const findByToken = async (token, kind) =>
  one("SELECT * FROM sessions WHERE token = ? AND kind = ?", token, kind);

export const remove = async (token) => run("DELETE FROM sessions WHERE token = ?", token);

/** Extend a candidate session (sliding sign-in) without creating a new token. */
export const renew = async (token, expiresAt) =>
  run("UPDATE sessions SET expires_at = ? WHERE token = ? AND kind = 'candidate'", expiresAt, token);

export const expireFor = async (kind, subjectId, at) =>
  run("UPDATE sessions SET expires_at = ? WHERE kind = ? AND subject_id = ?", at, kind, subjectId);

/** Revoke every session belonging to a candidate (all attempts and dashboard). */
export const removeForCandidate = async (candidateId) => {
  const id = String(candidateId || "").trim();
  if (!id) return { changes: 0 };
  return run(
    "DELETE FROM sessions WHERE kind = 'candidate' AND (subject_id = ? OR subject_id LIKE ?)",
    id, `${id}|%`);
};

/** Revoke every session for an admin account. */
export const removeForSubject = async (kind, subjectId) =>
  run("DELETE FROM sessions WHERE kind = ? AND subject_id = ?", kind, String(subjectId));

/** Housekeeping: drop rows that can no longer authenticate. */
export const removeExpired = async (at) =>
  run("DELETE FROM sessions WHERE expires_at < ? OR absolute_expires_at < ?", at, at);
