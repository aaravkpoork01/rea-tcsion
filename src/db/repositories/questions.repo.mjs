import { insertMany } from "../bulk.mjs";
import { clean, cleanAll, count as countDocs, deleteMany, deleteOne, find, findOne, insertOne, nextId, updateOne } from "../mongo.mjs";
import { deleteQuestions } from "./mongo-cascade.mjs";
import { toNumericId } from "./mongo-utils.mjs";

const numericIds = (values) => [...new Set((values || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];

export const findById = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("questions", { id: numeric }));
};

export const findIdByExt = async (assessmentId, extId) =>
  clean(await findOne("questions", { assessment_id: assessmentId, ext_id: extId }, {
    projection: { _id: 0, id: 1, ext_id: 1 },
  }));

export const listIdsForAssessment = async (assessmentId) =>
  cleanAll(await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1, ext_id: 1 },
  }));

export const listOptions = async (questionId) => {
  const numeric = toNumericId(questionId);
  if (!numeric) return [];
  return cleanAll(await find("options", { question_id: numeric }, {
    projection: { _id: 0 },
    sort: { seq: 1, id: 1 },
  }));
};

/** Options for many questions in one round-trip (result sheet rendering). */
export const listOptionsForQuestions = async (questionIds) => {
  const ids = numericIds(questionIds);
  if (!ids.length) return [];
  return cleanAll(await find("options", { question_id: { $in: ids } }, {
    projection: { _id: 0 },
    sort: { question_id: 1, seq: 1, id: 1 },
  }));
};

export const correctOptionIds = async (questionId) => {
  const numeric = toNumericId(questionId);
  if (!numeric) return [];
  const rows = await find("options", { question_id: numeric, correct: 1 }, {
    projection: { _id: 0, ext_id: 1 },
  });
  return rows.map((option) => String(option.ext_id));
};

/** Correct option ids for many questions in one round-trip (scoring). */
export const correctOptionIdsFor = async (questionIds) => {
  const ids = numericIds(questionIds);
  const map = new Map();
  if (!ids.length) return map;
  const rows = await find("options", { correct: 1, question_id: { $in: ids } }, {
    projection: { _id: 0, question_id: 1, ext_id: 1 },
  });
  for (const row of rows) {
    const key = Number(row.question_id);
    const list = map.get(key) || [];
    list.push(String(row.ext_id));
    map.set(key, list);
  }
  return map;
};

export const search = async ({ assessmentId, sectionId, term, langId = 0, limit, offset }) => {
  const filter = {};
  if (assessmentId) filter.assessment_id = assessmentId;
  if (sectionId) {
    const numeric = toNumericId(sectionId);
    if (!numeric) return { total: 0, rows: [] };
    filter.section_id = numeric;
  }

  const questions = await find("questions", filter, { projection: { _id: 0 } });
  const ids = questions.map((question) => question.id);

  const languages = new Map();
  if (langId && ids.length) {
    const rows = await find("question_languages", {
      lang_id: Number(langId),
      question_id: { $in: ids },
    }, { projection: { _id: 0, question_id: 1, body: 1, hint: 1 } });
    for (const row of rows) languages.set(row.question_id, row);
  }

  const withText = questions.map((question) => {
    const translated = languages.get(question.id);
    return {
      ...question,
      _body: translated ? translated.body : question.body,
      _hint: translated ? translated.hint : question.hint,
    };
  });

  const search = String(term || "").trim().toLowerCase();
  const filtered = search
    ? withText.filter((question) =>
      String(question._body ?? "").toLowerCase().includes(search)
      || String(question._hint ?? "").toLowerCase().includes(search)
      || String(question.ext_id ?? "").toLowerCase().includes(search))
    : withText;

  filtered.sort((a, b) => {
    const seq = Number(a.seq) - Number(b.seq);
    return seq || Number(a.id) - Number(b.id);
  });

  const start = Math.max(0, Number(offset) || 0);
  const size = Math.max(1, Number(limit) || 25);
  const page = filtered.slice(start, start + size);

  const [groups, sections] = await Promise.all([
    page.some((question) => question.group_id) ? find("groups", {}, { projection: { _id: 0, id: 1, name: 1 } }) : [],
    page.some((question) => question.section_id) ? find("sections", {}, { projection: { _id: 0, id: 1, name: 1 } }) : [],
  ]);
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  const sectionNames = new Map(sections.map((section) => [section.id, section.name]));

  return {
    total: filtered.length,
    rows: page.map((question) => ({
      id: question.id,
      assessment_id: question.assessment_id,
      group_id: question.group_id,
      section_id: question.section_id,
      seq: question.seq,
      ext_id: question.ext_id,
      type: question.type,
      comprehension_id: question.comprehension_id,
      laq_id: question.laq_id,
      body: question._body,
      hint: question._hint,
      marks: question.marks,
      negative_marks: question.negative_marks,
      mandatory: question.mandatory,
      max_time: question.max_time,
      replays: question.replays,
      meta: question.meta,
      group_name: groupNames.get(question.group_id) ?? null,
      section_name: sectionNames.get(question.section_id) ?? null,
    })),
  };
};

