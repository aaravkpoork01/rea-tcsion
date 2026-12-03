// Downloadable app installers: metadata plus chunked binary storage.
//
// A file is uploaded in 2 MB chunks. Every chunk carries an upload id, so a
// new release can be staged while the previous release keeps serving until the
// final chunk is committed. The active upload id never leaves the server.
import { all, one, run } from "../connection.mjs";

export const list = async () =>
  all("SELECT * FROM app_downloads ORDER BY platform");

export const findByPlatform = async (platform) =>
  one("SELECT * FROM app_downloads WHERE platform = ?", platform);

export const upsertChunk = async (row) =>
  run(`INSERT INTO app_download_chunks
      (platform, upload_id, chunk_index, size_bytes, data, created_at)
      VALUES (?,?,?,?,?,?)
      ON CONFLICT(platform, upload_id, chunk_index) DO UPDATE SET
        size_bytes = excluded.size_bytes,
        data = excluded.data,
        created_at = excluded.created_at`,
  row.platform, row.uploadId, row.index, row.sizeBytes, row.data, row.createdAt);

export const chunkStats = async (platform, uploadId) =>
  one(`SELECT COUNT(*) AS chunks,
              COALESCE(SUM(size_bytes), 0) AS bytes,
              MIN(chunk_index) AS min_index,
              MAX(chunk_index) AS max_index
       FROM app_download_chunks
       WHERE platform = ? AND upload_id = ?`, platform, uploadId);

export const getChunk = async (platform, uploadId, index) =>
  one(`SELECT data FROM app_download_chunks
       WHERE platform = ? AND upload_id = ? AND chunk_index = ?`,
  platform, uploadId, index);

/** Remove staged/old uploads for one platform, keeping the active release. */
export const deleteOtherUploads = async (platform, uploadId) =>
  run("DELETE FROM app_download_chunks WHERE platform = ? AND upload_id <> ?", platform, uploadId);

export const deleteChunksForPlatform = async (platform) =>
  run("DELETE FROM app_download_chunks WHERE platform = ?", platform);

export const deleteStaleChunks = async (platform, before) =>
  run("DELETE FROM app_download_chunks WHERE platform = ? AND created_at < ?", platform, before);

export const remove = async (platform) =>
  run("DELETE FROM app_downloads WHERE platform = ?", platform);

/** Update editable metadata without touching an existing stored file. */
export const saveMetadata = async (row) =>
  run(`INSERT INTO app_downloads
      (platform, file_name, mime_type, size_bytes, chunk_count, upload_id,
       external_url, version, notes, updated_by, updated_at)
      VALUES (?, '', 'application/octet-stream', 0, 0, '', ?, ?, ?, ?, ?)
      ON CONFLICT(platform) DO UPDATE SET
        external_url = excluded.external_url,
        version = excluded.version,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`,
  row.platform, row.externalUrl, row.version, row.notes, row.updatedBy, row.updatedAt);

/** Make a fully uploaded chunk set the active file for this platform. */
export const saveFile = async (row) =>
  run(`INSERT INTO app_downloads
      (platform, file_name, mime_type, size_bytes, chunk_count, upload_id,
       external_url, version, notes, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)
      ON CONFLICT(platform) DO UPDATE SET
        file_name = excluded.file_name,
        mime_type = excluded.mime_type,
        size_bytes = excluded.size_bytes,
        chunk_count = excluded.chunk_count,
        upload_id = excluded.upload_id,
        external_url = '',
        version = excluded.version,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`,
  row.platform, row.fileName, row.mimeType, row.sizeBytes, row.chunkCount, row.uploadId,
  row.version, row.notes, row.updatedBy, row.updatedAt);
