// Console sanity check: row counts plus the newest attempts and audit events.
// Usage: npm run check
import { all, one, useMongo } from "../src/db/connection.mjs";
import { close, count as mongoCount, find } from "../src/db/mongo.mjs";

const count = async (table) => {
  if (useMongo) return mongoCount(table);
  return Number((await one(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0);
};

const [assessments, questions, candidates, attempts, responses, feedback, audit] = await Promise.all([
  count("assessments"),
  count("questions"),
  count("candidates"),
  count("attempts"),
  count("responses"),
  count("feedback"),
  count("audit_log"),
]);

console.log({ assessments, questions, candidates, attempts, responses, feedback, audit });

if (useMongo) {
  const attemptRows = await find("attempts", {}, {
    projection: {
      _id: 0,
      id: 1,
      candidate_id: 1,
      assessment_id: 1,
      status: 1,
      answered: 1,
      total_questions: 1,
      score: 1,
      max_score: 1,
      percentage: 1,
    },
    sort: { id: -1 },
    limit: 5,
  });
  console.table(attemptRows);

  const auditRows = await find("audit_log", {}, {
    projection: { _id: 0, id: 1, attempt_id: 1, event: 1, detail: 1 },
    sort: { id: -1 },
    limit: 8,
  });
  console.table(auditRows.map((row) => ({ ...row, detail: String(row.detail ?? "").slice(0, 60) })));
  await close();
} else {
  console.table(
    await all(`SELECT id, candidate_id, assessment_id, status, answered,
      total_questions, score, max_score, percentage
      FROM attempts ORDER BY id DESC LIMIT 5`),
  );

  console.table(
    await all("SELECT id, attempt_id, event, substr(detail, 1, 60) AS detail FROM audit_log ORDER BY id DESC LIMIT 8"),
  );
}
