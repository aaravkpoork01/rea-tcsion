// First-run bootstrap: org, admin, demo candidate and the seeded paper.
import { join } from "node:path";

import { config } from "../../config/index.mjs";
import { hashPassword } from "../core/crypto.mjs";
import { nowIso } from "../core/time.mjs";
import { importPaper } from "../domain/paper-import.mjs";
import { SCHEMA_SQL } from "./schema.mjs";
import { migrateXrayPapers } from "./xray-papers.mjs";
import { all, db, one, run, useMongo, usePostgres } from "./connection.mjs";
import { updateMany } from "./mongo.mjs";
import { TOPBAR_DEFAULTS, TOOL_DEFAULTS } from "../domain/ui-config.mjs";
import { clearSettingsCache, SUBJECT_TOPBAR_KEY, SUBJECT_TOOLS_KEY } from "../services/settings.service.mjs";
import * as orgsRepo from "./repositories/orgs.repo.mjs";
import * as adminsRepo from "./repositories/admins.repo.mjs";
import * as assessmentsRepo from "./repositories/assessments.repo.mjs";
import * as candidatesRepo from "./repositories/candidates.repo.mjs";
import * as settingsRepo from "./repositories/settings.repo.mjs";
import * as subjectsRepo from "./repositories/subjects.repo.mjs";
import { logger } from "../core/logger.mjs";

const SEED_ASSESSMENT_ID = "M62";
const SEED_BASE_PATH = `/per/g03/pub/${"726"}/ASM/OnlineAssessment/${SEED_ASSESSMENT_ID}/`;

// CCE old papers expose one toolbar action only: Question Instructions.
// The rule is stored against the subject so every current and future paper in
// `cce-old-mock` inherits it, and an assessment-level override can still opt a
// single paper out later.
const CCE_SUBJECT_ID = "cce-old-mock";
const CCE_PRESENTATION_MIGRATION = "migration:cce_old_mock_presentation_v1";
const CCE_TOPBAR_OVERRIDE = JSON.stringify({
  items: Object.fromEntries(Object.entries(TOPBAR_DEFAULTS).map(([key, defaults]) => [
    key,
    { label: defaults.label, mode: key === "question_instructions" ? "show" : "hide" },
  ])),
  custom: [],
  solo: true,
});
const CCE_TOOLS_OVERRIDE = JSON.stringify(
  Object.fromEntries(Object.keys(TOOL_DEFAULTS).map((key) => [key, "hide"])),
);

let schemaInitPromise = null;

/**
 * Columns added after the first release. `CREATE TABLE IF NOT EXISTS` leaves
 * an existing table untouched, so patch older databases explicitly.
 */
async function ensureCandidateColumns() {
  if (usePostgres) {
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS system_name TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS group_id TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS registration_source TEXT NOT NULL DEFAULT 'admin'");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS reviewed_at TEXT");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS reviewed_by TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS rejection_reason TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS terms_accepted_at TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS terms_version TEXT NOT NULL DEFAULT ''");
    await db.query("CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status)");
    return;
  }
  const columns = db.prepare("PRAGMA table_info(candidates)").all();
  const missing = (name) => !columns.some((column) => column.name === name);
  if (missing("system_name")) {
    await db.query("ALTER TABLE candidates ADD COLUMN system_name TEXT NOT NULL DEFAULT ''");
  }
  if (missing("group_id")) {
    await db.query("ALTER TABLE candidates ADD COLUMN group_id TEXT NOT NULL DEFAULT ''");
  }
  if (missing("registration_source")) {
    await db.query("ALTER TABLE candidates ADD COLUMN registration_source TEXT NOT NULL DEFAULT 'admin'");
  }
  if (missing("reviewed_at")) {
    await db.query("ALTER TABLE candidates ADD COLUMN reviewed_at TEXT");
  }
  if (missing("reviewed_by")) {
    await db.query("ALTER TABLE candidates ADD COLUMN reviewed_by TEXT NOT NULL DEFAULT ''");
  }
  if (missing("rejection_reason")) {
    await db.query("ALTER TABLE candidates ADD COLUMN rejection_reason TEXT NOT NULL DEFAULT ''");
  }
  if (missing("terms_accepted_at")) {
    await db.query("ALTER TABLE candidates ADD COLUMN terms_accepted_at TEXT NOT NULL DEFAULT ''");
  }
  if (missing("terms_version")) {
    await db.query("ALTER TABLE candidates ADD COLUMN terms_version TEXT NOT NULL DEFAULT ''");
  }
  await db.query("CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status)");
}

