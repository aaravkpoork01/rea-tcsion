import { clean, cleanAll, count as countDocs, deleteMany, deleteOne, find, findOne, insertOne, updateOne } from "../mongo.mjs";
import * as groupRepo from "./candidate-groups.repo.mjs";
import { escapeRegex, like } from "./mongo-utils.mjs";

const withGroups = async (rows) => {
  if (!rows.length) return rows;
  const memberships = await groupRepo.listMembersForCandidates(rows.map((row) => row.id));
  const byCandidate = new Map();
  for (const row of memberships) {
    if (!byCandidate.has(row.candidate_id)) byCandidate.set(row.candidate_id, []);
    byCandidate.get(row.candidate_id).push({ id: row.id, name: row.name });
  }
  return rows.map((row) => {
    const groups = byCandidate.get(row.id) || [];
    return {
      ...row,
      groups,
      group_ids: groups.map((group) => group.id),
      group_names: groups.map((group) => group.name).join(", "),
    };
  });
};

export const findById = async (id) => clean(await findOne("candidates", { id }));

export const findByLogin = async (login) => clean(await findOne("candidates", { login }));

export const listBrief = async (id) => clean(await findOne("candidates", { id }, {
  projection: { _id: 0, id: 1, name: 1, login: 1, email: 1 },
}));

/** Compact candidate rows for a set of ids, used by group membership editors. */
export const listBriefByIds = async (ids) => {
  const list = [...new Set((ids || []).map((id) => String(id || "")).filter(Boolean))];
  if (!list.length) return [];
  return cleanAll(await find("candidates", { id: { $in: list } }, {
    projection: { _id: 0, id: 1, name: 1, login: 1, system_name: 1, status: 1 },
    sort: { name: 1, login: 1 },
  }));
};

/** Subset of the supplied ids that still exist. */
export const listExistingIds = async (ids) => {
  const list = [...new Set((ids || []).map((id) => String(id || "")).filter(Boolean))];
  if (!list.length) return [];
  const rows = await find("candidates", { id: { $in: list } }, { projection: { _id: 0, id: 1 } });
  return rows.map((row) => row.id);
};

export const create = async (row) => {
  await insertOne("candidates", {
    id: row.id,
    org_id: row.orgId,
    login: row.login,
    password_hash: row.passwordHash,
    name: row.name,
    system_name: row.systemName || "",
    group_id: row.groupId || "",
    email: row.email || "",
    phone: row.phone || "",
    photo: row.photo || "",
    status: row.status,
    registration_source: row.registrationSource || "admin",
    reviewed_at: row.reviewedAt ?? null,
    reviewed_by: row.reviewedBy || "",
    rejection_reason: row.rejectionReason || "",
    terms_accepted_at: row.termsAcceptedAt || "",
    terms_version: row.termsVersion || "",
    created_at: row.createdAt,
    last_login_at: row.lastLoginAt ?? null,
  });
  return { changes: 1, lastInsertRowid: null };
};

/**
 * Existing active/pending account using the same email or phone. Rejected
 * applications are ignored so an applicant can apply again.
 */
export const findLiveByContact = async ({ email, phone }) => {
  const conditions = [];
  const mail = String(email || "").trim();
  const mobile = String(phone || "").trim();
  if (mail) conditions.push({ email: { $regex: `^${escapeRegex(mail)}$`, $options: "i" } });
  if (mobile) conditions.push({ phone: mobile });
  if (!conditions.length) return null;
  return clean(await findOne("candidates", {
    status: { $in: ["active", "pending"] },
    $or: conditions,
  }, { projection: { _id: 0, id: 1, login: 1, name: 1, status: 1 } }));
};

/** Registration rows for the admin approval queue. */
export const listApprovals = async ({ status, term = "", limit = 200 }) => {
  const filter = { status };
  const search = String(term || "").trim();
  if (search) {
    filter.$or = ["name", "login", "email", "phone"].map((field) => ({ [field]: like(search) }));
  }
  return cleanAll(await find("candidates", filter, {
    projection: {
      _id: 0,
      id: 1,
      login: 1,
      name: 1,
      email: 1,
      phone: 1,
      photo: 1,
      status: 1,
      registration_source: 1,
      created_at: 1,
      last_login_at: 1,
      reviewed_at: 1,
      reviewed_by: 1,
      rejection_reason: 1,
      terms_accepted_at: 1,
      terms_version: 1,
    },
    sort: { created_at: -1 },
    limit: Math.max(1, Number(limit) || 200),
  }));
};

