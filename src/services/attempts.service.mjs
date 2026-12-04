// Attempt lifecycle for candidate logins.
import * as attemptsRepo from "../db/repositories/attempts.repo.mjs";
import * as candidatesRepo from "../db/repositories/candidates.repo.mjs";
import * as auditRepo from "../db/repositories/audit.repo.mjs";
import * as structureRepo from "../db/repositories/structure.repo.mjs";
import { nowIso } from "../core/time.mjs";
import { forbidden, notFound } from "../core/errors.mjs";
import { snapshotMatchesAttempt } from "../domain/snapshot-guard.mjs";

/** Return the open attempt for the pair, creating a fresh one when allowed. */
export async function openAttempt({ candidate, assessment, context = {} }) {
  const existing = await attemptsRepo.findInProgress(candidate.id, assessment.id);
  if (existing) return { attempt: existing, resumed: true };

  // New attempts must fall inside the assessment window. An in-progress
  // attempt is still resumable above so a closing window does not strand a
  // candidate mid-paper.
  const now = Date.now();
  const startsAt = Date.parse(assessment.start_at);
  if (Number.isFinite(startsAt) && now < startsAt) {
    throw forbidden("This assessment is not open yet.");
  }
  const endsAt = Date.parse(assessment.end_at);
  if (Number.isFinite(endsAt) && now > endsAt) {
    throw forbidden("This assessment has closed.");
  }

  const used = await attemptsRepo.countFor(candidate.id, assessment.id);
  if (assessment.max_attempts > 0 && used >= assessment.max_attempts) {
    throw forbidden(`You have used all ${assessment.max_attempts} attempt(s) for this assessment.`);
  }

  const created = await attemptsRepo.create({
    assessmentId: assessment.id,
    candidateId: candidate.id,
    attemptNo: used + 1,
    status: "in_progress",
    startedAt: nowIso(),
    lastSeenAt: nowIso(),
    totalQuestions: await structureRepo.countQuestions(assessment.id),
    ip: context.ip ?? "",
    userAgent: String(context.userAgent ?? "").slice(0, 400),
  });

  const attempt = await attemptsRepo.findById(Number(created.lastInsertRowid));
  await auditRepo.insert({
    attemptId: attempt.id,
    candidateId: candidate.id,
    event: "attempt_started",
    detail: `attempt ${attempt.attempt_no}`,
    ip: context.ip ?? "",
    at: nowIso(),
  });
  return { attempt, resumed: false };
}

export async function markSeen(candidateId, attemptId) {
  await candidatesRepo.touchLogin(candidateId, nowIso());
  await attemptsRepo.touch(attemptId, nowIso());
}

/** Locate the attempt referenced by a query/session/candidate id, in that order. */
export async function resolveAttemptForState({ attemptId, candidateId, assessmentId, session }) {
  if (attemptId && candidateId && assessmentId) {
    const exact = await attemptsRepo.findByIdForCandidate(attemptId, candidateId, assessmentId);
    if (exact) return exact;
  }
  if (session?.attemptId) {
    const bySession = await attemptsRepo.findById(session.attemptId);
    if (bySession) return bySession;
  }
  if (candidateId && assessmentId) return attemptsRepo.findLatest(candidateId, assessmentId);
  return null;
}

/**
 * Resolve the attempt a snapshot belongs to (autosave path).
 *
 * The session's attempt is authoritative because it was minted at sign-in.
 * A snapshot from a stale tab must never fall through to an unrelated
 * attempt: if its assessment/candidate does not match the attempt, it is
 * rejected instead of being persisted.
 */
export async function resolveAttemptForSnapshot(snapshot, session) {
  const attemptId = Number(session?.attemptId || snapshot?.attemptId || 0);
  if (!attemptId) return null;

  const row = await attemptsRepo.findById(attemptId);
  if (!row) return null;
  if (!snapshotMatchesAttempt(snapshot, row)) return null;
  if (session?.candidateId && String(session.candidateId) !== String(row.candidate_id)) return null;

  return row;
}

export async function requireAttempt(id) {
  const attempt = await attemptsRepo.findById(Number(id));
  if (!attempt) throw notFound("Attempt not found.");
  return attempt;
}
