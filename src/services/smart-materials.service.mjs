// Smart Material: PDF study material attached to one assessment.
//
// Files are uploaded from the admin console in 2 MB base64 chunks and stored
// in the database, so they survive serverless deployments. Candidates read
// them in the built-in canvas viewer; they are never served as downloadable
// static files. The first PDF page is rendered by the admin console and stored
// as a small cover image for the dashboard.
import { badRequest, notFound } from "../core/errors.mjs";
import { nowIso } from "../core/time.mjs";
import * as repo from "../db/repositories/smart-materials.repo.mjs";
import * as assessmentsRepo from "../db/repositories/assessments.repo.mjs";

export const MATERIAL_MAX_BYTES = 50 * 1024 * 1024;
export const MATERIAL_CHUNK_BYTES = 2 * 1024 * 1024;

const CHUNK_MAX_BYTES = 3 * 1024 * 1024;
const MAX_CHUNKS = 64;
const COVER_MAX_BYTES = 600 * 1024;
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const COVER_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

const text = (value, max = 160) => String(value ?? "")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

const integer = (value, fallback = NaN) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : fallback;
};

function materialIdFrom(value) {
  const id = String(value || "").trim();
  if (!ID_RE.test(id)) throw badRequest("Invalid Smart Material upload id. Please retry the upload.");
  return id;
}