export const countByStatus = async (status) => countDocs("candidates", { status });

/** Record an approval or rejection decision. */
export const updateReview = async (id, fields) => {
  const result = await updateOne("candidates", { id }, {
    $set: {
      status: fields.status,
      reviewed_at: fields.reviewedAt || null,
      reviewed_by: fields.reviewedBy || "",
      rejection_reason: fields.rejectionReason || "",
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const update = async (id, fields) => {
  const result = await updateOne("candidates", { id }, {
    $set: {
      login: fields.login,
      name: fields.name,
      system_name: fields.systemName || "",
      group_id: fields.groupId || "",
      email: fields.email,
      phone: fields.phone,
      photo: fields.photo || "",
      status: fields.status,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const setPasswordHash = async (id, hash) => {
  const result = await updateOne("candidates", { id }, { $set: { password_hash: hash } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const touchLogin = async (id, at) => {
  const result = await updateOne("candidates", { id }, { $set: { last_login_at: at } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  // Mirror the SQL foreign keys: attempts, responses and feedback cascade.
  const attempts = await find("attempts", { candidate_id: id }, { projection: { _id: 0, id: 1 } });
  const attemptIds = attempts.map((row) => row.id);
  if (attemptIds.length) {
    await deleteMany("responses", { attempt_id: { $in: attemptIds } });
    await deleteMany("feedback", { attempt_id: { $in: attemptIds } });
    await deleteMany("audit_log", { attempt_id: { $in: attemptIds } });
  }
  await deleteMany("attempts", { candidate_id: id });
  await deleteMany("candidate_group_members", { candidate_id: id });
  const result = await deleteOne("candidates", { id });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const search = async ({ term, limit, offset }) => {
  const search = String(term || "").trim();
  const filter = {};
  if (search) {
    const matchedGroups = await find("candidate_groups", { name: like(search) }, {
      projection: { _id: 0, id: 1 },
    });
    let candidateIds = [];
    if (matchedGroups.length) {
      const members = await find("candidate_group_members", {
        group_id: { $in: matchedGroups.map((group) => group.id) },
      }, { projection: { _id: 0, candidate_id: 1 } });
      candidateIds = [...new Set(members.map((row) => row.candidate_id))];
    }
    const fields = ["id", "name", "system_name", "login", "email", "phone"];
    filter.$or = fields.map((field) => ({ [field]: like(search) }));
    if (candidateIds.length) filter.$or.push({ id: { $in: candidateIds } });
  }

  const total = await countDocs("candidates", filter);
  const rows = await find("candidates", filter, {
    projection: {
      _id: 0,
      id: 1,
      login: 1,
      name: 1,
      system_name: 1,
      group_id: 1,
      email: 1,
      phone: 1,
      status: 1,
      org_id: 1,
      created_at: 1,
      last_login_at: 1,
    },
    sort: { created_at: -1 },
    skip: Math.max(0, Number(offset) || 0),
    limit: Math.max(1, Number(limit) || 25),
  });

  if (rows.length) {
    const ids = rows.map((row) => row.id);
    const attempts = await find("attempts", { candidate_id: { $in: ids } }, {
      projection: { _id: 0, candidate_id: 1, status: 1, percentage: 1 },
    });
    const counts = new Map();
    const best = new Map();
    for (const attempt of attempts) {
      counts.set(attempt.candidate_id, (counts.get(attempt.candidate_id) || 0) + 1);
      if (attempt.status === "submitted") {
        const current = best.get(attempt.candidate_id);
        if (current === undefined || Number(attempt.percentage) > current) {
          best.set(attempt.candidate_id, Number(attempt.percentage) || 0);
        }
      }
    }
    for (const row of rows) {
      row.attempts = counts.get(row.id) || 0;
      row.best_score = best.has(row.id) ? best.get(row.id) : null;
    }
  }

  return { total, rows: await withGroups(rows) };
};

export const listAll = async () => {
  const rows = await find("candidates", {}, {
    projection: {
      _id: 0,
      id: 1,
      login: 1,
      name: 1,
      email: 1,
      phone: 1,
      status: 1,
      group_id: 1,
      created_at: 1,
      last_login_at: 1,
    },
    sort: { created_at: 1 },
  });
  return withGroups(rows);
};

export const count = async () => countDocs("candidates");
