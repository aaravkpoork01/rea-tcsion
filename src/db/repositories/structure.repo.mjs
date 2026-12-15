import { clean, cleanAll, count as countDocs, deleteOne, find, findOne, insertOne, nextId, updateOne } from "../mongo.mjs";
import { deleteGroups, deleteQuestions, deleteSections } from "./mongo-cascade.mjs";
import { equalsIgnoreCase, toNumericId } from "./mongo-utils.mjs";

export const listGroups = async (assessmentId) =>
  cleanAll(await find("groups", { assessment_id: assessmentId }, { projection: { _id: 0 }, sort: { seq: 1 } }));

/** Group names per assessment, used to label exams on the candidate dashboard. */
export const listGroupNames = async () =>
  cleanAll(await find("groups", {}, {
    projection: { _id: 0, assessment_id: 1, name: 1 },
    sort: { assessment_id: 1, seq: 1 },
  }));

export const listSections = async (assessmentId) => {
  const groups = await find("groups", { assessment_id: assessmentId }, { projection: { _id: 0, id: 1 } });
  const groupIds = groups.map((group) => group.id);
  if (!groupIds.length) return [];
  return cleanAll(await find("sections", { group_id: { $in: groupIds } }, {
    projection: { _id: 0 },
    sort: { seq: 1 },
  }));
};

export const countBySection = async (assessmentId) => {
  const rows = await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, section_id: 1 },
  });
  const tally = new Map();
  for (const row of rows) tally.set(row.section_id, (tally.get(row.section_id) || 0) + 1);
  return [...tally.entries()].map(([section_id, n]) => ({ section_id, n }));
};

export const removeForAssessment = async (assessmentId) =>
  deleteGroups({ assessment_id: assessmentId });

export const createGroup = async (row) => {
  const id = await nextId("groups");
  await insertOne("groups", {
    id,
    assessment_id: row.assessmentId,
    seq: row.seq,
    ext_id: row.extId,
    name: row.name,
    instruction: row.instruction,
    instruction_time_sec: row.instructionTimeSec,
    max_duration_sec: row.maxDurationSec,
    total_marks: row.totalMarks,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const findGroupById = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("groups", { id: numeric }));
};

export const findGroupByName = async (assessmentId, name) =>
  clean(await findOne("groups", { assessment_id: assessmentId, name: equalsIgnoreCase(name) }));

export const updateGroup = async (id, fields) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("groups", { id: numeric }, {
    $set: {
      ext_id: fields.extId,
      name: fields.name,
      instruction: fields.instruction,
      instruction_time_sec: fields.instructionTimeSec,
      max_duration_sec: fields.maxDurationSec,
      total_marks: fields.totalMarks,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const findSectionById = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("sections", { id: numeric }));
};

export const findSectionByName = async (groupId, name) => {
  const numeric = toNumericId(groupId);
  if (!numeric) return null;
  return clean(await findOne("sections", { group_id: numeric, name: equalsIgnoreCase(name) }));
};

export const findSectionByExtId = async (groupId, extId) => {
  const numeric = toNumericId(groupId);
  if (!numeric) return null;
  return clean(await findOne("sections", { group_id: numeric, ext_id: extId }));
};

export const deleteGroup = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  await deleteGroups({ id: numeric });
  return { changes: 1, lastInsertRowid: null };
};

export const deleteSection = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  await deleteSections({ id: numeric });
  return { changes: 1, lastInsertRowid: null };
};

export const countQuestionsInGroup = async (groupId) => {
  const numeric = toNumericId(groupId);
  if (!numeric) return 0;
  return countDocs("questions", { group_id: numeric });
};

export const countQuestionsInSection = async (sectionId) => {
  const numeric = toNumericId(sectionId);
  if (!numeric) return 0;
  return countDocs("questions", { section_id: numeric });
};

export const updateSection = async (id, fields) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("sections", { id: numeric }, {
    $set: {
      ext_id: fields.extId,
      name: fields.name,
      instruction: fields.instruction,
      section_type: fields.sectionType,
      total_marks: fields.totalMarks,
      max_questions: fields.maxQuestions,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const createSection = async (row) => {
  const id = await nextId("sections");
  await insertOne("sections", {
    id,
    group_id: row.groupId,
    seq: row.seq,
    ext_id: row.extId,
    name: row.name,
    instruction: row.instruction,
    section_type: row.sectionType,
    total_marks: row.totalMarks,
    max_questions: row.maxQuestions,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const countQuestions = async (assessmentId) =>
  countDocs("questions", { assessment_id: assessmentId });

/** Remove orphan questions when a section is deleted directly (used by tests). */
export const pruneQuestions = async (filter) => deleteQuestions(filter);

export const removeSectionRow = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await deleteOne("sections", { id: numeric });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};
