import { all, run } from "../connection.mjs";

export const insert = async (row) =>
  run(`INSERT INTO support_requests(name, email, phone, login, topic, message, status, ip, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
  row.name, row.email || "", row.phone || "", row.login || "", row.topic,
  row.message, "new", row.ip || "", row.createdAt);

export const listRecent = async (limit = 100) =>
  all(`SELECT id, name, email, phone, login, topic, message, status, created_at
       FROM support_requests ORDER BY id DESC LIMIT ?`, limit);
