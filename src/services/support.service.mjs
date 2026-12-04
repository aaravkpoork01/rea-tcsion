// Public contact and grievance requests, stored for the administrator.
import { nowIso } from "../core/time.mjs";
import { validateSupportRequest } from "../domain/support-request.mjs";
import * as supportRepo from "../db/repositories/support.repo.mjs";

/** Validate and store one public support/privacy request. */
export async function create(body = {}, context = {}) {
  const request = validateSupportRequest(body);
  const result = await supportRepo.insert({
    ...request,
    ip: String(context.ip || "").slice(0, 200),
    createdAt: nowIso(),
  });

  const id = Number(result?.lastInsertRowid ?? 0);
  return {
    received: true,
    reference: id ? `SR-${id}` : "",
    message: "Your message has been recorded. The administrator will review it and reply using the contact details you provided.",
  };
}

export const recent = async (limit = 100) => supportRepo.listRecent(limit);

/** Unread contact-request count for the admin Feedback badge. */
export const unreadCount = async () => supportRepo.countNew();

/** Mark the requests visible on the Feedback page as read. */
export const markRead = async (ids = []) => {
  await supportRepo.markRead(ids);
  return { count: await supportRepo.countNew() };
};
