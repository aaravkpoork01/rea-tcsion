// Downloadable installers for Windows, macOS, Android and iOS.
//
// The installed web app (PWA) is the primary cross-platform app and updates
// with the site. These records are optional native installers an administrator
// can upload or link from the landing-page settings.
import { badRequest, notFound } from "../core/errors.mjs";
import { nowIso } from "../core/time.mjs";
import * as repo from "../db/repositories/app-downloads.repo.mjs";
import * as windowsInstaller from "./windows-installer.service.mjs";

export const APP_MAX_BYTES = 512 * 1024 * 1024;
export const APP_CHUNK_BYTES = 2 * 1024 * 1024;

const CHUNK_MAX_BYTES = 3 * 1024 * 1024;
const MAX_CHUNKS = 4096;
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;
const UPLOAD_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

export const APP_PLATFORMS = Object.freeze([
  {
    key: "windows",
    label: "Windows",
    shortLabel: "Windows",
    hint: "Windows 10 or later",
    files: ".exe, .msi, .msix, .appx or .zip",
  },
  {
    key: "macos",
    label: "macOS",
    shortLabel: "Mac",
    hint: "macOS 11 or later",
    files: ".dmg, .pkg or .zip",
  },
  {
    key: "android",
    label: "Android",
    shortLabel: "Android",
    hint: "Android 8 or later",
    files: ".apk, .aab or .zip",
  },
  {
    key: "ios",
    label: "iOS",
    shortLabel: "iPhone / iPad",
    hint: "iOS 15 or later",
    files: ".ipa or .zip",
  },
]);

const PLATFORM_MAP = new Map(APP_PLATFORMS.map((platform) => [platform.key, platform]));

const WEB_APPS = Object.freeze([
  {
    key: "candidate",
    label: "Candidate web app",
    shortLabel: "Candidate",
    hint: "Candidate dashboard, assessments, results and Smart Material",
    description: "The installable candidate app. Open the download page for Windows, Mac, Android and iPhone install instructions, or download the ready-made shortcut package.",
    openUrl: "/download.html",
    openLabel: "Open candidate download page",
    downloadUrl: "/IBA/api/web-apps/candidate/download",
    restricted: false,
  },
  {
    key: "admin",
    label: "Admin web app",
    shortLabel: "Admin",
    hint: "Admin console — administrator sign-in required",
    description: "The admin console as an installable app. This package can only be downloaded by signed-in administrators.",
    openUrl: "/admin/",
    openLabel: "Open admin console",
    downloadUrl: "/api/admin/web-apps/admin/download",
    restricted: true,
  },
]);

const EXTENSIONS = Object.freeze({
  windows: [".exe", ".msi", ".msix", ".appx", ".zip"],
  macos: [".dmg", ".pkg", ".zip"],
  android: [".apk", ".aab", ".zip"],
  ios: [".ipa", ".zip"],
});

const MIME_BY_EXTENSION = Object.freeze({
  ".exe": "application/vnd.microsoft.portable-executable",
  ".msi": "application/x-msi",
  ".msix": "application/msix",
  ".appx": "application/appx",
  ".dmg": "application/x-apple-diskimage",
  ".pkg": "application/vnd.apple.installer+xml",
  ".apk": "application/vnd.android.package-archive",
  ".aab": "application/octet-stream",
  ".ipa": "application/octet-stream",
  ".zip": "application/zip",
});

const text = (value, max = 300) => String(value ?? "")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

const integer = (value, fallback = NaN) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : fallback;
};

const platformFor = (value) => {
  const platform = PLATFORM_MAP.get(String(value || "").trim().toLowerCase());
  if (!platform) throw notFound("Unknown app platform.");
  return platform;
};

const extensionOf = (fileName) => {
  const match = /(\.[A-Za-z0-9]+)$/.exec(fileName);
  return match ? match[1].toLowerCase() : "";
};

