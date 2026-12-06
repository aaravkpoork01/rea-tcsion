// Smart Material: the global PDF book library.
//
// Files are uploaded from the admin console in 2 MB base64 chunks and stored
// in the database, so they survive serverless deployments. Candidates read
// them in the built-in canvas viewer; they are never served as downloadable
// static files. The cover is either a custom image uploaded by the admin or a
// small image of the first PDF page.
import { badRequest, notFound, paymentRequired } from "../core/errors.mjs";
import { nowIso } from "../core/time.mjs";
import * as repo from "../db/repositories/smart-materials.repo.mjs";
import * as ordersRepo from "../db/repositories/smart-material-orders.repo.mjs";
import * as subjectsRepo from "../db/repositories/subjects.repo.mjs";

export const MATERIAL_MAX_BYTES = 50 * 1024 * 1024;
export const MATERIAL_CHUNK_BYTES = 2 * 1024 * 1024;

const CHUNK_MAX_BYTES = 3 * 1024 * 1024;
const MAX_CHUNKS = 64;
const COVER_MAX_BYTES = 600 * 1024;
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const COVER_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_PRICE_RUPEES = 100000;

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

/** Optional subject group. Blank means the candidate sees it under General. */
const subjectText = (value) => text(value, 80);

const coverText = (value) => {
  const cover = String(value || "").trim();
  if (!cover) return "";
  if (!COVER_RE.test(cover)) {
    throw badRequest("The cover image could not be read. Choose a PNG, JPEG or WebP image.");
  }
  const encoded = cover.slice(cover.indexOf(",") + 1).replace(/\s+/g, "");
  if (Buffer.from(encoded, "base64").length > COVER_MAX_BYTES) {
    throw badRequest("The cover image is too large. Choose an image under 600 KB.");
  }
  return cover;
};

const hasCover = (row) => (
  row.has_cover !== undefined ? Boolean(Number(row.has_cover)) : Boolean(row.cover)
);

const coverVersion = (row) => encodeURIComponent(row.updated_at || row.created_at || "");

const clampPercent = (value) => Math.min(100, Math.max(0, Number(value) || 0));

const priceOf = (row) => Math.max(0, Math.round(Number(row.price_paise) || 0));
const discountOf = (row) => clampPercent(row.discount_percent);

/** Price after the per-material percentage discount, in paise. */
export const finalPricePaise = (pricePaise, discountPercent) => {
  const price = Math.max(0, Math.round(Number(pricePaise) || 0));
  const discount = clampPercent(discountPercent);
  if (price <= 0) return 0;
  return Math.max(0, Math.round(price * (100 - discount) / 100));
};

const priceFromBody = (body, fallback) => {
  if (body.price === undefined && body.pricePaise === undefined) return fallback;
  if (body.pricePaise !== undefined) {
    const paise = Number(body.pricePaise);
    if (!Number.isFinite(paise) || paise < 0 || paise > MAX_PRICE_RUPEES * 100) {
      throw badRequest(`Enter a price between 0 and ${MAX_PRICE_RUPEES}.`);
    }
    return Math.round(paise);
  }
  const rupees = Number(body.price);
  if (!Number.isFinite(rupees) || rupees < 0 || rupees > MAX_PRICE_RUPEES) {
    throw badRequest(`Enter a price between 0 and ${MAX_PRICE_RUPEES}.`);
  }
  return Math.round(rupees * 100);
};

const discountFromBody = (body, fallback) => {
  if (body.discountPercent === undefined && body.discount === undefined) return fallback;
  const value = Number(body.discountPercent ?? body.discount);
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw badRequest("Enter a discount between 0 and 100 percent.");
  }
  return value;
};

/** Latest order per material and the set of owned materials for one candidate. */
async function candidateAccess(candidateId) {
  if (!candidateId) return { owned: new Set(), latestOrders: new Map() };
  const [purchases, orders] = await Promise.all([
    ordersRepo.listPurchasesForCandidate(candidateId),
    ordersRepo.listForCandidate(candidateId),
  ]);
  const latestOrders = new Map();
  for (const order of orders) {
    if (!latestOrders.has(order.material_id)) latestOrders.set(order.material_id, order);
  }
  return {
    owned: new Set(purchases.map((row) => row.material_id)),
    latestOrders,
  };
}

