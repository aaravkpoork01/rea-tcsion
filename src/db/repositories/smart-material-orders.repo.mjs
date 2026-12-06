// Smart Material orders and permanent purchase entitlements.
//
// An order is the candidate's claim that a UPI payment was made. It stays
// `pending` until an administrator approves or rejects it. Approval inserts a
// purchase row, which is the only thing that unlocks a paid PDF.
import { all, one, run } from "../connection.mjs";

const ORDER_COLUMNS = `id, material_id, candidate_id, list_price_paise,
  discount_percent, amount_paise, status, payment_reference, payment_note,
  rejection_reason, reviewed_by, reviewed_at, created_at, updated_at`;

export const insert = async (row) =>
  run(`INSERT INTO smart_material_orders
      (id, material_id, candidate_id, list_price_paise, discount_percent,
       amount_paise, status, payment_reference, payment_note, rejection_reason,
       reviewed_by, reviewed_at, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  row.id, row.materialId, row.candidateId, row.listPricePaise,
  row.discountPercent, row.amountPaise, row.status, row.paymentReference,
  row.paymentNote, row.rejectionReason, row.reviewedBy, row.reviewedAt,
  row.createdAt, row.updatedAt);

export const findById = async (id) =>
  one(`SELECT ${ORDER_COLUMNS} FROM smart_material_orders WHERE id = ?`, id);

export const findPending = async (candidateId, materialId) =>
  one(`SELECT ${ORDER_COLUMNS} FROM smart_material_orders
       WHERE candidate_id = ? AND material_id = ? AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`, candidateId, materialId);

export const listForCandidate = async (candidateId) =>
  all(`SELECT ${ORDER_COLUMNS} FROM smart_material_orders
       WHERE candidate_id = ? ORDER BY created_at DESC`, candidateId);

export const listAdmin = async ({ status = "", limit = 100, offset = 0 } = {}) => {
  const where = status ? "WHERE o.status = ?" : "";
  const params = status ? [status] : [];
  return all(`SELECT o.*, m.name AS material_name,
                     c.name AS candidate_name, c.login AS candidate_login
              FROM smart_material_orders o
              LEFT JOIN smart_materials m ON m.id = o.material_id
              LEFT JOIN candidates c ON c.id = o.candidate_id
              ${where}
              ORDER BY CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END,
                       o.created_at DESC
              LIMIT ? OFFSET ?`, ...params, limit, offset);
};

export const summary = async () => {
  const row = await one(`SELECT
      COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
      COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
      COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
      COALESCE(SUM(CASE WHEN status = 'approved' THEN amount_paise ELSE 0 END), 0) AS revenue_paise
    FROM smart_material_orders`);
  return {
    pending: Number(row?.pending) || 0,
    approved: Number(row?.approved) || 0,
    rejected: Number(row?.rejected) || 0,
    revenuePaise: Number(row?.revenue_paise) || 0,
  };
};

export const updateReference = async (id, reference, note, updatedAt) =>
  run(`UPDATE smart_material_orders
       SET payment_reference = ?, payment_note = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
  reference, note, updatedAt, id);

export const markApproved = async (id, reviewedBy, reviewedAt) =>
  run(`UPDATE smart_material_orders
       SET status = 'approved', rejection_reason = '', reviewed_by = ?,
           reviewed_at = ?, updated_at = ?
       WHERE id = ?`, reviewedBy, reviewedAt, reviewedAt, id);

export const markRejected = async (id, reason, reviewedBy, reviewedAt) =>
  run(`UPDATE smart_material_orders
       SET status = 'rejected', rejection_reason = ?, reviewed_by = ?,
           reviewed_at = ?, updated_at = ?
       WHERE id = ?`, reason, reviewedBy, reviewedAt, reviewedAt, id);

export const hasPurchase = async (materialId, candidateId) =>
  Boolean(await one(
    "SELECT 1 AS owned FROM smart_material_purchases WHERE material_id = ? AND candidate_id = ?",
    materialId, candidateId,
  ));

export const listPurchasesForCandidate = async (candidateId) =>
  all(`SELECT material_id, order_id, granted_by, created_at
       FROM smart_material_purchases WHERE candidate_id = ?`, candidateId);

export const grantPurchase = async ({ materialId, candidateId, orderId, grantedBy, createdAt }) =>
  run(`INSERT INTO smart_material_purchases
      (material_id, candidate_id, order_id, granted_by, created_at)
      VALUES (?,?,?,?,?)
      ON CONFLICT(material_id, candidate_id) DO NOTHING`,
  materialId, candidateId, orderId, grantedBy, createdAt);

/** Purchases per material for the admin library table. */
export const purchaseCounts = async () =>
  all(`SELECT material_id, COUNT(*) AS purchases
       FROM smart_material_purchases GROUP BY material_id`);

/** Order counts per material for the admin library table. */
export const orderCounts = async () =>
  all(`SELECT material_id,
              SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
              SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_orders
       FROM smart_material_orders GROUP BY material_id`);

/** Deleting a book also removes its sales history and entitlements. */
export const removeForMaterial = async (materialId) => {
  await run("DELETE FROM smart_material_orders WHERE material_id = ?", materialId);
  await run("DELETE FROM smart_material_purchases WHERE material_id = ?", materialId);
};
