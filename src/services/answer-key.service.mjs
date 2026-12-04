// Answer Key Calculator: exam/key administration, candidate scoring, and the
// temporary exam-wise merit list shown to candidates.
//
// Public responses never contain the official answer key. The candidate's own
// chosen option and per-question outcome are returned, which is what the
// response sheet already shows, but `correct` stays in admin APIs.
import { newId } from "../core/crypto.mjs";
import { nowIso } from "../core/time.mjs";
import { badRequest, forbidden, notFound } from "../core/errors.mjs";
import * as repo from "../db/repositories/answer-keys.repo.mjs";
import { fetchResponseSheet } from "../domain/response-sheet-fetch.mjs";
import {
  detectExam,
  detectProvider,
  discoverEduquityParts,
  normalizeChosen,
  normalizeCorrect,
  normalizeKeySections,
  parseEduquitySheet,
  parseTcsSheet,
  publicResult,
  scoreResponseSheet,
  summarizeAnswerKey,
} from "../domain/answer-key-parsers.mjs";
import { toCsv } from "./report.service.mjs";

const EXAM_STATUSES = new Set(["draft", "published", "archived"]);
const PROVIDERS = new Set(["auto", "tcs", "eduquity"]);

const text = (value, max = 300) => String(value ?? "")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

const numberOr = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const bool = (value) => value === true || value === 1 || value === "1" || value === "true";

const parseJson = (value, fallback) => {
  if (!value) return fallback;
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

const round = (value, digits = 4) => {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
};

function normalizeSectionsInput(sections) {
  const normalized = normalizeKeySections(sections);
  if (normalized.length > 60) throw badRequest("An answer key cannot have more than 60 sections.");
  let questions = 0;
  for (const section of normalized) {
    if (section.positiveMarks !== null && (section.positiveMarks <= 0 || section.positiveMarks > 100)) {
      throw badRequest("Section marks per correct answer must be between 0 and 100.");
    }
    if (section.negativeMarks !== null && (section.negativeMarks < 0 || section.negativeMarks > 100)) {
      throw badRequest("Section negative marks must be between 0 and 100.");
    }
    questions += section.questions.length;
  }
  if (questions > 5000) throw badRequest("An answer key cannot have more than 5,000 questions.");
  return normalized;
}

function examFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    examCode: row.exam_code,
    provider: row.provider,
    positiveMarks: numberOr(row.positive_marks, 1),
    negativeMarks: numberOr(row.negative_marks, 0.25),
    totalQuestions: Number(row.total_questions) || 0,
    maxMarks: numberOr(row.max_marks, 0),
    status: row.status,
    meritPublished: Boolean(row.merit_published),
    meritNote: row.merit_note || "",
    answerKeyUrl: row.answer_key_url || "",
    sections: parseJson(row.sections_json, []),
    createdBy: row.created_by || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submissions: Number(row.submissions || 0),
  };
}

/** Exam fields safe for the public calculator. No key values. */
function publicExamDto(exam) {
  return {
    id: exam.id,
    name: exam.name,
    examCode: exam.examCode,
    provider: exam.provider,
    positiveMarks: exam.positiveMarks,
    negativeMarks: exam.negativeMarks,
    totalQuestions: exam.totalQuestions,
    maxMarks: exam.maxMarks,
    status: exam.status,
    meritPublished: exam.meritPublished,
    meritNote: exam.meritNote,
    submissions: exam.submissions,
    updatedAt: exam.updatedAt,
  };
}

const publicExam = (row) => publicExamDto(examFromRow(row));

