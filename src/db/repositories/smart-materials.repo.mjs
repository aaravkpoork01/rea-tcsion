// Smart Material: per-assessment PDF metadata and chunked binary storage.
//
// The PDF bytes live in `smart_material_chunks` as base64 text, keyed by the
// material id. Uploads can be staged safely because the material row is only
// created after every chunk has arrived and the PDF signature is verified.
import { all, one, run } from "../connection.mjs";

const META_COLUMNS = `id, assessment_id, name, file_name, mime_type, size_bytes,
  page_count, chunk_count, sort_order, created_by, created_at, updated_at`;

export const listForAssessment = async (assessmentId) =>
  all(`SELECT ${META_COLUMNS} FROM smart_materials
       WHERE assessment_id = ?
       ORDER BY sort_order, created_at, id`, assessmentId);

/** Metadata for every material, used to decorate the candidate dashboard. */
export const listPublic = async () =>
  all(`SELECT id, assessment_id, name, page_count, size_bytes, sort_order, created_at
       FROM smart_materials
       ORDER BY assessment_id, sort_order, created_at, id`);

export const findById = async (id) =>
  one("SELECT * FROM smart_materials WHERE id = ?", id);

export const nextSortOrder = async (assessmentId) => {
  const row = await one(
    "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM smart_materials WHERE assessment_id = ?",
    assessmentId,
  );
  return Math.max(0, Number(row?.next) || 0);
};

export const insert = async (row) =>
  run(`INSERT INTO smart_materials
      (id, assessment_id, name, file_name, mime_type, size_bytes, page_count,
       chunk_count, cover, sort_order, created_by, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  row.id, row.assessmentId, row.name, row.fileName, row.mimeType, row.sizeBytes,
  row.pageCount, row.chunkCount, row.cover, row.sortOrder, row.createdBy,
  row.createdAt, row.updatedAt);

export const updateName = async (id, name, updatedAt) =>
  run("UPDATE smart_materials SET name = ?, updated_at = ? WHERE id = ?", name, updatedAt, id);

export const remove = async (id) =>
  run("DELETE FROM smart_materials WHERE id = ?", id);

/** Staged chunks carry no foreign key so incomplete uploads can be cleaned. */
export const upsertChunk = async (row) =>
  run(`INSERT INTO smart_material_chunks
      (material_id, chunk_index, size_bytes, data, created_at)
      VALUES (?,?,?,?,?)
      ON CONFLICT(material_id, chunk_index) DO UPDATE SET
        size_bytes = excluded.size_bytes,
        data = excluded.data,
        created_at = excluded.created_at`,
  row.materialId, row.index, row.sizeBytes, row.data, row.createdAt);

export const chunkStats = async (materialId) =>
  one(`SELECT COUNT(*) AS chunks,
              COALESCE(SUM(size_bytes), 0) AS bytes,
              MIN(chunk_index) AS min_index,
              MAX(chunk_index) AS max_index
       FROM smart_material_chunks
       WHERE material_id = ?`, materialId);

export const getChunk = async (materialId, index) =>
  one(`SELECT data FROM smart_material_chunks
       WHERE material_id = ? AND chunk_index = ?`, materialId, index);

export const removeChunks = async (materialId) =>
  run("DELETE FROM smart_material_chunks WHERE material_id = ?", materialId);

export const deleteStaleChunks = async (before) =>
  run("DELETE FROM smart_material_chunks WHERE created_at < ?", before);
