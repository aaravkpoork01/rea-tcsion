// Admin API routes. Every route below `/api/admin` is session-guarded.
import { cookies, clearCookie, serialiseCookie, requestIsSecure } from "../cookies.mjs";
import { downloadFileName, publicOrigin } from "../download.mjs";
import { readJson } from "../body.mjs";
import { sendCsv, sendJson, sendOk, sendCreated } from "../respond.mjs";
import { throttleLogin, clearLoginThrottle } from "../throttle.mjs";
import { requireAdmin, requirePermission } from "../../services/auth.service.mjs";
import * as authService from "../../services/auth.service.mjs";
import * as teamService from "../../services/team.service.mjs";
import { forbidden } from "../../core/errors.mjs";
import { isSuperAdmin } from "../../domain/rbac.mjs";
import * as overviewService from "../../services/overview.service.mjs";
import * as assessmentsService from "../../services/assessments.admin.service.mjs";
import * as subjectsService from "../../services/subjects.admin.service.mjs";
import * as candidatesService from "../../services/candidates.service.mjs";
import * as registrationService from "../../services/registration.service.mjs";
import * as candidateGroupsService from "../../services/candidate-groups.service.mjs";
import * as attemptsAdmin from "../../services/attempts.admin.service.mjs";
import * as feedbackService from "../../services/feedback.service.mjs";
import * as supportService from "../../services/support.service.mjs";
import * as settingsService from "../../services/settings.service.mjs";
import * as reportService from "../../services/report.service.mjs";
import * as answerKeyService from "../../services/answer-key.service.mjs";
import * as appDownloadsService from "../../services/app-downloads.service.mjs";
import * as windowsInstaller from "../../services/windows-installer.service.mjs";
import * as smartMaterialsService from "../../services/smart-materials.service.mjs";
import * as smartMaterialOrdersService from "../../services/smart-material-orders.service.mjs";
import * as paymentSettingsService from "../../services/payment-settings.service.mjs";
import * as auditRepo from "../../db/repositories/audit.repo.mjs";
import * as orgsRepo from "../../db/repositories/orgs.repo.mjs";
import { config } from "../../../config/index.mjs";

const ADMIN_COOKIE = authService.COOKIE_NAMES.admin;

const pageParams = (url) => {
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const pageSize = Math.min(200, Math.max(5, Number(url.searchParams.get("pageSize") || 25)));
  const offset = (page - 1) * pageSize;
  return { page, pageSize, offset };
};

const adminCookie = (token, maxAge, req) => ({
  "Set-Cookie": serialiseCookie(ADMIN_COOKIE, token, {
    maxAge,
    httpOnly: true,
    secure: requestIsSecure(req),
  }),
});