function submissionFromRow(row, { admin = false } = {}) {
  const sections = parseJson(row.sections_json, []);
  const examInfo = parseJson(row.exam_info_json, {});
  const base = {
    id: row.id,
    examId: row.exam_id,
    candidateId: row.candidate_id || "",
    examName: row.exam_name || "",
    examCode: row.exam_code || "",
    candidateName: row.candidate_name || "",
    rollNo: row.roll_no || "",
    category: row.category || "",
    gender: row.gender || "",
    state: row.state || "",
    reservation: row.reservation || "",
    responseUrl: row.response_url || "",
    provider: row.provider || "",
    score: numberOr(row.score, 0),
    maxMarks: numberOr(row.max_marks, 0),
    percentage: numberOr(row.percentage, 0),
    totalQuestions: Number(row.total_questions) || 0,
    right: Number(row.right_count) || 0,
    wrong: Number(row.wrong_count) || 0,
    notAttempted: Number(row.not_attempted) || 0,
    bonus: Number(row.bonus_count) || 0,
    examInfo,
    submittedAt: row.submitted_at,
  };
  if (admin) {
    base.ip = row.ip || "";
    base.userAgent = row.user_agent || "";
    base.sections = sections;
  }
  return base;
}

function keyQuestionCount(sections) {
  let count = 0;
  for (const section of Array.isArray(sections) ? sections : []) {
    count += Array.isArray(section.questions) ? section.questions.length : 0;
  }
  return count;
}

function hasCorrectAnswers(sections) {
  return (Array.isArray(sections) ? sections : []).some((section) =>
    (Array.isArray(section.questions) ? section.questions : [])
      .some((question) => Boolean(normalizeCorrect(question.correct))));
}

/** Load one response sheet, including every Eduquity PART page. */
async function loadSheet(url, providerHint = "auto") {
  const first = await fetchResponseSheet(url);
  const provider = PROVIDERS.has(providerHint) && providerHint !== "auto"
    ? providerHint
    : detectProvider(first.url, first.html);

  if (provider !== "eduquity") {
    return { provider: "tcs", sheet: parseTcsSheet(first.html), sourceUrl: first.url };
  }

  const pages = [{ html: first.html, url: first.url }];
  const seenUrls = new Set([first.url]);
  const partUrls = discoverEduquityParts(first.html, first.url);
  for (const partUrl of partUrls.slice(0, 12)) {
    if (seenUrls.has(partUrl)) continue;
    seenUrls.add(partUrl);
    try {
      pages.push(await fetchResponseSheet(partUrl));
    } catch {
      // One broken PART should not discard the pages that did load.
    }
  }

  const merged = { provider: "eduquity", examOrg: "", examInfo: {}, sections: [] };
  const seenQuestions = new Set();
  for (const page of pages) {
    const parsed = parseEduquitySheet(page.html, page.url);
    if (!merged.examOrg && parsed.examOrg) merged.examOrg = parsed.examOrg;
    for (const [key, value] of Object.entries(parsed.examInfo || {})) {
      if (!merged.examInfo[key]) merged.examInfo[key] = value;
    }
    for (const section of parsed.sections) {
      const name = text(section.name) || "Response Sheet";
      let target = merged.sections.find((item) => item.name === name);
      if (!target) {
        target = { name, questions: [] };
        merged.sections.push(target);
      }
      for (const question of section.questions) {
        const key = `${name}|${question.id || question.number}`;
        if (seenQuestions.has(key)) continue;
        seenQuestions.add(key);
        target.questions.push(question);
      }
    }
  }

  if (!merged.sections.some((section) => section.questions.length)) {
    throw badRequest("No questions could be read from this Eduquity response sheet. Open the PART pages in your browser, copy the full link and try again.");
  }
  return { provider: "eduquity", sheet: merged, sourceUrl: first.url };
}

function buildSheetFromStored(provider, examInfo, sections) {
  return {
    provider: provider || "tcs",
    examOrg: "",
    examInfo: examInfo || {},
    sections: (Array.isArray(sections) ? sections : []).map((section) => ({
      name: section.name || "Section",
      questions: (Array.isArray(section.questions) ? section.questions : []).map((question) => ({
        id: question.id || "",
        number: Number(question.number) || 0,
        chosen: question.chosen || "",
        correct: question.correct || "",
        status: question.status || "",
        result: question.result || "",
      })),
    })),
  };
}

