import { cleanAll, deleteMany, deleteOne, find, findOne, updateOne } from "../mongo.mjs";
import { escapeRegex } from "./mongo-utils.mjs";

export const getSetting = async (key, fallback = "") => {
  const row = await findOne("settings", { key });
  return row ? row.value : fallback;
};

export const setSetting = async (key, value) => {
  const result = await updateOne(
    "settings",
    { key },
    { $set: { value: String(value) } },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};

export const deleteSetting = async (key) => {
  const result = await deleteOne("settings", { key });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Delete every key that starts with `prefix` (used for assessment overrides). */
export const deleteSettingsByPrefix = async (prefix) => {
  const value = String(prefix);
  if (!value) return { changes: 0 };
  const result = await deleteMany("settings", {
    key: { $regex: `^${escapeRegex(value)}` },
  });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const listSettings = async () => cleanAll(await find("settings", {}, { projection: { _id: 0 } }));

export const setMany = async (entries) => {
  for (const [key, value] of Object.entries(entries)) await setSetting(key, value);
};
