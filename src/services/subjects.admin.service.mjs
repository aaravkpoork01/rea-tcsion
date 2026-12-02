// Subject management for the admin panel. A subject is a candidate-facing
// group (for example "CCE") that holds any number of assessments.
import { badRequest, conflict, notFound } from "../core/errors.mjs";
import { nowIso } from "../core/time.mjs";
import * as assessmentsRepo from "../db/repositories/assessments.repo.mjs";
import * as subjectsRepo from "../db/repositories/subjects.repo.mjs";

const NAME_LIMIT = 80;
const DESCRIPTION_LIMIT = 240;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const cleanText = (value, limit) =>
  String(value ?? "").trim().replace(/\s+/g, " ").slice(0, limit);

const slugify = (value) =>
  String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const publicSubject = (row) => ({
  id: row.id,
  name: row.name,
  description: row.description || "",
  color: row.color || "",
  sortOrder: Number(row.sort_order) || 0,
  createdAt: row.created_at || "",
});

const assessmentRow = (row) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  durationMin: Number(row.duration_min) || 0,
  questions: Number(row.questions) || 0,
  attempts: Number(row.attempts) || 0,
  subjectId: row.subject_id || "",
});

/** Subjects with the assessments assigned to each one, plus unassigned rows. */
export async function list() {
  const [subjects, assessments] = await Promise.all([
    subjectsRepo.list(),
    assessmentsRepo.listWithCounts(),
  ]);
  const bySubject = new Map(subjects.map((subject) => [subject.id, []]));
  const unassigned = [];
  for (const assessment of assessments) {
    const row = assessmentRow(assessment);
    if (row.subjectId && bySubject.has(row.subjectId)) bySubject.get(row.subjectId).push(row);
    else unassigned.push(row);
  }
  return {
    subjects: subjects.map((subject) => ({
      ...publicSubject(subject),
      assessments: bySubject.get(subject.id) || [],
    })),
    unassigned,
    total: subjects.length,
  };
}

async function uniqueId(requested, name) {
  const base = String(requested || "").trim() || slugify(name) || `subject-${Date.now()}`;
  if (!ID_PATTERN.test(base)) {
    throw badRequest("Subject ID can use letters, numbers, hyphen or underscore only.");
  }
  let id = base;
  let suffix = 2;
  while (await subjectsRepo.findById(id)) {
    id = `${base.slice(0, 36)}-${suffix}`;
    suffix += 1;
  }
  return id;
}

export async function create(body = {}) {
  const name = cleanText(body.name, NAME_LIMIT);
  if (!name) throw badRequest("Subject name is required.");
  if (await subjectsRepo.findByName(name)) throw conflict("A subject with this name already exists.");

  const color = String(body.color || "").trim();
  if (color && !COLOR_PATTERN.test(color)) throw badRequest("Choose a valid subject colour.");

  const id = await uniqueId(body.id, name);
  const sortOrder = Number.isFinite(Number(body.sortOrder))
    ? Number(body.sortOrder)
    : (await subjectsRepo.maxSortOrder()) + 1;

  await subjectsRepo.create({
    id,
    name,
    description: cleanText(body.description, DESCRIPTION_LIMIT),
    color,
    sortOrder: Math.max(0, Math.round(sortOrder)),
    createdAt: nowIso(),
  });
  return publicSubject(await subjectsRepo.findById(id));
}

export async function update(id, body = {}) {
  const existing = await subjectsRepo.findById(String(id || "").trim());
  if (!existing) throw notFound("Subject not found.");

  const name = cleanText(body.name ?? existing.name, NAME_LIMIT);
  if (!name) throw badRequest("Subject name is required.");
  const duplicate = await subjectsRepo.findByName(name);
  if (duplicate && duplicate.id !== existing.id) throw conflict("A subject with this name already exists.");

  const color = body.color === undefined ? String(existing.color || "") : String(body.color || "").trim();
  if (color && !COLOR_PATTERN.test(color)) throw badRequest("Choose a valid subject colour.");

  const sortOrder = body.sortOrder === undefined
    ? Number(existing.sort_order) || 0
    : Number(body.sortOrder);

  await subjectsRepo.update(existing.id, {
    name,
    description: body.description === undefined
      ? String(existing.description || "")
      : cleanText(body.description, DESCRIPTION_LIMIT),
    color,
    sortOrder: Math.max(0, Math.round(Number.isFinite(sortOrder) ? sortOrder : 0)),
  });
  return publicSubject(await subjectsRepo.findById(existing.id));
}

/** Delete a subject. Its assessments stay, but become unassigned. */
export async function remove(id) {
  const subject = await subjectsRepo.findById(String(id || "").trim());
  if (!subject) throw notFound("Subject not found.");
  await assessmentsRepo.clearSubject(subject.id);
  await subjectsRepo.remove(subject.id);
  return { removed: true, id: subject.id };
}

/** Replace the exact set of assessments assigned to a subject. */
export async function setAssessments(id, body = {}) {
  const subject = await subjectsRepo.findById(String(id || "").trim());
  if (!subject) throw notFound("Subject not found.");

  const requested = Array.isArray(body.assessmentIds) ? body.assessmentIds : [];
  const ids = [...new Set(requested.map((value) => String(value || "").trim()).filter(Boolean))];

  const all = await assessmentsRepo.listWithCounts();
  const known = new Set(all.map((row) => row.id));
  const missing = ids.filter((assessmentId) => !known.has(assessmentId));
  if (missing.length) throw badRequest(`Unknown assessment: ${missing.slice(0, 3).join(", ")}`);

  const wanted = new Set(ids);
  for (const assessment of all) {
    if (assessment.subject_id === subject.id && !wanted.has(assessment.id)) {
      await assessmentsRepo.updateSubject(assessment.id, "");
    }
  }
  for (const assessmentId of ids) {
    if ((all.find((row) => row.id === assessmentId)?.subject_id || "") !== subject.id) {
      await assessmentsRepo.updateSubject(assessmentId, subject.id);
    }
  }
  return list();
}