/** Store only the candidate's side of the result plus the printed key fallback. */
function storedSections(result) {
  return (result.sections || []).map((section) => ({
    name: section.name,
    positiveMarks: section.positiveMarks,
    negativeMarks: section.negativeMarks,
    totalQuestion: section.totalQuestion,
    right: section.right,
    wrong: section.wrong,
    notAttempted: section.notAttempted,
    bonus: section.bonus,
    obtainedMarks: section.obtainedMarks,
    maxMarks: section.maxMarks,
    questions: (section.questions || []).map((question) => ({
      id: question.id || "",
      number: question.number,
      chosen: question.chosen || "",
      correct: question.correct || "",
      status: question.status || "",
      result: question.result || "",
      marks: question.marks,
    })),
  }));
}

const betterThan = (a, b) => {
  const ap = numberOr(a.percentage, 0);
  const bp = numberOr(b.percentage, 0);
  if (ap !== bp) return ap > bp;
  const as = numberOr(a.score, 0);
  const bs = numberOr(b.score, 0);
  if (as !== bs) return as > bs;
  const ar = Number(a.right_count ?? a.right ?? 0);
  const br = Number(b.right_count ?? b.right ?? 0);
  if (ar !== br) return ar > br;
  return String(a.submitted_at || a.submittedAt || "") < String(b.submitted_at || b.submittedAt || "");
};

function withRanks(rows) {
  return rows.map((row) => {
    let rank = 1;
    for (const other of rows) {
      if (other === row) continue;
      if (betterThan(other, row)) rank += 1;
    }
    let categoryRank = 0;
    if (row.category) {
      categoryRank = 1;
      for (const other of rows) {
        if (other === row || other.category !== row.category) continue;
        if (betterThan(other, row)) categoryRank += 1;
      }
    }
    return { ...row, rank, categoryRank };
  });
}

const maskName = (value) => {
  const words = text(value).split(" ").filter(Boolean);
  if (!words.length) return "Candidate";
  return words.map((word) => {
    const letters = [...word];
    if (letters.length === 1) return letters[0];
    return letters[0] + "•".repeat(Math.min(8, Math.max(1, letters.length - 1)));
  }).join(" ");
};

const maskRoll = (value) => {
  const roll = text(value);
  if (!roll) return "";
  if (roll.length <= 4) return "•".repeat(Math.max(1, roll.length - 1)) + roll.slice(-1);
  return "•".repeat(Math.min(8, roll.length - 4)) + roll.slice(-4);
};

export async function listExams() {
  return (await repo.listWithCounts()).map(examFromRow);
}

export async function publishedExams() {
  return (await repo.findPublished()).map((row) => ({
    ...publicExam(row),
    meritPublished: Boolean(row.merit_published),
  }));
}

export async function getExam(id) {
  const row = await repo.findById(id);
  if (!row) throw notFound("Answer-key exam not found.");
  return examFromRow(row);
}

function validateExamInput(body, current = null) {
  const name = text(body.name ?? current?.name, 180);
  if (!name) throw badRequest("Exam name is required.");
  const examCode = text(body.examCode ?? current?.examCode, 80);
  const provider = text(body.provider ?? current?.provider, 20).toLowerCase() || "auto";
  if (!PROVIDERS.has(provider)) throw badRequest("Provider must be auto, tcs or eduquity.");
  const positiveMarks = numberOr(body.positiveMarks ?? current?.positiveMarks, 1);
  const negativeMarks = numberOr(body.negativeMarks ?? current?.negativeMarks, 0.25);
  if (positiveMarks <= 0 || positiveMarks > 100) throw badRequest("Positive marks must be between 0 and 100.");
  if (negativeMarks < 0 || negativeMarks > 100) throw badRequest("Negative marks must be between 0 and 100.");
  const status = text(body.status ?? current?.status, 20).toLowerCase() || "draft";
  if (!EXAM_STATUSES.has(status)) throw badRequest("Status must be draft, published or archived.");
  const meritNote = text(body.meritNote ?? current?.meritNote, 500);
  const answerKeyUrl = text(body.answerKeyUrl ?? current?.answerKeyUrl, 2000);
  const meritPublished = body.meritPublished === undefined
    ? Boolean(current?.meritPublished)
    : bool(body.meritPublished);
  return {
    name, examCode, provider, positiveMarks, negativeMarks, status, meritNote,
    answerKeyUrl, meritPublished,
  };
}

