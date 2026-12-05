import { all, one, run } from "../connection.mjs";

export const findById = async (id) => one("SELECT * FROM assessments WHERE id = ?", id);

export const findFirstForOrg = async (orgId) =>
  one("SELECT * FROM assessments WHERE org_id = ? ORDER BY created_at LIMIT 1", orgId);

export const listWithCounts = async () =>
  all(`SELECT s.*,
        (SELECT COUNT(*) FROM questions q WHERE q.assessment_id = s.id) AS questions,
        (SELECT COUNT(*) FROM attempts a WHERE a.assessment_id = s.id) AS attempts,
        (SELECT COUNT(*) FROM groups g WHERE g.assessment_id = s.id) AS groups
      FROM assessments s ORDER BY s.created_at DESC`);

export const listBrief = async () =>
  all("SELECT id, org_id, name, base_path, total_marks, duration_min, status FROM assessments ORDER BY created_at");

/** Active assessments shown in the candidate sign-in assessment picker. */
export const listActiveBrief = async () =>
  all(`SELECT a.id, a.org_id, a.name,
        (SELECT g.name FROM groups g WHERE g.assessment_id = a.id ORDER BY g.seq LIMIT 1) AS group_name
       FROM assessments a WHERE a.status = 'active' ORDER BY a.created_at, a.id`);

/** Active assessments with their subject and question count, for the candidate dashboard. */
export const listActiveCatalog = async () =>
  all(`SELECT a.id, a.org_id, a.name, a.description, a.duration_min, a.total_marks, a.max_attempts,
        a.subject_id, s.name AS subject_name, s.description AS subject_description,
        s.color AS subject_color, s.sort_order AS subject_sort,
        (SELECT COUNT(*) FROM questions q WHERE q.assessment_id = a.id) AS questions
      FROM assessments a
      LEFT JOIN subjects s ON s.id = a.subject_id
      WHERE a.status = 'active'
      ORDER BY COALESCE(s.sort_order, 2147483647), LOWER(COALESCE(s.name, '')), a.created_at, a.id`);

export const create = async (row) => {
  try {
    return await run(`INSERT INTO assessments
        (id, org_id, subject_id, name, description, type, base_path, duration_min, total_marks, status,
         show_feedback, use_default_feedback, store_response, enable_fullscreen, require_fullscreen, track_fullscreen, max_attempts, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    row.id, row.orgId, row.subjectId || "", row.name, row.description, row.type, row.basePath, row.durationMin, row.totalMarks,
    row.status, row.showFeedback, row.useDefaultFeedback, row.storeResponse,
    row.enableFullscreen ? 1 : 0, row.requireFullscreen ? 1 : 0, row.trackFullscreen ? 1 : 0, row.maxAttempts, row.createdAt);
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("enable_fullscreen") || msg.includes("track_fullscreen") || msg.includes("column")) {
      try {
        await run("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS enable_fullscreen INTEGER NOT NULL DEFAULT 0");
        await run("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS track_fullscreen INTEGER NOT NULL DEFAULT 1");
        await run("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS require_fullscreen INTEGER NOT NULL DEFAULT 0");
      } catch {
        try { await run("ALTER TABLE assessments ADD COLUMN enable_fullscreen INTEGER NOT NULL DEFAULT 0"); } catch (_) {}
        try { await run("ALTER TABLE assessments ADD COLUMN track_fullscreen INTEGER NOT NULL DEFAULT 1"); } catch (_) {}
        try { await run("ALTER TABLE assessments ADD COLUMN require_fullscreen INTEGER NOT NULL DEFAULT 0"); } catch (_) {}
      }
      return await run(`INSERT INTO assessments
          (id, org_id, subject_id, name, description, type, base_path, duration_min, total_marks, status,
           show_feedback, use_default_feedback, store_response, enable_fullscreen, require_fullscreen, track_fullscreen, max_attempts, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      row.id, row.orgId, row.subjectId || "", row.name, row.description, row.type, row.basePath, row.durationMin, row.totalMarks,
      row.status, row.showFeedback, row.useDefaultFeedback, row.storeResponse,
      row.enableFullscreen ? 1 : 0, row.requireFullscreen ? 1 : 0, row.trackFullscreen ? 1 : 0, row.maxAttempts, row.createdAt);
    }
    throw err;
  }
};

