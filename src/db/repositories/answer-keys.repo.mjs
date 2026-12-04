// Answer Key Calculator persistence: exams, submissions and merit queries.
import { all, one, run } from "../connection.mjs";

export const listWithCounts = async () =>
  all(`SELECT e.*,
        (SELECT COUNT(*) FROM answer_key_submissions s WHERE s.exam_id = e.id) AS submissions
      FROM answer_key_exams e
      ORDER BY CASE e.status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,
               LOWER(e.name), e.created_at DESC`);

export const findById = async (id) => one("SELECT * FROM answer_key_exams WHERE id = ?", id);

export const findPublished = async () =>
  all(`SELECT e.*,
        (SELECT COUNT(*) FROM answer_key_submissions s WHERE s.exam_id = e.id) AS submissions
      FROM answer_key_exams e
      WHERE e.status = 'published'
      ORDER BY LOWER(e.name), e.created_at DESC`);

export const create = async (row) =>
  run(`INSERT INTO answer_key_exams
      (id, name, exam_code, provider, positive_marks, negative_marks, total_questions, max_marks,
       status, merit_published, merit_note, answer_key_url, sections_json, created_by, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  row.id, row.name, row.examCode, row.provider, row.positiveMarks, row.negativeMarks,
  row.totalQuestions, row.maxMarks, row.status, row.meritPublished ? 1 : 0, row.meritNote,
  row.answerKeyUrl, row.sectionsJson, row.createdBy, row.createdAt, row.updatedAt);

export const update = async (id, row) =>
  run(`UPDATE answer_key_exams SET
        name = ?, exam_code = ?, provider = ?, positive_marks = ?, negative_marks = ?,
        total_questions = ?, max_marks = ?, status = ?, merit_published = ?, merit_note = ?,
        answer_key_url = ?, sections_json = ?, updated_at = ?
      WHERE id = ?`,
  row.name, row.examCode, row.provider, row.positiveMarks, row.negativeMarks,
  row.totalQuestions, row.maxMarks, row.status, row.meritPublished ? 1 : 0, row.meritNote,
  row.answerKeyUrl, row.sectionsJson, row.updatedAt, id);

export const updateMerit = async (id, published, note, updatedAt) =>
  run("UPDATE answer_key_exams SET merit_published = ?, merit_note = ?, updated_at = ? WHERE id = ?",
    published ? 1 : 0, note, updatedAt, id);

export const remove = async (id) => run("DELETE FROM answer_key_exams WHERE id = ?", id);

/** All submissions for one exam, in merit order. */
export const listExamSubmissions = async (examId) =>
  all(`SELECT * FROM answer_key_submissions
      WHERE exam_id = ?
      ORDER BY percentage DESC, score DESC, right_count DESC, submitted_at ASC, id ASC`, examId);

export const listSubmissions = async ({ examId = "", term = "", page = 1, pageSize = 25 } = {}) => {
  const clauses = [];
  const params = [];
  if (examId) { clauses.push("s.exam_id = ?"); params.push(examId); }
  const search = String(term || "").trim();
  if (search) {
    clauses.push("(LOWER(s.candidate_name) LIKE ? OR LOWER(s.roll_no) LIKE ? OR LOWER(e.name) LIKE ?)");
    const like = `%${search.toLowerCase()}%`;
    params.push(like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const totalRow = await one(
    `SELECT COUNT(*) AS n FROM answer_key_submissions s
     LEFT JOIN answer_key_exams e ON e.id = s.exam_id ${where}`, ...params);
  const rows = await all(
    `SELECT s.*, e.name AS exam_name, e.exam_code
     FROM answer_key_submissions s
     LEFT JOIN answer_key_exams e ON e.id = s.exam_id
     ${where}
     ORDER BY s.submitted_at DESC, s.id DESC
     LIMIT ? OFFSET ?`, ...params, Math.max(1, Number(pageSize) || 25),
    Math.max(0, (Math.max(1, Number(page)) - 1) * Math.max(1, Number(pageSize) || 25)));
  return { submissions: rows, total: Number(totalRow?.n ?? 0) };
};

export const findSubmission = async (id) =>
  one(`SELECT s.*, e.name AS exam_name, e.exam_code, e.provider AS exam_provider
       FROM answer_key_submissions s
       LEFT JOIN answer_key_exams e ON e.id = s.exam_id
       WHERE s.id = ?`, id);

export const removeSubmission = async (id) => run("DELETE FROM answer_key_submissions WHERE id = ?", id);

export const findByRoll = async (examId, rollNo) => {
  const roll = String(rollNo || "").trim();
  if (!roll) return null;
  return one("SELECT * FROM answer_key_submissions WHERE exam_id = ? AND roll_no = ?", examId, roll);
};

export const findByUrl = async (examId, responseUrl) => {
  const url = String(responseUrl || "").trim();
  if (!url) return null;
  return one(
    "SELECT * FROM answer_key_submissions WHERE exam_id = ? AND response_url = ? ORDER BY id DESC LIMIT 1",
    examId, url);
};

export const createSubmission = async (row) =>
  run(`INSERT INTO answer_key_submissions
      (exam_id, candidate_id, candidate_name, roll_no, category, gender, state, reservation, response_url, provider,
       score, max_marks, percentage, total_questions, right_count, wrong_count, not_attempted, bonus_count,
       exam_info_json, sections_json, ip, user_agent, submitted_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  row.examId, row.candidateId || "", row.candidateName, row.rollNo, row.category, row.gender, row.state, row.reservation,
  row.responseUrl, row.provider, row.score, row.maxMarks, row.percentage, row.totalQuestions,
  row.rightCount, row.wrongCount, row.notAttempted, row.bonusCount, row.examInfoJson,
  row.sectionsJson, row.ip, row.userAgent, row.submittedAt);

export const updateSubmission = async (id, row) =>
  run(`UPDATE answer_key_submissions SET
        candidate_id = ?, candidate_name = ?, roll_no = ?, category = ?, gender = ?, state = ?, reservation = ?,
        response_url = ?, provider = ?, score = ?, max_marks = ?, percentage = ?,
        total_questions = ?, right_count = ?, wrong_count = ?, not_attempted = ?, bonus_count = ?,
        exam_info_json = ?, sections_json = ?, ip = ?, user_agent = ?, submitted_at = ?
      WHERE id = ?`,
  row.candidateId || "", row.candidateName, row.rollNo, row.category, row.gender, row.state, row.reservation,
  row.responseUrl, row.provider, row.score, row.maxMarks, row.percentage, row.totalQuestions,
  row.rightCount, row.wrongCount, row.notAttempted, row.bonusCount, row.examInfoJson,
  row.sectionsJson, row.ip, row.userAgent, row.submittedAt, id);
