// Candidate dashboard: password login, subject-grouped exam catalogue and
// profile statistics. Starting an assessment reuses the normal exam session.
import { nowIso } from "../core/time.mjs";
import { unauthorized } from "../core/errors.mjs";
import * as assessmentsRepo from "../db/repositories/assessments.repo.mjs";
import * as attemptsRepo from "../db/repositories/attempts.repo.mjs";
import * as auditRepo from "../db/repositories/audit.repo.mjs";
import * as candidatesRepo from "../db/repositories/candidates.repo.mjs";
import * as structureRepo from "../db/repositories/structure.repo.mjs";
import * as authService from "./auth.service.mjs";
import * as examService from "./exam.service.mjs";
import * as smartMaterialsService from "./smart-materials.service.mjs";
import { resultTokenForAttempt } from "../domain/result-token.mjs";

const SUBJECT_COLORS = ["#2d70b6", "#0f9d8a", "#7c5cff", "#c2410c", "#0e7490", "#a21caf", "#4d7c0f"];

const publicCandidate = (candidate) => ({
  id: candidate.id,
  name: candidate.name || "",
  login: candidate.login || "",
  email: candidate.email || "",
  phone: candidate.phone || "",
  photo: candidate.photo || "",
  systemName: candidate.system_name || "",
  status: candidate.status || "active",
  createdAt: candidate.created_at || "",
  lastLoginAt: candidate.last_login_at || "",
});

const attemptSummary = (attempt) => ({
  id: attempt.id,
  attemptNo: attempt.attempt_no,
  status: attempt.status,
  score: Number(attempt.score) || 0,
  maxScore: Number(attempt.max_score) || 0,
  percentage: Number(attempt.percentage) || 0,
  answered: Number(attempt.answered) || 0,
  totalQuestions: Number(attempt.total_questions) || 0,
  startedAt: attempt.started_at || "",
  submittedAt: attempt.submitted_at || "",
  resultToken: attempt.status === "submitted" ? resultTokenForAttempt(attempt) : "",
});

const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;

/** Sign in with Login ID + password and open a dashboard session (no attempt). */
export async function login({ login, password, context = {} }) {
  const candidate = await authService.checkCandidateCredentials(login, password);
  await candidatesRepo.touchLogin(candidate.id, nowIso());
  const token = await authService.loginCandidate(candidate.id, 0);
  await auditRepo.insert({
    attemptId: null,
    candidateId: candidate.id,
    event: "login",
    detail: "candidate dashboard",
    ip: context.ip ?? "",
    at: nowIso(),
  });
  return { token, candidate: publicCandidate(candidate) };
}

/** Start or resume one assessment from the dashboard. */
export async function startAssessment({ session, assessmentId, context = {} }) {
  if (!session?.candidateId) throw unauthorized("Sign in to start an assessment.");
  return examService.startForCandidate({
    candidateId: session.candidateId,
    assessmentId,
    context,
  });
}