const accessFor = (row, access) => {
  const pricePaise = priceOf(row);
  const discountPercent = discountOf(row);
  const final = finalPricePaise(pricePaise, discountPercent);
  const owned = final <= 0 || access.owned.has(row.id);
  const latest = access.latestOrders.get(row.id) || null;
  const pending = latest && latest.status === "pending" ? latest : null;
  const rejected = latest && latest.status === "rejected" ? latest : null;
  return { pricePaise, discountPercent, final, owned, latest, pending, rejected };
};

const pricingDto = (row, access) => ({
  pricePaise: access.pricePaise,
  discountPercent: access.discountPercent,
  finalPricePaise: access.final,
  isFree: access.final <= 0,
});

const orderSummary = (order) => order ? {
  id: order.id,
  status: order.status,
  paymentReference: order.payment_reference || "",
  paymentNote: order.payment_note || "",
  rejectionReason: order.rejection_reason || "",
  createdAt: order.created_at || "",
  updatedAt: order.updated_at || "",
} : null;

const dto = (row, admin = false, extras = {}) => {
  const id = String(row.id || "");
  const access = extras.access || accessFor(row, { owned: new Set(), latestOrders: new Map() });
  return {
    id,
    name: row.name || "",
    subject: row.subject || "",
    fileName: row.file_name || "",
    mimeType: row.mime_type || "application/pdf",
    sizeBytes: Number(row.size_bytes) || 0,
    pageCount: Number(row.page_count) || 0,
    chunkCount: Number(row.chunk_count) || 0,
    sortOrder: Number(row.sort_order) || 0,
    ...pricingDto(row, access),
    ...(admin ? {
      purchases: Number(extras.purchases) || 0,
      pendingOrders: Number(extras.pendingOrders) || 0,
      approvedOrders: Number(extras.approvedOrders) || 0,
    } : {}),
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
    coverUrl: id && hasCover(row)
      ? `${admin ? "/api/admin" : "/IBA/api"}/smart-materials/${encodeURIComponent(id)}/cover?v=${coverVersion(row)}`
      : "",
  };
};

const publicDto = (row, access) => {
  const id = String(row.id || "");
  const pricing = pricingDto(row, access);
  return {
    id,
    name: row.name || "",
    subject: row.subject || "",
    pageCount: Number(row.page_count) || 0,
    sizeBytes: Number(row.size_bytes) || 0,
    ...pricing,
    locked: !access.owned,
    owned: access.owned,
    purchaseStatus: access.pending ? "pending"
      : access.rejected ? "rejected"
        : access.owned ? (pricing.isFree ? "free" : "owned")
          : "locked",
    pendingOrder: orderSummary(access.pending),
    rejectedOrder: orderSummary(access.rejected),
    coverUrl: id && hasCover(row)
      ? `/IBA/api/smart-materials/${encodeURIComponent(id)}/cover?v=${coverVersion(row)}`
      : "",
  };
};

async function rowFor(materialId) {
  const row = await repo.findById(materialIdFrom(materialId));
  if (!row) throw notFound("Smart Material not found.");
  return row;
}

/** Metadata for the candidate dashboard and the candidate library page. */
export async function publicList(candidateId = "") {
  const [rows, access] = await Promise.all([repo.listAll(), candidateAccess(candidateId)]);
  return rows.map((row) => publicDto(row, accessFor(row, access)));
}

