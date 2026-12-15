import { clean, cleanAll, count as countDocs, deleteOne, find, findOne, insertOne, nextId, updateOne } from "../mongo.mjs";
import { deleteAttempts } from "./mongo-cascade.mjs";
import { like, toNumericId } from "./mongo-utils.mjs";

const answeredCounts = async (attemptIds) => {
  const map = new Map();
  if (!attemptIds.length) return map;
  const rows = await find("responses", { attempt_id: { $in: attemptIds } }, {
    projection: { _id: 0, attempt_id: 1, selected: 1, answer: 1 },
  });
  for (const row of rows) {
    if (String(row.selected ?? "").trim() || String(row.answer ?? "").trim()) {
      map.set(row.attempt_id, (map.get(row.attempt_id) || 0) + 1);
    }
  }
  return map;
};

const nameMaps = async () => {
  const [candidates, assessments] = await Promise.all([
    find("candidates", {}, { projection: { _id: 0, id: 1, name: 1, login: 1 } }),
    find("assessments", {}, { projection: { _id: 0, id: 1, name: 1, duration_min: 1 } }),
  ]);
  return {
    candidates: new Map(candidates.map((row) => [row.id, row])),
    assessments: new Map(assessments.map((row) => [row.id, row])),
  };
};

export const findById = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("attempts", { id: numeric }));
};

export const findByIdForCandidate = async (id, candidateId, assessmentId) => {
  const numeric = toNumericId(id);
  if (!numeric) return null;
  return clean(await findOne("attempts", {
    id: numeric,
    candidate_id: candidateId,
    assessment_id: assessmentId,
  }));
};

export const findInProgress = async (candidateId, assessmentId) =>
  clean(await findOne("attempts", {
    candidate_id: candidateId,
    assessment_id: assessmentId,
    status: "in_progress",
  }, { sort: { id: -1 } }));

export const findLatest = async (candidateId, assessmentId) =>
  clean(await findOne("attempts", {
    candidate_id: candidateId,
    assessment_id: assessmentId,
  }, { sort: { id: -1 } }));

export const findLatestForCandidate = async (candidateId) => {
  const active = await findOne("attempts", { candidate_id: candidateId, status: "in_progress" }, {
    sort: { id: -1 },
  });
  if (active) return clean(active);
  return clean(await findOne("attempts", { candidate_id: candidateId }, { sort: { id: -1 } }));
};

export const listByCandidate = async (candidateId) => {
  const rows = await find("attempts", { candidate_id: candidateId }, {
    projection: {
      _id: 0,
      id: 1,
      candidate_id: 1,
      assessment_id: 1,
      attempt_no: 1,
      status: 1,
      submitted_at: 1,
    },
    sort: { id: -1 },
  });
  const assessments = await find("assessments", {}, { projection: { _id: 0, id: 1, name: 1 } });
  const names = new Map(assessments.map((row) => [row.id, row.name]));
  return rows.map((row) => ({ ...row, assessment_name: names.get(row.assessment_id) ?? null }));
};

export const countFor = async (candidateId, assessmentId) =>
  countDocs("attempts", { candidate_id: candidateId, assessment_id: assessmentId });

export const create = async (row) => {
  const id = await nextId("attempts");
  await insertOne("attempts", {
    id,
    assessment_id: row.assessmentId,
    candidate_id: row.candidateId,
    attempt_no: row.attemptNo,
    status: row.status,
    started_at: row.startedAt,
    last_seen_at: row.lastSeenAt ?? null,
    submitted_at: null,
    current_group: 0,
    current_section: 0,
    current_question: 0,
    answered: 0,
    total_questions: row.totalQuestions,
    score: 0,
    max_score: 0,
    percentage: 0,
    client_score: null,
    fullscreen_seconds: 0,
    fullscreen_toggle_count: 0,
    state_json: null,
    ip: row.ip ?? "",
    user_agent: row.userAgent ?? "",
  });
  return { changes: 1, lastInsertRowid: id };
};