function examRecord(base, sections, createdAt, updatedAt) {
  const summary = summarizeAnswerKey(sections, base.positiveMarks, base.negativeMarks);
  return {
    name: base.name,
    examCode: base.examCode,
    provider: base.provider,
    positiveMarks: base.positiveMarks,
    negativeMarks: base.negativeMarks,
    totalQuestions: summary.totalQuestions,
    maxMarks: summary.maxMarks,
    status: base.status,
    meritPublished: base.meritPublished,
    meritNote: base.meritNote,
    answerKeyUrl: base.answerKeyUrl,
    sectionsJson: JSON.stringify(sections),
    createdAt,
    updatedAt,
  };
}

export async function createExam(body = {}, actor = {}) {
  const base = validateExamInput(body);
  const sections = normalizeSectionsInput(body.sections || []);
  const id = newId("AK", 4);
  const timestamp = nowIso();
  const record = examRecord(base, sections, timestamp, timestamp);
  await repo.create({
    id,
    ...record,
    createdBy: text(actor.username || actor.name || "", 120),
  });
  return getExam(id);
}

export async function updateExam(id, body = {}) {
  const current = await getExam(id);
  const base = validateExamInput(body, current);
  const sections = body.sections === undefined
    ? current.sections
    : normalizeSectionsInput(body.sections);
  const marksChanged = base.positiveMarks !== current.positiveMarks
    || base.negativeMarks !== current.negativeMarks;
  const timestamp = nowIso();
  const record = examRecord(base, sections, current.createdAt, timestamp);
  await repo.update(id, { ...record, updatedAt: timestamp });
  if (body.sections !== undefined || marksChanged) await recalculateExam(id, { silent: true });
  return getExam(id);
}

export async function removeExam(id) {
  await getExam(id);
  await repo.remove(id);
  return { ok: true };
}

/** Import the official key from a TCS/Eduquity response-sheet URL. */
export async function importKey(id, url, actor = {}) {
  const exam = await getExam(id);
  const link = text(url, 2000);
  if (!link) throw badRequest("Enter the official answer-key URL.");
  const loaded = await loadSheet(link, exam.provider);
  const sections = (loaded.sheet.sections || []).map((section) => ({
    name: section.name,
    questions: (section.questions || []).map((question) => ({
      id: question.id || "",
      number: question.number,
      correct: question.correct || "",
    })),
  }));
  if (!keyQuestionCount(sections)) {
    throw badRequest("No questions could be read from that page. Paste the official answer-key or response-sheet URL.");
  }
  const hasAnswers = hasCorrectAnswers(sections);
  if (loaded.provider === "tcs" && !hasAnswers) {
    throw badRequest("This page has no official right answers yet. Paste the answer-key URL after the key is released.");
  }

  const normalized = normalizeSectionsInput(sections);
  const base = {
    name: exam.name,
    examCode: exam.examCode,
    provider: loaded.provider === "eduquity" ? "eduquity" : "tcs",
    positiveMarks: exam.positiveMarks,
    negativeMarks: exam.negativeMarks,
    status: exam.status,
    meritPublished: exam.meritPublished,
    meritNote: exam.meritNote,
    answerKeyUrl: loaded.sourceUrl || link,
  };
  const timestamp = nowIso();
  const record = examRecord(base, normalized, exam.createdAt, timestamp);
  await repo.update(id, { ...record, updatedAt: timestamp });
  await recalculateExam(id, { silent: true });
  return {
    exam: await getExam(id),
    imported: {
      provider: loaded.provider,
      sections: normalized.length,
      questions: keyQuestionCount(normalized),
      withAnswers: hasAnswers,
      note: hasAnswers
        ? ""
        : "Eduquity sheets are scored from their own colour-coded right/wrong status, so no separate answer values are needed.",
    },
  };
}

function rankingFor(examId, submission) {
  return repo.listExamSubmissions(examId).then((rows) => {
    const ranked = withRanks(rows);
    const mine = ranked.find((row) => Number(row.id) === Number(submission.id));
    const total = ranked.length;
    const rank = mine?.rank || 0;
    return {
      rank,
      categoryRank: mine?.categoryRank || 0,
      totalSubmissions: total,
      percentile: total && rank ? round(((total - rank + 1) / total) * 100, 2) : 0,
    };
  });
}