function safePdfName(value) {
  let name = String(value || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f"]/g, "")
    .replace(/[^A-Za-z0-9._ ()-]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  if (!name) name = "smart-material";
  if (!/\.pdf$/i.test(name)) name += ".pdf";
  return name;
}

const nameText = (value) => {
  const name = text(value, 120);
  if (!name) throw badRequest("Enter a display name for this material.");
  return name;
};

const coverText = (value) => {
  const cover = String(value || "").trim();
  if (!cover) return "";
  if (!COVER_RE.test(cover)) throw badRequest("The cover image could not be read. Please upload the PDF again.");
  const encoded = cover.slice(cover.indexOf(",") + 1).replace(/\s+/g, "");
  if (Buffer.from(encoded, "base64").length > COVER_MAX_BYTES) {
    throw badRequest("The cover image is too large. Please upload the PDF again.");
  }
  return cover;
};

const dto = (row, admin = false) => {
  const id = String(row.id || "");
  return {
    id,
    assessmentId: row.assessment_id || "",
    name: row.name || "",
    fileName: row.file_name || "",
    mimeType: row.mime_type || "application/pdf",
    sizeBytes: Number(row.size_bytes) || 0,
    pageCount: Number(row.page_count) || 0,
    chunkCount: Number(row.chunk_count) || 0,
    sortOrder: Number(row.sort_order) || 0,
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
    coverUrl: id
      ? `${admin ? "/api/admin" : "/IBA/api"}/smart-materials/${encodeURIComponent(id)}/cover`
      : "",
  };
};

async function assessmentFor(assessmentId) {
  const assessment = await assessmentsRepo.findById(String(assessmentId || ""));
  if (!assessment) throw notFound("Assessment not found.");
  return assessment;
}

async function materialFor(assessmentId, materialId) {
  const row = await repo.findById(materialIdFrom(materialId));
  if (!row || String(row.assessment_id) !== String(assessmentId)) {
    throw notFound("Smart Material not found.");
  }
  return row;
}

/** Active-material metadata for the candidate dashboard, grouped by exam. */
export async function publicByAssessment() {
  const rows = await repo.listPublic();
  const map = new Map();
  for (const row of rows) {
    const list = map.get(row.assessment_id) || [];
    list.push({
      id: row.id,
      name: row.name,
      pageCount: Number(row.page_count) || 0,
      sizeBytes: Number(row.size_bytes) || 0,
      coverUrl: `/IBA/api/smart-materials/${encodeURIComponent(row.id)}/cover`,
    });
    map.set(row.assessment_id, list);
  }
  return map;
}

export async function listForAssessment(assessmentId) {
  await assessmentFor(assessmentId);
  const rows = await repo.listForAssessment(assessmentId);
  return {
    assessmentId,
    maxBytes: MATERIAL_MAX_BYTES,
    chunkBytes: MATERIAL_CHUNK_BYTES,
    materials: rows.map((row) => dto(row, true)),
  };
}

/** Store one staged base64 chunk. The material row is created on completion. */
export async function uploadChunk(assessmentId, materialId, body = {}) {
  await assessmentFor(assessmentId);
  const id = materialIdFrom(materialId);
  const index = integer(body.index, -1);
  const totalChunks = integer(body.totalChunks, 0);
  const totalSize = integer(body.totalSize, 0);

  if (index < 0) throw badRequest("Invalid chunk index.");
  if (totalChunks < 1 || totalChunks > MAX_CHUNKS) throw badRequest("That PDF has too many chunks.");
  if (index >= totalChunks) throw badRequest("Chunk index is outside the upload.");
  if (totalSize < 1 || totalSize > MATERIAL_MAX_BYTES) {
    throw badRequest(`Smart Material PDFs must be between 1 byte and ${Math.round(MATERIAL_MAX_BYTES / (1024 * 1024))} MB.`);
  }

  const encoded = String(body.data || "").replace(/\s+/g, "");
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw badRequest("The upload chunk is not valid base64.");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length) throw badRequest("That upload chunk is empty.");
  if (bytes.length > CHUNK_MAX_BYTES) throw badRequest("Upload chunks must be 2 MB or smaller.");

  if (index === 0) {
    if (await repo.findById(id)) throw badRequest("This upload id is already in use. Please retry the upload.");
    await repo.removeChunks(id);
    await repo.deleteStaleChunks(new Date(Date.now() - STALE_UPLOAD_MS).toISOString());
  }

  await repo.upsertChunk({
    materialId: id,
    index,
    sizeBytes: bytes.length,
    data: encoded,
    createdAt: nowIso(),
  });

  return { materialId: id, index, receivedBytes: bytes.length, totalChunks };
}

/** Validate every chunk and publish the material. */
export async function completeUpload(assessmentId, materialId, body = {}, actor = "") {
  await assessmentFor(assessmentId);
  const id = materialIdFrom(materialId);
  if (await repo.findById(id)) throw badRequest("This upload has already been completed.");

  const stats = await repo.chunkStats(id);
  const chunks = Number(stats?.chunks || 0);
  const bytes = Number(stats?.bytes || 0);
  const first = Number(stats?.min_index ?? -1);
  const last = Number(stats?.max_index ?? -1);

  if (!chunks) throw badRequest("No uploaded chunks were found. Please upload the PDF again.");
  if (chunks > MAX_CHUNKS) throw badRequest("That PDF has too many chunks.");
  if (first !== 0 || last !== chunks - 1
    || (Number.isFinite(Number(body.totalChunks)) && chunks !== Number(body.totalChunks))) {
    throw badRequest("The upload is incomplete. Please upload the PDF again.");
  }
  if (bytes < 1 || bytes > MATERIAL_MAX_BYTES) {
    throw badRequest(`Smart Material PDFs must be smaller than ${Math.round(MATERIAL_MAX_BYTES / (1024 * 1024))} MB.`);
  }
  if (Number.isFinite(Number(body.totalSize)) && Number(body.totalSize) !== bytes) {
    throw badRequest("The uploaded file size did not match. Please upload the PDF again.");
  }

  const firstChunk = await repo.getChunk(id, 0);
  if (!firstChunk?.data) throw badRequest("The uploaded PDF could not be read. Please upload it again.");
  const header = Buffer.from(firstChunk.data, "base64");
  const magic = header.subarray(0, Math.min(header.length, 1024)).indexOf("%PDF-");
  if (magic < 0) throw badRequest("That file is not a valid PDF. Please choose a PDF file.");

  const pageCount = integer(body.pageCount, 0);
  if (pageCount < 1 || pageCount > 20000) {
    throw badRequest("The PDF page count could not be read. Please upload the PDF again.");
  }

  const now = nowIso();
  await repo.insert({
    id,
    assessmentId,
    name: nameText(body.name),
    fileName: safePdfName(body.fileName),
    mimeType: "application/pdf",
    sizeBytes: bytes,
    pageCount,
    chunkCount: chunks,
    cover: coverText(body.cover),
    sortOrder: await repo.nextSortOrder(assessmentId),
    createdBy: text(actor, 80),
    createdAt: now,
    updatedAt: now,
  });

  const row = await repo.findById(id);
  return dto(row, true);
}

export async function rename(assessmentId, materialId, body = {}) {
  const row = await materialFor(assessmentId, materialId);
  await repo.updateName(row.id, nameText(body.name), nowIso());
  return dto(await repo.findById(row.id), true);
}

export async function remove(assessmentId, materialId) {
  const row = await materialFor(assessmentId, materialId);
  await repo.removeChunks(row.id);
  await repo.remove(row.id);
  return { id: row.id, removed: true };
}

/** Candidate library for one exam. Only active assessments are exposed. */
export async function candidateLibrary(assessmentId) {
  const assessment = await assessmentFor(assessmentId);
  if (assessment.status !== "active") throw notFound("Smart Material is not available for this assessment.");
  const rows = await repo.listForAssessment(assessmentId);
  return {
    assessment: { id: assessment.id, name: assessment.name || assessment.id },
    materials: rows.map((row) => ({
      id: row.id,
      name: row.name,
      pageCount: Number(row.page_count) || 0,
      sizeBytes: Number(row.size_bytes) || 0,
      coverUrl: `/IBA/api/smart-materials/${encodeURIComponent(row.id)}/cover`,
    })),
  };
}

async function activeMaterial(materialId) {
  const row = await repo.findById(materialIdFrom(materialId));
  if (!row) throw notFound("Smart Material not found.");
  const assessment = await assessmentsRepo.findById(row.assessment_id);
  if (!assessment || assessment.status !== "active") throw notFound("Smart Material not found.");
  return { row, assessment };
}

export async function candidateMaterial(materialId) {
  const { row, assessment } = await activeMaterial(materialId);
  return {
    id: row.id,
    name: row.name,
    pageCount: Number(row.page_count) || 0,
    sizeBytes: Number(row.size_bytes) || 0,
    assessment: { id: assessment.id, name: assessment.name || assessment.id },
  };
}

/** Resolve the stored cover data URL into bytes for the image endpoint. */
export async function cover(materialId, admin = false) {
  const row = admin
    ? await repo.findById(materialIdFrom(materialId))
    : (await activeMaterial(materialId)).row;
  if (!row) throw notFound("Smart Material not found.");
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(row.cover || ""));
  if (!match) throw notFound("This material has no cover image.");
  return {
    mimeType: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
    bytes: Buffer.from(match[2].replace(/\s+/g, ""), "base64"),
  };
}

export async function filePlan(materialId, admin = false) {
  const row = admin
    ? await repo.findById(materialIdFrom(materialId))
    : (await activeMaterial(materialId)).row;
  if (!row) throw notFound("Smart Material not found.");
  return {
    id: row.id,
    fileName: row.file_name || "smart-material.pdf",
    mimeType: row.mime_type || "application/pdf",
    sizeBytes: Number(row.size_bytes) || 0,
    chunkCount: Number(row.chunk_count) || 0,
  };
}

export const fileChunk = (materialId, index) => repo.getChunk(materialId, index);
