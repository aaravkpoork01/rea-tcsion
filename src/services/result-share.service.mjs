// Read-only result access. Generated links carry a signed token that names the
// exact attempt; a signed-in candidate can also open their own result. A Login
// ID alone is never enough to read another candidate's answers.
import { forbidden, notFound, unauthorized } from "../core/errors.mjs";
import { nowIso } from "../core/time.mjs";
import * as attemptsRepo from "../db/repositories/attempts.repo.mjs";
import * as candidatesRepo from "../db/repositories/candidates.repo.mjs";
import * as assessmentsRepo from "../db/repositories/assessments.repo.mjs";
import * as structureRepo from "../db/repositories/structure.repo.mjs";
import * as responsesRepo from "../db/repositories/responses.repo.mjs";
import * as questionsRepo from "../db/repositories/questions.repo.mjs";
import * as translationsRepo from "../db/repositories/translations.repo.mjs";
import { splitSelected } from "../domain/answers.mjs";
import { isObjectiveType, scoreAttempt, scoringMode } from "../domain/scoring.mjs";
import { resultTokenForAttempt, verifyResultToken } from "../domain/result-token.mjs";

const clean = (value) => String(value ?? "").trim();

/** Only closed, successfully submitted attempts are published. */
const isViewable = (attempt) => Boolean(attempt) && attempt.status === "submitted";

const viewable = (attempt) => {
  if (!attempt) throw notFound("No result found.");
  if (!isViewable(attempt)) throw forbidden("This result is not available yet.");
  return attempt;
};

/** Render stored HTML/XML answer bodies as compact plain text for the result page. */
const plainText = (value) => clean(value)
  .replace(/<br\s*\/?>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/\s+/g, " ")
  .trim();

/** Resolve a signed result token to its exact, still-viewable attempt. */
async function attemptForToken(token) {
  const payload = verifyResultToken(token);
  if (!payload) {
    throw unauthorized("This result link is invalid or has expired. Ask your administrator for a new link.");
  }
  const attempt = await attemptsRepo.findById(payload.attemptId);
  if (!attempt
    || String(attempt.candidate_id) !== payload.candidateId
    || String(attempt.assessment_id) !== payload.assessmentId) {
    throw notFound("No result found.");
  }
  return viewable(attempt);
}

/**
 * Open a read-only result.
 *
 * `token` is the normal path: generated links and result-sheet rows carry one.
 * A signed-in candidate may also request their own attempt or assessment; the
 * candidate cookie fixes the owner, so an attempt id cannot be borrowed.
 */
export async function openResult(body = {}, { session } = {}) {
  const langId = Number.parseInt(body.lang, 10);
  const token = clean(body.token);
  if (token) return buildResult(await attemptForToken(token), langId);

  const candidateId = clean(session?.candidateId);
  if (!candidateId) {
    throw unauthorized("Open the result link provided by your administrator, or sign in to your dashboard.");
  }
  const candidate = await candidatesRepo.findById(candidateId);
  if (!candidate) throw unauthorized("Your candidate account was not found.");

  const assessmentId = clean(body.assessmentId);
  const attemptId = Number.parseInt(body.attemptId, 10);
  if (Number.isFinite(attemptId) && attemptId > 0) {
    const attempt = await attemptsRepo.findById(attemptId);
    const owned = attempt && String(attempt.candidate_id) === String(candidate.id);
    const sameAssessment = !assessmentId || attempt.assessment_id === assessmentId;
    if (!owned || !sameAssessment) throw notFound("No attempt found for this assessment.");
    return buildResult(viewable(attempt), langId);
  }

  if (assessmentId) {
    const attempt = await attemptsRepo.findLatest(candidate.id, assessmentId);
    if (!attempt) throw notFound("No attempt found for this assessment.");
    return buildResult(viewable(attempt), langId);
  }

  const attempts = await attemptsRepo.listByCandidate(candidate.id);
  const submitted = attempts.filter(isViewable);
  if (!submitted.length) throw notFound("No submitted results found for this candidate.");

  const assessmentIds = [...new Set(submitted.map((attempt) => attempt.assessment_id))];
  if (assessmentIds.length > 1) {
    const groupRows = await structureRepo.listGroupNames();
    const groupNames = new Map();
    for (const row of groupRows) {
      if (!groupNames.has(row.assessment_id)) groupNames.set(row.assessment_id, row.name);
    }
    return {
      requiresSelection: true,
      candidate: {
        name: candidate.name || candidate.login || "Candidate",
        login: candidate.login || "",
        photo: candidate.photo || "",
      },
      attempts: submitted.map((attempt) => ({
        assessmentName: attempt.assessment_name || attempt.assessment_id,
        groupName: groupNames.get(attempt.assessment_id) || "",
        attemptNo: attempt.attempt_no,
        status: attempt.status,
        submittedAt: attempt.submitted_at || null,
        resultToken: resultTokenForAttempt(attempt),
      })),
    };
  }

  return buildResult(submitted[0], langId);
}

