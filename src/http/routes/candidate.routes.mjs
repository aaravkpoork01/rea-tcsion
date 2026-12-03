// Candidate-facing routes: the iON-compatible API surface.
import { config } from "../../../config/index.mjs";
import { readJson, readParams, readRaw } from "../body.mjs";
import { cookies, clearCookie, serialiseCookie } from "../cookies.mjs";
import { sendJson, sendOk, sendText, sendCreated } from "../respond.mjs";
import { tooManyRequests } from "../../core/errors.mjs";
import { requireAdmin } from "../../services/auth.service.mjs";
import * as authService from "../../services/auth.service.mjs";
import * as dashboardService from "../../services/dashboard.service.mjs";
import * as examService from "../../services/exam.service.mjs";
import * as registrationService from "../../services/registration.service.mjs";
import * as resultService from "../../services/result-share.service.mjs";
import * as settingsService from "../../services/settings.service.mjs";
import * as assessmentsService from "../../services/assessments.service.mjs";
import * as answerKeyService from "../../services/answer-key.service.mjs";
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

const setCookies = (entries) => ({
  "Set-Cookie": entries.map((entry) => serialiseCookie(entry.name, entry.value, { maxAge: entry.maxAge, httpOnly: entry.httpOnly })),
});

export function registerCandidateRoutes(router) {
  // Public presentation data for the landing page and the sign-in assessment
  // picker. No session required and no protected attempt data is exposed.
  router.get("/IBA/api/landing", async (_req, res) =>
    sendOk(res, { landing: await settingsService.landingConfig() }));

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
    return sendOk(res, await answerKeyService.calculateSubmission(body, context(req)));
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

  router.post("/IBA/api/login/verify", async (req, res) => {
    const params = await readParams(req);
    return sendOk(res, await examService.verifySignIn({
      orgId: params.orgId,
      assessmentId: params.mockId,
      login: params.login,
      password: params.password,
    }));
  });

  router.post("/IBA/api/login", async (req, res) => {
    const params = await readParams(req);
    const { payload, cookies: issued } = await examService.signIn({
      orgId: params.orgId,
      assessmentId: params.mockId,
      login: params.login,
      password: params.password,
      context: context(req),
    });
    return sendOk(res, payload, setCookies(issued));
  });

  // Candidate dashboard: sign in without choosing an assessment, then start
  // any active assessment from the grouped catalogue.
  router.post("/IBA/api/dashboard/login", async (req, res) => {
    const body = await readJson(req);
    const { token, candidate } = await dashboardService.login({
      login: body.login,
      password: body.password,
      context: context(req),
    });
    return sendOk(res, { candidate }, setCookies([{
      name: CANDIDATE_COOKIE,
      value: token,
      maxAge: config.session.candidateTtlSec,
      httpOnly: true,
    }]));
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
    return sendOk(res, await dashboardService.overview({ session: active }));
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
    return sendOk(res, payload, setCookies(issued));
  });

  router.get("/IBA/api/logout", async (req, res) => {
    await authService.logoutCandidate(cookies(req)[CANDIDATE_COOKIE]);
    return sendText(res, "ok", 200, { "Set-Cookie": [clearCookie(CANDIDATE_COOKIE)] });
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

  // Public result view: open a read-only result with only a Login ID.
  router.post("/IBA/api/result/open", async (req, res) => {
    const body = await readJson(req);
    return sendOk(res, await resultService.openResult(body));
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
        if (attemptNo) await examService.finalise({ snapshot: null, ip: context(req).ip, session: active });
        return sendText(res, examService.submitConfirmation());
      }

      case "updateInterruptions": {
        await examService.recordInterruption({
          attemptNo,
          interruptions: url.searchParams.get("noOfInterruptions"),
          status: url.searchParams.get("status"),
          ip: context(req).ip,
        });
        return sendText(res, "");
      }

      case "saveAuditLog":
      case "saveScanAudit": {
        const attempt = attemptNo ? { id: attemptNo } : null;
        await examService.persistAuditPayload(raw, attempt, context(req).ip);
        return sendText(res, "");
      }

      case "savecandfeedback": {
        const params = new URLSearchParams(raw);
        const result = await examService.saveFeedback({
          payload: params.get("candFeedback") || raw,
          attemptId: params.get("attemptNo") || params.get("attemptId"),
          candidateId: params.get("candMasterId"),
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

  // dev-only harness runner
  router.get("/tools/:file", async (_req, res, { params }) => {
    const { serveStatic } = await import("../static.mjs");
    const name = params.file === "runner.js" ? "runner.inject.js" : params.file;
    return serveStatic(res, `${config.paths.root}/tools`, `/${name}`);
  });
}

export { requireAdmin };
