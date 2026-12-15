import { insertMany } from "../bulk.mjs";
import { clean, cleanAll, deleteMany, find, findOne, insertOne, nextId } from "../mongo.mjs";

export const create = async (row) => {
  const id = await nextId("comprehensions");
  await insertOne("comprehensions", {
    id,
    assessment_id: row.assessmentId,
    ext_id: row.extId,
    kind: row.kind,
    body: row.body,
    meta: row.meta || "{}",
  });
  return { changes: 1, lastInsertRowid: id };
};

/** Bulk insert comprehension/LAQ answer blocks (paper import). */
export const createMany = async (rows) =>
  insertMany("comprehensions", ["assessment_id", "ext_id", "kind", "body", "meta"],
    (rows || []).map((row) => ({
      assessment_id: row.assessmentId,
      ext_id: row.extId,
      kind: row.kind,
      body: row.body,
      meta: row.meta || "{}",
    })), { chunk: 300 });

export const listForAssessment = async (assessmentId) =>
  cleanAll(await find("comprehensions", { assessment_id: assessmentId }, {
    projection: { _id: 0 },
    sort: { id: 1 },
  }));

export const findByExt = async (assessmentId, extId) =>
  clean(await findOne("comprehensions", { assessment_id: assessmentId, ext_id: extId }));

export const removeForAssessment = async (assessmentId) => {
  const result = await deleteMany("comprehensions", { assessment_id: assessmentId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};
