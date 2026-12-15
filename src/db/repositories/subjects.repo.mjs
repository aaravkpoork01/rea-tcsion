import { clean, cleanAll, count as countDocs, deleteOne, find, findOne, insertOne, updateOne } from "../mongo.mjs";
import { equalsIgnoreCase, lowerSort, sortRows } from "./mongo-utils.mjs";

export const list = async () => {
  const rows = cleanAll(await find("subjects", {}, { projection: { _id: 0 } }));
  return sortRows(
    rows,
    (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0),
    (a, b) => lowerSort(a.name, b.name),
    (a, b) => String(a.id).localeCompare(String(b.id)),
  );
};

export const findById = async (id) => clean(await findOne("subjects", { id }));

export const findByName = async (name) => clean(await findOne("subjects", { name: equalsIgnoreCase(name) }));

export const maxSortOrder = async () => {
  const rows = await find("subjects", {}, { projection: { sort_order: 1 } });
  return rows.reduce((max, row) => Math.max(max, Number(row.sort_order || 0)), 0);
};

export const create = async (row) => {
  await insertOne("subjects", {
    id: row.id,
    name: row.name,
    description: row.description || "",
    color: row.color || "",
    sort_order: Number(row.sortOrder) || 0,
    created_at: row.createdAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const update = async (id, fields) => {
  const result = await updateOne(
    "subjects",
    { id },
    {
      $set: {
        name: fields.name,
        description: fields.description || "",
        color: fields.color || "",
        sort_order: Number(fields.sortOrder) || 0,
      },
    },
  );
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  const result = await deleteOne("subjects", { id });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const count = async () => countDocs("subjects");
