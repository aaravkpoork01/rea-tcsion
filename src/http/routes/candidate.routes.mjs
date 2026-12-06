// Candidate-facing routes: the iON-compatible API surface.
import { config } from "../../../config/index.mjs";
import { readJson, readParams, readRaw } from "../body.mjs";
import { cookies, clearCookie, serialiseCookie, requestIsSecure } from "../cookies.mjs";
import { downloadFileName, publicOrigin } from "../download.mjs";
import { sendJson, sendOk, sendText, sendCreated } from "../respond.mjs";
import { tooManyRequests } from "../../core/errors.mjs";
import { throttleLogin, clearLoginThrottle } from "../throttle.mjs";
import { requireAdmin } from "../../services/auth.service.mjs";
import * as authService from "../../services/auth.service.mjs";
import * as dashboardService from "../../services/dashboard.service.mjs";
import * as examService from "../../services/exam.service.mjs";
import * as registrationService from "../../services/registration.service.mjs";
import * as supportService from "../../services/support.service.mjs";
import * as resultService from "../../services/result-share.service.mjs";
import * as settingsService from "../../services/settings.service.mjs";
import * as assessmentsService from "../../services/assessments.service.mjs";
import * as answerKeyService from "../../services/answer-key.service.mjs";
import * as appDownloadsService from "../../services/app-downloads.service.mjs";
import * as smartMaterialsService from "../../services/smart-materials.service.mjs";
import * as smartMaterialOrdersService from "../../services/smart-material-orders.service.mjs";
import * as paymentSettingsService from "../../services/payment-settings.service.mjs";
import * as windowsInstaller from "../../services/windows-installer.service.mjs";
import * as candidatesRepo from "../../db/repositories/candidates.repo.mjs";

const CANDIDATE_COOKIE = authService.COOKIE_NAMES.candidate;

const candidateCache = new Map();
const CAND_TTL_MS = 60000;

const getCachedCandidate = async (candidateId) => {
  if (!candidateId) return null;
  const now = Date.now();
  const hit = candidateCache.get(candidateId);
  if (hit && (now - hit.time) < CAND_TTL_MS) return hit.data;
  const cand = await candidatesRepo.findById(candidateId).catch(() => null);
  candidateCache.set(candidateId, { time: now, data: cand });
  return cand;
};

const context = (req) => ({
  ip: req.socket?.remoteAddress || req.headers["x-forwarded-for"] || "",
  userAgent: req.headers["user-agent"] || "",
});

const session = async (req) => authService.candidateFromToken(cookies(req)[CANDIDATE_COOKIE]);

const REGISTER_WINDOW_MS = 10 * 60 * 1000;
const REGISTER_MAX = 5;
const registrationHits = new Map();

/** Small in-process guard against registration spam. */
function throttleRegistration(ip) {
  const key = String(ip || "unknown");
  const now = Date.now();
  const hits = (registrationHits.get(key) || []).filter((time) => now - time < REGISTER_WINDOW_MS);
  if (hits.length >= REGISTER_MAX) {
    throw tooManyRequests("Too many registration attempts. Please wait a few minutes and try again.");
  }
  hits.push(now);
  registrationHits.set(key, hits);
  if (registrationHits.size > 2000) {
    for (const [address, times] of registrationHits) {
      if (!times.some((time) => now - time < REGISTER_WINDOW_MS)) registrationHits.delete(address);
    }
  }
}

const SUPPORT_WINDOW_MS = 10 * 60 * 1000;
const SUPPORT_MAX = 3;
const supportHits = new Map();

/** Contact forms are public; keep them from being used as a spam relay. */
function throttleSupport(ip) {
  const key = String(ip || "unknown");
  const now = Date.now();
  const hits = (supportHits.get(key) || []).filter((time) => now - time < SUPPORT_WINDOW_MS);
  if (hits.length >= SUPPORT_MAX) {
    throw tooManyRequests("Too many contact requests. Please wait a few minutes and try again.");
  }
  hits.push(now);
  supportHits.set(key, hits);
  if (supportHits.size > 2000) {
    for (const [address, times] of supportHits) {
      if (!times.some((time) => now - time < SUPPORT_WINDOW_MS)) supportHits.delete(address);
    }
  }
}

