// Smart Material: the global PDF book library and its chunked binary storage.
//
// The PDF bytes live in `smart_material_chunks` as base64 text, keyed by the
// material id. Uploads can be staged safely because the material row is only
// created after every chunk has arrived and the PDF signature is verified.
import { clean, deleteMany, deleteOne, find, findOne, insertOne, updateOne } from "../mongo.mjs";

const META_COLUMNS = {
  _id: 0,
  id: 1,
  name: 1,
  subject: 1,
  file_name: 1,
  mime_type: 1,
  size_bytes: 1,
  page_count: 1,
  chunk_count: 1,
  price_paise: 1,
  discount_percent: 1,
  sort_order: 1,
  created_by: 1,
  created_at: 1,
  updated_at: 1,
  cover: 1,
};

export const listAll = async () => {
  const rows = await find("smart_materials", {}, { projection: META_COLUMNS });
  return rows
    .sort((a, b) => (Number(a.sort_order) - Number(b.sort_order))
      || String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
      || String(a.id).localeCompare(String(b.id)))
    .map((row) => {
      const hasCover = String(row.cover ?? "") !== "" ? 1 : 0;
      const { cover, ...rest } = row;
      return { ...rest, has_cover: hasCover };
    });
};

export const findById = async (id) => clean(await findOne("smart_materials", { id }));

export const nextSortOrder = async () => {
  const rows = await find("smart_materials", {}, { projection: { _id: 0, sort_order: 1 } });
  const max = rows.reduce((value, row) => Math.max(value, Number(row.sort_order) || 0), -1);
  return Math.max(0, max + 1);
};

export const insert = async (row) => {
  await insertOne("smart_materials", {
    id: row.id,
    name: row.name,
    subject: row.subject,
    file_name: row.fileName,
    mime_type: row.mimeType,
    size_bytes: row.sizeBytes,
    page_count: row.pageCount,
    chunk_count: row.chunkCount,
    cover: row.cover,
    price_paise: row.pricePaise,
    discount_percent: row.discountPercent,
    sort_order: row.sortOrder,
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const updateDetails = async (id, name, subject, cover, pricePaise, discountPercent, updatedAt) => {
  const result = await updateOne("smart_materials", { id }, {
    $set: {
      name,
      subject,
      cover,
      price_paise: pricePaise,
      discount_percent: discountPercent,
      updated_at: updatedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

/** Distinct subjects already used by books, for admin suggestions. */
export const listSubjectNames = async () => {
  const rows = await find("smart_materials", { subject: { $ne: "" } }, {
    projection: { _id: 0, subject: 1 },
  });
  const unique = [...new Set(rows.map((row) => String(row.subject ?? "")).filter(Boolean))];
  unique.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return unique.map((subject) => ({ subject }));
};

export const remove = async (id) => {
  const result = await deleteOne("smart_materials", { id });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Staged chunks carry no foreign key so incomplete uploads can be cleaned. */
export const upsertChunk = async (row) => {
  const result = await updateOne(
    "smart_material_chunks",
    { material_id: row.materialId, chunk_index: row.index },
    {
      $set: {
        size_bytes: row.sizeBytes,
        data: row.data,
        created_at: row.createdAt,
      },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};

export const chunkStats = async (materialId) => {
  const rows = await find("smart_material_chunks", { material_id: materialId }, {
    projection: { _id: 0, size_bytes: 1, chunk_index: 1 },
  });
  if (!rows.length) return { chunks: 0, bytes: 0, min_index: null, max_index: null };
  return {
    chunks: rows.length,
    bytes: rows.reduce((sum, row) => sum + (Number(row.size_bytes) || 0), 0),
    min_index: Math.min(...rows.map((row) => Number(row.chunk_index))),
    max_index: Math.max(...rows.map((row) => Number(row.chunk_index))),
  };
};

export const getChunk = async (materialId, index) =>
  clean(await findOne("smart_material_chunks", {
    material_id: materialId,
    chunk_index: index,
  }, { projection: { _id: 0, data: 1 } }));

export const removeChunks = async (materialId) => {
  const result = await deleteMany("smart_material_chunks", { material_id: materialId });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const deleteStaleChunks = async (before) => {
  const result = await deleteMany("smart_material_chunks", { created_at: { $lt: before } });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};
