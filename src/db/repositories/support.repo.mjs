import { cleanAll, count as countDocs, find, insertOne, nextId, updateMany } from "../mongo.mjs";

export const insert = async (row) => {
  const id = await nextId("support_requests");
  await insertOne("support_requests", {
    id,
    name: row.name,
    email: row.email || "",
    phone: row.phone || "",
    login: row.login || "",
    topic: row.topic,
    message: row.message,
    status: "new",
    ip: row.ip || "",
    created_at: row.createdAt,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const listRecent = async (limit = 100) =>
  cleanAll(await find("support_requests", {}, {
    projection: {
      _id: 0,
      id: 1,
      name: 1,
      email: 1,
      phone: 1,
      login: 1,
      topic: 1,
      message: 1,
      status: 1,
      created_at: 1,
    },
    sort: { id: -1 },
    limit: Math.max(1, Number(limit) || 100),
  }));

/** Number of contact requests the administrator has not opened yet. */
export const countNew = async () => countDocs("support_requests", { status: "new" });

/** Mark the visible support requests as read, leaving older unread rows alone. */
export const markRead = async (ids = []) => {
  const list = [...new Set((Array.isArray(ids) ? ids : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0))].slice(0, 500);
  if (!list.length) return { changes: 0 };
  const result = await updateMany(
    "support_requests",
    { status: "new", id: { $in: list } },
    { $set: { status: "read" } },
  );
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};
