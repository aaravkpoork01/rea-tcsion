import { all, one, run } from "../connection.mjs";

export const list = async () =>
  all("SELECT * FROM subjects ORDER BY sort_order, LOWER(name), id");

export const findById = async (id) => one("SELECT * FROM subjects WHERE id = ?", id);

export const findByName = async (name) =>
  one("SELECT * FROM subjects WHERE LOWER(name) = LOWER(?)", String(name || ""));

export const maxSortOrder = async () => {
  const row = await one("SELECT COALESCE(MAX(sort_order), 0) AS n FROM subjects");
  return Number(row?.n ?? 0);
};

export const create = async (row) =>
  run(`INSERT INTO subjects (id, name, description, color, sort_order, created_at)
       VALUES (?,?,?,?,?,?)`,
  row.id, row.name, row.description, row.color, row.sortOrder, row.createdAt);

export const update = async (id, fields) =>
  run(`UPDATE subjects SET name = ?, description = ?, color = ?, sort_order = ?
       WHERE id = ?`,
  fields.name, fields.description, fields.color, fields.sortOrder, id);

export const remove = async (id) => run("DELETE FROM subjects WHERE id = ?", id);

export const count = async () => {
  const row = await one("SELECT COUNT(*) AS n FROM subjects");
  return Number(row?.n ?? 0);
};