/** Score a response-sheet URL for a published exam and store/update it. */
export async function calculateSubmission(body = {}, context = {}) {
  const url = text(body.url, 2000);
  const category = text(body.category, 40);
  const gender = text(body.gender, 20);
  const state = text(body.state, 80);
  const reservation = text(body.reservation, 40);
  const requestedExamId = text(body.examId, 80);
  const candidateId = text(context.candidateId, 80);
  const consent = body.consent === true
    || ["1", "true", "on", "yes"].includes(String(body.consent ?? "").toLowerCase());

  if (!url) throw badRequest("Paste your official response-sheet URL.");
  if (!category) throw badRequest("Select your category.");
  if (!gender) throw badRequest("Select your gender.");
  if (!state) throw badRequest("Select your state.");
  if (!consent) throw badRequest("Please accept the consent statement before calculating your result.");

  let examRow = null;
  let publishedRows = null;
  if (requestedExamId) {
    examRow = await repo.findById(requestedExamId);
    if (!examRow) throw notFound("This answer key is not available.");
    if (examRow.status !== "published") throw notFound("This answer key is not published yet.");
  } else {
    publishedRows = await repo.findPublished();
    if (!publishedRows.length) {
      throw badRequest("No answer key has been published yet, so this response sheet cannot be scored. Please check back after the exam administrator publishes the key.");
    }
  }

  const loaded = await loadSheet(url, "auto");
  if (!examRow) {
    const matched = detectExam(
      publishedRows.map((row) => examFromRow(row)),
      loaded.sheet,
      [url, loaded.sourceUrl],
    );
    if (!matched) {
      throw badRequest("We could not detect the exam from this response sheet. Make sure the answer key for this exam is published here, or contact the exam administrator.");
    }
    examRow = publishedRows.find((row) => row.id === matched.id) || null;
    if (!examRow) throw badRequest("The matched answer key is no longer available. Please try again.");
  }
  const exam = examFromRow(examRow);

  const sheetHasAnswers = (loaded.sheet.sections || []).some((section) =>
    (section.questions || []).some((question) => Boolean(question.correct)));
  const keyHasAnswers = hasCorrectAnswers(exam.sections);
  if (loaded.provider === "tcs" && !keyHasAnswers && !sheetHasAnswers) {
    throw badRequest("This response sheet does not include the official answers yet. The answer key may not be released for this exam.");
  }

  const result = scoreResponseSheet(exam, loaded.sheet);
  if (!result.total.totalQuestion) {
    throw badRequest("No questions could be read from this response sheet. Paste the full URL of the official response sheet.");
  }

  const info = result.examInfo || {};
  const rollNo = text(info["Roll Number"], 80);
  const candidateName = text(info["Candidate Name"], 120);
  const timestamp = nowIso();
  const base = {
    examId: exam.id,
    candidateId,
    candidateName,
    rollNo,
    category,
    gender,
    state,
    reservation,
    responseUrl: loaded.sourceUrl || url,
    provider: loaded.provider,
    score: round(result.total.obtainedMarks, 4),
    maxMarks: round(result.total.maxMarks, 4),
    percentage: round(result.total.percentage, 2),
    totalQuestions: result.total.totalQuestion,
    rightCount: result.total.right,
    wrongCount: result.total.wrong,
    notAttempted: result.total.notAttempted,
    bonusCount: result.total.bonus,
    examInfoJson: JSON.stringify(info),
    sectionsJson: JSON.stringify(storedSections(result)),
    ip: text(context.ip, 80),
    userAgent: text(context.userAgent, 400),
    submittedAt: timestamp,
  };

  const existing = rollNo
    ? await repo.findByRoll(exam.id, rollNo)
    : await repo.findByUrl(exam.id, loaded.sourceUrl || url);
  let submissionId;
  if (existing) {
    // Once a submission is linked to a signed-in candidate, nobody else may
    // overwrite it — not even with the same roll number or response URL.
    const owner = String(existing.candidate_id || "");
    if (owner && owner !== candidateId) {
      throw forbidden("This response sheet is already linked to another account. Sign in with the account that submitted it.");
    }
    if (owner && !candidateId) {
      throw forbidden("Sign in to update this response sheet.");
    }
    await repo.updateSubmission(existing.id, { ...base, candidateId: owner || candidateId });
    submissionId = existing.id;
  } else {
    const created = await repo.createSubmission({ ...base, candidateId });
    submissionId = created.lastInsertRowid;
  }

  const ranking = await rankingFor(exam.id, { id: submissionId });
  return {
    exam: publicExam(examRow),
    result: publicResult(result),
    submission: {
      id: submissionId,
      candidateName,
      rollNo,
      category,
      score: base.score,
      maxMarks: base.maxMarks,
      percentage: base.percentage,
      ...ranking,
    },
    meritPublished: Boolean(examRow.merit_published),
    meritNote: examRow.merit_note || "",
  };
}