/** Build the complete, candidate-safe result view for one attempt. */
async function buildResult(attempt, langId = 0) {
  const [candidate, assessment, groups, responses, stats, languageRows] = await Promise.all([
    candidatesRepo.findById(attempt.candidate_id),
    assessmentsRepo.findById(attempt.assessment_id),
    structureRepo.listGroups(attempt.assessment_id),
    responsesRepo.listWithQuestion(attempt.id),
    scoreAttempt(attempt.id),
    translationsRepo.listAssessmentLanguages(attempt.assessment_id),
  ]);

  const languages = languageRows
    .map((row) => ({
      id: Number(row.lang_id),
      name: String(row.name || "").trim(),
      primary: Number(row.is_primary) === 1,
    }))
    .filter((language) => Number.isFinite(language.id) && language.id > 0 && language.name);
  if (!languages.length) languages.push({ id: 1, name: "English", primary: true });
  const primaryLanguage = languages.find((language) => language.primary) || languages[0];
  const language = languages.find((item) => item.id === Number(langId)) || primaryLanguage;

  // One query for every option on the paper. Fetching per response made a
  // 210-question paper wait for 210 database round-trips and pushed the result
  // page past the serverless deadline.
  const optionRows = await questionsRepo.listOptionsForQuestions(
    responses.map((response) => response.question_id));
  const optionsByQuestion = new Map();
  for (const option of optionRows) {
    const key = Number(option.question_id);
    if (!optionsByQuestion.has(key)) optionsByQuestion.set(key, []);
    optionsByQuestion.get(key).push(option);
  }

  // Question and option text in the selected language. The primary language
  // also lives on questions/options, so a missing translation falls back to it.
  const [questionTranslations, optionTranslations] = await Promise.all([
    translationsRepo.listQuestionLanguages(responses.map((response) => response.question_id), language.id),
    translationsRepo.listOptionLanguages(optionRows.map((option) => option.id), language.id),
  ]);
  const optionText = (option) => plainText(optionTranslations.get(Number(option.id)) || option.body);

  const total = responses.length;
  const notAttempted = Math.max(0, total - stats.answered);

  // Section totals follow the same rules as scoreAttempt so the per-section
  // marks add up to the overall score (bonus/any modes, negative marking).
  const sectionOrder = [];
  const sectionsByName = new Map();
  const sectionFor = (name) => {
    const key = clean(name) || "Questions";
    if (!sectionsByName.has(key)) {
      const entry = {
        name: key,
        total: 0,
        maxScore: 0,
        score: 0,
        right: 0,
        wrong: 0,
        pending: 0,
        notAttempted: 0,
      };
      sectionsByName.set(key, entry);
      sectionOrder.push(entry);
    }
    return sectionsByName.get(key);
  };

  const questions = responses.map((response, index) => {
    const options = optionsByQuestion.get(Number(response.question_id)) || [];
    const selected = splitSelected(response.selected);
    const correctIds = options
      .filter((option) => Boolean(option.correct))
      .map((option) => String(option.ext_id));
    const attempted = selected.length > 0 || String(response.answer || "").trim().length > 0;
    const mode = scoringMode(response.meta);
    const marks = Number(response.marks) || 0;
    const negative = Number(response.negative_marks) || 0;

    let outcome = "not_attempted";
    if (mode === "bonus") {
      outcome = "correct";
    } else if (attempted) {
      if (!isObjectiveType(response.type)) {
        outcome = "pending";
      } else {
        const isCorrect = mode === "any"
          ? correctIds.length > 0
            && selected.length > 0
            && selected.every((id) => correctIds.includes(String(id)))
          : correctIds.length > 0
            && selected.length === correctIds.length
            && selected.every((id) => correctIds.includes(String(id)));
        outcome = isCorrect && response.status !== "marked" ? "correct" : "wrong";
      }
    }

    const section = sectionFor(response.section_name || response.group_name || "Questions");
    section.total += 1;
    section.maxScore += marks;
    if (outcome === "correct") {
      section.score += marks;
      section.right += 1;
    } else if (outcome === "pending") {
      section.pending += 1;
    } else if (outcome === "not_attempted") {
      section.notAttempted += 1;
    } else if (mode !== "bonus" && selected.length > 0) {
      section.score -= negative;
      section.wrong += 1;
    } else {
      // Objective question answered with typed text only: the scorer neither
      // credits nor penalises it, but the answer is still not correct.
      section.wrong += 1;
    }

    const givenFromOptions = selected
      .map((id) => options.find((option) => String(option.ext_id) === String(id)))
      .filter(Boolean)
      .map(optionText)
      .filter(Boolean);
    const textAnswer = plainText(response.answer);
    const correctAnswer = options
      .filter((option) => Boolean(option.correct))
      .map(optionText)
      .filter(Boolean)
      .join(" · ");
    const questionText = questionTranslations.get(Number(response.question_id)) || response.question;

    return {
      number: index + 1,
      group: response.group_name || "",
      section: response.section_name || "",
      type: response.type || "",
      question: plainText(questionText),
      status: outcome,
      marks,
      negativeMarks: negative,
      timeSpent: Math.max(0, Math.round(Number(response.time_spent) || 0)),
      givenAnswer: givenFromOptions.length ? givenFromOptions.join(" · ") : (textAnswer || ""),
      correctAnswer,
      options: options.map((option) => ({
        text: optionText(option),
        correct: Boolean(option.correct),
        selected: selected.includes(String(option.ext_id)),
      })),
    };
  });

  const startedMs = Date.parse(attempt.started_at);
  const endedMs = attempt.submitted_at ? Date.parse(attempt.submitted_at) : Date.now();
  const wallSeconds = Number.isFinite(startedMs) && Number.isFinite(endedMs)
    ? Math.max(0, Math.round((endedMs - startedMs) / 1000))
    : 0;
  const questionSeconds = responses.reduce((sum, response) => sum + Math.max(0, Number(response.time_spent) || 0), 0);
  const durationSeconds = Math.max(0, Number(assessment?.duration_min) || 0) * 60;
  const timeTakenSeconds = durationSeconds > 0
    ? Math.min(wallSeconds, durationSeconds)
    : (wallSeconds || questionSeconds);

  const submitted = attempt.status === "submitted";
  const percentage = submitted
    ? Math.max(0, Number(attempt.percentage) || stats.percentage)
    : stats.percentage;

  return {
    candidate: {
      name: candidate?.name || "Candidate",
      login: candidate?.login || "",
      photo: candidate?.photo || "",
    },
    assessment: {
      name: assessment?.name || attempt.assessment_id,
      groupName: groups.map((group) => String(group.name || "").trim()).filter(Boolean).join(" · "),
      durationMinutes: Number(assessment?.duration_min) || 0,
    },
    language: { id: language.id, name: language.name },
    languages: languages.map((item) => ({ id: item.id, name: item.name, primary: item.primary })),
    attempt: {
      number: attempt.attempt_no,
      status: attempt.status,
      startedAt: attempt.started_at,
      submittedAt: attempt.submitted_at || null,
      lastSeenAt: attempt.last_seen_at || null,
      score: submitted ? (Number(attempt.score) || 0) : stats.score,
      maxScore: submitted ? (Number(attempt.max_score) || stats.maxScore) : stats.maxScore,
      percentage,
      fullscreenSeconds: Math.max(0, Math.round(Number(attempt.fullscreen_seconds) || 0)),
      fullscreenToggles: Math.max(0, Math.round(Number(attempt.fullscreen_toggle_count) || 0)),
      timeTakenSeconds,
      resultToken: resultTokenForAttempt(attempt),
    },
    summary: {
      total,
      answered: stats.answered,
      right: stats.correct,
      wrong: stats.wrong,
      pending: stats.pending,
      notAttempted,
      percentage,
    },
    sections: sectionOrder.map((section) => ({
      ...section,
      score: Math.round(section.score * 100) / 100,
      maxScore: Math.round(section.maxScore * 100) / 100,
    })),
    questions,
    generatedAt: nowIso(),
  };
}
