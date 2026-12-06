// Smart Material payment settings: the administrator's UPI details and an
// optional uploaded QR image. Candidates see the public half of this config
// only when they open a paid book, so no gateway keys are involved.
import { createHash } from "node:crypto";

import { badRequest, notFound } from "../core/errors.mjs";
import * as settingsRepo from "../db/repositories/settings.repo.mjs";

const UPI_ID_KEY = "payment_upi_id";
const PAYEE_NAME_KEY = "payment_payee_name";
const INSTRUCTIONS_KEY = "payment_instructions";
const QR_IMAGE_KEY = "payment_qr_image";

const QR_MAX_BYTES = 1024 * 1024;
const QR_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

const text = (value, max = 160) => String(value ?? "")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

const multiline = (value, max = 1000) => String(value ?? "")
  .replace(/\r\n?/g, "\n")
  .replace(/[ \t]+\n/g, "\n")
  .trim()
  .slice(0, max);

const qrVersion = (value) =>
  createHash("sha1").update(String(value || "")).digest("hex").slice(0, 12);

const qrText = (value) => {
  const image = String(value || "").trim();
  if (!image) return "";
  if (!QR_RE.test(image)) {
    throw badRequest("The payment QR image could not be read. Choose a PNG, JPEG or WebP image.");
  }
  const encoded = image.slice(image.indexOf(",") + 1).replace(/\s+/g, "");
  if (Buffer.from(encoded, "base64").length > QR_MAX_BYTES) {
    throw badRequest("The payment QR image is too large. Choose an image under 1 MB.");
  }
  return image;
};

const upiText = (value) => {
  const upi = text(value, 120);
  if (!upi) return "";
  if (!/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9]{2,64}$/.test(upi)) {
    throw badRequest("Enter a valid UPI ID, for example name@bank.");
  }
  return upi;
};

const publicDto = (stored, admin = false) => {
  const upiId = String(stored[UPI_ID_KEY] || "");
  const payeeName = String(stored[PAYEE_NAME_KEY] || "");
  const qrImage = String(stored[QR_IMAGE_KEY] || "");
  return {
    enabled: Boolean(upiId || qrImage),
    upiId,
    payeeName: payeeName || "Exam Intelligence",
    instructions: String(stored[INSTRUCTIONS_KEY] || ""),
    hasQr: Boolean(qrImage),
    qrUrl: qrImage
      ? (admin
        ? `/api/admin/payment-settings/qr?v=${qrVersion(qrImage)}`
        : `/IBA/api/smart-materials/payment/qr?v=${qrVersion(qrImage)}`)
      : "",
  };
};

const storedValues = async () => {
  const [upiId, payeeName, instructions, qrImage] = await Promise.all([
    settingsRepo.getSetting(UPI_ID_KEY, ""),
    settingsRepo.getSetting(PAYEE_NAME_KEY, ""),
    settingsRepo.getSetting(INSTRUCTIONS_KEY, ""),
    settingsRepo.getSetting(QR_IMAGE_KEY, ""),
  ]);
  return {
    [UPI_ID_KEY]: upiId,
    [PAYEE_NAME_KEY]: payeeName,
    [INSTRUCTIONS_KEY]: instructions,
    [QR_IMAGE_KEY]: qrImage,
  };
};

/** Candidate-safe payment configuration. */
export async function publicConfig() {
  return publicDto(await storedValues());
}

/** Admin form values, including the cache-busted QR image URL. */
export async function adminConfig() {
  return publicDto(await storedValues(), true);
}

/** Persist the payment form. Omitted fields keep their stored value. */
export async function update(body = {}) {
  if ("upiId" in body) {
    await settingsRepo.setSetting(UPI_ID_KEY, upiText(body.upiId));
  }
  if ("payeeName" in body) {
    await settingsRepo.setSetting(PAYEE_NAME_KEY, text(body.payeeName, 80));
  }
  if ("instructions" in body) {
    await settingsRepo.setSetting(INSTRUCTIONS_KEY, multiline(body.instructions, 1000));
  }
  if ("qrImage" in body) {
    await settingsRepo.setSetting(QR_IMAGE_KEY, qrText(body.qrImage));
  }
  return adminConfig();
}

/** Bytes for the stored QR image endpoint. */
export async function qrImage() {
  const image = await settingsRepo.getSetting(QR_IMAGE_KEY, "");
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(image || ""));
  if (!match) throw notFound("No payment QR image has been uploaded.");
  return {
    mimeType: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
    bytes: Buffer.from(match[2].replace(/\s+/g, ""), "base64"),
  };
}
