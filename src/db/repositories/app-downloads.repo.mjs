// Downloadable app installers: metadata plus chunked binary storage.
//
// A file is uploaded in 2 MB chunks. Every chunk carries an upload id, so a
// new release can be staged while the previous release keeps serving until the
// final chunk is committed. The active upload id never leaves the server.
import { clean, cleanAll, deleteMany, find, findOne, updateOne } from "../mongo.mjs";

export const list = async () =>
  cleanAll(await find("app_downloads", {}, { projection: { _id: 0 }, sort: { platform: 1 } }));

export const findByPlatform = async (platform) =>
  clean(await findOne("app_downloads", { platform }));

export const upsertChunk = async (row) => {
  const result = await updateOne(
    "app_download_chunks",
    { platform: row.platform, upload_id: row.uploadId, chunk_index: row.index },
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

export const chunkStats = async (platform, uploadId) => {
  const rows = await find("app_download_chunks", { platform, upload_id: uploadId }, {
    projection: { _id: 0, size_bytes: 1, chunk_index: 1 },
  });
  if (!rows.length) {
    return { chunks: 0, bytes: 0, min_index: null, max_index: null };
  }
  return {
    chunks: rows.length,
    bytes: rows.reduce((sum, row) => sum + (Number(row.size_bytes) || 0), 0),
    min_index: Math.min(...rows.map((row) => Number(row.chunk_index))),
    max_index: Math.max(...rows.map((row) => Number(row.chunk_index))),
  };
};

export const getChunk = async (platform, uploadId, index) =>
  clean(await findOne("app_download_chunks", {
    platform,
    upload_id: uploadId,
    chunk_index: index,
  }, { projection: { _id: 0, data: 1 } }));

/** Remove staged/old uploads for one platform, keeping the active release. */
export const deleteOtherUploads = async (platform, uploadId) => {
  const result = await deleteMany("app_download_chunks", { platform, upload_id: { $ne: uploadId } });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const deleteChunksForPlatform = async (platform) => {
  const result = await deleteMany("app_download_chunks", { platform });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const deleteStaleChunks = async (platform, before) => {
  const result = await deleteMany("app_download_chunks", { platform, created_at: { $lt: before } });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const remove = async (platform) => {
  const result = await deleteMany("app_downloads", { platform });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

/** Update editable metadata without touching an existing stored file. */
export const saveMetadata = async (row) => {
  const result = await updateOne(
    "app_downloads",
    { platform: row.platform },
    {
      $set: {
        external_url: row.externalUrl,
        version: row.version,
        notes: row.notes,
        updated_by: row.updatedBy,
        updated_at: row.updatedAt,
      },
      $setOnInsert: {
        file_name: "",
        mime_type: "application/octet-stream",
        size_bytes: 0,
        chunk_count: 0,
        upload_id: "",
      },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};

/** Make a fully uploaded chunk set the active file for this platform. */
export const saveFile = async (row) => {
  const result = await updateOne(
    "app_downloads",
    { platform: row.platform },
    {
      $set: {
        file_name: row.fileName,
        mime_type: row.mimeType,
        size_bytes: row.sizeBytes,
        chunk_count: row.chunkCount,
        upload_id: row.uploadId,
        external_url: "",
        version: row.version,
        notes: row.notes,
        updated_by: row.updatedBy,
        updated_at: row.updatedAt,
      },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || result.modifiedCount || 0, lastInsertRowid: null };
};
