// Deploy migration: X-Ray Assistant mock papers M105-M109.
//
// The public quiz.xml files carry no answer data. Correctness lives in the
// private fixtures under src/db/fixtures/xray and is injected in memory only
// for the import, exactly like an admin paper upload. The migration is safe to
// rerun: importPaper replaces an existing paper's questions, and the marker is
// written only after all five imports succeed.
//
// Dashboard layout: one subject named "X-Ray Assistant" holds five assessments
// that all share the name "Exam Intelligence Mock Assessment". Each paper's
// single group is named "X-Ray Assistant 1"..."5", which is the tag shown under
// its assessment on the dashboard.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { config } from "../../config/index.mjs";
import { nowIso } from "../core/time.mjs";
import { logger } from "../core/logger.mjs";
import { injectCorrectAttributes } from "../domain/paper-sanitize.mjs";
import { importPaper } from "../domain/paper-import.mjs";
import { TOPBAR_DEFAULTS, TOOL_DEFAULTS } from "../domain/ui-config.mjs";
import {
  clearSettingsCache,
  SUBJECT_TOPBAR_KEY,
  SUBJECT_TOOLS_KEY,
} from "../services/settings.service.mjs";
import * as assessmentsRepo from "./repositories/assessments.repo.mjs";
import * as orgsRepo from "./repositories/orgs.repo.mjs";
import * as settingsRepo from "./repositories/settings.repo.mjs";
import * as subjectsRepo from "./repositories/subjects.repo.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(HERE, "fixtures", "xray");

const ORG_ID = "726";
const PAPER_ROOT = ["per", "g03", "pub", ORG_ID, "ASM", "OnlineAssessment"];

export const XRAY_MIGRATION_KEY = "migration:xray_assistant_papers_v3";
export const XRAY_DURATION_MIGRATION_KEY = "migration:xray_assistant_duration_v4";
export const XRAY_DURATION_MIN = 180;
export const XRAY_SUBJECT_ID = "xray-assistant";
export const XRAY_PAPER_IDS = ["M105", "M106", "M107", "M108", "M109"];

// The intermediate v2 layout created one dashboard subject per paper. Those
// ids are retired when this migration runs.
export const XRAY_RETIRED_SUBJECT_IDS = Object.freeze([
  "xray-mock-1",
  "xray-mock-2",
  "xray-mock-3",
  "xray-mock-4",
  "xray-mock-5",
]);

const SUBJECT = Object.freeze({
  id: XRAY_SUBJECT_ID,
  name: "X-Ray Assistant",
  description: "X-Ray Assistant mock papers",
  color: "#0f9d8a",
});

// Only Question Instructions remains visible. The subject rule applies to
// every current and future paper in the subject.
const TOPBAR_OVERRIDE = JSON.stringify({
  items: Object.fromEntries(Object.entries(TOPBAR_DEFAULTS).map(([key, defaults]) => [
    key,
    { label: defaults.label, mode: key === "question_instructions" ? "show" : "hide" },
  ])),
  custom: [],
  solo: true,
});
const TOOLS_OVERRIDE = JSON.stringify(
  Object.fromEntries(Object.keys(TOOL_DEFAULTS).map((key) => [key, "hide"])),
);

const paperDir = (assessmentId) =>
  join(config.paths.mirror, ...PAPER_ROOT, assessmentId);
const basePath = (assessmentId) => `/${[...PAPER_ROOT, assessmentId].join("/")}/`;

/**
 * Read the private answer fixture and turn it into the lookup expected by
 * injectCorrectAttributes. Validate the fixture before touching the database so
 * a bad file can never produce a half-imported paper.
 */
function answerLookup(assessmentId) {
  const fixturePath = join(FIXTURES_DIR, `${assessmentId}.json`);
  if (!existsSync(fixturePath)) {
    throw new Error(`missing X-Ray answer fixture ${assessmentId}`);
  }
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  const questions = Array.isArray(fixture.questions) ? fixture.questions : [];
  if (questions.length !== 210) {
    throw new Error(`${assessmentId}: expected 210 answer rows, got ${questions.length}`);
  }

  const lookup = new Map();
  for (const question of questions) {
    const questionId = String(question.id || "");
    if (!questionId) throw new Error(`${assessmentId}: answer row without question id`);
    if (!Array.isArray(question.options) || question.options.length !== 4) {
      throw new Error(`${assessmentId}: question ${questionId} must show four options`);
    }
    if (!Array.isArray(question.correct)) {
      throw new Error(`${assessmentId}: question ${questionId} has no correct list`);
    }
    const options = new Map();
    for (const optionId of question.options) {
      options.set(String(optionId), false);
    }
    for (const optionId of question.correct) {
      if (!options.has(String(optionId))) {
        throw new Error(`${assessmentId}: correct option ${optionId} is not displayed`);
      }
      options.set(String(optionId), true);
    }
    lookup.set(questionId, options);
  }
  return lookup;
}

/** Create the subject, or restore its required name and description. */
async function ensureSubject() {
  const existing = await subjectsRepo.findById(SUBJECT.id);
  if (!existing) {
    await subjectsRepo.create({
      id: SUBJECT.id,
      name: SUBJECT.name,
      description: SUBJECT.description,
      color: SUBJECT.color,
      sortOrder: (await subjectsRepo.maxSortOrder()) + 1,
      createdAt: nowIso(),
    });
    logger.info(`created subject ${SUBJECT.id}`);
    return;
  }
  if (
    existing.name !== SUBJECT.name
    || existing.description !== SUBJECT.description
    || existing.color !== SUBJECT.color
  ) {
    await subjectsRepo.update(SUBJECT.id, {
      name: SUBJECT.name,
      description: SUBJECT.description,
      color: SUBJECT.color,
      sortOrder: existing.sort_order,
    });
    logger.info(`updated subject ${SUBJECT.id}`);
  }
}

