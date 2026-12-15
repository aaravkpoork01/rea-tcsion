import { clean, cleanAll, find, findOne, insertOne } from "../mongo.mjs";

export const findById = async (id) => clean(await findOne("orgs", { id }));

export const list = async () => cleanAll(await find("orgs", {}, { sort: { id: 1 } }));

export const create = async (id, name, createdAt) => {
  await insertOne("orgs", { id, name, created_at: createdAt });
  return { changes: 1, lastInsertRowid: null };
};

export const ensure = async (id, name, createdAt) => {
  const existing = await findById(id);
  return existing ? null : create(id, name, createdAt);
};