const safeFileName = (value, platform) => {
  const raw = String(value || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f"]/g, "")
    .replace(/[^A-Za-z0-9._ ()-]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  if (!raw) throw badRequest("Choose an installer file.");
  const extension = extensionOf(raw);
  if (!EXTENSIONS[platform.key].includes(extension)) {
    throw badRequest(`${platform.label} files must be ${platform.files}.`);
  }
  return raw;
};

const mimeFor = (fileName) =>
  MIME_BY_EXTENSION[extensionOf(fileName)] || "application/octet-stream";

const versionText = (value) => text(value, 40);
const notesText = (value) => text(value, 300);

export function normaliseExternalUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (raw.length > 2048) throw badRequest("That download link is too long.");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest("Enter a valid http(s) download link.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw badRequest("Download links must use https://. Local development links may use http://localhost.");
  }
  if (url.username || url.password) {
    throw badRequest("Download links cannot contain a username or password.");
  }
  return url.toString();
}

function uploadIdFrom(value) {
  const uploadId = String(value || "").trim();
  if (!UPLOAD_ID_RE.test(uploadId)) throw badRequest("Invalid upload id. Please retry the upload.");
  return uploadId;
}

function platformDto(platform, row) {
  const hasFile = Boolean(row?.upload_id && row?.file_name);
  const hasLink = Boolean(row?.external_url);
  return {
    key: platform.key,
    label: platform.label,
    shortLabel: platform.shortLabel,
    hint: platform.hint,
    files: platform.files,
    available: hasFile || hasLink,
    source: hasLink ? "link" : hasFile ? "file" : "",
    fileName: row?.file_name || "",
    sizeBytes: Number(row?.size_bytes || 0),
    version: row?.version || "",
    notes: row?.notes || "",
    updatedAt: row?.updated_at || "",
    updatedBy: row?.updated_by || "",
    hasFile,
    externalUrl: row?.external_url || "",
    downloadUrl: hasFile || hasLink ? `/IBA/api/apps/${platform.key}/download` : "",
  };
}

/** Public list. Never includes the internal upload id or storage details. */
export async function publicApps() {
  const rows = await repo.list();
  const byPlatform = new Map(rows.map((row) => [row.platform, row]));
  return {
    apps: APP_PLATFORMS.map((platform) => {
      const dto = platformDto(platform, byPlatform.get(platform.key));
      // Windows always has a built-in shortcut installer. It works in any
      // browser (including Firefox) and is used until an administrator
      // publishes a native installer for the platform.
      const fallback = platform.key === "windows" && !dto.available;
      const info = fallback ? windowsInstaller.windowsInstallerInfo() : null;
      return {
        key: dto.key,
        label: dto.label,
        shortLabel: dto.shortLabel,
        hint: dto.hint,
        available: dto.available || Boolean(fallback),
        source: dto.source || (fallback ? "shortcut" : ""),
        fileName: dto.fileName || (info ? info.fileName : ""),
        sizeBytes: dto.sizeBytes,
        version: dto.version || (info ? info.version : ""),
        notes: dto.notes || (info ? info.notes : ""),
        updatedAt: dto.updatedAt,
        downloadUrl: dto.downloadUrl || (fallback ? `/IBA/api/apps/${platform.key}/download` : ""),
      };
    }),
    maxBytes: APP_MAX_BYTES,
  };
}

/** Built-in web app packages: candidate (public) and admin (admin-only). */
function webAppDtos() {
  return WEB_APPS.map((app) => {
    const info = app.key === "admin"
      ? windowsInstaller.adminWebAppInfo()
      : windowsInstaller.candidateWebAppInfo();
    return {
      ...app,
      fileName: info.fileName,
      version: info.version,
      notes: info.notes,
    };
  });
}

/** Admin list: metadata plus the optional external link, no upload ids. */
export async function adminApps() {
  const rows = await repo.list();
  const byPlatform = new Map(rows.map((row) => [row.platform, row]));
  return {
    platforms: APP_PLATFORMS.map((platform) => {
      const dto = platformDto(platform, byPlatform.get(platform.key));
      const fallback = platform.key === "windows" && !dto.available;
      const info = fallback ? windowsInstaller.windowsInstallerInfo() : null;
      return {
        ...dto,
        available: dto.available || Boolean(fallback),
        source: dto.source || (fallback ? "shortcut" : ""),
        fileName: dto.fileName || (info ? info.fileName : ""),
        version: dto.version || (info ? info.version : ""),
        notes: dto.notes || (info ? info.notes : ""),
        downloadUrl: dto.downloadUrl || (fallback ? `/IBA/api/apps/${platform.key}/download` : ""),
      };
    }),
    webApps: webAppDtos(),
    maxBytes: APP_MAX_BYTES,
    chunkBytes: APP_CHUNK_BYTES,
  };
}

/** Store one base64 chunk. The first chunk clears abandoned staging uploads. */
export async function uploadChunk(platformKey, body = {}) {
  const platform = platformFor(platformKey);
  const uploadId = uploadIdFrom(body.uploadId);
  const index = integer(body.index, -1);
  const totalChunks = integer(body.totalChunks, 0);
  const totalSize = integer(body.totalSize, 0);

  if (index < 0) throw badRequest("Invalid chunk index.");
  if (totalChunks < 1 || totalChunks > MAX_CHUNKS) throw badRequest("That installer has too many chunks.");
  if (index >= totalChunks) throw badRequest("Chunk index is outside the upload.");
  if (totalSize < 1 || totalSize > APP_MAX_BYTES) {
    throw badRequest(`Installers must be between 1 byte and ${Math.round(APP_MAX_BYTES / (1024 * 1024))} MB.`);
  }

  // Validate the name on the first request so a bad pick fails immediately.
  safeFileName(body.fileName, platform);

  const encoded = String(body.data || "").replace(/\s+/g, "");
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw badRequest("The upload chunk is not valid base64.");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length) throw badRequest("That upload chunk is empty.");
  if (bytes.length > CHUNK_MAX_BYTES) {
    throw badRequest("Upload chunks must be 2 MB or smaller.");
  }

  if (index === 0) {
    await repo.deleteStaleChunks(platform.key, new Date(Date.now() - STALE_UPLOAD_MS).toISOString());
  }

  await repo.upsertChunk({
    platform: platform.key,
    uploadId,
    index,
    sizeBytes: bytes.length,
    data: encoded,
    createdAt: nowIso(),
  });

  return { platform: platform.key, index, receivedBytes: bytes.length, totalChunks };
}

