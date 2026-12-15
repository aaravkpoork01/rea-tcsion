// Answer Key Calculator persistence: exams, submissions and merit queries.
import { clean, cleanAll, count as countDocs, deleteMany, deleteOne, find, findOne, insertOne, nextId, updateOne } from "../mongo.mjs";
import { escapeRegex, like, toNumericId } from "./mongo-utils.mjs";

const lower = (value) => String(value ?? "").toLowerCase();

const submissionCounts = async () => {
  const rows = await find("answer_key_submissions", {}, { projection: { _id: 0, exam_id: 1 } });
  const counts = new Map();
  for (const row of rows) counts.set(row.exam_id, (counts.get(row.exam_id) || 0) + 1);
  return counts;
};

export const listWithCounts = async () => {
  const rows = await find("answer_key_exams", {}, { projection: { _id: 0 } });
  const counts = await submissionCounts();
  const rank = (status) => (status === "published" ? 0 : status === "draft" ? 1 : 2);
  return rows
    .map((row) => ({ ...row, submissions: counts.get(row.id) || 0 }))
    .sort((a, b) => (rank(a.status) - rank(b.status))
      || lower(a.name).localeCompare(lower(b.name))
      || String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
};

export const findById = async (id) => clean(await findOne("answer_key_exams", { id }));

export const findPublished = async () => {
  const rows = await find("answer_key_exams", { status: "published" }, { projection: { _id: 0 } });
  const counts = await submissionCounts();
  return rows
    .map((row) => ({ ...row, submissions: counts.get(row.id) || 0 }))
    .sort((a, b) => lower(a.name).localeCompare(lower(b.name))
      || String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
};

export const create = async (row) => {
  await insertOne("answer_key_exams", {
    id: row.id,
    name: row.name,
    exam_code: row.examCode,
    provider: row.provider,
    positive_marks: row.positiveMarks,
    negative_marks: row.negativeMarks,
    total_questions: row.totalQuestions,
    max_marks: row.maxMarks,
    status: row.status,
    merit_published: row.meritPublished ? 1 : 0,
    merit_note: row.meritNote,
    answer_key_url: row.answerKeyUrl,
    sections_json: row.sectionsJson,
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const update = async (id, row) => {
  const result = await updateOne("answer_key_exams", { id }, {
    $set: {
      name: row.name,
      exam_code: row.examCode,
      provider: row.provider,
      positive_marks: row.positiveMarks,
      negative_marks: row.negativeMarks,
      total_questions: row.totalQuestions,
      max_marks: row.maxMarks,
      status: row.status,
      merit_published: row.meritPublished ? 1 : 0,
      merit_note: row.meritNote,
      answer_key_url: row.answerKeyUrl,
      sections_json: row.sectionsJson,
      updated_at: row.updatedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateMerit = async (id, published, note, updatedAt) => {
  const result = await updateOne("answer_key_exams", { id }, {
    $set: {
      merit_published: published ? 1 : 0,
      merit_note: note,
      updated_at: updatedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  await deleteMany("answer_key_submissions", { exam_id: id });
  const result = await deleteOne("answer_key_exams", { id });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** All submissions for one exam, in merit order. */
export const listExamSubmissions = async (examId) => {
  const rows = await find("answer_key_submissions", { exam_id: examId }, { projection: { _id: 0 } });
  return rows.sort((a, b) => (Number(b.percentage) - Number(a.percentage))
    || (Number(b.score) - Number(a.score))
    || (Number(b.right_count) - Number(a.right_count))
    || String(a.submitted_at ?? "").localeCompare(String(b.submitted_at ?? ""))
    || Number(a.id) - Number(b.id));
};

export const listSubmissions = async ({ examId = "", term = "", page = 1, pageSize = 25 } = {}) => {
  const filter = {};
  if (examId) filter.exam_id = examId;
  const search = String(term || "").trim().toLowerCase();
  if (search) {
    const exams = await find("answer_key_exams", {
      name: { $regex: escapeRegex(search), $options: "i" },
    }, { projection: { _id: 0, id: 1 } });
    const pattern = like(search);
    filter.$or = [
      { candidate_name: pattern },
      { roll_no: pattern },
      ...(exams.length ? [{ exam_id: { $in: exams.map((exam) => exam.id) } }] : []),
    ];
  }

  const total = await countDocs("answer_key_submissions", filter);
  const size = Math.max(1, Number(pageSize) || 25);
  const current = Math.max(1, Number(page) || 1);
  const rows = await find("answer_key_submissions", filter, {
    projection: { _id: 0 },
    sort: { submitted_at: -1, id: -1 },
    skip: (current - 1) * size,
    limit: size,
  });
  const exams = await find("answer_key_exams", {}, {
    projection: { _id: 0, id: 1, name: 1, exam_code: 1 },
  });
  const examMap = new Map(exams.map((exam) => [exam.id, exam]));
  return {
    submissions: rows.map((row) => ({
      ...row,
      exam_name: examMap.get(row.exam_id)?.name ?? null,
      exam_code: examMap.get(row.exam_id)?.exam_code ?? null,
    })),
    total,
  };
};

export const findSubmission = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  const row = await findOne("answer_key_submissions", { id: numeric }, { projection: { _id: 0 } });
  if (!row) return null;
  const exam = await findOne("answer_key_exams", { id: row.exam_id }, {
    projection: { _id: 0, name: 1, exam_code: 1, provider: 1 },
  });
  return {
    ...row,
    exam_name: exam?.name ?? null,
    exam_code: exam?.exam_code ?? null,
    exam_provider: exam?.provider ?? null,
  };
};

export const removeSubmission = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await deleteOne("answer_key_submissions", { id: numeric });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const findByRoll = async (examId, rollNo) => {
  const roll = String(rollNo || "").trim();
  if (!roll) return null;
  return clean(await findOne("answer_key_submissions", { exam_id: examId, roll_no: roll }));
};

export const findByUrl = async (examId, responseUrl) => {
  const url = String(responseUrl || "").trim();
  if (!url) return null;
  return clean(await findOne("answer_key_submissions", { exam_id: examId, response_url: url }, {
    sort: { id: -1 },
  }));
};

export const createSubmission = async (row) => {
  const id = await nextId("answer_key_submissions");
  await insertOne("answer_key_submissions", {
    id,
    exam_id: row.examId,
    candidate_id: row.candidateId || "",
    candidate_name: row.candidateName,
    roll_no: row.rollNo,
    category: row.category,
    gender: row.gender,
    state: row.state,
    reservation: row.reservation,
    response_url: row.responseUrl,
    provider: row.provider,
    score: row.score,
    max_marks: row.maxMarks,
    percentage: row.percentage,
    total_questions: row.totalQuestions,
    right_count: row.rightCount,
    wrong_count: row.wrongCount,
    not_attempted: row.notAttempted,
    bonus_count: row.bonusCount,
    exam_info_json: row.examInfoJson,
    sections_json: row.sectionsJson,
    ip: row.ip,
    user_agent: row.userAgent,
    submitted_at: row.submittedAt,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const updateSubmission = async (id, row) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("answer_key_submissions", { id: numeric }, {
    $set: {
      candidate_id: row.candidateId || "",
      candidate_name: row.candidateName,
      roll_no: row.rollNo,
      category: row.category,
      gender: row.gender,
      state: row.state,
      reservation: row.reservation,
      response_url: row.responseUrl,
      provider: row.provider,
      score: row.score,
      max_marks: row.maxMarks,
      percentage: row.percentage,
      total_questions: row.totalQuestions,
      right_count: row.rightCount,
      wrong_count: row.wrongCount,
      not_attempted: row.notAttempted,
      bonus_count: row.bonusCount,
      exam_info_json: row.examInfoJson,
      sections_json: row.sectionsJson,
      ip: row.ip,
      user_agent: row.userAgent,
      submitted_at: row.submittedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const countSubmissions = async () => countDocs("answer_key_submissions");

export const listAll = async () => cleanAll(await find("answer_key_submissions", {}, { projection: { _id: 0 } }));
