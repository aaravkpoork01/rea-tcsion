// Validation for the public contact and grievance form.
//
// Kept in the domain layer so the HTTP service and the regression tests apply
// exactly the same rules without opening a database connection.
import { badRequest } from "../core/errors.mjs";

export const SUPPORT_TOPICS = Object.freeze([
  "general",
  "registration",
  "assessment",
  "results",
  "privacy",
  "security",
  "legal",
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const TEN_DIGITS = /^[0-9]{10}$/;

const clean = (value) => String(value ?? "").trim();

/** Turn +91 98765 43210, 098765 43210 and similar into 9876543210. */
export function normalisePhone(value) {
  let digits = clean(value).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

const nameValue = (value) => {
  const name = clean(value).replace(/\s+/g, " ");
  if (name.length < 2) throw badRequest("Enter your full name.");
  if (name.length > 80) throw badRequest("Name must be 80 characters or fewer.");
  return name;
};

const emailValue = (value) => {
  const email = clean(value).toLowerCase();
  if (email.length > 254) throw badRequest("Email address is too long.");
  if (email && !EMAIL_PATTERN.test(email)) throw badRequest("Enter a valid email address.");
  return email;
};

const phoneValue = (value) => {
  const supplied = clean(value);
  const phone = normalisePhone(supplied);
  if (supplied && !TEN_DIGITS.test(phone)) throw badRequest("Enter a 10-digit phone number.");
  return phone;
};

const loginValue = (value) => {
  const login = clean(value);
  if (login && !TEN_DIGITS.test(login)) {
    throw badRequest("Login ID must be exactly 10 digits (numbers only).");
  }
  return login;
};

const topicValue = (value) => {
  const topic = clean(value).toLowerCase();
  return SUPPORT_TOPICS.includes(topic) ? topic : "general";
};

const messageValue = (value) => {
  const message = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .trim();
  if (message.length < 10) throw badRequest("Please describe your request in at least 10 characters.");
  if (message.length > 3000) throw badRequest("Your message must be 3,000 characters or fewer.");
  return message;
};

/** Validate one contact request and return the fields safe to store. */
export function validateSupportRequest(body = {}) {
  const name = nameValue(body.name);
  const email = emailValue(body.email);
  const phone = phoneValue(body.phone);
  if (!email && !phone) throw badRequest("Enter an email address or a 10-digit phone number.");

  return {
    name,
    email,
    phone,
    login: loginValue(body.login),
    topic: topicValue(body.topic),
    message: messageValue(body.message),
  };
}