/** Promote a complete chunk set to the active download for this platform. */
export async function completeUpload(platformKey, body = {}, actor = "") {
  const platform = platformFor(platformKey);
  const uploadId = uploadIdFrom(body.uploadId);
  const stats = await repo.chunkStats(platform.key, uploadId);
  const chunks = Number(stats?.chunks || 0);
  const bytes = Number(stats?.bytes || 0);
  const first = Number(stats?.min_index ?? -1);
  const last = Number(stats?.max_index ?? -1);

  if (!chunks) throw badRequest("No uploaded chunks were found. Please upload the file again.");
  if (chunks > MAX_CHUNKS) throw badRequest("That installer has too many chunks.");
  if (first !== 0 || last !== chunks - 1 || Number.isFinite(Number(body.totalChunks)) && chunks !== Number(body.totalChunks)) {
    throw badRequest("The upload is incomplete. Please upload the file again.");
  }
  if (bytes < 1 || bytes > APP_MAX_BYTES) {
    throw badRequest(`Installers must be smaller than ${Math.round(APP_MAX_BYTES / (1024 * 1024))} MB.`);
  }
  if (Number.isFinite(Number(body.totalSize)) && Number(body.totalSize) !== bytes) {
    throw badRequest("The uploaded file size did not match. Please upload the file again.");
  }

  const fileName = safeFileName(body.fileName, platform);
  const updatedAt = nowIso();
  await repo.saveFile({
    platform: platform.key,
    fileName,
    mimeType: mimeFor(fileName),
    sizeBytes: bytes,
    chunkCount: chunks,
    uploadId,
    version: versionText(body.version),
    notes: notesText(body.notes),
    updatedBy: text(actor, 80),
    updatedAt,
  });
  // The old release keeps serving until saveFile returns. Delete against the
  // release recorded in the table (not this request's id) so two simultaneous
  // uploads can never delete the chunks of the file that is actually active.
  const row = await repo.findByPlatform(platform.key);
  await repo.deleteOtherUploads(platform.key, row.upload_id);
  return platformDto(platform, row);
}

/** Save the version/notes/external link without replacing the stored file. */
export async function saveMetadata(platformKey, body = {}, actor = "") {
  const platform = platformFor(platformKey);
  const externalUrl = normaliseExternalUrl(body.externalUrl);
  await repo.saveMetadata({
    platform: platform.key,
    externalUrl,
    version: versionText(body.version),
    notes: notesText(body.notes),
    updatedBy: text(actor, 80),
    updatedAt: nowIso(),
  });
  const row = await repo.findByPlatform(platform.key);
  return platformDto(platform, row);
}

export async function remove(platformKey) {
  const platform = platformFor(platformKey);
  await repo.deleteChunksForPlatform(platform.key);
  await repo.remove(platform.key);
  return { platform: platform.key, removed: true };
}

/** Resolve what the public download endpoint should send. */
export async function downloadPlan(platformKey) {
  const platform = platformFor(platformKey);
  const row = await repo.findByPlatform(platform.key);
  if (row?.external_url) {
    return { kind: "redirect", url: row.external_url, fileName: row.file_name || `${platform.key}-app` };
  }
  if (row?.upload_id && row?.file_name && Number(row.chunk_count) >= 1) {
    return {
      kind: "stream",
      platform: platform.key,
      uploadId: row.upload_id,
      fileName: row.file_name,
      mimeType: row.mime_type || "application/octet-stream",
      sizeBytes: Number(row.size_bytes || 0),
      chunkCount: Number(row.chunk_count || 0),
      version: row.version || "",
    };
  }
  if (platform.key === "windows") {
    return { kind: "shortcut", platform: "windows", fileName: windowsInstaller.windowsInstallerInfo().fileName };
  }
  throw notFound("This app download is not available yet.");
}

export const downloadChunk = (plan, index) =>
  repo.getChunk(plan.platform, plan.uploadId, index);
