// Cascade helpers for MongoDB.
//
// SQLite/Postgres declared `ON DELETE CASCADE` on the paper tables, so removing
// a question/group/assessment also removed its children. MongoDB has no foreign
// keys, so each repository calls these helpers to keep the same behaviour.
import { deleteMany, find } from "../mongo.mjs";

const idsOf = (rows) => rows.map((row) => row.id).filter((id) => id !== undefined);

/** Remove questions matching `filter`, plus their options, translations and responses. */
export async function deleteQuestions(filter) {
  const questions = await find("questions", filter, { projection: { _id: 0, id: 1 } });
  const questionIds = idsOf(questions);
  if (!questionIds.length) return 0;

  const options = await find("options", { question_id: { $in: questionIds } }, {
    projection: { _id: 0, id: 1 },
  });
  const optionIds = idsOf(options);
  if (optionIds.length) {
    await deleteMany("option_languages", { option_id: { $in: optionIds } });
  }
  await deleteMany("options", { question_id: { $in: questionIds } });
  await deleteMany("question_languages", { question_id: { $in: questionIds } });
  await deleteMany("responses", { question_id: { $in: questionIds } });
  await deleteMany("questions", { id: { $in: questionIds } });
  return questionIds.length;
}

/** Remove sections matching `filter` and their questions. */
export async function deleteSections(filter) {
  const sections = await find("sections", filter, { projection: { _id: 0, id: 1 } });
  const sectionIds = idsOf(sections);
  if (!sectionIds.length) return 0;
  await deleteQuestions({ section_id: { $in: sectionIds } });
  await deleteMany("sections", { id: { $in: sectionIds } });
  return sectionIds.length;
}

/** Remove groups matching `filter`, their sections and questions. */
export async function deleteGroups(filter) {
  const groups = await find("groups", filter, { projection: { _id: 0, id: 1 } });
  const groupIds = idsOf(groups);
  if (!groupIds.length) return 0;
  const sections = await find("sections", { group_id: { $in: groupIds } }, {
    projection: { _id: 0, id: 1 },
  });
  const sectionIds = idsOf(sections);
  const questionFilter = sectionIds.length
    ? { $or: [{ group_id: { $in: groupIds } }, { section_id: { $in: sectionIds } }] }
    : { group_id: { $in: groupIds } };
  await deleteQuestions(questionFilter);
  await deleteMany("sections", { group_id: { $in: groupIds } });
  await deleteMany("groups", { id: { $in: groupIds } });
  return groupIds.length;
}

/** Remove attempts matching `filter`, plus responses and feedback rows. */
export async function deleteAttempts(filter) {
  const attempts = await find("attempts", filter, { projection: { _id: 0, id: 1 } });
  const attemptIds = idsOf(attempts);
  if (!attemptIds.length) return 0;
  await deleteMany("responses", { attempt_id: { $in: attemptIds } });
  await deleteMany("feedback", { attempt_id: { $in: attemptIds } });
  await deleteMany("attempts", { id: { $in: attemptIds } });
  return attemptIds.length;
}

/** Remove one assessment and everything that belonged to it. */
export async function deleteAssessment(id) {
  await deleteAttempts({ assessment_id: id });
  await deleteQuestions({ assessment_id: id });
  await deleteGroups({ assessment_id: id });
  await deleteMany("comprehensions", { assessment_id: id });
  await deleteMany("assessment_languages", { assessment_id: id });
  await deleteMany("assessment_candidate_groups", { assessment_id: id });
  await deleteMany("assessments", { id });
}