export const update = async (id, fields) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("questions", { id: numeric }, {
    $set: {
      body: fields.body,
      marks: fields.marks,
      negative_marks: fields.negativeMarks,
      mandatory: fields.mandatory,
      hint: fields.hint,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const deleted = await deleteQuestions({ id: numeric });
  return { changes: deleted, lastInsertRowid: null };
};

export const listIds = async (assessmentId) =>
  cleanAll(await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1 },
    sort: { seq: 1, id: 1 },
  }));

export const setSeq = async (id, seq) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("questions", { id: numeric }, { $set: { seq } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const listForExport = async (assessmentId = "") => {
  const rows = await find("questions", assessmentId ? { assessment_id: assessmentId } : {}, {
    projection: { _id: 0 },
    sort: { assessment_id: 1, seq: 1 },
  });
  const [groups, sections] = await Promise.all([
    find("groups", {}, { projection: { _id: 0, id: 1, name: 1 } }),
    find("sections", {}, { projection: { _id: 0, id: 1, name: 1 } }),
  ]);
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  const sectionNames = new Map(sections.map((section) => [section.id, section.name]));
  return rows.map((row) => ({
    ...row,
    group_name: groupNames.get(row.group_id) ?? null,
    section_name: sectionNames.get(row.section_id) ?? null,
  }));
};

export const listOptionsForExport = async (assessmentId = "") => {
  let questionIds = null;
  if (assessmentId) {
    const questions = await find("questions", { assessment_id: assessmentId }, {
      projection: { _id: 0, id: 1 },
    });
    questionIds = questions.map((question) => question.id);
    if (!questionIds.length) return [];
  }
  const filter = questionIds ? { question_id: { $in: questionIds } } : {};
  return cleanAll(await find("options", filter, {
    projection: { _id: 0 },
    sort: { question_id: 1, seq: 1 },
  }));
};

export const listOptionsForAssessment = async (assessmentId) => {
  const questions = await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1, seq: 1 },
  });
  if (!questions.length) return [];
  const seqById = new Map(questions.map((question) => [question.id, Number(question.seq) || 0]));
  const options = await find("options", { question_id: { $in: questions.map((question) => question.id) } }, {
    projection: { _id: 0 },
  });
  return options.sort((a, b) => {
    const question = (seqById.get(a.question_id) || 0) - (seqById.get(b.question_id) || 0);
    if (question) return question;
    const seq = Number(a.seq) - Number(b.seq);
    return seq || Number(a.id) - Number(b.id);
  });
};

/** Question/option external ids and correctness, for serving quiz XML safely. */
export const listCorrectnessForAssessment = async (assessmentId) => {
  const questions = await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1, ext_id: 1 },
  });
  if (!questions.length) return [];
  const extById = new Map(questions.map((question) => [question.id, question.ext_id]));
  const options = await find("options", { question_id: { $in: questions.map((question) => question.id) } }, {
    projection: { _id: 0, question_id: 1, ext_id: 1, correct: 1 },
  });
  return options.map((option) => ({
    question_ext_id: extById.get(option.question_id) ?? null,
    ext_id: option.ext_id,
    correct: option.correct,
  }));
};