export const touch = async (id, at) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("attempts", { id: numeric }, { $set: { last_seen_at: at } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

/**
 * Restart the wall-clock guard for a saved paper that is being reopened.
 * The console keeps its own countdown and resumes from the remaining time in
 * the snapshot, so the server's deadline must move with it instead of locking
 * the candidate out of a paper they can still see.
 */
export const restartClock = async (id, at) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("attempts", { id: numeric }, {
    $set: { started_at: at, last_seen_at: at },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const saveState = async (id, state) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const set = {
    state_json: state.stateJson,
    last_seen_at: state.at,
    current_group: state.currentGroup,
    current_section: state.currentSection,
    current_question: state.currentQuestion,
    answered: state.answered,
  };
  if (state.clientScore !== undefined && state.clientScore !== null) set.client_score = state.clientScore;
  if (state.fullscreenSeconds !== undefined && state.fullscreenSeconds !== null) set.fullscreen_seconds = state.fullscreenSeconds;
  if (state.fullscreenToggleCount !== undefined && state.fullscreenToggleCount !== null) {
    set.fullscreen_toggle_count = state.fullscreenToggleCount;
  }
  const result = await updateOne("attempts", { id: numeric }, { $set: set });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

/** Progress counters without the (large) state_json blob — used when closing. */
export const saveProgress = async (id, state) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const set = {
    last_seen_at: state.at,
    current_group: state.currentGroup,
    current_section: state.currentSection,
    current_question: state.currentQuestion,
    answered: state.answered,
  };
  if (state.clientScore !== undefined && state.clientScore !== null) set.client_score = state.clientScore;
  if (state.fullscreenSeconds !== undefined && state.fullscreenSeconds !== null) set.fullscreen_seconds = state.fullscreenSeconds;
  if (state.fullscreenToggleCount !== undefined && state.fullscreenToggleCount !== null) {
    set.fullscreen_toggle_count = state.fullscreenToggleCount;
  }
  const result = await updateOne("attempts", { id: numeric }, { $set: set });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const markSubmitted = async (id, score) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const set = {
    status: "submitted",
    submitted_at: score.at,
    last_seen_at: score.at,
    score: score.score,
    max_score: score.maxScore,
    percentage: score.percentage,
  };
  if (score.clientScore !== undefined && score.clientScore !== null) set.client_score = score.clientScore;
  const result = await updateOne("attempts", { id: numeric }, { $set: set });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const setStatus = async (id, status, extra = {}) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const result = await updateOne("attempts", { id: numeric }, {
    $set: { status, submitted_at: extra.submittedAt ?? null },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  const numeric = toNumericId(id);
  if (!numeric) return { changes: 0 };
  const deleted = await deleteAttempts({ id: numeric });
  return { changes: deleted, lastInsertRowid: null };
};

export const search = async ({ status, assessmentId, term, limit, offset }) => {
  const filter = {};
  if (status) filter.status = status;
  if (assessmentId) filter.assessment_id = assessmentId;
  const search = String(term || "").trim();
  if (search) {
    const candidates = await find("candidates", {
      $or: [{ name: like(search) }, { login: like(search) }],
    }, { projection: { _id: 0, id: 1 } });
    if (!candidates.length) return { total: 0, rows: [] };
    filter.candidate_id = { $in: candidates.map((row) => row.id) };
  }

  const total = await countDocs("attempts", filter);
  const rows = await find("attempts", filter, {
    projection: { _id: 0 },
    sort: { id: -1 },
    skip: Math.max(0, Number(offset) || 0),
    limit: Math.max(1, Number(limit) || 25),
  });
  const maps = await nameMaps();
  return {
    total,
    rows: rows.map((row) => ({
      ...row,
      candidate: maps.candidates.get(row.candidate_id)?.name ?? null,
      login: maps.candidates.get(row.candidate_id)?.login ?? null,
      assessment: maps.assessments.get(row.assessment_id)?.name ?? null,
    })),
  };
};

export const listForCandidate = async (candidateId) => {
  const rows = await find("attempts", { candidate_id: candidateId }, {
    projection: { _id: 0 },
    sort: { id: -1 },
  });
  const assessments = await find("assessments", {}, { projection: { _id: 0, id: 1, name: 1 } });
  const names = new Map(assessments.map((row) => [row.id, row.name]));
  return rows.map((row) => ({ ...row, assessment: names.get(row.assessment_id) ?? null }));
};

/** Lightweight attempt rows for the candidate dashboard (no state_json). */
export const listSummariesForCandidate = async (candidateId) => {
  const rows = await find("attempts", { candidate_id: candidateId }, {
    projection: {
      _id: 0,
      id: 1,
      candidate_id: 1,
      assessment_id: 1,
      attempt_no: 1,
      status: 1,
      score: 1,
      max_score: 1,
      percentage: 1,
      answered: 1,
      total_questions: 1,
      started_at: 1,
      submitted_at: 1,
      last_seen_at: 1,
    },
    sort: { id: -1 },
  });
  const assessments = await find("assessments", {}, { projection: { _id: 0, id: 1, name: 1 } });
  const names = new Map(assessments.map((row) => [row.id, row.name]));
  return rows.map((row) => ({ ...row, assessment: names.get(row.assessment_id) ?? null }));
};

export const listLive = async () => {
  const rows = await find("attempts", { status: "in_progress" }, {
    projection: {
      _id: 0,
      id: 1,
      attempt_no: 1,
      status: 1,
      started_at: 1,
      last_seen_at: 1,
      answered: 1,
      total_questions: 1,
      current_group: 1,
      current_section: 1,
      current_question: 1,
      candidate_id: 1,
      assessment_id: 1,
      state_json: 1,
    },
    sort: { last_seen_at: -1 },
  });
  const maps = await nameMaps();
  return rows.map((row) => ({
    id: row.id,
    attempt_no: row.attempt_no,
    status: row.status,
    started_at: row.started_at,
    last_seen_at: row.last_seen_at,
    answered: row.answered,
    total_questions: row.total_questions,
    current_group: row.current_group,
    current_section: row.current_section,
    current_question: row.current_question,
    candidate: maps.candidates.get(row.candidate_id)?.name ?? null,
    login: maps.candidates.get(row.candidate_id)?.login ?? null,
    assessment: maps.assessments.get(row.assessment_id)?.name ?? null,
    has_state: row.state_json === null || row.state_json === undefined ? 0 : 1,
  }));
};

export const listResults = async ({ assessmentId = "", status = "submitted" } = {}) => {
  const filter = {};
  if (assessmentId) filter.assessment_id = assessmentId;
  if (status === "submitted" || status === "in_progress") filter.status = status;

  const rows = await find("attempts", filter, { projection: { _id: 0 } });
  const maps = await nameMaps();
  const answered = await answeredCounts(rows.map((row) => row.id));

  const list = rows.map((row) => ({
    id: row.id,
    candidate_id: row.candidate_id,
    assessment_id: row.assessment_id,
    attempt_no: row.attempt_no,
    status: row.status,
    score: row.score,
    max_score: row.max_score,
    percentage: row.percentage,
    client_score: row.client_score,
    answered: answered.get(row.id) || 0,
    total_questions: row.total_questions,
    last_seen_at: row.last_seen_at,
    fullscreen_seconds: row.fullscreen_seconds,
    fullscreen_toggle_count: row.fullscreen_toggle_count,
    started_at: row.started_at,
    submitted_at: row.submitted_at,
    candidate: maps.candidates.get(row.candidate_id)?.name ?? null,
    login: maps.candidates.get(row.candidate_id)?.login ?? null,
    assessment: maps.assessments.get(row.assessment_id)?.name ?? null,
  }));

  if (status === "in_progress") {
    list.sort((a, b) => String(b.last_seen_at ?? "").localeCompare(String(a.last_seen_at ?? "")) || b.id - a.id);
  } else if (status === "submitted") {
    list.sort((a, b) => (Number(b.percentage) - Number(a.percentage))
      || String(b.submitted_at ?? "").localeCompare(String(a.submitted_at ?? "")));
  } else {
    list.sort((a, b) => b.id - a.id);
  }
  return list;
};

export const listForExport = async ({ assessmentId = "", status = "" } = {}) => {
  const filter = {};
  if (assessmentId) filter.assessment_id = assessmentId;
  if (status === "submitted" || status === "in_progress") filter.status = status;

  const rows = await find("attempts", filter, { projection: { _id: 0 }, sort: { id: 1 } });
  const maps = await nameMaps();
  const answered = await answeredCounts(rows.map((row) => row.id));
  return rows.map((row) => ({
    id: row.id,
    candidate: maps.candidates.get(row.candidate_id)?.name ?? null,
    login: maps.candidates.get(row.candidate_id)?.login ?? null,
    assessment: maps.assessments.get(row.assessment_id)?.name ?? null,
    assessment_id: row.assessment_id,
    attempt_no: row.attempt_no,
    status: row.status,
    answered: answered.get(row.id) || 0,
    total_questions: row.total_questions,
    duration_min: maps.assessments.get(row.assessment_id)?.duration_min ?? null,
    score: row.score,
    max_score: row.max_score,
    percentage: row.percentage,
    fullscreen_seconds: row.fullscreen_seconds,
    fullscreen_toggle_count: row.fullscreen_toggle_count,
    started_at: row.started_at,
    submitted_at: row.submitted_at,
  }));
};

export const overviewCounts = async () => {
  const [total, inProgress, submitted, scoreRows] = await Promise.all([
    countDocs("attempts"),
    countDocs("attempts", { status: "in_progress" }),
    countDocs("attempts", { status: "submitted" }),
    find("attempts", { status: "submitted" }, { projection: { _id: 0, percentage: 1 } }),
  ]);
  const average = scoreRows.length
    ? Math.round((scoreRows.reduce((sum, row) => sum + (Number(row.percentage) || 0), 0) / scoreRows.length) * 100) / 100
    : 0;
  return { attempts: total, inProgress, submitted, avgScore: average };
};

export const recentWithNames = async (limit) => {
  const rows = await find("attempts", {}, {
    projection: {
      _id: 0,
      id: 1,
      status: 1,
      score: 1,
      max_score: 1,
      percentage: 1,
      fullscreen_seconds: 1,
      fullscreen_toggle_count: 1,
      started_at: 1,
      submitted_at: 1,
      candidate_id: 1,
      assessment_id: 1,
    },
    sort: { id: -1 },
    limit: Math.max(1, Number(limit) || 10),
  });
  const maps = await nameMaps();
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    score: row.score,
    max_score: row.max_score,
    percentage: row.percentage,
    fullscreen_seconds: row.fullscreen_seconds,
    fullscreen_toggle_count: row.fullscreen_toggle_count,
    started_at: row.started_at,
    submitted_at: row.submitted_at,
    candidate: maps.candidates.get(row.candidate_id)?.name ?? null,
    login: maps.candidates.get(row.candidate_id)?.login ?? null,
    assessment: maps.assessments.get(row.assessment_id)?.name ?? null,
  }));
};

export const liveWithNames = async (limit) => {
  const rows = await find("attempts", { status: "in_progress" }, {
    projection: {
      _id: 0,
      id: 1,
      last_seen_at: 1,
      answered: 1,
      total_questions: 1,
      current_group: 1,
      candidate_id: 1,
      assessment_id: 1,
    },
    sort: { last_seen_at: -1 },
    limit: Math.max(1, Number(limit) || 10),
  });
  const maps = await nameMaps();
  return rows.map((row) => ({
    id: row.id,
    last_seen_at: row.last_seen_at,
    answered: row.answered,
    total_questions: row.total_questions,
    current_group: row.current_group,
    candidate: maps.candidates.get(row.candidate_id)?.name ?? null,
    login: maps.candidates.get(row.candidate_id)?.login ?? null,
    assessment: maps.assessments.get(row.assessment_id)?.name ?? null,
  }));
};
