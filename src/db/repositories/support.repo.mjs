import { all, one, run } from "../connection.mjs";

export const insert = async (row) =>
  run(`INSERT INTO support_requests(name, email, phone, login, topic, message, status, ip, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
  row.name, row.email || "", row.phone || "", row.login || "", row.topic,
  row.message, "new", row.ip || "", row.createdAt);

export const listRecent = async (limit = 100) =>
  all(`SELECT id, name, email, phone, login, topic, message, status, created_at
       FROM support_requests ORDER BY id DESC LIMIT ?`, limit);

/** Number of contact requests the administrator has not opened yet. */
export const countNew = async () => {
  const row = await one("SELECT COUNT(*) AS n FROM support_requests WHERE status = 'new'");
  return Number(row?.n || 0);
};

/** Mark the visible support requests as read, leaving older unread rows alone. */
export const markRead = async (ids = []) => {
  const list = [...new Set((Array.isArray(ids) ? ids : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0))].slice(0, 500);
  if (!list.length) return { changes: 0 };
  const placeholders = list.map(() => "?").join(",");
  return run(`UPDATE support_requests SET status = 'read'
              WHERE status = 'new' AND id IN (${placeholders})`, ...list);
};