/** Import one paper with correctness injected in memory. */
async function importXrayPaper(assessmentId) {
  const dir = paperDir(assessmentId);
  const quizPath = join(dir, "quiz.xml");
  const confPath = join(dir, "confDetails.xml");
  for (const path of [quizPath, confPath]) {
    if (!existsSync(path)) throw new Error(`missing X-Ray paper file ${path}`);
  }

  const publicXml = readFileSync(quizPath, "utf8");
  if (/\s+correct\s*=/.test(publicXml)) {
    throw new Error(`${assessmentId}: public quiz.xml must not contain correctness`);
  }
  const lookup = answerLookup(assessmentId);
  const injectedXml = injectCorrectAttributes(publicXml, lookup);
  const correctCount = (injectedXml.match(/\scorrect=/g) || []).length;
  if (correctCount !== 210 * 4 * 2) {
    throw new Error(
      `${assessmentId}: expected 1680 injected correctness flags, got ${correctCount}`,
    );
  }

  await importPaper({
    orgId: ORG_ID,
    assessmentId,
    quizPath,
    confPath,
    providedQuizXml: injectedXml,
    // The repository ships bespoke bilingual instruction files.
    generateInstructions: false,
    meta: {
      type: "mock",
      basePath: basePath(assessmentId),
    },
  });
  await assessmentsRepo.updateSubject(assessmentId, SUBJECT.id);
  await assessmentsRepo.updateBasePath(assessmentId, basePath(assessmentId));
  await assessmentsRepo.updateStatus(assessmentId, "active");
  logger.info(`imported X-Ray paper ${assessmentId}`);
}

/**
 * Remove the intermediate five-subject layout, if this database ever saw it.
 * The five papers have already been reassigned above, so those subjects are
 * empty by the time they are deleted.
 */
async function removeRetiredLayout() {
  for (const subjectId of XRAY_RETIRED_SUBJECT_IDS) {
    await settingsRepo.deleteSetting(SUBJECT_TOPBAR_KEY(subjectId));
    await settingsRepo.deleteSetting(SUBJECT_TOOLS_KEY(subjectId));
    await assessmentsRepo.clearSubject(subjectId);
    if (await subjectsRepo.findById(subjectId)) {
      await subjectsRepo.remove(subjectId);
      logger.info(`removed retired subject ${subjectId}`);
    }
  }
  await settingsRepo.deleteSetting("migration:xray_assistant_papers_v1");
  await settingsRepo.deleteSetting("migration:xray_assistant_papers_v2");
}

/**
 * The papers were first published with a 120-minute limit. Update the stored
 * assessment rows once without re-importing questions, so any live attempt or
 * response rows are preserved. The quiz/conf files themselves ship at 180.
 */
async function syncXrayDuration() {
  if (await settingsRepo.getSetting(XRAY_DURATION_MIGRATION_KEY)) return;
  for (const assessmentId of XRAY_PAPER_IDS) {
    const assessment = await assessmentsRepo.findById(assessmentId);
    if (!assessment) continue;
    const currentQuiz = typeof assessment.quiz_xml === "string" ? assessment.quiz_xml : "";
    const currentConf = typeof assessment.conf_xml === "string" ? assessment.conf_xml : "";
    const nextQuiz = currentQuiz.replace(
      /questionPaperTotalTime="\d+"/,
      `questionPaperTotalTime="${XRAY_DURATION_MIN}"`,
    );
    const nextConf = currentConf.replace(
      /<AssessmentDuration>\d+<\/AssessmentDuration>/,
      `<AssessmentDuration>${XRAY_DURATION_MIN}</AssessmentDuration>`,
    );
    if (nextQuiz !== currentQuiz || nextConf !== currentConf) {
      await assessmentsRepo.updatePaperXml(assessmentId, nextQuiz || null, nextConf || null);
    }
    await assessmentsRepo.updateDuration(assessmentId, XRAY_DURATION_MIN);
  }
  await settingsRepo.setSetting(XRAY_DURATION_MIGRATION_KEY, nowIso());
  clearSettingsCache();
  logger.info(`set X-Ray Assistant paper duration to ${XRAY_DURATION_MIN} minutes`);
}

/**
 * Apply the subject presentation rule and import the five papers once per
 * database. Only set the marker after everything has succeeded.
 */
export async function migrateXrayPapers() {
  if (await settingsRepo.getSetting(XRAY_MIGRATION_KEY)) {
    await syncXrayDuration();
    return;
  }

  // A fresh database reaches this migration through ensureSchema() before the
  // normal seed creates the org row. Ensure it exists so candidate lists show
  // the papers under the expected organisation.
  await orgsRepo.ensure(ORG_ID, "Exam Intelligence", nowIso());
  await ensureSubject();

  for (const assessmentId of XRAY_PAPER_IDS) {
    // Remove any per-paper override left by an earlier import/discovery so the
    // subject-level rule always wins.
    await settingsRepo.deleteSetting(`assessment_topbar:${assessmentId}`);
    await settingsRepo.deleteSetting(`assessment_tools:${assessmentId}`);
    await importXrayPaper(assessmentId);
  }

  await settingsRepo.setSetting(SUBJECT_TOPBAR_KEY(SUBJECT.id), TOPBAR_OVERRIDE);
  await settingsRepo.setSetting(SUBJECT_TOOLS_KEY(SUBJECT.id), TOOLS_OVERRIDE);

  await removeRetiredLayout();
  await settingsRepo.setSetting(XRAY_MIGRATION_KEY, nowIso());
  await syncXrayDuration();
  clearSettingsCache();
  logger.info("imported X-Ray Assistant mock papers M105-M109 under one subject");
}
