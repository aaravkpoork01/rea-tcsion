import { insertMany } from "../bulk.mjs";
import { count as countDocs, deleteMany, find, nextId, updateOne } from "../mongo.mjs";
import { toNumericId } from "./mongo-utils.mjs";

export const upsert = async (row) => {
  const questionId = toNumericId(row.questionId);
  if (!questionId) return { changes: 0 };
  const id = await nextId("responses");
  const result = await updateOne(
    "responses",
    { attempt_id: row.attemptId, question_id: questionId },
    {
      $set: {
        ext_id: row.extId,
        status: row.status,
        selected: row.selected,
        answer: row.answer,
        time_spent: row.timeSpent,
        updated_at: row.updatedAt,
      },
      $setOnInsert: { id },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};

// Same upsert as above, packed into a handful of writes. Final submit used
// to run one round-trip per question, which exceeded the 60s serverless limit.
export const upsertMany = async (rows) =>
  insertMany("responses", [
    "attempt_id", "question_id", "ext_id", "status", "selected",
    "answer", "time_spent", "updated_at",
  ], (rows || []).map((row) => ({
    attempt_id: row.attemptId,
    question_id: row.questionId,
    ext_id: row.extId,
    status: row.status,
    selected: row.selected,
    answer: row.answer,
    time_spent: row.timeSpent,
    updated_at: row.updatedAt,
  })), {
    chunk: 200,
    suffix: `ON CONFLICT(attempt_id, question_id) DO UPDATE SET
      status = EXCLUDED.status, selected = EXCLUDED.selected, answer = EXCLUDED.answer,
      time_spent = EXCLUDED.time_spent, updated_at = EXCLUDED.updated_at`,
  });

const questionsById = async (questionIds) => {
  const ids = [...new Set((questionIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return new Map();
  const rows = await find("questions", { id: { $in: ids } }, { projection: { _id: 0 } });
  return new Map(rows.map((row) => [row.id, row]));
};

export const listForScoring = async (attemptId) => {
  const responses = await find("responses", { attempt_id: attemptId }, { projection: { _id: 0 } });
  const questions = await questionsById(responses.map((row) => row.question_id));
  const rows = [];
  for (const response of responses) {
    const question = questions.get(response.question_id);
    if (!question) continue;
    rows.push({
      ...response,
      marks: question.marks,
      negative_marks: question.negative_marks,
      type: question.type,
      section_id: question.section_id,
      group_id: question.group_id,
      meta: question.meta,
    });
  }
  return rows;
};

export const listWithQuestion = async (attemptId) => {
  const responses = await find("responses", { attempt_id: attemptId }, { projection: { _id: 0 } });
  const questions = await questionsById(responses.map((row) => row.question_id));
  const [groups, sections] = await Promise.all([
    find("groups", {}, { projection: { _id: 0, id: 1, name: 1 } }),
    find("sections", {}, { projection: { _id: 0, id: 1, name: 1 } }),
  ]);
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  const sectionNames = new Map(sections.map((section) => [section.id, section.name]));

  const rows = [];
  for (const response of responses) {
    const question = questions.get(response.question_id);
    if (!question) continue;
    rows.push({
      ...response,
      question: question.body,
      type: question.type,
      marks: question.marks,
      negative_marks: question.negative_marks,
      meta: question.meta,
      ext_id: question.ext_id,
      group_name: groupNames.get(question.group_id) ?? null,
      section_name: sectionNames.get(question.section_id) ?? null,
      seq: question.seq,
    });
  }
  rows.sort((a, b) => Number(a.seq) - Number(b.seq) || Number(a.question_id) - Number(b.question_id));
  return rows.map(({ seq, ...row }) => row);
};

export const countFor = async (attemptId) => countDocs("responses", { attempt_id: attemptId });

export const removeForAttempt = async (attemptId) => {
  const result = await deleteMany("responses", { attempt_id: attemptId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};