export async function listSubmissions({ examId = "", term = "", page = 1, pageSize = 25 } = {}) {
  const data = await repo.listSubmissions({ examId, term, page, pageSize });
  return {
    submissions: data.submissions.map((row) => submissionFromRow(row)),
    total: data.total,
    page: Math.max(1, Number(page) || 1),
    pageSize: Math.max(1, Number(pageSize) || 25),
  };
}

export async function getSubmission(id) {
  const row = await repo.findSubmission(id);
  if (!row) throw notFound("Submission not found.");
  return submissionFromRow(row, { admin: true });
}

export async function deleteSubmission(id) {
  const row = await repo.findSubmission(id);
  if (!row) throw notFound("Submission not found.");
  await repo.removeSubmission(id);
  return { ok: true, examId: row.exam_id };
}

/** Re-score every stored submission after the key or marking scheme changed. */
export async function recalculateExam(id, { silent = false } = {}) {
  const exam = await getExam(id);
  const rows = await repo.listExamSubmissions(id);
  let updated = 0;
  for (const row of rows) {
    const submission = submissionFromRow(row, { admin: true });
    const sheet = buildSheetFromStored(submission.provider, submission.examInfo, submission.sections);
    const result = scoreResponseSheet(exam, sheet);
    await repo.updateSubmission(row.id, {
      candidateId: submission.candidateId,
      candidateName: submission.candidateName,
      rollNo: submission.rollNo,
      category: submission.category,
      gender: submission.gender,
      state: submission.state,
      reservation: submission.reservation,
      responseUrl: submission.responseUrl,
      provider: submission.provider,
      score: round(result.total.obtainedMarks, 4),
      maxMarks: round(result.total.maxMarks, 4),
      percentage: round(result.total.percentage, 2),
      totalQuestions: result.total.totalQuestion,
      rightCount: result.total.right,
      wrongCount: result.total.wrong,
      notAttempted: result.total.notAttempted,
      bonusCount: result.total.bonus,
      examInfoJson: JSON.stringify(submission.examInfo),
      sectionsJson: JSON.stringify(storedSections(result)),
      ip: row.ip || "",
      userAgent: row.user_agent || "",
      submittedAt: row.submitted_at,
    });
    updated += 1;
  }
  return { exam: await getExam(id), updated, silent };
}

export async function setMerit(id, body = {}) {
  const exam = await getExam(id);
  const published = bool(body.published);
  const note = text(body.note ?? exam.meritNote, 500);
  await repo.updateMerit(id, published, note, nowIso());
  return getExam(id);
}

/** Ranked merit rows for one exam (admin preview or published public list). */
async function meritRows(id, { includeUnpublished = false } = {}) {
  const row = await repo.findById(id);
  if (!row) throw notFound("Answer-key exam not found.");
  if (!includeUnpublished && (!row.merit_published || row.status !== "published")) {
    return { exam: examFromRow(row), published: false, rows: [] };
  }
  const ranked = withRanks(await repo.listExamSubmissions(id));
  return {
    exam: examFromRow(row),
    published: Boolean(row.merit_published),
    rows: ranked,
  };
}

