// Smart Material orders and permanent purchase entitlements.
//
// An order is the candidate's claim that a UPI payment was made. It stays
// `pending` until an administrator approves or rejects it. Approval inserts a
// purchase row, which is the only thing that unlocks a paid PDF.
import { clean, deleteMany, find, findOne, insertOne, updateOne } from "../mongo.mjs";

const ORDER_PROJECTION = {
  _id: 0,
  id: 1,
  material_id: 1,
  candidate_id: 1,
  list_price_paise: 1,
  discount_percent: 1,
  amount_paise: 1,
  status: 1,
  payment_reference: 1,
  payment_note: 1,
  rejection_reason: 1,
  reviewed_by: 1,
  reviewed_at: 1,
  created_at: 1,
  updated_at: 1,
};

export const insert = async (row) => {
  await insertOne("smart_material_orders", {
    id: row.id,
    material_id: row.materialId,
    candidate_id: row.candidateId,
    list_price_paise: row.listPricePaise,
    discount_percent: row.discountPercent,
    amount_paise: row.amountPaise,
    status: row.status,
    payment_reference: row.paymentReference,
    payment_note: row.paymentNote,
    rejection_reason: row.rejectionReason,
    reviewed_by: row.reviewedBy,
    reviewed_at: row.reviewedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const findById = async (id) =>
  clean(await findOne("smart_material_orders", { id }, { projection: ORDER_PROJECTION }));

export const findPending = async (candidateId, materialId) =>
  clean(await findOne("smart_material_orders", {
    candidate_id: candidateId,
    material_id: materialId,
    status: "pending",
  }, { projection: ORDER_PROJECTION, sort: { created_at: -1 } }));

export const listForCandidate = async (candidateId) =>
  find("smart_material_orders", { candidate_id: candidateId }, {
    projection: ORDER_PROJECTION,
    sort: { created_at: -1 },
  });

export const listAdmin = async ({ status = "", limit = 100, offset = 0 } = {}) => {
  const filter = status ? { status } : {};
  const rows = await find("smart_material_orders", filter, { projection: { _id: 0 } });
  const [materials, candidates] = await Promise.all([
    find("smart_materials", {}, { projection: { _id: 0, id: 1, name: 1 } }),
    find("candidates", {}, { projection: { _id: 0, id: 1, name: 1, login: 1 } }),
  ]);
  const materialNames = new Map(materials.map((row) => [row.id, row.name]));
  const candidateRows = new Map(candidates.map((row) => [row.id, row]));

  rows.sort((a, b) => {
    const left = a.status === "pending" ? 0 : 1;
    const right = b.status === "pending" ? 0 : 1;
    if (left !== right) return left - right;
    return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  });

  const start = Math.max(0, Number(offset) || 0);
  const size = Math.max(1, Number(limit) || 100);
  return rows.slice(start, start + size).map((row) => ({
    ...row,
    material_name: materialNames.get(row.material_id) ?? null,
    candidate_name: candidateRows.get(row.candidate_id)?.name ?? null,
    candidate_login: candidateRows.get(row.candidate_id)?.login ?? null,
  }));
};

export const summary = async () => {
  const rows = await find("smart_material_orders", {}, {
    projection: { _id: 0, status: 1, amount_paise: 1 },
  });
  const result = { pending: 0, approved: 0, rejected: 0, revenuePaise: 0 };
  for (const row of rows) {
    if (row.status === "pending") result.pending += 1;
    if (row.status === "approved") {
      result.approved += 1;
      result.revenuePaise += Number(row.amount_paise) || 0;
    }
    if (row.status === "rejected") result.rejected += 1;
  }
  return result;
};

export const updateReference = async (id, reference, note, updatedAt) => {
  const result = await updateOne("smart_material_orders", { id, status: "pending" }, {
    $set: {
      payment_reference: reference,
      payment_note: note,
      updated_at: updatedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const markApproved = async (id, reviewedBy, reviewedAt) => {
  const result = await updateOne("smart_material_orders", { id }, {
    $set: {
      status: "approved",
      rejection_reason: "",
      reviewed_by: reviewedBy,
      reviewed_at: reviewedAt,
      updated_at: reviewedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const markRejected = async (id, reason, reviewedBy, reviewedAt) => {
  const result = await updateOne("smart_material_orders", { id }, {
    $set: {
      status: "rejected",
      rejection_reason: reason,
      reviewed_by: reviewedBy,
      reviewed_at: reviewedAt,
      updated_at: reviewedAt,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const hasPurchase = async (materialId, candidateId) =>
  Boolean(await findOne("smart_material_purchases", { material_id: materialId, candidate_id: candidateId }));

export const listPurchasesForCandidate = async (candidateId) =>
  find("smart_material_purchases", { candidate_id: candidateId }, {
    projection: { _id: 0, material_id: 1, order_id: 1, granted_by: 1, created_at: 1 },
  });

export const grantPurchase = async ({ materialId, candidateId, orderId, grantedBy, createdAt }) => {
  const result = await updateOne(
    "smart_material_purchases",
    { material_id: materialId, candidate_id: candidateId },
    {
      $setOnInsert: {
        material_id: materialId,
        candidate_id: candidateId,
        order_id: orderId,
        granted_by: grantedBy,
        created_at: createdAt,
      },
    },
    { upsert: true },
  );
  return { changes: result.upsertedCount || 0, lastInsertRowid: null };
};

/** Purchases per material for the admin library table. */
export const purchaseCounts = async () => {
  const rows = await find("smart_material_purchases", {}, { projection: { _id: 0, material_id: 1 } });
  const counts = new Map();
  for (const row of rows) counts.set(row.material_id, (counts.get(row.material_id) || 0) + 1);
  return [...counts.entries()].map(([material_id, purchases]) => ({ material_id, purchases }));
};

/** Order counts per material for the admin library table. */
export const orderCounts = async () => {
  const rows = await find("smart_material_orders", {}, {
    projection: { _id: 0, material_id: 1, status: 1 },
  });
  const counts = new Map();
  for (const row of rows) {
    const entry = counts.get(row.material_id) || { material_id: row.material_id, pending_orders: 0, approved_orders: 0 };
    if (row.status === "pending") entry.pending_orders += 1;
    if (row.status === "approved") entry.approved_orders += 1;
    counts.set(row.material_id, entry);
  }
  return [...counts.values()];
};

/** Deleting a book also removes its sales history and entitlements. */
export const removeForMaterial = async (materialId) => {
  await deleteMany("smart_material_orders", { material_id: materialId });
  await deleteMany("smart_material_purchases", { material_id: materialId });
  return { changes: 1, lastInsertRowid: null };
};
