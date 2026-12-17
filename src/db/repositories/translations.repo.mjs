// Per-language paper content: assessment language list plus translated question
// and option text. The primary language also stays on `questions` / `options`
// so existing admin and scoring code keeps working unchanged.
import { insertMany } from "../bulk.mjs";
import { clean, cleanAll, deleteMany, find, findOne, insertOne, nextId, updateOne } from "../mongo.mjs";
import { toNumericId } from "./mongo-utils.mjs";

export const listAssessmentLanguages = async (assessmentId) =>
  cleanAll(await find("assessment_languages", { assessment_id: assessmentId }, {
    projection: { _id: 0, lang_id: 1, name: 1, seq: 1, is_primary: 1 },
    sort: { seq: 1, lang_id: 1 },
  }));

/** Replace the language list for one assessment. `languages` must already be ordered. */
export const replaceAssessmentLanguages = async (assessmentId, languages) => {
  await deleteMany("assessment_languages", { assessment_id: assessmentId });
  const rows = (languages || []).map((language, index) => ({
    assessment_id: assessmentId,
    lang_id: Number(language.id),
    name: String(language.name || ""),
    seq: index + 1,
    is_primary: language.primary ? 1 : 0,
  }));
  if (!rows.length) return { changes: 0 };
  await insertMany("assessment_languages", ["assessment_id", "lang_id", "name", "seq", "is_primary"], rows);
  return { changes: rows.length, lastInsertRowid: null };
};

/** Drop stored translations for languages removed from one assessment. */
export const removeLanguagesForAssessment = async (assessmentId, langIds) => {
  const ids = [...new Set((langIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return;
  const questions = await find("questions", { assessment_id: assessmentId }, {
    projection: { _id: 0, id: 1 },
  });
  const questionIds = questions.map((question) => question.id);
  if (!questionIds.length) return;
  const options = await find("options", { question_id: { $in: questionIds } }, {
    projection: { _id: 0, id: 1 },
  });
  if (options.length) {
    await deleteMany("option_languages", {
      lang_id: { $in: ids },
      option_id: { $in: options.map((option) => option.id) },
    });
  }
  await deleteMany("question_languages", {
    lang_id: { $in: ids },
    question_id: { $in: questionIds },
  });
  return { changes: 1 };
};

export const findQuestionLanguage = async (questionId, langId) => {
  const numeric = toNumericId(questionId);
  if (!numeric) return null;
  return clean(await findOne("question_languages", { question_id: numeric, lang_id: Number(langId) }));
};

/** Bulk question translations for one language: question id -> body. */
export const listQuestionLanguages = async (questionIds, langId) => {
  const ids = [...new Set((questionIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return new Map();
  const rows = await find("question_languages", {
    question_id: { $in: ids },
    lang_id: Number(langId),
  }, { projection: { _id: 0, question_id: 1, body: 1 } });
  return new Map(rows.map((row) => [Number(row.question_id), row.body]));
};

/** Bulk option translations for one language: option id -> body. */
export const listOptionLanguages = async (optionIds, langId) => {
  const ids = [...new Set((optionIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return new Map();
  const rows = await find("option_languages", {
    option_id: { $in: ids },
    lang_id: Number(langId),
  }, { projection: { _id: 0, option_id: 1, body: 1 } });
  return new Map(rows.map((row) => [Number(row.option_id), row.body]));
};

export const upsertQuestionLanguage = async (questionId, langId, { body, hint }) => {
  const numeric = toNumericId(questionId);
  if (!numeric) return { changes: 0 };
  const id = await nextId("question_languages");
  const result = await updateOne(
    "question_languages",
    { question_id: numeric, lang_id: Number(langId) },
    {
      $set: { body, hint },
      $setOnInsert: { id },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};

/** Bulk question translations (paper import). One row per question language. */
export const insertQuestionLanguages = async (rows) => {
  const unique = new Map();
  for (const row of rows || []) unique.set(`${row.questionId}:${row.langId}`, row);
  await insertMany("question_languages", ["question_id", "lang_id", "body", "hint"],
    [...unique.values()].map((row) => ({
      question_id: row.questionId,
      lang_id: row.langId,
      body: row.body,
      hint: row.hint,
    })), {
    chunk: 800,
    suffix: "ON CONFLICT(question_id, lang_id) DO UPDATE SET body = excluded.body, hint = excluded.hint",
  });
};

/** Bulk option translations (paper import). One row per option language. */
export const insertOptionLanguages = async (rows) => {
  const unique = new Map();
  for (const row of rows || []) unique.set(`${row.optionId}:${row.langId}`, row);
  await insertMany("option_languages", ["option_id", "lang_id", "body"],
    [...unique.values()].map((row) => ({
      option_id: row.optionId,
      lang_id: row.langId,
      body: row.body,
    })), {
    chunk: 800,
    suffix: "ON CONFLICT(option_id, lang_id) DO UPDATE SET body = excluded.body",
  });
};

export const listOptionsForLang = async (questionId, langId) => {
  const numeric = toNumericId(questionId);
  if (!numeric) return [];
  const options = await find("options", { question_id: numeric }, {
    projection: { _id: 0 },
    sort: { seq: 1, id: 1 },
  });
  if (!options.length) return [];
  const translations = await find("option_languages", {
    option_id: { $in: options.map((option) => option.id) },
    lang_id: Number(langId),
  }, { projection: { _id: 0, option_id: 1, body: 1 } });
  const translated = new Map(translations.map((row) => [row.option_id, row.body]));
  return options.map((option) => ({
    ...option,
    body: translated.has(option.id) ? translated.get(option.id) : option.body,
  }));
};

export const upsertOptionLanguage = async (optionId, langId, body) => {
  const numeric = toNumericId(optionId);
  if (!numeric) return { changes: 0 };
  const id = await nextId("option_languages");
  const result = await updateOne(
    "option_languages",
    { option_id: numeric, lang_id: Number(langId) },
    {
      $set: { body },
      $setOnInsert: { id },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};
