// Smart Material checkout and manual payment review.
//
// The candidate pays the administrator's UPI QR out of band and submits the
// UPI reference. The order stays pending until an administrator approves it;
// approval writes the permanent purchase entitlement.
import { badRequest, conflict, notFound, unauthorized } from "../core/errors.mjs";
import { newId } from "../core/crypto.mjs";
import { nowIso } from "../core/time.mjs";
import * as materialsRepo from "../db/repositories/smart-materials.repo.mjs";
import * as ordersRepo from "../db/repositories/smart-material-orders.repo.mjs";
import { finalPricePaise } from "./smart-materials.service.mjs";

const STATUSES = new Set(["pending", "approved", "rejected"]);

const text = (value, max = 160) => String(value ?? "")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

const clampPercent = (value) => Math.min(100, Math.max(0, Number(value) || 0));

const referenceText = (value) => {
  const reference = text(value, 100);
  if (!reference) throw badRequest("Enter the UPI transaction reference (UTR) shown in your payment app.");
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{3,99}$/.test(reference)) {
    throw badRequest("Enter a valid UPI reference using letters, numbers, spaces, dots, dashes or slashes.");
  }
  return reference;
};

const orderDto = (row) => row ? {
  id: row.id,
  materialId: row.material_id,
  materialName: row.material_name || "",
  candidateId: row.candidate_id,
  candidateName: row.candidate_name || "",
  candidateLogin: row.candidate_login || "",
  listPricePaise: Number(row.list_price_paise) || 0,
  discountPercent: clampPercent(row.discount_percent),
  amountPaise: Number(row.amount_paise) || 0,
  status: row.status || "pending",
  paymentReference: row.payment_reference || "",
  paymentNote: row.payment_note || "",
  rejectionReason: row.rejection_reason || "",
  reviewedBy: row.reviewed_by || "",
  reviewedAt: row.reviewed_at || "",
  createdAt: row.created_at || "",
  updatedAt: row.updated_at || "",
} : null;

/**
 * Create a pending order, or refresh the reference on an existing pending
 * order. The amount is always calculated on the server from the stored price.
 */
export async function checkout(materialId, candidateId, body = {}) {
  if (!candidateId) throw unauthorized("Sign in to buy Smart Material.");
  const material = await materialsRepo.findById(String(materialId || ""));
  if (!material) throw notFound("Smart Material not found.");

  const listPricePaise = Math.max(0, Math.round(Number(material.price_paise) || 0));
  const discountPercent = clampPercent(material.discount_percent);
  const amountPaise = finalPricePaise(listPricePaise, discountPercent);
  if (amountPaise <= 0) {
    throw badRequest("This Smart Material is free. Open it directly from the library.");
  }
  if (await ordersRepo.hasPurchase(material.id, candidateId)) {
    throw conflict("You already own this Smart Material.");
  }

  const reference = referenceText(body.paymentReference ?? body.reference);
  const note = text(body.paymentNote ?? body.note, 300);
  const now = nowIso();

  const pending = await ordersRepo.findPending(candidateId, material.id);
  if (pending) {
    await ordersRepo.updateReference(pending.id, reference, note, now);
    return {
      updated: true,
      order: orderDto(await ordersRepo.findById(pending.id)),
    };
  }

  const order = {
    id: newId("SMO", 8),
    materialId: material.id,
    candidateId,
    listPricePaise,
    discountPercent,
    amountPaise,
    status: "pending",
    paymentReference: reference,
    paymentNote: note,
    rejectionReason: "",
    reviewedBy: "",
    reviewedAt: "",
    createdAt: now,
    updatedAt: now,
  };
  await ordersRepo.insert(order);
  return {
    updated: false,
    order: orderDto(await ordersRepo.findById(order.id)),
  };
}

/** Admin order queue with pending orders first. */
export async function adminList(query = {}) {
  const requested = String(query.status || "").toLowerCase();
  const status = STATUSES.has(requested) ? requested : "";
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(200, Math.max(5, Number(query.pageSize) || 50));
  const [rows, summary] = await Promise.all([
    ordersRepo.listAdmin({ status, limit: pageSize, offset: (page - 1) * pageSize }),
    ordersRepo.summary(),
  ]);
  return {
    orders: rows.map(orderDto),
    summary,
    page,
    pageSize,
    status,
  };
}

/** Approve a payment and grant permanent access. Idempotent. */
export async function approve(orderId, admin = {}) {
  const order = await ordersRepo.findById(String(orderId || ""));
  if (!order) throw notFound("Order not found.");
  const actor = text(admin.username || admin.name || "admin", 80);
  const now = nowIso();

  if (order.status !== "approved") {
    await ordersRepo.markApproved(order.id, actor, now);
  }
  await ordersRepo.grantPurchase({
    materialId: order.material_id,
    candidateId: order.candidate_id,
    orderId: order.id,
    grantedBy: actor,
    createdAt: now,
  });
  return orderDto(await ordersRepo.findById(order.id));
}

/** Reject a pending payment. Approved orders cannot be rejected. */
export async function reject(orderId, body = {}, admin = {}) {
  const order = await ordersRepo.findById(String(orderId || ""));
  if (!order) throw notFound("Order not found.");
  if (order.status === "approved") {
    throw badRequest("This order is already approved. Access cannot be removed from here.");
  }
  const reason = text(body.reason || body.rejectionReason, 300)
    || "The payment could not be verified.";
  const actor = text(admin.username || admin.name || "admin", 80);
  const now = nowIso();
  await ordersRepo.markRejected(order.id, reason, actor, now);
  return orderDto(await ordersRepo.findById(order.id));
}
