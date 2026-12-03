// Cookie read/write helpers.

export function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    try {
      out[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      out[name] = part.slice(index + 1).trim();
    }
  }
  return out;
}

/** True when the browser reached us over HTTPS (directly or via a proxy). */
export function requestIsSecure(req) {
  const forwarded = String(req?.headers?.["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (forwarded) return forwarded === "https";
  return Boolean(req?.socket?.encrypted);
}

export function serialiseCookie(name, value, { maxAge = 43200, httpOnly = false, secure = false } = {}) {
  const bits = [`${name}=${encodeURIComponent(value ?? "")}`, "Path=/", `Max-Age=${maxAge}`, "SameSite=Lax"];
  if (httpOnly) bits.push("HttpOnly");
  if (secure) bits.push("Secure");
  return bits.join("; ");
}

export const clearCookie = (name, { secure = false } = {}) =>
  `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`;

export const cookies = (req) => parseCookies(req);