export const update = async (id, fields) => {
  try {
    return await run(`UPDATE assessments SET subject_id=?, name=?, description=?, duration_min=?, status=?, show_feedback=?,
          use_default_feedback=?, store_response=?, enable_fullscreen=?, require_fullscreen=?, track_fullscreen=?, max_attempts=?, start_at=?, end_at=? WHERE id=?`,
    fields.subjectId || "", fields.name, fields.description, fields.durationMin, fields.status, fields.showFeedback,
    fields.useDefaultFeedback, fields.storeResponse, fields.enableFullscreen ? 1 : 0, fields.requireFullscreen ? 1 : 0, fields.trackFullscreen ? 1 : 0, fields.maxAttempts,
    fields.startAt, fields.endAt, id);
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("enable_fullscreen") || msg.includes("track_fullscreen") || msg.includes("column")) {
      try {
        await run("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS enable_fullscreen INTEGER NOT NULL DEFAULT 0");
        await run("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS track_fullscreen INTEGER NOT NULL DEFAULT 1");
        await run("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS require_fullscreen INTEGER NOT NULL DEFAULT 0");
      } catch {
        try { await run("ALTER TABLE assessments ADD COLUMN enable_fullscreen INTEGER NOT NULL DEFAULT 0"); } catch (_) {}
        try { await run("ALTER TABLE assessments ADD COLUMN track_fullscreen INTEGER NOT NULL DEFAULT 1"); } catch (_) {}
        try { await run("ALTER TABLE assessments ADD COLUMN require_fullscreen INTEGER NOT NULL DEFAULT 0"); } catch (_) {}
      }
      return await run(`UPDATE assessments SET subject_id=?, name=?, description=?, duration_min=?, status=?, show_feedback=?,
            use_default_feedback=?, store_response=?, enable_fullscreen=?, require_fullscreen=?, track_fullscreen=?, max_attempts=?, start_at=?, end_at=? WHERE id=?`,
      fields.subjectId || "", fields.name, fields.description, fields.durationMin, fields.status, fields.showFeedback,
      fields.useDefaultFeedback, fields.storeResponse, fields.enableFullscreen ? 1 : 0, fields.requireFullscreen ? 1 : 0, fields.trackFullscreen ? 1 : 0, fields.maxAttempts,
      fields.startAt, fields.endAt, id);
    }
    throw err;
  }
};

export const updateMeta = async (id, fields) =>
  run(`UPDATE assessments SET name=?, description=?, duration_min=?, total_marks=?,
        max_attempts=COALESCE(?, max_attempts), show_feedback=COALESCE(?, show_feedback),
        use_default_feedback=COALESCE(?, use_default_feedback), store_response=COALESCE(?, store_response),
        enable_fullscreen=COALESCE(?, enable_fullscreen), require_fullscreen=COALESCE(?, require_fullscreen),
        track_fullscreen=COALESCE(?, track_fullscreen)
        WHERE id=?`,
  fields.name, fields.description, fields.durationMin, fields.totalMarks,
  fields.maxAttempts ?? null, fields.showFeedback ?? null,
  fields.useDefaultFeedback ?? null, fields.storeResponse ?? null,
  fields.enableFullscreen ?? null, fields.requireFullscreen ?? null, fields.trackFullscreen ?? null, id);

export const updateStatus = async (id, status) =>
  run("UPDATE assessments SET status = ? WHERE id = ?", status, id);

export const updateDuration = async (id, durationMin) =>
  run("UPDATE assessments SET duration_min = ? WHERE id = ?", durationMin, id);

export const updateOpenToAll = async (id, openToAll) =>
  run("UPDATE assessments SET open_to_all = ? WHERE id = ?", openToAll ? 1 : 0, id);

export const updateBasePath = async (id, basePath) =>
  run("UPDATE assessments SET base_path = ? WHERE id = ?", basePath, id);

export const updateSubject = async (id, subjectId) =>
  run("UPDATE assessments SET subject_id = ? WHERE id = ?", subjectId || "", id);

export const clearSubject = async (subjectId) =>
  run("UPDATE assessments SET subject_id = '' WHERE subject_id = ?", subjectId);

export const updatePaperXml = async (id, quizXml, confXml) =>
  run("UPDATE assessments SET quiz_xml = ?, conf_xml = ? WHERE id = ?", quizXml ?? null, confXml ?? null, id);

export const syncTotalMarks = async (id) =>
  run("UPDATE assessments SET total_marks = (SELECT COALESCE(SUM(marks),0) FROM questions WHERE assessment_id = ?) WHERE id = ?", id, id);

export const remove = async (id) => run("DELETE FROM assessments WHERE id = ?", id);

export const count = async () => {
  const row = await one("SELECT COUNT(*) AS n FROM assessments");
  return Number(row?.n ?? 0);
};
