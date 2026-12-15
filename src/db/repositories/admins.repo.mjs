import { clean, cleanAll, count as countDocs, find, findOne, insertOne, nextId, updateOne } from "../mongo.mjs";
import { toNumericId } from "./mongo-utils.mjs";

export const findByUsername = async (username) => clean(await findOne("admins", { username }));

export const findById = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("admins", { id: numeric }));
};

export const any = async () => clean(await findOne("admins", {}));

export const create = async (row) => {
  const id = await nextId("admins");
  await insertOne("admins", {
    id,
    username: row.username,
    password_hash: row.passwordHash,
    name: row.name,
    role: row.role,
    status: row.status ?? "active",
    permissions: row.permissions ?? null,
    created_by: row.createdBy ?? null,
    last_login_at: row.lastLoginAt ?? "",
    updated_at: row.updatedAt ?? row.createdAt,
    created_at: row.createdAt,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const update = async (id, row) => {
  const numeric = toNumericId(id);
  if (!numeric) return;
  const fields = {};
  if (row.username !== undefined) fields.username = row.username;
  if (row.passwordHash !== undefined) fields.password_hash = row.passwordHash;
  if (row.name !== undefined) fields.name = row.name;
  if (row.role !== undefined) fields.role = row.role;
  if (row.status !== undefined) fields.status = row.status;
  if (row.permissions !== undefined) fields.permissions = row.permissions;
  if (row.createdBy !== undefined) fields.created_by = row.createdBy;
  if (row.lastLoginAt !== undefined) fields.last_login_at = row.lastLoginAt;
  if (row.updatedAt !== undefined) fields.updated_at = row.updatedAt;
  if (!Object.keys(fields).length) return;
  await updateOne("admins", { id: numeric }, { $set: fields });
};

export const count = async () => countDocs("admins");

export const countActiveSuperAdmins = async () =>
  countDocs("admins", { role: "super_admin", status: "active" });

export const allRows = async () => cleanAll(await find("admins", {}, {
  projection: {
    _id: 0,
    id: 1,
    username: 1,
    name: 1,
    role: 1,
    status: 1,
    permissions: 1,
    created_by: 1,
    last_login_at: 1,
    updated_at: 1,
    created_at: 1,
  },
  sort: { id: 1 },
}));