/** Admin library with upload limits, cover URLs and sales counts. */
export async function list() {
  const [rows, purchases, orders, summary, materialSubjects, catalogSubjects] = await Promise.all([
    repo.listAll(),
    ordersRepo.purchaseCounts(),
    ordersRepo.orderCounts(),
    ordersRepo.summary(),
    repo.listSubjectNames(),
    subjectsRepo.list(),
  ]);
  const purchaseMap = new Map(purchases.map((row) => [row.material_id, Number(row.purchases) || 0]));
  const orderMap = new Map(orders.map((row) => [row.material_id, row]));
  const subjectNames = [...new Set([
    ...catalogSubjects.map((row) => String(row.name || "").trim()),
    ...materialSubjects.map((row) => String(row.subject || "").trim()),
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return {
    maxBytes: MATERIAL_MAX_BYTES,
    chunkBytes: MATERIAL_CHUNK_BYTES,
    summary,
    subjects: subjectNames,
    materials: rows.map((row) => dto(row, true, {
      purchases: purchaseMap.get(row.id) || 0,
      pendingOrders: Number(orderMap.get(row.id)?.pending_orders) || 0,
      approvedOrders: Number(orderMap.get(row.id)?.approved_orders) || 0,
    })),
  };
}

/** Store one staged base64 chunk. The material row is created on completion. */
export async function uploadChunk(materialId, body = {}) {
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
export async function completeUpload(materialId, body = {}, actor = "") {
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
    name: nameText(body.name),
    subject: subjectText(body.subject),
    fileName: safePdfName(body.fileName),
    mimeType: "application/pdf",
    sizeBytes: bytes,
    pageCount,
    chunkCount: chunks,
    cover: coverText(body.cover),
    pricePaise: priceFromBody(body, 0),
    discountPercent: discountFromBody(body, 0),
    sortOrder: await repo.nextSortOrder(),
    createdBy: text(actor, 80),
    createdAt: now,
    updatedAt: now,
  });

  return dto(await repo.findById(id), true);
}

/** Rename a book, move it to a subject, and/or change its cover, price and discount. */
export async function edit(materialId, body = {}) {
  const row = await rowFor(materialId);
  const name = body.name === undefined ? row.name : nameText(body.name);
  const subject = body.subject === undefined ? (row.subject || "") : subjectText(body.subject);
  const cover = body.cover === undefined ? row.cover : coverText(body.cover);
  const pricePaise = priceFromBody(body, priceOf(row));
  const discountPercent = discountFromBody(body, discountOf(row));
  await repo.updateDetails(row.id, name, subject, cover, pricePaise, discountPercent, nowIso());
  return dto(await repo.findById(row.id), true);
}

export async function remove(materialId) {
  const row = await rowFor(materialId);
  await repo.removeChunks(row.id);
  await ordersRepo.removeForMaterial(row.id);
  await repo.remove(row.id);
  return { id: row.id, removed: true };
}

/** Candidate library: every book, with its price and this candidate's access. */
export async function candidateLibrary(candidateId = "") {
  return { materials: await publicList(candidateId) };
}

export async function candidateMaterial(materialId, candidateId = "") {
  const row = await rowFor(materialId);
  const access = accessFor(row, await candidateAccess(candidateId));
  return publicDto(row, access);
}

/** Candidate PDF plan; paid books require an approved purchase. */
export async function candidateFilePlan(materialId, candidateId = "") {
  const row = await rowFor(materialId);
  const access = accessFor(row, await candidateAccess(candidateId));
  if (!access.owned) {
    throw paymentRequired("Buy this Smart Material to read it.", {
      materialId: row.id,
      pricePaise: access.final,
      discountPercent: access.discountPercent,
    });
  }
  return planFromRow(row);
}

/** Resolve the stored cover data URL into bytes for the image endpoint. */
export async function cover(materialId, _admin = false) {
  const row = await rowFor(materialId);
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(row.cover || ""));
  if (!match) throw notFound("This material has no cover image.");
  return {
    mimeType: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
    bytes: Buffer.from(match[2].replace(/\s+/g, ""), "base64"),
  };
}

const planFromRow = (row) => ({
  id: row.id,
  fileName: row.file_name || "smart-material.pdf",
  mimeType: row.mime_type || "application/pdf",
  sizeBytes: Number(row.size_bytes) || 0,
  chunkCount: Number(row.chunk_count) || 0,
});

export async function filePlan(materialId, _admin = false) {
  return planFromRow(await rowFor(materialId));
}

export const fileChunk = (materialId, index) => repo.getChunk(materialId, index);
