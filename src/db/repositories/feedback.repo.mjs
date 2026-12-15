import { cleanAll, count as countDocs, find, insertOne, nextId } from "../mongo.mjs";

const nameMaps = async (attemptIds) => {
  const attempts = await find("attempts", { id: { $in: attemptIds } }, {
    projection: { _id: 0, id: 1, candidate_id: 1, assessment_id: 1 },
  });
  const [candidates, assessments] = await Promise.all([
    find("candidates", {}, { projection: { _id: 0, id: 1, name: 1, login: 1 } }),
    find("assessments", {}, { projection: { _id: 0, id: 1, name: 1 } }),
  ]);
  const candidateNames = new Map(candidates.map((row) => [row.id, row]));
  const assessmentNames = new Map(assessments.map((row) => [row.id, row.name]));
  return {
    attempts: new Map(attempts.map((row) => [row.id, row])),
    candidates: candidateNames,
    assessments: assessmentNames,
  };
};

export const insert = async (row) => {
  const id = await nextId("feedback");
  await insertOne("feedback", {
    id,
    attempt_id: row.attemptId ?? null,
    candidate_id: row.candidateId ?? null,
    payload: row.payload,
    rating: row.rating ?? null,
    submitted_at: row.submittedAt,
  });
  return { changes: 1, lastInsertRowid: id };
};

export const listForAttempt = async (attemptId) =>
  cleanAll(await find("feedback", { attempt_id: attemptId }, {
    projection: { _id: 0 },
    sort: { id: -1 },
  }));

export const listRecent = async (limit = 200) => {
  const rows = await find("feedback", {}, {
    projection: { _id: 0 },
    sort: { id: -1 },
    limit: Math.max(1, Number(limit) || 200),
  });
  const maps = await nameMaps([...new Set(rows.map((row) => row.attempt_id).filter((id) => id !== null && id !== undefined))]);
  return rows.map((row) => {
    const attempt = maps.attempts.get(row.attempt_id);
    return {
      id: row.id,
      attempt_id: row.attempt_id,
      rating: row.rating,
      submitted_at: row.submitted_at,
      payload: row.payload,
      candidate: maps.candidates.get(attempt?.candidate_id)?.name ?? null,
      login: maps.candidates.get(attempt?.candidate_id)?.login ?? null,
      assessment: maps.assessments.get(attempt?.assessment_id) ?? null,
    };
  });
};

export const summaryByAssessment = async () => {
  const rows = await find("feedback", {}, { projection: { _id: 0, attempt_id: 1, rating: 1 } });
  const maps = await nameMaps([...new Set(rows.map((row) => row.attempt_id).filter((id) => id !== null && id !== undefined))]);
  const summary = new Map();
  for (const row of rows) {
    const attempt = maps.attempts.get(row.attempt_id);
    if (!attempt) continue;
    const name = maps.assessments.get(attempt.assessment_id);
    if (!summary.has(attempt.assessment_id)) {
      summary.set(attempt.assessment_id, { assessment: name ?? null, n: 0, total: 0, rated: 0 });
    }
    const entry = summary.get(attempt.assessment_id);
    entry.n += 1;
    if (row.rating !== null && row.rating !== undefined) {
      entry.total += Number(row.rating) || 0;
      entry.rated += 1;
    }
  }
  return [...summary.values()].map((entry) => ({
    assessment: entry.assessment,
    n: entry.n,
    avg_rating: entry.rated ? Math.round((entry.total / entry.rated) * 100) / 100 : null,
  }));
};

export const listForExport = async () => {
  const rows = await find("feedback", {}, { projection: { _id: 0 }, sort: { id: 1 } });
  const maps = await nameMaps([...new Set(rows.map((row) => row.attempt_id).filter((id) => id !== null && id !== undefined))]);
  return rows.map((row) => {
    const attempt = maps.attempts.get(row.attempt_id);
    return {
      id: row.id,
      candidate: maps.candidates.get(attempt?.candidate_id)?.name ?? null,
      assessment: maps.assessments.get(attempt?.assessment_id) ?? null,
      rating: row.rating,
      submitted_at: row.submitted_at,
      payload: row.payload,
    };
  });
};

export const count = async () => countDocs("feedback");