const ANSWER_KEY_WINDOW_MS = 10 * 60 * 1000;
const ANSWER_KEY_MAX = 20;
const answerKeyHits = new Map();

/** Each calculation fetches one or more official pages, so cap it per IP. */
function throttleAnswerKey(ip) {
  const key = String(ip || "unknown");
  const now = Date.now();
  const hits = (answerKeyHits.get(key) || []).filter((time) => now - time < ANSWER_KEY_WINDOW_MS);
  if (hits.length >= ANSWER_KEY_MAX) {
    throw tooManyRequests("Too many answer-key calculations. Please wait a few minutes and try again.");
  }
  hits.push(now);
  answerKeyHits.set(key, hits);
  if (answerKeyHits.size > 2000) {
    for (const [address, times] of answerKeyHits) {
      if (!times.some((time) => now - time < ANSWER_KEY_WINDOW_MS)) answerKeyHits.delete(address);
    }
  }
}

const setCookies = (entries, req) => ({
  "Set-Cookie": entries.map((entry) => serialiseCookie(entry.name, entry.value, {
    maxAge: entry.maxAge,
    httpOnly: entry.httpOnly,
    secure: requestIsSecure(req),
  })),
});

/** Refresh the candidate cookie during the second half of its lifetime. */
async function slidingCandidateCookie(req, active) {
  if (!active?.expiresAt) return null;
  const remaining = Date.parse(active.expiresAt) - Date.now();
  if (!Number.isFinite(remaining) || remaining > (config.session.candidateTtlSec * 1000) / 2) return null;
  const token = cookies(req)[CANDIDATE_COOKIE];
  const maxAge = await authService.renewCandidateSession(token);
  if (!maxAge) return null;
  return serialiseCookie(CANDIDATE_COOKIE, token, {
    maxAge,
    httpOnly: true,
    secure: requestIsSecure(req),
  });
}

/** Inline Smart Material stream for the built-in candidate viewer. */
async function serveSmartMaterialFile(req, res, { params }, candidateId) {
  const plan = await smartMaterialsService.candidateFilePlan(params.id, candidateId);
  res.writeHead(200, {
    "Content-Type": plan.mimeType,
    "Content-Length": String(plan.sizeBytes),
    "Content-Disposition": `inline; filename="${String(plan.fileName).replace(/["\\]/g, "_")}"`,
    "Cache-Control": "no-store, private",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
    "Accept-Ranges": "none",
  });
  if (req.method === "HEAD") return res.end();

  for (let index = 0; index < plan.chunkCount; index += 1) {
    const chunk = await smartMaterialsService.fileChunk(plan.id, index);
    if (!chunk) {
      res.destroy();
      return;
    }
    const bytes = Buffer.from(chunk.data, "base64");
    await new Promise((resolve, reject) => {
      res.write(bytes, (error) => (error ? reject(error) : resolve()));
    });
  }
  return res.end();
}

async function serveAppDownload(req, res, { params }) {
  const plan = await appDownloadsService.downloadPlan(params.platform);
  if (plan.kind === "redirect") {
    res.writeHead(302, {
      Location: plan.url,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end();
  }

  if (plan.kind === "shortcut") {
    const zip = await windowsInstaller.buildWindowsInstaller(publicOrigin(req));
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Length": String(zip.length),
      "Content-Disposition": downloadFileName(plan.fileName),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Accept-Ranges": "none",
    });
    if (req.method === "HEAD") return res.end();
    return res.end(zip);
  }

  res.writeHead(200, {
    "Content-Type": plan.mimeType,
    "Content-Length": String(plan.sizeBytes),
    "Content-Disposition": downloadFileName(plan.fileName),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
    "Accept-Ranges": "none",
  });
  if (req.method === "HEAD") return res.end();

  for (let index = 0; index < plan.chunkCount; index += 1) {
    const chunk = await appDownloadsService.downloadChunk(plan, index);
    if (!chunk) {
      res.destroy();
      return;
    }
    const bytes = Buffer.from(chunk.data, "base64");
    await new Promise((resolve, reject) => {
      res.write(bytes, (error) => (error ? reject(error) : resolve()));
    });
  }
  return res.end();
}