export const updateOption = async (questionId, optionId, { correct, body }) => {
  const numericQuestion = toNumericId(questionId);
  const numericOption = toNumericId(optionId);
  if (!numericQuestion || !numericOption) return { changes: 0 };
  const result = await updateOne("options", { id: numericOption, question_id: numericQuestion }, {
    $set: { correct, body },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const removeForAssessment = async (assessmentId) => {
  const deleted = await deleteQuestions({ assessment_id: assessmentId });
  return { changes: deleted, lastInsertRowid: null };
};

export const findLastId = async (assessmentId) => {
  const row = await findOne("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1 },
    sort: { id: -1 },
  });
  return Number(row?.id ?? 0);
};

export const findLastOptionId = async (questionId) => {
  const numeric = toNumericId(questionId);
  if (!numeric) return 0;
  const row = await findOne("options", { question_id: numeric }, {
    projection: { _id: 0, id: 1 },
    sort: { id: -1 },
  });
  return Number(row?.id ?? 0);
};

export const create = async (row) => {
  const id = await nextId("questions");
  await insertOne("questions", {
    id,
    assessment_id: row.assessmentId,
    group_id: row.groupId,
    section_id: row.sectionId,
    seq: row.seq,
    ext_id: row.extId,
    type: row.type,
    comprehension_id: row.comprehensionId,
    laq_id: row.laqId,
    body: row.body,
    hint: row.hint,
    marks: row.marks,
    negative_marks: row.negativeMarks,
    mandatory: row.mandatory,
    max_time: row.maxTime,
    replays: row.replays,
    meta: row.meta,
  });
  return { changes: 1, lastInsertRowid: id };
};

/** Bulk insert questions (paper import). */
export const createMany = async (rows) =>
  insertMany("questions", [
    "assessment_id", "group_id", "section_id", "seq", "ext_id", "type", "comprehension_id", "laq_id",
    "body", "hint", "marks", "negative_marks", "mandatory", "max_time", "replays", "meta",
  ], (rows || []).map((row) => ({
    assessment_id: row.assessmentId,
    group_id: row.groupId,
    section_id: row.sectionId,
    seq: row.seq,
    ext_id: row.extId,
    type: row.type,
    comprehension_id: row.comprehensionId,
    laq_id: row.laqId,
    body: row.body,
    hint: row.hint,
    marks: row.marks,
    negative_marks: row.negativeMarks,
    mandatory: row.mandatory,
    max_time: row.maxTime,
    replays: row.replays,
    meta: row.meta,
  })), { chunk: 300 });

/** Question id per sequence number, for mapping bulk-inserted questions. */
export const listSeqIds = async (assessmentId) =>
  cleanAll(await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1, seq: 1 },
    sort: { seq: 1, id: 1 },
  }));

export const nextSeq = async (assessmentId) => {
  const row = await findOne("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, seq: 1 },
    sort: { seq: -1 },
  });
  return Math.max(1, (Number(row?.seq ?? 0) || 0) + 1);
};

export const createOption = async (row) => {
  const id = await nextId("options");
  await insertOne("options", {
    id,
    question_id: row.questionId,
    ext_id: row.extId,
    seq: row.seq,
    body: row.body,
    correct: row.correct,
  });
  return { changes: 1, lastInsertRowid: id };
};

/** Bulk insert options (paper import). */
export const createOptionsMany = async (rows) =>
  insertMany("options", ["question_id", "ext_id", "seq", "body", "correct"],
    (rows || []).map((row) => ({
      question_id: row.questionId,
      ext_id: row.extId,
      seq: row.seq,
      body: row.body,
      correct: row.correct,
    })), { chunk: 500 });

/** Option ids keyed by question and sequence, for translation mapping. */
export const listOptionKeys = async (assessmentId) => {
  const questions = await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1 },
  });
  if (!questions.length) return [];
  return cleanAll(await find("options", { question_id: { $in: questions.map((question) => question.id) } }, {
    projection: { _id: 0, id: 1, question_id: 1, ext_id: 1, seq: 1 },
    sort: { id: 1 },
  }));
};

export const count = async () => countDocs("questions");

export const countByAssessment = async (assessmentId) =>
  countDocs("questions", { assessment_id: assessmentId });

/** Alias used by the admin delete-all flow. */
export const countForAssessment = countByAssessment;

export const removeByIds = async (ids) => {
  const list = numericIds(ids);
  if (!list.length) return { changes: 0 };
  const deleted = await deleteQuestions({ id: { $in: list } });
  return { changes: deleted, lastInsertRowid: null };
};

export const removeOptionsForQuestions = async (ids) => {
  const list = numericIds(ids);
  if (!list.length) return { changes: 0 };
  const options = await find("options", { question_id: { $in: list } }, { projection: { _id: 0, id: 1 } });
  if (options.length) await deleteMany("option_languages", { option_id: { $in: options.map((option) => option.id) } });
  const result = await deleteMany("options", { question_id: { $in: list } });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const findOptionById = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("options", { id: numeric }));
};