/** Assessment access and fullscreen policy added after the first release. */
async function ensureAssessmentColumns() {
  if (usePostgres) {
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS open_to_all INTEGER NOT NULL DEFAULT 1");
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS require_fullscreen INTEGER NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS enable_fullscreen INTEGER NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS track_fullscreen INTEGER NOT NULL DEFAULT 1");
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS quiz_xml TEXT");
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS conf_xml TEXT");
    return;
  }
  const columns = db.prepare("PRAGMA table_info(assessments)").all();
  if (!columns.some((column) => column.name === "open_to_all")) {
    await db.query("ALTER TABLE assessments ADD COLUMN open_to_all INTEGER NOT NULL DEFAULT 1");
  }
  if (!columns.some((column) => column.name === "require_fullscreen")) {
    await db.query("ALTER TABLE assessments ADD COLUMN require_fullscreen INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some((column) => column.name === "enable_fullscreen")) {
    await db.query("ALTER TABLE assessments ADD COLUMN enable_fullscreen INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some((column) => column.name === "track_fullscreen")) {
    await db.query("ALTER TABLE assessments ADD COLUMN track_fullscreen INTEGER NOT NULL DEFAULT 1");
  }
  if (!columns.some((column) => column.name === "quiz_xml")) {
    await db.query("ALTER TABLE assessments ADD COLUMN quiz_xml TEXT");
  }
  if (!columns.some((column) => column.name === "conf_xml")) {
    await db.query("ALTER TABLE assessments ADD COLUMN conf_xml TEXT");
  }
}

/** Subject grouping added after the first release. */
async function ensureSubjectSchema() {
  if (usePostgres) {
    await db.query("ALTER TABLE assessments ADD COLUMN IF NOT EXISTS subject_id TEXT NOT NULL DEFAULT ''");
    await db.query("CREATE INDEX IF NOT EXISTS idx_assessments_subject ON assessments(subject_id)");
    return;
  }
  const columns = db.prepare("PRAGMA table_info(assessments)").all();
  if (!columns.some((column) => column.name === "subject_id")) {
    await db.query("ALTER TABLE assessments ADD COLUMN subject_id TEXT NOT NULL DEFAULT ''");
  }
  await db.query("CREATE INDEX IF NOT EXISTS idx_assessments_subject ON assessments(subject_id)");
}

/**
 * Apply the CCE old-paper toolbar rule once per database. The subject already
 * exists on production, so this also cleans up any older per-assessment
 * presentation overrides that would otherwise win over the subject rule.
 */
async function migrateCcePresentation() {
  if (await settingsRepo.getSetting(CCE_PRESENTATION_MIGRATION)) return;
  const subject = await subjectsRepo.findById(CCE_SUBJECT_ID);
  if (!subject) return;

  const assessments = (await assessmentsRepo.listBrief())
    .filter((assessment) => assessment.subject_id === CCE_SUBJECT_ID);
  for (const assessment of assessments) {
    await settingsRepo.deleteSetting(`assessment_topbar:${assessment.id}`);
    await settingsRepo.deleteSetting(`assessment_tools:${assessment.id}`);
  }
  if (!(await settingsRepo.getSetting(SUBJECT_TOPBAR_KEY(CCE_SUBJECT_ID)))) {
    await settingsRepo.setSetting(SUBJECT_TOPBAR_KEY(CCE_SUBJECT_ID), CCE_TOPBAR_OVERRIDE);
  }
  if (!(await settingsRepo.getSetting(SUBJECT_TOOLS_KEY(CCE_SUBJECT_ID)))) {
    await settingsRepo.setSetting(SUBJECT_TOOLS_KEY(CCE_SUBJECT_ID), CCE_TOOLS_OVERRIDE);
  }
  await settingsRepo.setSetting(CCE_PRESENTATION_MIGRATION, nowIso());
  clearSettingsCache();
  logger.info("applied CCE old-paper presentation rule");
}

/** Attempt metrics added after the first release. */
async function ensureAttemptColumns() {
  if (usePostgres) {
    await db.query("ALTER TABLE attempts ADD COLUMN IF NOT EXISTS fullscreen_seconds INTEGER NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE attempts ADD COLUMN IF NOT EXISTS fullscreen_toggle_count INTEGER NOT NULL DEFAULT 0");
    return;
  }
  const columns = db.prepare("PRAGMA table_info(attempts)").all();
  if (!columns.some((column) => column.name === "fullscreen_seconds")) {
    await db.query("ALTER TABLE attempts ADD COLUMN fullscreen_seconds INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some((column) => column.name === "fullscreen_toggle_count")) {
    await db.query("ALTER TABLE attempts ADD COLUMN fullscreen_toggle_count INTEGER NOT NULL DEFAULT 0");
  }
}

/**
 * Team/RBAC columns added after the first release. Also promotes the oldest
 * account when an existing installation has no super administrator, so the
 * person who already owns the console keeps control after the upgrade.
 */
async function ensureAdminColumns() {
  if (usePostgres) {
    await db.query("ALTER TABLE admins ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'");
    await db.query("ALTER TABLE admins ADD COLUMN IF NOT EXISTS permissions TEXT");
    await db.query("ALTER TABLE admins ADD COLUMN IF NOT EXISTS created_by INTEGER");
    await db.query("ALTER TABLE admins ADD COLUMN IF NOT EXISTS last_login_at TEXT NOT NULL DEFAULT ''");
    await db.query("ALTER TABLE admins ADD COLUMN IF NOT EXISTS updated_at TEXT NOT NULL DEFAULT ''");
    await db.query("CREATE INDEX IF NOT EXISTS idx_admins_role_status ON admins(role, status)");
  } else {
    const columns = db.prepare("PRAGMA table_info(admins)").all();
    const missing = (name) => !columns.some((column) => column.name === name);
    if (missing("status")) {
      await db.query("ALTER TABLE admins ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
    }
    if (missing("permissions")) {
      await db.query("ALTER TABLE admins ADD COLUMN permissions TEXT");
    }
    if (missing("created_by")) {
      await db.query("ALTER TABLE admins ADD COLUMN created_by INTEGER");
    }
    if (missing("last_login_at")) {
      await db.query("ALTER TABLE admins ADD COLUMN last_login_at TEXT NOT NULL DEFAULT ''");
    }
    if (missing("updated_at")) {
      await db.query("ALTER TABLE admins ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    }
    await db.query("CREATE INDEX IF NOT EXISTS idx_admins_role_status ON admins(role, status)");
  }

  const total = Number((await one("SELECT COUNT(*) AS n FROM admins"))?.n ?? 0);
  if (!total) return;
  const superAdmins = Number((await one(
    "SELECT COUNT(*) AS n FROM admins WHERE role = 'super_admin'",
  ))?.n ?? 0);
  if (superAdmins > 0) return;
  await run(`UPDATE admins
    SET role = 'super_admin', status = 'active', updated_at = ?
    WHERE id = (SELECT id FROM admins ORDER BY id LIMIT 1)`, nowIso());
  logger.warn("No super administrator existed; promoted the oldest admin account to super_admin.");
}

/** Absolute session expiry and answer-key ownership added after the first release. */
async function ensureSecurityColumns() {
  if (usePostgres) {
    await db.query("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS absolute_expires_at TEXT NOT NULL DEFAULT ''");
    await db.query("UPDATE sessions SET absolute_expires_at = expires_at WHERE absolute_expires_at = '' OR absolute_expires_at IS NULL");
    await db.query("ALTER TABLE answer_key_submissions ADD COLUMN IF NOT EXISTS candidate_id TEXT NOT NULL DEFAULT ''");
    await db.query("CREATE INDEX IF NOT EXISTS idx_answer_key_submissions_candidate ON answer_key_submissions(candidate_id)");
    return;
  }

  const sessionColumns = db.prepare("PRAGMA table_info(sessions)").all();
  if (!sessionColumns.some((column) => column.name === "absolute_expires_at")) {
    await db.query("ALTER TABLE sessions ADD COLUMN absolute_expires_at TEXT NOT NULL DEFAULT ''");
  }
  await db.query("UPDATE sessions SET absolute_expires_at = expires_at WHERE absolute_expires_at = '' OR absolute_expires_at IS NULL");

  const submissionColumns = db.prepare("PRAGMA table_info(answer_key_submissions)").all();
  if (!submissionColumns.some((column) => column.name === "candidate_id")) {
    await db.query("ALTER TABLE answer_key_submissions ADD COLUMN candidate_id TEXT NOT NULL DEFAULT ''");
  }
  await db.query("CREATE INDEX IF NOT EXISTS idx_answer_key_submissions_candidate ON answer_key_submissions(candidate_id)");
}

/**
 * Older databases stored a single group per candidate. Copy those values into
 * the membership table so the multi-group UI sees them. Assessments that were
 * already restricted keep their restriction instead of becoming open to all.
 */
async function migrateCandidateGroups() {
  await db.query(`INSERT INTO candidate_group_members(candidate_id, group_id)
    SELECT c.id, c.group_id FROM candidates c
    JOIN candidate_groups g ON g.id = c.group_id
    WHERE c.group_id <> ''
      AND NOT EXISTS (
        SELECT 1 FROM candidate_group_members m
        WHERE m.candidate_id = c.id AND m.group_id = c.group_id
      )`);
  await db.query(`UPDATE assessments SET open_to_all = 0
    WHERE EXISTS (
      SELECT 1 FROM assessment_candidate_groups acg
      WHERE acg.assessment_id = assessments.id
    )`);
}

/**
 * Smart Material started as a per-assessment feature. It is now one global
 * book library, so older tables must lose the NOT NULL assessment column and
 * its foreign key. Postgres can alter the column in place; SQLite needs a
 * table rebuild because it cannot drop a column constraint.
 */
async function migrateSmartMaterials() {
  if (usePostgres) {
    await db.query("ALTER TABLE smart_materials ALTER COLUMN assessment_id DROP NOT NULL").catch(() => {});
    await db.query("ALTER TABLE smart_materials DROP CONSTRAINT IF EXISTS smart_materials_assessment_id_fkey").catch(() => {});
    await db.query("DROP INDEX IF EXISTS idx_smart_materials_assessment").catch(() => {});
    await db.query("CREATE INDEX IF NOT EXISTS idx_smart_materials_sort ON smart_materials(sort_order, created_at)").catch(() => {});
    return;
  }

  const columns = await all("PRAGMA table_info(smart_materials)");
  const assessmentColumn = columns.find((column) => column.name === "assessment_id");
  if (!assessmentColumn || !Number(assessmentColumn.notnull)) return;

  await db.query("PRAGMA foreign_keys = OFF");
  try {
    await db.query("ALTER TABLE smart_materials RENAME TO smart_materials_legacy");
    await db.query(`CREATE TABLE smart_materials (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'application/pdf',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      page_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      cover TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await db.query(`INSERT INTO smart_materials
      (id, name, file_name, mime_type, size_bytes, page_count, chunk_count,
       cover, sort_order, created_by, created_at, updated_at)
      SELECT id, name, file_name, mime_type, size_bytes, page_count, chunk_count,
       cover, sort_order, created_by, created_at, updated_at
      FROM smart_materials_legacy`);
    await db.query("DROP TABLE smart_materials_legacy");
  } finally {
    await db.query("PRAGMA foreign_keys = ON");
  }
  await db.query("DROP INDEX IF EXISTS idx_smart_materials_assessment");
  await db.query("CREATE INDEX IF NOT EXISTS idx_smart_materials_sort ON smart_materials(sort_order, created_at)");
}

/**
 * Smart Material selling: price/discount columns on the book row, plus the
 * order and purchase tables. The tables are part of SCHEMA_SQL for fresh
 * installs; these statements upgrade databases created before monetisation.
 * This must run after migrateSmartMaterials(), which rebuilds old SQLite
 * tables and would otherwise drop the new columns.
 */
async function ensureSmartMaterialCommerce() {
  if (usePostgres) {
    await db.query("ALTER TABLE smart_materials ADD COLUMN IF NOT EXISTS price_paise INTEGER NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE smart_materials ADD COLUMN IF NOT EXISTS discount_percent INTEGER NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE smart_materials ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT ''");
    await db.query("CREATE INDEX IF NOT EXISTS idx_smart_materials_subject ON smart_materials(subject, sort_order, created_at)");
    await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_orders_candidate ON smart_material_orders(candidate_id, created_at)");
    await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_orders_material ON smart_material_orders(material_id, created_at)");
    await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_orders_status ON smart_material_orders(status, created_at)");
    await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_purchases_candidate ON smart_material_purchases(candidate_id)");
    return;
  }

  const columns = db.prepare("PRAGMA table_info(smart_materials)").all();
  if (!columns.some((column) => column.name === "price_paise")) {
    await db.query("ALTER TABLE smart_materials ADD COLUMN price_paise INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some((column) => column.name === "discount_percent")) {
    await db.query("ALTER TABLE smart_materials ADD COLUMN discount_percent INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some((column) => column.name === "subject")) {
    await db.query("ALTER TABLE smart_materials ADD COLUMN subject TEXT NOT NULL DEFAULT ''");
  }
  await db.query("CREATE INDEX IF NOT EXISTS idx_smart_materials_subject ON smart_materials(subject, sort_order, created_at)");
  await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_orders_candidate ON smart_material_orders(candidate_id, created_at)");
  await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_orders_material ON smart_material_orders(material_id, created_at)");
  await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_orders_status ON smart_material_orders(status, created_at)");
  await db.query("CREATE INDEX IF NOT EXISTS idx_smart_material_purchases_candidate ON smart_material_purchases(candidate_id)");
}

/**
 * Replace legacy branding that early seeds wrote into the database. This is a
 * one-time compatibility migration for existing installs; new seeds never use
 * these names. Only exact legacy defaults are touched so custom names survive.
 */
async function migrateBranding() {
  await run("UPDATE assessments SET name = ? WHERE name = ?",
    "Exam Intelligence Mock Assessment", "TCS iON Mock Assessment");
  await run("UPDATE orgs SET name = ? WHERE name = ?", "Exam Intelligence", "TCS iON");
  await run("UPDATE settings SET value = ? WHERE key = 'site_name' AND value = ?",
    "Exam Intelligence Assessment Platform", "TCS iON Assessment Platform");
  await run("UPDATE settings SET value = ? WHERE key = 'org_name' AND value = ?",
    "Exam Intelligence", "TCS iON");
  await run("UPDATE settings SET value = ? WHERE key = 'brand_name' AND value = ?",
    "Exam Intelligence", "TCS iON");
  await run("UPDATE settings SET value = ? WHERE key = 'brand_mark' AND value = ?",
    "EI", "iON");
}

/** MongoDB equivalent of migrateBranding(). */
async function migrateBrandingMongo() {
  await updateMany("assessments", { name: "TCS iON Mock Assessment" },
    { $set: { name: "Exam Intelligence Mock Assessment" } });
  await updateMany("orgs", { name: "TCS iON" }, { $set: { name: "Exam Intelligence" } });
  await updateMany("settings", { key: "site_name", value: "TCS iON Assessment Platform" },
    { $set: { value: "Exam Intelligence Assessment Platform" } });
  await updateMany("settings", { key: "org_name", value: "TCS iON" },
    { $set: { value: "Exam Intelligence" } });
  await updateMany("settings", { key: "brand_name", value: "TCS iON" },
    { $set: { value: "Exam Intelligence" } });
  await updateMany("settings", { key: "brand_mark", value: "iON" }, { $set: { value: "EI" } });
}

/** Sessions created before absolute expiry existed must inherit their expiry. */
async function migrateSessionExpiryMongo() {
  await updateMany(
    "sessions",
    {
      $or: [
        { absolute_expires_at: "" },
        { absolute_expires_at: null },
        { absolute_expires_at: { $exists: false } },
      ],
    },
    [{ $set: { absolute_expires_at: "$expires_at" } }],
  );
}

export async function ensureSchema() {
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      try {
        if (useMongo) {
          // Collections and indexes are created by src/db/mongo.mjs. Only the
          // data migrations that used to run with the SQL schema remain here.
          await migrateCcePresentation();
          await migrateBrandingMongo();
          await migrateSessionExpiryMongo();
          await migrateXrayPapers();
          logger.debug("MongoDB schema ensured");
          return;
        }
        await db.query(SCHEMA_SQL);
        await ensureCandidateColumns();
        await ensureSubjectSchema();
        await migrateCcePresentation();
        await ensureAssessmentColumns();
        await ensureAttemptColumns();
        await ensureAdminColumns();
        await ensureSecurityColumns();
        await migrateCandidateGroups();
        await migrateSmartMaterials();
        await ensureSmartMaterialCommerce();
        await migrateBranding();
        await migrateXrayPapers();
        logger.debug("Database schema ensured");
      } catch (err) {
        logger.error("Failed to ensure schema", err);
      }
    })();
  }
  return schemaInitPromise;
}

export async function seed() {
  await ensureSchema();
  const orgId = config.seed.orgId;

  await orgsRepo.ensure(orgId, "Exam Intelligence", nowIso());

  if (!(await adminsRepo.any())) {
    // A fresh installation must choose its own credentials. Without an
    // explicit password we leave the console unclaimed instead of shipping a
    // well-known default.
    if (!config.seed.adminPassword) {
      logger.warn("No admin exists and SEED_ADMIN_PASSWORD is not set; skipping admin seed.");
    } else {
      await adminsRepo.create({
        username: config.seed.adminUser,
        passwordHash: hashPassword(config.seed.adminPassword),
        name: "Administrator",
        role: "super_admin",
        createdAt: nowIso(),
      });
      logger.info(`seeded admin "${config.seed.adminUser}"`);
    }
  }

  if (!(await assessmentsRepo.findById(SEED_ASSESSMENT_ID))) {
    const base = join(config.paths.mirror, ...SEED_BASE_PATH.replace(/^\/|\/$/g, "").split("/"));
    try {
      await importPaper({
        orgId,
        assessmentId: SEED_ASSESSMENT_ID,
        quizPath: join(base, "quiz.xml"),
        confPath: join(base, "confDetails.xml"),
        meta: { name: "Exam Intelligence Mock Assessment", type: "mock", basePath: SEED_BASE_PATH },
      });
      logger.info("seeded assessment M62 from mirror XML");
    } catch (error) {
      logger.warn(`paper seed skipped: ${error.message}`);
    }
  }

  if (config.seed.candidatePassword
    && !(await candidatesRepo.findByLogin(config.seed.candidateLogin))) {
    await candidatesRepo.create({
      id: "C11111",
      orgId,
      login: config.seed.candidateLogin,
      passwordHash: hashPassword(config.seed.candidatePassword),
      name: "Your Name",
      email: "your.name@example.com",
      phone: "",
      status: "active",
      createdAt: nowIso(),
    });
    logger.info(`seeded candidate "${config.seed.candidateLogin}"`);
  } else if (!config.seed.candidatePassword) {
    logger.debug("SEED_CANDIDATE_PASSWORD not set; skipping demo candidate seed.");
  }

  if (!(await settingsRepo.getSetting("site_name"))) await settingsRepo.setSetting("site_name", "Exam Intelligence Assessment Platform");
  if (!(await settingsRepo.getSetting("org_name"))) await settingsRepo.setSetting("org_name", "Exam Intelligence");
}
