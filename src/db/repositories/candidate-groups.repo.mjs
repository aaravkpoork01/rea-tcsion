// Candidate groups ("batches"), their candidate members and the assessments
// each group may take.
import { clean, cleanAll, count as countDocs, deleteMany, deleteOne, find, findOne, insertOne, updateOne } from "../mongo.mjs";
import { equalsIgnoreCase } from "./mongo-utils.mjs";

const repoint = async (candidateIds) => {
  const ids = [...new Set((candidateIds || []).map((id) => String(id || "")).filter(Boolean))];
  if (!ids.length) return;
  const [memberships, groups] = await Promise.all([
    find("candidate_group_members", { candidate_id: { $in: ids } }, {
      projection: { _id: 0, candidate_id: 1, group_id: 1 },
    }),
    find("candidate_groups", {}, { projection: { _id: 0, id: 1, name: 1 } }),
  ]);
  const names = new Map(groups.map((group) => [group.id, String(group.name ?? "")]));
  const first = new Map();
  for (const membership of memberships) {
    const current = first.get(membership.candidate_id);
    const name = names.get(membership.group_id) ?? "";
    if (!current || name < current.name) {
      first.set(membership.candidate_id, { id: membership.group_id, name });
    }
  }
  for (const id of ids) {
    await updateOne("candidates", { id }, { $set: { group_id: first.get(id)?.id ?? "" } });
  }
};

export const list = async () => {
  const rows = await find("candidate_groups", {}, { projection: { _id: 0 }, sort: { name: 1 } });
  const memberships = await find("candidate_group_members", {}, { projection: { _id: 0, group_id: 1 } });
  const counts = new Map();
  for (const membership of memberships) {
    counts.set(membership.group_id, (counts.get(membership.group_id) || 0) + 1);
  }
  return rows.map((row) => ({ ...row, candidates: counts.get(row.id) || 0 }));
};

export const findById = async (id) => clean(await findOne("candidate_groups", { id }));

export const findByName = async (name) =>
  clean(await findOne("candidate_groups", { name: equalsIgnoreCase(String(name || "").trim()) }));

export const create = async (row) => {
  await insertOne("candidate_groups", {
    id: row.id,
    name: row.name,
    description: row.description || "",
    created_at: row.createdAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const update = async (id, fields) => {
  const result = await updateOne("candidate_groups", { id }, {
    $set: { name: fields.name, description: fields.description || "" },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  await deleteMany("candidate_group_members", { group_id: id });
  const result = await deleteOne("candidate_groups", { id });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Every group one candidate belongs to. */
export const listForCandidate = async (candidateId) => {
  const memberships = await find("candidate_group_members", { candidate_id: candidateId }, {
    projection: { _id: 0, group_id: 1 },
  });
  const ids = memberships.map((row) => row.group_id);
  if (!ids.length) return [];
  return cleanAll(await find("candidate_groups", { id: { $in: ids } }, {
    projection: { _id: 0 },
    sort: { name: 1 },
  }));
};

export const listIdsForCandidate = async (candidateId) => {
  const rows = await find("candidate_group_members", { candidate_id: candidateId }, {
    projection: { _id: 0, group_id: 1 },
  });
  return rows.map((row) => row.group_id);
};

/** Candidate ids currently assigned to one group. */
export const listIdsForGroup = async (groupId) => {
  const rows = await find("candidate_group_members", { group_id: groupId }, {
    projection: { _id: 0, candidate_id: 1 },
    sort: { candidate_id: 1 },
  });
  return rows.map((row) => row.candidate_id);
};

export const addMember = async (candidateId, groupId) => {
  await updateOne(
    "candidate_group_members",
    { candidate_id: candidateId, group_id: groupId },
    { $setOnInsert: { candidate_id: candidateId, group_id: groupId } },
    { upsert: true },
  );
  return { changes: 1, lastInsertRowid: null };
};

export const removeMembershipsForCandidate = async (candidateId) => {
  const result = await deleteMany("candidate_group_members", { candidate_id: candidateId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const removeMembershipsForGroup = async (groupId) => {
  const result = await deleteMany("candidate_group_members", { group_id: groupId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Keep the legacy single-group column on the first remaining group. */
export const repointLegacyGroup = async (groupId) => {
  const candidates = await find("candidates", { group_id: groupId }, {
    projection: { _id: 0, id: 1 },
  });
  await repoint(candidates.map((candidate) => candidate.id));
  return { changes: candidates.length, lastInsertRowid: null };
};

/** Recompute the legacy column for a set of candidates after a group change. */
export const repointLegacyForCandidates = async (candidateIds) => {
  const ids = [...new Set((candidateIds || []).map((id) => String(id || "")).filter(Boolean))];
  if (!ids.length) return;
  await repoint(ids);
};

/** Membership rows for a page of candidates, used to join group names in JS. */
export const listMembersForCandidates = async (candidateIds) => {
  const ids = [...new Set((candidateIds || []).map((id) => String(id || "")).filter(Boolean))];
  if (!ids.length) return [];
  const memberships = await find("candidate_group_members", { candidate_id: { $in: ids } }, {
    projection: { _id: 0, candidate_id: 1, group_id: 1 },
  });
  if (!memberships.length) return [];
  const groups = await find("candidate_groups", {
    id: { $in: [...new Set(memberships.map((row) => row.group_id))] },
  }, { projection: { _id: 0, id: 1, name: 1 } });
  const names = new Map(groups.map((group) => [group.id, group.name]));
  return memberships
    .map((membership) => ({
      candidate_id: membership.candidate_id,
      id: membership.group_id,
      name: names.get(membership.group_id) ?? "",
    }))
    .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
};

/** Every group an assessment is restricted to. */
export const listForAssessment = async (assessmentId) => {
  const eligibility = await find("assessment_candidate_groups", { assessment_id: assessmentId }, {
    projection: { _id: 0, group_id: 1 },
  });
  const ids = eligibility.map((row) => row.group_id);
  if (!ids.length) return [];
  return cleanAll(await find("candidate_groups", { id: { $in: ids } }, {
    projection: { _id: 0 },
    sort: { name: 1 },
  }));
};

/** Eligibility rows for every assessment, used by the assessments table. */
export const listAllEligibility = async () => {
  const rows = await find("assessment_candidate_groups", {}, {
    projection: { _id: 0, assessment_id: 1, group_id: 1 },
  });
  if (!rows.length) return [];
  const groups = await find("candidate_groups", {
    id: { $in: [...new Set(rows.map((row) => row.group_id))] },
  }, { projection: { _id: 0, id: 1, name: 1 } });
  const names = new Map(groups.map((group) => [group.id, group.name]));
  return rows
    .map((row) => ({
      assessment_id: row.assessment_id,
      id: row.group_id,
      name: names.get(row.group_id) ?? "",
    }))
    .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
};

export const clearForAssessment = async (assessmentId) => {
  const result = await deleteMany("assessment_candidate_groups", { assessment_id: assessmentId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const addForAssessment = async (assessmentId, groupId) => {
  await updateOne(
    "assessment_candidate_groups",
    { assessment_id: assessmentId, group_id: groupId },
    { $setOnInsert: { assessment_id: assessmentId, group_id: groupId } },
    { upsert: true },
  );
  return { changes: 1, lastInsertRowid: null };
};

export const removeGroupEverywhere = async (groupId) => {
  const result = await deleteMany("assessment_candidate_groups", { group_id: groupId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const count = async () => countDocs("candidate_groups");