export async function adminMerit(id, { category = "" } = {}) {
  const data = await meritRows(id, { includeUnpublished: true });
  const rows = category ? data.rows.filter((row) => row.category === category) : data.rows;
  return {
    published: data.published,
    note: data.exam.meritNote,
    exam: publicExamDto(data.exam),
    total: rows.length,
    rows: rows.map((row) => ({
      submissionId: row.id,
      rank: row.rank,
      categoryRank: row.categoryRank,
      candidateName: row.candidate_name,
      rollNo: row.roll_no,
      category: row.category,
      gender: row.gender,
      state: row.state,
      reservation: row.reservation,
      score: numberOr(row.score, 0),
      maxMarks: numberOr(row.max_marks, 0),
      percentage: numberOr(row.percentage, 0),
      right: Number(row.right_count) || 0,
      wrong: Number(row.wrong_count) || 0,
      notAttempted: Number(row.not_attempted) || 0,
      bonus: Number(row.bonus_count) || 0,
      submittedAt: row.submitted_at,
    })),
  };
}

export async function publicMerit(id, { category = "", limit = 200 } = {}) {
  const data = await meritRows(id);
  if (!data.published) {
    return {
      published: false,
      note: data.exam.meritNote,
      exam: publicExamDto(data.exam),
      total: 0,
      rows: [],
    };
  }
  const rows = category ? data.rows.filter((row) => row.category === category) : data.rows;
  return {
    published: true,
    note: data.exam.meritNote,
    exam: publicExamDto(data.exam),
    total: rows.length,
    rows: rows.slice(0, Math.max(1, Math.min(500, Number(limit) || 200))).map((row) => ({
      rank: row.rank,
      categoryRank: row.categoryRank,
      name: maskName(row.candidate_name),
      rollNo: maskRoll(row.roll_no),
      category: row.category,
      score: numberOr(row.score, 0),
      maxMarks: numberOr(row.max_marks, 0),
      percentage: numberOr(row.percentage, 0),
      right: Number(row.right_count) || 0,
      wrong: Number(row.wrong_count) || 0,
      bonus: Number(row.bonus_count) || 0,
    })),
  };
}

const csvEscape = (value) => {
  const string = value == null ? "" : String(value);
  return /[",\n]/.test(string) ? `"${string.replace(/"/g, '""')}"` : string;
};

export async function submissionsCsv(examId = "") {
  const exam = examId ? await getExam(examId) : null;
  const rows = examId
    ? await repo.listExamSubmissions(examId)
    : (await repo.listSubmissions({ page: 1, pageSize: 5000 })).submissions;
  return toCsv(rows, [
    { label: "Exam", value: (row) => row.exam_name || exam?.name || "" },
    { key: "candidate_name", label: "Candidate" },
    { key: "roll_no", label: "Roll number" },
    { key: "category", label: "Category" },
    { key: "gender", label: "Gender" },
    { key: "state", label: "State" },
    { key: "reservation", label: "Horizontal reservation" },
    { key: "score", label: "Score" },
    { key: "max_marks", label: "Max marks" },
    { key: "percentage", label: "Percentage" },
    { key: "right_count", label: "Right" },
    { key: "wrong_count", label: "Wrong" },
    { key: "not_attempted", label: "Not attempted" },
    { key: "bonus_count", label: "Bonus" },
    { key: "provider", label: "Provider" },
    { key: "submitted_at", label: "Submitted at" },
  ]);
}

export async function meritCsv(examId) {
  const data = await adminMerit(examId);
  return toCsv(data.rows, [
    { key: "rank", label: "Rank" },
    { key: "categoryRank", label: "Category rank" },
    { key: "candidateName", label: "Candidate" },
    { key: "rollNo", label: "Roll number" },
    { key: "category", label: "Category" },
    { key: "score", label: "Score" },
    { key: "maxMarks", label: "Max marks" },
    { key: "percentage", label: "Percentage" },
    { key: "right", label: "Right" },
    { key: "wrong", label: "Wrong" },
    { key: "bonus", label: "Bonus" },
    { key: "submittedAt", label: "Submitted at" },
  ]);
}

export { csvEscape };