/** Candidate web app package: a shortcut installer that opens the dashboard. */
async function serveCandidateWebAppDownload(req, res) {
  const info = windowsInstaller.candidateWebAppInfo();
  const zip = await windowsInstaller.buildWindowsInstaller(publicOrigin(req));
  res.writeHead(200, {
    "Content-Type": "application/zip",
    "Content-Length": String(zip.length),
    "Content-Disposition": downloadFileName(info.fileName),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
    "Accept-Ranges": "none",
  });
  if (req.method === "HEAD") return res.end();
  return res.end(zip);
}

export function registerCandidateRoutes(router) {
  // Public presentation data for the landing page and the sign-in assessment
  // picker. No session required and no protected attempt data is exposed.
  router.get("/IBA/api/landing", async (_req, res) =>
    sendOk(res, { landing: await settingsService.landingConfig() }));

  // Downloadable installers (optional) and the cross-platform web app. Public
  // metadata only; the internal chunk storage never leaves the server.
  router.get("/IBA/api/apps", async (_req, res) =>
    sendOk(res, await appDownloadsService.publicApps()));

  router.get("/IBA/api/apps/:platform/download", serveAppDownload);
  router.add("HEAD", "/IBA/api/apps/:platform/download", serveAppDownload);

  // The candidate web app package offered in the admin App downloads card.
  // It is public (the candidate app is public), but generated on demand so it
  // always points at the current site.
  router.get("/IBA/api/web-apps/candidate/download", serveCandidateWebAppDownload);
  router.add("HEAD", "/IBA/api/web-apps/candidate/download", serveCandidateWebAppDownload);

  // Smart Material: the global candidate book library, metadata and the
  // protected inline PDF stream used by the built-in viewer. No static file
  // URL is ever exposed.
  router.get("/IBA/api/smart-materials", async (req, res) => {
    const active = await session(req);
    if (!active) {
      return sendJson(res, 401, { ok: false, error: "Sign in to view Smart Material.", code: "unauthorized" });
    }
    return sendOk(res, await smartMaterialsService.candidateLibrary(active.candidateId));
  });

  // Payment configuration and the optional uploaded QR image. These fixed
  // paths are registered before `/:id` so "payment" is never read as a book id.
  router.get("/IBA/api/smart-materials/payment", async (req, res) => {
    const active = await session(req);
    if (!active) {
      return sendJson(res, 401, { ok: false, error: "Sign in to view payment settings.", code: "unauthorized" });
    }
    return sendOk(res, { payment: await paymentSettingsService.publicConfig() });
  });

  router.get("/IBA/api/smart-materials/payment/qr", async (req, res) => {
    const active = await session(req);
    if (!active) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Sign in to view payment settings.");
    }
    const image = await paymentSettingsService.qrImage();
    res.writeHead(200, {
      "Content-Type": image.mimeType,
      "Content-Length": String(image.bytes.length),
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end(image.bytes);
  });

  router.get("/IBA/api/smart-materials/:id/cover", async (req, res, { params }) => {
    const active = await session(req);
    if (!active) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Sign in to view Smart Material.");
    }
    const image = await smartMaterialsService.cover(params.id);
    res.writeHead(200, {
      "Content-Type": image.mimeType,
      "Content-Length": String(image.bytes.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end(image.bytes);
  });

  const serveCandidateSmartMaterial = async (req, res, match) => {
    // The viewer fetches the file as data. Opening the stream URL directly in
    // a tab would hand the PDF to the browser's native viewer (and its download
    // button), so document/iframe destinations are refused.
    const destination = String(req.headers["sec-fetch-dest"] || "").toLowerCase();
    if (["document", "iframe", "embed", "object"].includes(destination)) {
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      return res.end("Open this material from the Smart Material page.");
    }
    const active = await session(req);
    if (!active) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Sign in to view Smart Material.");
    }
    return serveSmartMaterialFile(req, res, match, active.candidateId);
  };
  router.get("/IBA/api/smart-materials/:id/file", serveCandidateSmartMaterial);
  router.add("HEAD", "/IBA/api/smart-materials/:id/file", serveCandidateSmartMaterial);

  router.get("/IBA/api/smart-materials/:id", async (req, res, { params }) => {
    const active = await session(req);
    if (!active) {
      return sendJson(res, 401, { ok: false, error: "Sign in to view Smart Material.", code: "unauthorized" });
    }
    return sendOk(res, { material: await smartMaterialsService.candidateMaterial(params.id, active.candidateId) });
  });

  // Candidate submits the UPI reference after paying. The order stays pending
  // until an administrator approves it in the admin console.
  router.post("/IBA/api/smart-materials/:id/orders", async (req, res, { params }) => {
    const active = await session(req);
    if (!active) {
      return sendJson(res, 401, { ok: false, error: "Sign in to buy Smart Material.", code: "unauthorized" });
    }
    return sendOk(res, await smartMaterialOrdersService.checkout(
      params.id,
      active.candidateId,
      await readJson(req),
    ));
  });

  router.get("/IBA/api/assessments", async (_req, res) =>
    sendOk(res, { assessments: await assessmentsService.listForSignIn() }));

  // ---- Answer Key Calculator (public) --------------------------------------
  // Only published exams are listed, and the exam payload never contains the
  // official answer key. Candidates submit the URL of their own response sheet.
  router.get("/IBA/api/answer-key/exams", async (_req, res) =>
    sendOk(res, { exams: await answerKeyService.publishedExams() }));

  router.post("/IBA/api/answer-key/calculate", async (req, res) => {
    throttleAnswerKey(context(req).ip);
    const body = await readJson(req);
    const active = await session(req);
    return sendOk(res, await answerKeyService.calculateSubmission(body, {
      ...context(req),
      candidateId: active?.candidateId || "",
    }));
  });

  router.get("/IBA/api/answer-key/merit", async (_req, res, { url } = {}) => {
    const examId = String(url?.searchParams?.get("exam") || "").trim();
    if (!examId) return sendOk(res, { published: false, rows: [] });
    return sendOk(res, await answerKeyService.publicMerit(examId, {
      category: String(url?.searchParams?.get("category") || "").trim(),
      limit: Number(url?.searchParams?.get("limit") || 200),
    }));
  });

  // Public self-registration. New accounts start as `pending` and cannot sign
  // in until an administrator approves them.
  router.get("/IBA/api/register/login-id", async (_req, res) => {
    return sendOk(res, { login: await registrationService.generateLoginId() });
  });

  router.get("/IBA/api/register/check-login", async (_req, res, { url }) => {
    return sendOk(res, await registrationService.loginAvailable(url.searchParams.get("login") || ""));
  });

  router.post("/IBA/api/register", async (req, res) => {
    throttleRegistration(context(req).ip);
    const body = await readJson(req);
    return sendCreated(res, await registrationService.register(body, context(req)));
  });

  // Public contact/grievance channel. Messages are stored for the administrator
  // so the legal pages can provide a real contact route without publishing a
  // personal email address.
  router.post("/IBA/api/support", async (req, res) => {
    throttleSupport(context(req).ip);
    const body = await readJson(req);
    return sendCreated(res, await supportService.create(body, context(req)));
  });

  router.post("/IBA/api/login/verify", async (req, res) => {
    const params = await readParams(req);
    throttleLogin({ ip: context(req).ip, login: params.login });
    const result = await examService.verifySignIn({
      orgId: params.orgId,
      assessmentId: params.mockId,
      login: params.login,
      password: params.password,
    });
    clearLoginThrottle({ ip: context(req).ip, login: params.login });
    return sendOk(res, result);
  });

  router.post("/IBA/api/login", async (req, res) => {
    const params = await readParams(req);
    throttleLogin({ ip: context(req).ip, login: params.login });
    const { payload, cookies: issued } = await examService.signIn({
      orgId: params.orgId,
      assessmentId: params.mockId,
      login: params.login,
      password: params.password,
      context: context(req),
    });
    clearLoginThrottle({ ip: context(req).ip, login: params.login });
    return sendOk(res, payload, setCookies(issued, req));
  });

  // Candidate dashboard: sign in without choosing an assessment, then start
  // any active assessment from the grouped catalogue.
  router.post("/IBA/api/dashboard/login", async (req, res) => {
    const body = await readJson(req);
    throttleLogin({ ip: context(req).ip, login: body.login });
    const { token, candidate } = await dashboardService.login({
      login: body.login,
      password: body.password,
      context: context(req),
    });
    clearLoginThrottle({ ip: context(req).ip, login: body.login });
    return sendOk(res, { candidate }, setCookies([{
      name: CANDIDATE_COOKIE,
      value: token,
      maxAge: config.session.candidateTtlSec,
      httpOnly: true,
    }], req));
  });

  router.get("/IBA/api/dashboard", async (req, res) => {
    const active = await session(req);
    if (!active) {
      return sendJson(res, 401, {
        ok: false,
        error: "Sign in to view your dashboard.",
        code: "unauthorized",
      });
    }
    const refreshed = await slidingCandidateCookie(req, active);
    return sendOk(
      res,
      await dashboardService.overview({ session: active }),
      refreshed ? { "Set-Cookie": refreshed } : {},
    );
  });

  router.post("/IBA/api/dashboard/start", async (req, res) => {
    const active = await session(req);
    if (!active) {
      return sendJson(res, 401, {
        ok: false,
        error: "Sign in to start an assessment.",
        code: "unauthorized",
      });
    }
    const body = await readJson(req);
    const { payload, cookies: issued } = await dashboardService.startAssessment({
      session: active,
      assessmentId: body.assessmentId,
      context: context(req),
    });
    return sendOk(res, payload, setCookies(issued, req));
  });

  // Logout is a state change, so it is POST-only. A prefetched GET must not
  // end the candidate's session.
  router.post("/IBA/api/logout", async (req, res) => {
    await authService.logoutCandidate(cookies(req)[CANDIDATE_COOKIE]);
    return sendText(res, "ok", 200, {
      "Set-Cookie": [clearCookie(CANDIDATE_COOKIE, { secure: requestIsSecure(req) })],
    });
  });

  router.get("/IBA/api/session", async (req, res) => {
    const active = await session(req);
    if (!active) return sendJson(res, 200, { authenticated: false });
    const cand = await getCachedCandidate(active.candidateId);
    return sendJson(res, 200, {
      authenticated: true,
      mockCandId: active.candidateId,
      name: cand?.name || "",
      login: cand?.login || "",
      photo: cand?.photo || "",
      ...active
    });
  });

  router.get("/IBA/api/ping", (_req, res) => sendJson(res, 200, { ok: true, now: Date.now() }));

  // Read-only result view. Generated links carry a signed token; a signed-in
  // candidate may also open their own result. A Login ID alone is not enough.
  router.post("/IBA/api/result/open", async (req, res) => {
    const body = await readJson(req);
    const active = await session(req);
    return sendOk(res, await resultService.openResult(body, { session: active }));
  });

  // Public presentation config: branding, top-bar/tool visibility, languages.
  // The console passes its assessment id so two papers can use different
  // top-bar buttons and exam tools.
  router.get("/IBA/api/config", async (_req, res, { url } = {}) => {
    const assessmentId = url?.searchParams?.get("assessmentId") || "";
    const conf = await settingsService.candidateConfig(assessmentId);
    return sendJson(res, 200, { ok: true, ...conf });
  });

  router.get("/IBA/api/state", async (req, res) => {
    const active = await session(req);
    if (!active) return sendJson(res, 401, { ok: false, error: "Not signed in.", code: "unauthorized" });
    const state = await examService.currentState({ session: active });
    return sendJson(res, 200, { ok: true, ...state });
  });

  router.post("/IBA/api/finalize", async (req, res) => {
    const body = await readJson(req);
    const active = await session(req);
    const attempt = await examService.finalise({ snapshot: body.mockVar || body, ip: context(req).ip, session: active });
    if (!attempt) return sendText(res, "no-attempt", 404);
    return sendJson(res, 200, { ok: true, attemptId: attempt.id });
  });

  // Tiny resume checkpoint (beacon-safe): last tick + remaining time.
  router.post("/IBA/api/progress", async (req, res) => {
    const body = await readJson(req);
    const active = await session(req);
    if (!active) return sendJson(res, 401, { ok: false });
    const result = await examService.saveResumePoint({
      attemptId: body.attemptId,
      time: body.time,
      question: body.question,
      session: active,
    });
    return sendJson(res, 200, result);
  });

  const backupHandler = async (req, res) => {
    const active = await session(req);
    // Only a signed-in candidate console may persist a snapshot. Without this
    // guard a stale tab or another browser could keep overwriting a live
    // attempt with an older copy of the paper.
    if (!active) {
      return sendJson(res, 200, { BackUpStatus: "success", attemptConfigFileDate: Date.now() });
    }
    const body = await readJson(req);
    const isFinal = String(body.BackUpParameters || "").includes("@@true@@");
    const payload = await examService.handleBackup({
      snapshot: body.BackUp || {},
      isFinal,
      ip: context(req).ip,
      session: active,
    });
    return sendJson(res, 200, payload);
  };

  router.post("/IBACC/MockCandResponseHandler", backupHandler);
  router.post("/IBA/MockCandResponseHandler", backupHandler);

  const actionHandler = async (req, res, { url }) => {
    const action = url.searchParams.get("action") || "";
    // Read-only probes keep their legacy GET form. Every state change is
    // POST-only so a prefetched link or an <img> tag cannot mutate an attempt.
    const readOnly = action === "getXMLPath" || action === "getCandidateData";
    if (!readOnly && String(req.method || "GET").toUpperCase() !== "POST") {
      return sendJson(res, 405, { ok: false, error: "Use POST for this action." });
    }
    const raw = await readRaw(req);
    const attemptNo = Number(url.searchParams.get("attemptNo") || 0);
    const active = await session(req);

    switch (action) {
      case "getXMLPath": {
        const desc = await examService.xmlPathDescriptor(url.searchParams.get("orgId") || "", url.searchParams.get("mockId") || "");
        return sendJson(res, 200, desc);
      }

      case "getCandidateData": {
        const data = await examService.candidateData({
          orgId: url.searchParams.get("orgId") || "",
          assessmentId: url.searchParams.get("mockId") || "",
          candidateId: url.searchParams.get("candMasterId") || "",
          attemptNo: url.searchParams.get("attemptNo") || "",
          session: active,
        });
        return sendJson(res, 200, data);
      }

      case "CandidateSubmit": {
        if (attemptNo || active) {
          await examService.finalise({ snapshot: null, ip: context(req).ip, session: active });
        }
        return sendText(res, examService.submitConfirmation());
      }

      case "updateInterruptions": {
        await examService.recordInterruption({
          interruptions: url.searchParams.get("noOfInterruptions"),
          status: url.searchParams.get("status"),
          ip: context(req).ip,
          session: active,
        });
        return sendText(res, "");
      }

      case "saveAuditLog":
      case "saveScanAudit": {
        const attempt = await examService.attemptForSession(active, attemptNo);
        await examService.persistAuditPayload(raw, attempt, context(req).ip);
        return sendText(res, "");
      }

      case "savecandfeedback": {
        const params = new URLSearchParams(raw);
        const result = await examService.saveFeedback({
          payload: params.get("candFeedback") || raw,
          ip: context(req).ip,
          session: active,
        });
        return sendText(res, result.rating === null ? "success" : String(result.rating));
      }

      default:
        return sendJson(res, 200, {});
    }
  };

  router.post("/IBACC/:action", actionHandler);
  router.post("/IBA/:action", actionHandler);
  router.get("/IBACC/:action", actionHandler);
  router.get("/IBA/:action", actionHandler);

  // Dev-only harness runner. Never exposed in production.
  if (!config.isProduction) {
    router.get("/tools/:file", async (_req, res, { params }) => {
      const { serveStatic } = await import("../static.mjs");
      const name = params.file === "runner.js" ? "runner.inject.js" : params.file;
      return serveStatic(res, `${config.paths.root}/tools`, `/${name}`);
    });
  }
}

export { requireAdmin };
