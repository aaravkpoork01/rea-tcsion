import { deleteMany, deleteOne, findOne, insertOne, updateMany, updateOne } from "../mongo.mjs";
import { escapeRegex } from "./mongo-utils.mjs";

export const create = async (row) => {
  await insertOne("sessions", {
    token: row.token,
    kind: row.kind,
    subject_id: row.subjectId,
    created_at: row.createdAt,
    expires_at: row.expiresAt,
    absolute_expires_at: row.absoluteExpiresAt || row.expiresAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const findByToken = async (token, kind) =>
  findOne("sessions", { token, kind });

export const remove = async (token) => {
  const result = await deleteOne("sessions", { token });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Extend a candidate session (sliding sign-in) without creating a new token. */
export const renew = async (token, expiresAt) => {
  const result = await updateOne(
    "sessions",
    { token, kind: "candidate" },
    { $set: { expires_at: expiresAt } },
  );
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const expireFor = async (kind, subjectId, at) => {
  const result = await updateMany(
    "sessions",
    { kind, subject_id: subjectId },
    { $set: { expires_at: at } },
  );
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

/** Revoke every session belonging to a candidate (all attempts and dashboard). */
export const removeForCandidate = async (candidateId) => {
  const id = String(candidateId || "").trim();
  if (!id) return { changes: 0 };
  const result = await deleteMany("sessions", {
    kind: "candidate",
    $or: [{ subject_id: id }, { subject_id: { $regex: `^${escapeRegex(id)}\\|` } }],
  });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Revoke every session for an admin account. */
export const removeForSubject = async (kind, subjectId) => {
  const result = await deleteMany("sessions", { kind, subject_id: String(subjectId) });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Housekeeping: drop rows that can no longer authenticate. */
export const removeExpired = async (at) => {
  const result = await deleteMany("sessions", {
    $or: [{ expires_at: { $lt: at } }, { absolute_expires_at: { $lt: at } }],
  });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};