/** Everything the dashboard needs for one candidate. */
export async function overview({ session }) {
  if (!session?.candidateId) throw unauthorized("Sign in to view your dashboard.");
  const candidate = await candidatesRepo.findById(session.candidateId);
  if (!candidate) throw unauthorized("Your candidate account was not found.");
  if (candidate.status !== "active") {
    throw unauthorized("Your account is not active. Contact the administrator.");
  }

  const [catalog, attempts, groups, materials] = await Promise.all([
    assessmentsRepo.listActiveCatalog(),
    attemptsRepo.listSummariesForCandidate(candidate.id),
    structureRepo.listGroupNames(),
    smartMaterialsService.publicList(candidate.id),
  ]);

  const groupsByAssessment = new Map();
  for (const group of groups) {
    if (!groupsByAssessment.has(group.assessment_id)) {
      groupsByAssessment.set(group.assessment_id, []);
    }
    groupsByAssessment.get(group.assessment_id).push(group.name);
  }

  const attemptsByAssessment = new Map();
  for (const attempt of attempts) {
    if (!attemptsByAssessment.has(attempt.assessment_id)) {
      attemptsByAssessment.set(attempt.assessment_id, []);
    }
    attemptsByAssessment.get(attempt.assessment_id).push(attempt);
  }

  const subjectMap = new Map();
  const subjectFor = (assessment) => {
    const id = assessment.subject_id || "general";
    if (!subjectMap.has(id)) {
      subjectMap.set(id, {
        id,
        name: assessment.subject_name || "General",
        description: assessment.subject_description
          || (id === "general" ? "Assessments that are not grouped under a subject yet." : ""),
        color: assessment.subject_color || SUBJECT_COLORS[subjectMap.size % SUBJECT_COLORS.length],
        assessments: [],
      });
    }
    return subjectMap.get(id);
  };

  for (const assessment of catalog) {
    const rows = attemptsByAssessment.get(assessment.id) || [];
    const latest = rows[0] || null;
    const inProgress = rows.find((row) => row.status === "in_progress") || null;
    const submitted = rows.find((row) => row.status === "submitted") || null;
    const maxAttempts = Number(assessment.max_attempts) || 0;
    const canStart = !inProgress && (maxAttempts === 0 || rows.length < maxAttempts);
    const action = inProgress ? "resume" : canStart ? "start" : submitted ? "result" : "closed";

    subjectFor(assessment).assessments.push({
      id: assessment.id,
      name: assessment.name,
      description: assessment.description || "",
      groups: groupsByAssessment.get(assessment.id) || [],
      durationMin: Number(assessment.duration_min) || 0,
      totalMarks: Number(assessment.total_marks) || 0,
      questions: Number(assessment.questions) || 0,
      maxAttempts,
      attemptsCount: rows.length,
      status: inProgress ? "in_progress" : submitted ? "submitted" : "not_started",
      action,
      canStart,
      latestAttempt: latest ? attemptSummary(latest) : null,
      resultAttempt: submitted ? attemptSummary(submitted) : null,
    });
  }

  const subjects = [...subjectMap.values()];

  const assessmentById = new Map(catalog.map((row) => [row.id, row]));
  const results = attempts
    .filter((attempt) => attempt.status === "submitted")
    .map((attempt) => {
      const assessment = assessmentById.get(attempt.assessment_id);
      return {
        attemptId: attempt.id,
        assessmentId: attempt.assessment_id,
        assessmentName: attempt.assessment || assessment?.name || attempt.assessment_id,
        subjectName: assessment?.subject_name || "General",
        groupNames: groupsByAssessment.get(attempt.assessment_id) || [],
        attemptNo: attempt.attempt_no,
        score: Number(attempt.score) || 0,
        maxScore: Number(attempt.max_score) || 0,
        percentage: Number(attempt.percentage) || 0,
        submittedAt: attempt.submitted_at || "",
        resultToken: resultTokenForAttempt(attempt),
      };
    });

  const submittedRows = attempts.filter((attempt) => attempt.status === "submitted");
  const percentages = submittedRows.map((attempt) => Number(attempt.percentage) || 0);
  const examsTaken = new Set(submittedRows.map((attempt) => attempt.assessment_id)).size;
  const activeAttempt = attempts.find((attempt) => attempt.status === "in_progress") || null;
  const activeAssessment = activeAttempt ? assessmentById.get(activeAttempt.assessment_id) : null;

  return {
    candidate: publicCandidate(candidate),
    stats: {
      examsTaken,
      attempts: attempts.length,
      submitted: submittedRows.length,
      inProgress: attempts.filter((attempt) => attempt.status === "in_progress").length,
      availableResults: results.length,
      assessments: catalog.length,
      subjects: subjects.length,
      averageScore: percentages.length
        ? round1(percentages.reduce((sum, value) => sum + value, 0) / percentages.length)
        : 0,
      bestScore: percentages.length ? round1(Math.max(...percentages)) : 0,
    },
    continue: activeAttempt ? {
      assessmentId: activeAttempt.assessment_id,
      assessmentName: activeAssessment?.name || activeAttempt.assessment || activeAttempt.assessment_id,
      attemptId: activeAttempt.id,
      answered: Number(activeAttempt.answered) || 0,
      totalQuestions: Number(activeAttempt.total_questions) || 0,
      lastSeenAt: activeAttempt.last_seen_at || "",
    } : null,
    subjects,
    results,
    materials,
  };
}
