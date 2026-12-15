import { cleanAll, count as countDocs, find, insertOne, nextId } from "../mongo.mjs";

export const insert = async (row) => {
  const id = await nextId("audit_log");
  await insertOne("audit_log", {
    id,
    attempt_id: row.attemptId ?? null,
    candidate_id: row.candidateId ?? null,
    event: row.event,
    detail: String(row.detail ?? "").slice(0, 4000),
    ip: row.ip ?? "",
    at: row.at,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const listForAttempt = async (attemptId, limit = 100) =>
  cleanAll(await find("audit_log", { attempt_id: attemptId }, {
    projection: { _id: 0 },
    sort: { id: -1 },
    limit: Math.max(1, Number(limit) || 100),
  }));

export const listRecent = async (limit) => {
  const rows = await find("audit_log", {}, {
    projection: { _id: 0 },
    sort: { id: -1 },
    limit: Math.max(1, Number(limit) || 100),
  });
  const candidates = await find("candidates", {}, { projection: { _id: 0, id: 1, name: 1 } });
  const names = new Map(candidates.map((row) => [row.id, row.name]));
  return rows.map((row) => ({ ...row, candidate: names.get(row.candidate_id) ?? null }));
};

export const count = async () => countDocs("audit_log");
