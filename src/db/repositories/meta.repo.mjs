import { findOne, updateOne } from "../mongo.mjs";

export const get = async (key, fallback = null) => {
  const row = await findOne("meta", { key });
  return row ? row.value : fallback;
};

export const set = async (key, value) => {
  const result = await updateOne(
    "meta",
    { key },
    { $set: { value: String(value) } },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};