/** Inline Smart Material stream for the admin preview window. */
async function serveAdminSmartMaterialFile(req, res, materialId) {
  const plan = await smartMaterialsService.filePlan(materialId, true);
  res.writeHead(200, {
    "Content-Type": plan.mimeType,
    "Content-Length": String(plan.sizeBytes),
    "Content-Disposition": `inline; filename="${String(plan.fileName).replace(/["\\]/g, "_")}"`,
    "Cache-Control": "no-store, private",
    "X-Content-Type-Options": "nosniff",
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

const selfPayload = async (admin) => ({
  ...authService.publicAdmin(admin),
  canCreateStaff: await teamService.canCreateStaff(admin),
});

export function registerAdminRoutes(router) {
  // ---- session -------------------------------------------------------------
  router.post("/api/admin/login", async (req, res) => {
    const body = await readJson(req);
    const ip = req.socket?.remoteAddress || req.headers["x-forwarded-for"] || "";
    throttleLogin({ ip, login: body.username });
    const { token, admin } = await authService.loginAdmin(body);
    clearLoginThrottle({ ip, login: body.username });
    return sendOk(res, { admin: await selfPayload(admin) }, adminCookie(token, config.session.adminTtlSec, req));
  });

  router.post("/api/admin/logout", async (req, res) => {
    await authService.logoutAdmin(cookies(req)[ADMIN_COOKIE]);
    return sendOk(res, {}, { "Set-Cookie": clearCookie(ADMIN_COOKIE, { secure: requestIsSecure(req) }) });
  });

  router.get("/api/admin/me", async (req, res) => {
    const admin = await requireAdmin(cookies(req)[ADMIN_COOKIE]);
    return sendOk(res, { admin: await selfPayload(admin) });
  });

  // ---- team & access -------------------------------------------------------
  // The service enforces the actor's role and the super-admin policy; these
  // handlers intentionally do not use the generic permission map because team
  // management cannot be granted through a permission checkbox.
  const teamAuth = (handler) => async (req, res, match) => {
    const admin = await requireAdmin(cookies(req)[ADMIN_COOKIE]);
    return handler(req, res, match, admin);
  };

  router.get("/api/admin/team", teamAuth(async (_req, res, _match, admin) =>
    sendOk(res, await teamService.context(admin))));

  router.post("/api/admin/team", teamAuth(async (req, res, _match, admin) =>
    sendCreated(res, {
      member: await teamService.createMember(admin, await readJson(req), { ip: requestIp(req) }),
    })));

  // Register the fixed setting path before `:id` so it is never captured as an id.
  router.put("/api/admin/team/settings", teamAuth(async (req, res, _match, admin) =>
    sendOk(res, {
      settings: await teamService.updatePolicy(admin, await readJson(req), { ip: requestIp(req) }),
    })));

  router.put("/api/admin/team/:id", teamAuth(async (req, res, { params }, admin) =>
    sendOk(res, {
      member: await teamService.updateMember(admin, params.id, await readJson(req), { ip: requestIp(req) }),
    })));

  router.post("/api/admin/team/:id/password", teamAuth(async (req, res, { params }, admin) => {
    const body = await readJson(req);
    await teamService.resetMemberPassword(admin, params.id, body.password, { ip: requestIp(req) });
    return sendOk(res);
  }));

  // ---- guarded routes ------------------------------------------------------
  const guarded = [
    router.get.bind(router),
    router.post.bind(router),
    router.put.bind(router),
    router.delete.bind(router),
  ];

  /**
   * Declarative permission policy for the admin API. Rules are checked in
   * order and the first matching method+path wins. A missing rule denies
   * everyone except a super admin (defence in depth for newly added routes).
   */
  const ROUTE_RULES = [
    // Self-service profile: any live admin session.
    ["PUT", /^\/api\/admin\/me$/, null],

    // Exports first so the generic prefixes below cannot claim them.
    ["GET", /^\/api\/admin\/export\/results\.csv$/, "results.export"],
    ["GET", /^\/api\/admin\/export\/attempts\.csv$/, "results.export"],
    ["GET", /^\/api\/admin\/export\/assessments\.csv$/, "assessments.view"],
    ["GET", /^\/api\/admin\/export\/feedback\.csv$/, "feedback.view"],
    ["GET", /^\/api\/admin\/export\/candidates\.csv$/, "candidates.view"],
    ["GET", /^\/api\/admin\/export\/audit\.csv$/, "audit.view"],
    ["GET", /^\/api\/admin\/export\/questions\.csv$/, "questions.view"],
    ["GET", /^\/api\/admin\/export\/answer-key-submissions\.csv$/, "answerkeys.export"],
    ["GET", /^\/api\/admin\/export\/answer-key-merit\.csv$/, "answerkeys.export"],

    // Paper import/removal is a question-bank action, not just assessment config.
    ["POST", /^\/api\/admin\/assessments\/[^/]+\/questions\/import$/, "questions.manage"],
    ["DELETE", /^\/api\/admin\/assessments\/[^/]+\/questions$/, "questions.manage"],

    // Assessments, papers, presentation and candidate-group assignment.
    // The per-assessment result sheet is a results action, not assessment config.
    ["GET", /^\/api\/admin\/assessments\/[^/]+\/results$/, "results.view"],
    ["GET", /^\/api\/admin\/assessments(?:\/.*)?$/, "assessments.view"],
    ["POST", /^\/api\/admin\/assessments(?:\/.*)?$/, "assessments.manage"],
    ["PUT", /^\/api\/admin\/assessments(?:\/.*)?$/, "assessments.manage"],
    ["DELETE", /^\/api\/admin\/assessments(?:\/.*)?$/, "assessments.manage"],

    // Smart Material is the global book library, independent of assessments.
    ["GET", /^\/api\/admin\/smart-materials(?:\/.*)?$/, "assessments.view"],
    ["POST", /^\/api\/admin\/smart-materials(?:\/.*)?$/, "assessments.manage"],
    ["PUT", /^\/api\/admin\/smart-materials(?:\/.*)?$/, "assessments.manage"],
    ["DELETE", /^\/api\/admin\/smart-materials(?:\/.*)?$/, "assessments.manage"],

    // UPI collection details for selling Smart Material.
    ["GET", /^\/api\/admin\/payment-settings(?:\/.*)?$/, "settings.manage"],
    ["PUT", /^\/api\/admin\/payment-settings(?:\/.*)?$/, "settings.manage"],

    // Subjects group assessments for candidates (for example CCE mocks).
    ["GET", /^\/api\/admin\/subjects(?:\/.*)?$/, "assessments.view"],
    ["POST", /^\/api\/admin\/subjects(?:\/.*)?$/, "assessments.manage"],
    ["PUT", /^\/api\/admin\/subjects(?:\/.*)?$/, "assessments.manage"],
    ["DELETE", /^\/api\/admin\/subjects(?:\/.*)?$/, "assessments.manage"],
    ["PUT", /^\/api\/admin\/groups\/[^/]+$/, "assessments.manage"],
    ["DELETE", /^\/api\/admin\/groups\/[^/]+$/, "assessments.manage"],
    ["PUT", /^\/api\/admin\/sections\/[^/]+$/, "assessments.manage"],
    ["DELETE", /^\/api\/admin\/sections\/[^/]+$/, "assessments.manage"],

    // Question bank.
    ["GET", /^\/api\/admin\/questions(?:\/.*)?$/, "questions.view"],
    ["POST", /^\/api\/admin\/questions(?:\/.*)?$/, "questions.manage"],
    ["PUT", /^\/api\/admin\/questions(?:\/.*)?$/, "questions.manage"],
    ["DELETE", /^\/api\/admin\/questions(?:\/.*)?$/, "questions.manage"],

    // Candidate workflows: approvals and password resets have their own grants.
    ["POST", /^\/api\/admin\/candidates\/[^/]+\/(?:approve|reject)$/, "approvals.review"],
    ["POST", /^\/api\/admin\/candidates\/[^/]+\/reset-password$/, "candidates.reset_password"],
    ["GET", /^\/api\/admin\/candidates\/check-(?:login|id)$/, "candidates.view"],
    ["DELETE", /^\/api\/admin\/candidates\/[^/]+$/, "candidates.delete"],
    ["PUT", /^\/api\/admin\/candidates\/[^/]+$/, "candidates.manage"],
    ["POST", /^\/api\/admin\/candidates(?:\/.*)?$/, "candidates.manage"],
    ["GET", /^\/api\/admin\/candidates(?:\/.*)?$/, "candidates.view"],

    // Registration approval queue.
    ["GET", /^\/api\/admin\/approvals(?:\/.*)?$/, "approvals.review"],

    // Candidate groups.
    ["POST", /^\/api\/admin\/candidate-groups(?:\/.*)?$/, "groups.manage"],
    ["PUT", /^\/api\/admin\/candidate-groups\/[^/]+$/, "groups.manage"],
    ["DELETE", /^\/api\/admin\/candidate-groups\/[^/]+$/, "groups.manage"],
    ["GET", /^\/api\/admin\/candidate-groups(?:\/.*)?$/, "candidates.view"],

    // Attempts and live monitoring.
    ["POST", /^\/api\/admin\/attempts\/[^/]+\/[^/]+$/, "attempts.manage"],
    ["DELETE", /^\/api\/admin\/attempts\/[^/]+$/, "attempts.manage"],
    ["GET", /^\/api\/admin\/attempts(?:\/.*)?$/, "attempts.view"],
    ["GET", /^\/api\/admin\/live$/, "live.view"],

    // Feedback and insight pages, plus the Feedback badge read receipt.
    ["GET", /^\/api\/admin\/results$/, "results.view"],
    ["GET", /^\/api\/admin\/feedback$/, "feedback.view"],
    ["GET", /^\/api\/admin\/support\/count$/, "feedback.view"],
    ["POST", /^\/api\/admin\/support\/read$/, "feedback.view"],
    ["GET", /^\/api\/admin\/audit$/, "audit.view"],
    ["GET", /^\/api\/admin\/overview$/, "dashboard.view"],

    // Answer Key Calculator: keys, submissions and exam-wise temporary merit.
    ["GET", /^\/api\/admin\/answer-keys(?:\/.*)?$/, "answerkeys.view"],
    ["POST", /^\/api\/admin\/answer-keys(?:\/.*)?$/, "answerkeys.manage"],
    ["PUT", /^\/api\/admin\/answer-keys(?:\/.*)?$/, "answerkeys.manage"],
    ["DELETE", /^\/api\/admin\/answer-keys(?:\/.*)?$/, "answerkeys.manage"],

    // Configuration.
    ["GET", /^\/api\/admin\/settings(?:\/.*)?$/, "settings.manage"],
    ["PUT", /^\/api\/admin\/settings(?:\/.*)?$/, "settings.manage"],
    ["GET", /^\/api\/admin\/orgs$/, "settings.manage"],

    // Downloadable app installers live in landing settings.
    ["GET", /^\/api\/admin\/app-downloads(?:\/.*)?$/, "settings.manage"],
    ["POST", /^\/api\/admin\/app-downloads(?:\/.*)?$/, "settings.manage"],
    ["PUT", /^\/api\/admin\/app-downloads(?:\/.*)?$/, "settings.manage"],
    ["DELETE", /^\/api\/admin\/app-downloads(?:\/.*)?$/, "settings.manage"],

    // Admin web app package: administrators only, never public.
    ["GET", /^\/api\/admin\/web-apps\/admin\/download$/, "settings.manage"],
  ];

  const permissionRule = (method, pathname) => {
    const upper = String(method || "").toUpperCase();
    return ROUTE_RULES.find(([ruleMethod, pattern]) =>
      ruleMethod === upper && pattern.test(pathname)) || null;
  };

  const auth = (handler) => async (req, res, match) => {
    const admin = await requireAdmin(cookies(req)[ADMIN_COOKIE]);
    const pathname = new URL(req.url, "http://admin.local").pathname;
    const rule = permissionRule(req.method, pathname);
    if (!rule) {
      // Unknown route: super admins keep access, every other role is denied.
      if (!isSuperAdmin(admin)) throw forbidden("Your role does not allow this action.");
    } else if (rule[2]) {
      requirePermission(admin, rule[2]);
    }
    return handler(req, res, match, admin);
  };

  guarded[2]("/api/admin/me", auth(async (req, res, _match, admin) => {
    const updated = await authService.updateAdminProfile(admin, await readJson(req));
    return sendOk(res, { admin: await selfPayload(updated) });
  }));

  guarded[0]("/api/admin/overview", auth(async (_req, res) => sendOk(res, await overviewService.overview())));

  guarded[0]("/api/admin/assessments", auth(async (_req, res) => sendOk(res, { assessments: await assessmentsService.list() })));

  // ---- subjects -----------------------------------------------------------
  guarded[0]("/api/admin/subjects", auth(async (_req, res) =>
    sendOk(res, await subjectsService.list())));
  guarded[1]("/api/admin/subjects", auth(async (req, res) =>
    sendCreated(res, { subject: await subjectsService.create(await readJson(req)) })));
  guarded[2]("/api/admin/subjects/:id/assessments", auth(async (req, res, { params }) =>
    sendOk(res, await subjectsService.setAssessments(params.id, await readJson(req)))));
  guarded[2]("/api/admin/subjects/:id", auth(async (req, res, { params }) =>
    sendOk(res, { subject: await subjectsService.update(params.id, await readJson(req)) })));
  guarded[3]("/api/admin/subjects/:id", auth(async (_req, res, { params }) =>
    sendOk(res, await subjectsService.remove(params.id))));

  guarded[0]("/api/admin/assessments/:id/results", auth(async (_req, res, { params }) =>
    sendOk(res, await attemptsAdmin.assessmentResults(params.id))));
  guarded[1]("/api/admin/assessments", auth(async (req, res) => {
    const result = await assessmentsService.create(await readJson(req));
    return sendCreated(res, result);
  }));
  guarded[1]("/api/admin/assessments/import", auth(async (req, res) =>
    sendOk(res, await assessmentsService.importAssessmentsCsv(await readJson(req)))));
  guarded[0]("/api/admin/assessments/:id", auth(async (_req, res, { params }) => sendOk(res, await assessmentsService.get(params.id))));
  guarded[2]("/api/admin/assessments/:id", auth(async (req, res, { params }) =>
    sendOk(res, { assessment: await assessmentsService.update(params.id, await readJson(req)) })));
  guarded[3]("/api/admin/assessments/:id", auth(async (_req, res, { params }) => {
    await assessmentsService.remove(params.id);
    return sendOk(res);
  }));
  guarded[1]("/api/admin/assessments/:id/import", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.importFrom(await readJson(req), params.id))));
  guarded[1]("/api/admin/assessments/:id/papers", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.uploadPapers(await readJson(req), params.id))));
  guarded[1]("/api/admin/assessments/:id/questions/import", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.importQuestionsCsv(params.id, await readJson(req)))));
  guarded[3]("/api/admin/assessments/:id/questions", auth(async (_req, res, { params }) =>
    sendOk(res, await assessmentsService.removeAllQuestions(params.id))));
  guarded[1]("/api/admin/assessments/:id/groups", auth(async (req, res, { params }) =>
    sendCreated(res, { group: await assessmentsService.createAssessmentGroup(params.id, await readJson(req)) })));
  guarded[1]("/api/admin/assessments/:id/sections", auth(async (req, res, { params }) =>
    sendCreated(res, { section: await assessmentsService.createAssessmentSection(params.id, await readJson(req)) })));
  guarded[2]("/api/admin/groups/:id", auth(async (req, res, { params }) =>
    sendOk(res, { group: await assessmentsService.updateAssessmentGroup(Number(params.id), await readJson(req)) })));
  guarded[3]("/api/admin/groups/:id", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.removeAssessmentGroup(Number(params.id), await readJson(req)))));
  guarded[2]("/api/admin/sections/:id", auth(async (req, res, { params }) =>
    sendOk(res, { section: await assessmentsService.updateAssessmentSection(Number(params.id), await readJson(req)) })));
  guarded[3]("/api/admin/sections/:id", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.removeAssessmentSection(Number(params.id), await readJson(req)))));

  guarded[0]("/api/admin/assessments/:id/presentation", auth(async (_req, res, { params }) =>
    sendOk(res, await settingsService.assessmentPresentation(params.id))));
  guarded[2]("/api/admin/assessments/:id/presentation", auth(async (req, res, { params }) =>
    sendOk(res, await settingsService.updateAssessmentPresentation(params.id, await readJson(req)))));
  guarded[3]("/api/admin/assessments/:id/presentation", auth(async (req, res, { params }) =>
    sendOk(res, await settingsService.resetAssessmentPresentation(params.id, await readJson(req)))));

  guarded[0]("/api/admin/assessments/:id/instructions", auth(async (_req, res, { params }) =>
    sendOk(res, await assessmentsService.getInstructions(params.id))));
  guarded[2]("/api/admin/assessments/:id/instructions", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.updateInstructions(params.id, await readJson(req)))));

  guarded[2]("/api/admin/assessments/:id/languages", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.updateLanguages(params.id, await readJson(req)))));

  guarded[0]("/api/admin/assessments/:id/useful-data", auth(async (_req, res, { params }) =>
    sendOk(res, await assessmentsService.getUsefulData(params.id))));
  guarded[1]("/api/admin/assessments/:id/useful-data/upload", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.uploadUsefulDataFile(params.id, await readJson(req)))));
  guarded[2]("/api/admin/assessments/:id/useful-data", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.updateUsefulData(params.id, await readJson(req)))));

  guarded[0]("/api/admin/assessments/:id/question-instructions", auth(async (_req, res, { params }) =>
    sendOk(res, await assessmentsService.getQuestionInstructions(params.id))));
  guarded[2]("/api/admin/assessments/:id/question-instructions", auth(async (req, res, { params }) =>
    sendOk(res, await assessmentsService.updateQuestionInstructions(params.id, await readJson(req)))));

  guarded[0]("/api/admin/assessments/:id/paper-preview", auth(async (_req, res, { params }) =>
    sendOk(res, await assessmentsService.getPaperPreview(params.id))));

  guarded[0]("/api/admin/assessments/:id/candidate-groups", auth(async (_req, res, { params }) =>
    sendOk(res, await candidateGroupsService.forAssessment(params.id))));
  guarded[2]("/api/admin/assessments/:id/candidate-groups", auth(async (req, res, { params }) =>
    sendOk(res, await candidateGroupsService.setForAssessment(params.id, await readJson(req)))));

  guarded[0]("/api/admin/questions", auth(async (_req, res, match) => {
    const { page, pageSize, offset } = pageParams(match.url);
    return sendOk(res, await assessmentsService.listQuestions({
      assessmentId: match.url.searchParams.get("assessment") || "",
      sectionId: Number(match.url.searchParams.get("section") || 0),
      langId: Number(match.url.searchParams.get("lang") || 0),
      term: (match.url.searchParams.get("q") || "").trim(),
      page, pageSize, offset,
    }));
  }));
  guarded[0]("/api/admin/questions/:id", auth(async (_req, res, match) =>
    sendOk(res, await assessmentsService.getQuestion(
      Number(match.params.id),
      Number(match.url.searchParams.get("lang") || 0),
    ))));
  guarded[2]("/api/admin/questions/:id", auth(async (req, res, { params }) =>
    sendOk(res, { question: await assessmentsService.updateQuestion(Number(params.id), await readJson(req)) })));
  guarded[1]("/api/admin/questions/reorder", auth(async (req, res) => {
    const body = await readJson(req);
    return sendOk(res, await assessmentsService.reorderQuestions(body.assessmentId, body.ids));
  }));
  guarded[3]("/api/admin/questions/:id", auth(async (_req, res, { params }) =>
    sendOk(res, await assessmentsService.removeQuestion(Number(params.id)))));

  guarded[0]("/api/admin/approvals", auth(async (_req, res, match) =>
    sendOk(res, await registrationService.queue({
      status: (match.url.searchParams.get("status") || "pending").trim(),
      term: (match.url.searchParams.get("q") || "").trim(),
    }))));
  guarded[0]("/api/admin/approvals/count", auth(async (_req, res) =>
    sendOk(res, { counts: await registrationService.counts() })));

  guarded[0]("/api/admin/candidates", auth(async (_req, res, match) => {
    const { page, pageSize, offset } = pageParams(match.url);
    return sendOk(res, await candidatesService.list({ term: (match.url.searchParams.get("q") || "").trim(), page, pageSize, offset }));
  }));
  guarded[1]("/api/admin/candidates", auth(async (req, res) => sendCreated(res, { candidate: await candidatesService.create(await readJson(req)) })));
  guarded[1]("/api/admin/candidates/import", auth(async (req, res) => sendOk(res, await candidatesService.importCsv(await readJson(req)))));
  guarded[0]("/api/admin/candidates/check-login", auth(async (_req, res, match) =>
    sendOk(res, await candidatesService.loginAvailable(
      match.url.searchParams.get("login") || "",
      match.url.searchParams.get("exclude") || "",
    ))));
  guarded[0]("/api/admin/candidates/check-id", auth(async (_req, res, match) =>
    sendOk(res, await candidatesService.candidateIdAvailable(match.url.searchParams.get("id") || ""))));
  guarded[0]("/api/admin/candidates/:id", auth(async (_req, res, { params }) => sendOk(res, await candidatesService.get(params.id))));
  guarded[2]("/api/admin/candidates/:id", auth(async (req, res, { params }) => sendOk(res, { candidate: await candidatesService.update(params.id, await readJson(req)) })));
  guarded[3]("/api/admin/candidates/:id", auth(async (_req, res, { params }) => {
    await candidatesService.remove(params.id);
    return sendOk(res);
  }));
  guarded[1]("/api/admin/candidates/:id/reset-password", auth(async (req, res, { params }) => {
    await candidatesService.resetPassword(params.id, (await readJson(req)).password);
    return sendOk(res);
  }));
  guarded[1]("/api/admin/candidates/:id/approve", auth(async (req, res, { params }, admin) =>
    sendOk(res, {
      candidate: await registrationService.approve(params.id, {
        actor: admin.username,
        ip: requestIp(req),
      }),
    })));
  guarded[1]("/api/admin/candidates/:id/reject", auth(async (req, res, { params }, admin) => {
    const body = await readJson(req);
    return sendOk(res, {
      candidate: await registrationService.reject(params.id, {
        reason: body.reason,
        actor: admin.username,
        ip: requestIp(req),
      }),
    });
  }));

  guarded[0]("/api/admin/candidate-groups", auth(async (_req, res) =>
    sendOk(res, await candidateGroupsService.list())));
  guarded[1]("/api/admin/candidate-groups", auth(async (req, res) =>
    sendCreated(res, { group: await candidateGroupsService.create(await readJson(req)) })));
  guarded[0]("/api/admin/candidate-groups/:id", auth(async (_req, res, { params }) =>
    sendOk(res, await candidateGroupsService.getWithMembers(params.id))));
  guarded[2]("/api/admin/candidate-groups/:id", auth(async (req, res, { params }) =>
    sendOk(res, { group: await candidateGroupsService.update(params.id, await readJson(req)) })));
  guarded[3]("/api/admin/candidate-groups/:id", auth(async (_req, res, { params }) => {
    await candidateGroupsService.remove(params.id);
    return sendOk(res);
  }));

  guarded[0]("/api/admin/attempts", auth(async (_req, res, match) => {
    const { page, pageSize, offset } = pageParams(match.url);
    return sendOk(res, await attemptsAdmin.list({
      status: (match.url.searchParams.get("status") || "").trim(),
      assessmentId: (match.url.searchParams.get("assessment") || "").trim(),
      term: (match.url.searchParams.get("q") || "").trim(),
      page, pageSize, offset,
    }));
  }));
  guarded[0]("/api/admin/attempts/:id", auth(async (_req, res, { params }) => sendOk(res, await attemptsAdmin.detail(Number(params.id)))));
  guarded[3]("/api/admin/attempts/:id", auth(async (_req, res, { params }) => {
    await attemptsAdmin.remove(Number(params.id));
    return sendOk(res);
  }));
  guarded[1]("/api/admin/attempts/:id/:action", auth(async (req, res, { params }) => {
    const body = await readJson(req);
    const admin = await adminOf(req);
    return sendOk(res, await attemptsAdmin.act(Number(params.id), params.action, {
      actor: admin.username,
      ip: req.socket?.remoteAddress || req.headers["x-forwarded-for"] || "",
      minutes: body.minutes,
    }));
  }));

  guarded[0]("/api/admin/live", auth(async (_req, res) => sendOk(res, { live: await attemptsAdmin.live(), serverTime: new Date().toISOString() })));
  guarded[0]("/api/admin/results", auth(async (_req, res, match) =>
    sendOk(res, {
      results: await attemptsAdmin.results({
        assessmentId: (match.url.searchParams.get("assessment") || "").trim(),
        status: (match.url.searchParams.get("status") || "submitted").trim(),
      }),
    })));
  guarded[0]("/api/admin/feedback", auth(async (_req, res) =>
    sendOk(res, {
      feedback: await feedbackService.recent(200),
      summary: await feedbackService.summary(),
      support: await supportService.recent(100),
    })));
  guarded[0]("/api/admin/support/count", auth(async (_req, res) =>
    sendOk(res, { count: await supportService.unreadCount() })));
  guarded[1]("/api/admin/support/read", auth(async (req, res) => {
    const body = await readJson(req);
    return sendOk(res, await supportService.markRead(body.ids));
  }));

  guarded[0]("/api/admin/audit", auth(async (_req, res, match) => {
    const attemptId = Number(match.url.searchParams.get("attempt") || 0);
    const { pageSize } = pageParams(match.url);
    const audit = attemptId ? await auditRepo.listForAttempt(attemptId, pageSize) : await auditRepo.listRecent(pageSize);
    return sendOk(res, { audit });
  }));

  guarded[0]("/api/admin/orgs", auth(async (_req, res) => sendOk(res, { orgs: await orgsRepo.list() })));

  guarded[0]("/api/admin/settings", auth(async (_req, res) => sendOk(res, { settings: await settingsService.all() })));
  guarded[2]("/api/admin/settings", auth(async (req, res) => sendOk(res, { settings: await settingsService.update(await readJson(req)) })));

  guarded[0]("/api/admin/settings/instructions", auth(async (_req, res) => sendOk(res, await assessmentsService.getGlobalInstructions())));
  guarded[2]("/api/admin/settings/instructions", auth(async (req, res) => sendOk(res, await assessmentsService.updateGlobalInstructions(await readJson(req)))));

  // ---- Smart Material payment settings -------------------------------------
  guarded[0]("/api/admin/payment-settings", auth(async (_req, res) =>
    sendOk(res, { payment: await paymentSettingsService.adminConfig() })));
  guarded[2]("/api/admin/payment-settings", auth(async (req, res) =>
    sendOk(res, { payment: await paymentSettingsService.update(await readJson(req)) })));
  guarded[0]("/api/admin/payment-settings/qr", auth(async (_req, res) => {
    const image = await paymentSettingsService.qrImage();
    res.writeHead(200, {
      "Content-Type": image.mimeType,
      "Content-Length": String(image.bytes.length),
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end(image.bytes);
  }));

  // ---- downloadable apps ---------------------------------------------------
  guarded[0]("/api/admin/app-downloads", auth(async (_req, res) =>
    sendOk(res, await appDownloadsService.adminApps())));
  guarded[1]("/api/admin/app-downloads/:platform/chunks", auth(async (req, res, { params }) =>
    sendOk(res, await appDownloadsService.uploadChunk(params.platform, await readJson(req)))));
  guarded[1]("/api/admin/app-downloads/:platform/complete", auth(async (req, res, { params }, admin) =>
    sendOk(res, {
      app: await appDownloadsService.completeUpload(params.platform, await readJson(req), admin.username),
    })));
  guarded[2]("/api/admin/app-downloads/:platform", auth(async (req, res, { params }, admin) =>
    sendOk(res, {
      app: await appDownloadsService.saveMetadata(params.platform, await readJson(req), admin.username),
    })));
  guarded[3]("/api/admin/app-downloads/:platform", auth(async (_req, res, { params }) =>
    sendOk(res, await appDownloadsService.remove(params.platform))));

  // Admin web app package. The auth wrapper above enforces an administrator
  // session and the settings.manage permission before any bytes are sent.
  guarded[0]("/api/admin/web-apps/admin/download", auth(async (req, res) => {
    const info = windowsInstaller.adminWebAppInfo();
    const zip = await windowsInstaller.buildAdminInstaller(publicOrigin(req));
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Length": String(zip.length),
      "Content-Disposition": downloadFileName(info.fileName),
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Accept-Ranges": "none",
    });
    return res.end(zip);
  }));

  // ---- smart material ------------------------------------------------------
  guarded[0]("/api/admin/smart-materials", auth(async (_req, res) =>
    sendOk(res, await smartMaterialsService.list())));

  // Orders are registered before the generic `:id` routes so `/orders` is
  // always treated as the queue.
  guarded[0]("/api/admin/smart-materials/orders", auth(async (_req, res, match) =>
    sendOk(res, await smartMaterialOrdersService.adminList({
      status: match.url.searchParams.get("status") || "",
      page: match.url.searchParams.get("page"),
      pageSize: match.url.searchParams.get("pageSize"),
    }))));
  guarded[1]("/api/admin/smart-materials/orders/:id/approve", auth(async (_req, res, { params }, admin) =>
    sendOk(res, {
      order: await smartMaterialOrdersService.approve(params.id, admin),
    })));
  guarded[1]("/api/admin/smart-materials/orders/:id/reject", auth(async (req, res, { params }, admin) =>
    sendOk(res, {
      order: await smartMaterialOrdersService.reject(params.id, await readJson(req), admin),
    })));
  guarded[1]("/api/admin/smart-materials/:id/chunks", auth(async (req, res, { params }) =>
    sendOk(res, await smartMaterialsService.uploadChunk(params.id, await readJson(req)))));
  guarded[1]("/api/admin/smart-materials/:id/complete", auth(async (req, res, { params }, admin) =>
    sendCreated(res, {
      material: await smartMaterialsService.completeUpload(params.id, await readJson(req), admin.username),
    })));
  guarded[2]("/api/admin/smart-materials/:id", auth(async (req, res, { params }) =>
    sendOk(res, {
      material: await smartMaterialsService.edit(params.id, await readJson(req)),
    })));
  guarded[3]("/api/admin/smart-materials/:id", auth(async (_req, res, { params }) =>
    sendOk(res, await smartMaterialsService.remove(params.id))));
  guarded[0]("/api/admin/smart-materials/:id/cover", auth(async (_req, res, { params }) => {
    const image = await smartMaterialsService.cover(params.id, true);
    res.writeHead(200, {
      "Content-Type": image.mimeType,
      "Content-Length": String(image.bytes.length),
      "Cache-Control": "private, max-age=600",
      "X-Content-Type-Options": "nosniff",
    });
    return res.end(image.bytes);
  }));
  guarded[0]("/api/admin/smart-materials/:id/file", auth(async (req, res, { params }) =>
    serveAdminSmartMaterialFile(req, res, params.id)));

  // ---- answer key calculator ----------------------------------------------
  guarded[0]("/api/admin/answer-keys", auth(async (_req, res) =>
    sendOk(res, { exams: await answerKeyService.listExams() })));
  guarded[1]("/api/admin/answer-keys", auth(async (req, res, _match, admin) =>
    sendCreated(res, { exam: await answerKeyService.createExam(await readJson(req), admin) })));

  // Register the fixed submissions paths before `:id`.
  guarded[0]("/api/admin/answer-keys/submissions", auth(async (_req, res, match) => {
    const { page, pageSize } = pageParams(match.url);
    return sendOk(res, await answerKeyService.listSubmissions({
      examId: (match.url.searchParams.get("exam") || "").trim(),
      term: (match.url.searchParams.get("q") || "").trim(),
      page, pageSize,
    }));
  }));
  guarded[0]("/api/admin/answer-keys/submissions/:id", auth(async (_req, res, { params }) =>
    sendOk(res, { submission: await answerKeyService.getSubmission(Number(params.id)) })));
  guarded[3]("/api/admin/answer-keys/submissions/:id", auth(async (_req, res, { params }) =>
    sendOk(res, await answerKeyService.deleteSubmission(Number(params.id)))));

  guarded[0]("/api/admin/answer-keys/:id", auth(async (_req, res, { params }) =>
    sendOk(res, { exam: await answerKeyService.getExam(params.id) })));
  guarded[2]("/api/admin/answer-keys/:id", auth(async (req, res, { params }) =>
    sendOk(res, { exam: await answerKeyService.updateExam(params.id, await readJson(req)) })));
  guarded[3]("/api/admin/answer-keys/:id", auth(async (_req, res, { params }) =>
    sendOk(res, await answerKeyService.removeExam(params.id))));

  guarded[1]("/api/admin/answer-keys/:id/import", auth(async (req, res, { params }, admin) =>
    sendOk(res, await answerKeyService.importKey(params.id, (await readJson(req)).url, admin))));
  guarded[1]("/api/admin/answer-keys/:id/recalculate", auth(async (_req, res, { params }) => {
    const data = await answerKeyService.recalculateExam(params.id);
    return sendOk(res, { exam: data.exam, updated: data.updated });
  }));
  guarded[0]("/api/admin/answer-keys/:id/submissions", auth(async (_req, res, match, _admin) => {
    const { page, pageSize } = pageParams(match.url);
    return sendOk(res, await answerKeyService.listSubmissions({
      examId: match.params.id,
      term: (match.url.searchParams.get("q") || "").trim(),
      page, pageSize,
    }));
  }));
  guarded[0]("/api/admin/answer-keys/:id/merit", auth(async (_req, res, match) =>
    sendOk(res, await answerKeyService.adminMerit(match.params.id, {
      category: (match.url.searchParams.get("category") || "").trim(),
    }))));
  guarded[1]("/api/admin/answer-keys/:id/merit", auth(async (req, res, { params }) =>
    sendOk(res, { exam: await answerKeyService.setMerit(params.id, await readJson(req)) })));

  // ---- exports -------------------------------------------------------------
  guarded[0]("/api/admin/export/results.csv", auth(async (_req, res, match) => {
    const assessmentId = (match.url.searchParams.get("assessment") || "").trim();
    const status = (match.url.searchParams.get("status") || "").trim();
    const scope = `${assessmentId || "all"}-${status || "all"}`;
    return sendCsv(res, `results-${scope}.csv`, await reportService.resultsCsv({ assessmentId, status }));
  }));
  guarded[0]("/api/admin/export/attempts.csv", auth(async (_req, res, match) => {
    const assessmentId = (match.url.searchParams.get("assessment") || "").trim();
    const status = (match.url.searchParams.get("status") || "").trim();
    const scope = `${assessmentId || "all"}-${status || "all"}`;
    return sendCsv(res, `attempts-${scope}.csv`, await reportService.resultsCsv({ assessmentId, status }));
  }));
  guarded[0]("/api/admin/export/assessments.csv", auth(async (_req, res) => sendCsv(res, "assessments.csv", await reportService.assessmentsCsv())));
  guarded[0]("/api/admin/export/feedback.csv", auth(async (_req, res) => sendCsv(res, "feedback.csv", await reportService.feedbackCsv())));
  guarded[0]("/api/admin/export/candidates.csv", auth(async (_req, res) => sendCsv(res, "candidates.csv", await reportService.candidatesCsv())));
  guarded[0]("/api/admin/export/audit.csv", auth(async (_req, res) => sendCsv(res, "audit.csv", await reportService.auditCsv())));
  guarded[0]("/api/admin/export/questions.csv", auth(async (_req, res, match) => {
    const assessmentId = (match.url.searchParams.get("assessment") || "").trim();
    return sendCsv(res, `questions-${assessmentId || "all"}.csv`, await reportService.questionsCsv(assessmentId));
  }));
  guarded[0]("/api/admin/export/answer-key-submissions.csv", auth(async (_req, res, match) => {
    const examId = (match.url.searchParams.get("exam") || "").trim();
    return sendCsv(
      res,
      `answer-key-submissions-${examId || "all"}.csv`,
      await answerKeyService.submissionsCsv(examId),
    );
  }));
  guarded[0]("/api/admin/export/answer-key-merit.csv", auth(async (_req, res, match) => {
    const examId = (match.url.searchParams.get("exam") || "").trim();
    if (!examId) throw forbidden("Choose an exam before exporting its merit list.");
    return sendCsv(res, `answer-key-merit-${examId}.csv`, await answerKeyService.meritCsv(examId));
  }));

  router.get("/api/admin/health", (_req, res) => sendJson(res, 200, { ok: true, uptime: process.uptime() }));
}

async function adminOf(req) {
  const admin = await authService.adminFromToken(cookies(req)[ADMIN_COOKIE]);
  return admin || { username: "system" };
}

const requestIp = (req) => req.socket?.remoteAddress || req.headers["x-forwarded-for"] || "";
