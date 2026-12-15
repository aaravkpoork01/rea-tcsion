// MongoDB storage backend.
//
// The application was originally written against SQLite/Postgres. This module
// keeps the same row-shaped documents so the repositories and services can be
// migrated without changing their public API: one collection per former table,
// snake_case fields, and JSON text columns left as strings.
import { AsyncLocalStorage } from "node:async_hooks";

import { MongoClient } from "mongodb";

// Side-effect import: config loads `.env` before the URI is read below.
import "../../config/index.mjs";

const uri = String(process.env.MONGODB_URI || process.env.MONGO_URL || "").trim();

export const useMongo = Boolean(uri);

function databaseName() {
  if (process.env.MONGODB_DB) return String(process.env.MONGODB_DB).trim();
  try {
    const parsed = new URL(uri.replace(/^mongodb\+srv:/, "http:").replace(/^mongodb:/, "http:"));
    const fromPath = parsed.pathname.replace(/^\//, "").trim();
    if (fromPath) return decodeURIComponent(fromPath.split("?")[0]);
  } catch {
    // Fall through to the default name.
  }
  return "exam_intelligence";
}

export const mongoDbName = databaseName();

let client = null;
let database = null;
let connecting = null;
let initError = null;
const sessionStorage = new AsyncLocalStorage();

const INDEXES = [
  ["admins", { username: 1 }, { unique: true }],
  ["admins", { id: 1 }, { unique: true }],
  ["candidates", { id: 1 }, { unique: true }],
  ["candidates", { login: 1 }, { unique: true }],
  ["candidates", { status: 1 }],
  ["candidates", { created_at: -1 }],
  ["assessments", { id: 1 }, { unique: true }],
  ["assessments", { org_id: 1 }],
  ["subjects", { id: 1 }, { unique: true }],
  ["orgs", { id: 1 }, { unique: true }],
  ["groups", { id: 1 }, { unique: true }],
  ["groups", { assessment_id: 1, seq: 1 }],
  ["sections", { id: 1 }, { unique: true }],
  ["sections", { group_id: 1, seq: 1 }],
  ["questions", { id: 1 }, { unique: true }],
  ["questions", { assessment_id: 1, seq: 1 }],
  ["questions", { section_id: 1 }],
  ["questions", { group_id: 1 }],
  ["options", { id: 1 }, { unique: true }],
  ["options", { question_id: 1, seq: 1 }],
  ["question_languages", { id: 1 }, { unique: true }],
  ["question_languages", { question_id: 1, lang_id: 1 }, { unique: true }],
  ["option_languages", { id: 1 }, { unique: true }],
  ["option_languages", { option_id: 1, lang_id: 1 }, { unique: true }],
  ["assessment_languages", { assessment_id: 1, lang_id: 1 }, { unique: true }],
  ["comprehensions", { id: 1 }, { unique: true }],
  ["comprehensions", { assessment_id: 1, ext_id: 1 }],
  ["attempts", { id: 1 }, { unique: true }],
  ["attempts", { candidate_id: 1, assessment_id: 1, status: 1 }],
  ["attempts", { assessment_id: 1, status: 1 }],
  ["attempts", { status: 1, last_seen_at: -1 }],
  ["responses", { id: 1 }, { unique: true }],
  ["responses", { attempt_id: 1, question_id: 1 }, { unique: true }],
  ["responses", { attempt_id: 1 }],
  ["sessions", { token: 1 }, { unique: true }],
  ["sessions", { kind: 1, subject_id: 1 }],
  ["sessions", { expires_at: 1 }],
  ["settings", { key: 1 }, { unique: true }],
  ["meta", { key: 1 }, { unique: true }],
  ["candidate_groups", { id: 1 }, { unique: true }],
  ["candidate_group_members", { candidate_id: 1, group_id: 1 }, { unique: true }],
  ["candidate_group_members", { group_id: 1 }],
  ["assessment_candidate_groups", { assessment_id: 1, group_id: 1 }, { unique: true }],
  ["assessment_candidate_groups", { group_id: 1 }],
  ["audit_log", { id: 1 }, { unique: true }],
  ["audit_log", { attempt_id: 1 }],
  ["feedback", { id: 1 }, { unique: true }],
  ["feedback", { attempt_id: 1 }],
  ["support_requests", { id: 1 }, { unique: true }],
  ["support_requests", { status: 1, id: -1 }],
  ["app_downloads", { platform: 1 }, { unique: true }],
  ["app_download_chunks", { platform: 1, upload_id: 1, chunk_index: 1 }, { unique: true }],
  ["app_download_chunks", { created_at: 1 }],
  ["smart_materials", { id: 1 }, { unique: true }],
  ["smart_materials", { sort_order: 1, created_at: 1 }],
  ["smart_material_chunks", { material_id: 1, chunk_index: 1 }, { unique: true }],
  ["smart_material_chunks", { created_at: 1 }],
  ["smart_material_orders", { id: 1 }, { unique: true }],
  ["smart_material_orders", { candidate_id: 1, created_at: -1 }],
  ["smart_material_orders", { status: 1, created_at: -1 }],
  ["smart_material_purchases", { material_id: 1, candidate_id: 1 }, { unique: true }],
  ["smart_material_purchases", { candidate_id: 1 }],
  ["answer_key_exams", { id: 1 }, { unique: true }],
  ["answer_key_exams", { status: 1, created_at: -1 }],
  ["answer_key_submissions", { id: 1 }, { unique: true }],
  ["answer_key_submissions", { exam_id: 1, submitted_at: -1 }],
  ["answer_key_submissions", { exam_id: 1, roll_no: 1 }],
];

/** Connect once per process. Safe to call from every repository. */
export async function connect() {
  if (!useMongo) return null;
  if (database) return database;
  if (connecting) return connecting;
  connecting = (async () => {
    client = new MongoClient(uri, {
      appName: "exam-intelligence",
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      retryWrites: true,
    });
    await client.connect();
    database = client.db(mongoDbName);
    initError = null;
    // Index creation is idempotent; do it once per cold start. A failure here
    // should not prevent reads, so report it and continue.
    for (const [name, keys, options] of INDEXES) {
      try {
        await database.collection(name).createIndex(keys, options || {});
      } catch (error) {
        console.warn(`[mongo] index ${name} failed: ${error.message}`);
      }
    }
    return database;
  })();
  try {
    return await connecting;
  } catch (error) {
    connecting = null;
    initError = error;
    throw error;
  }
}

if (useMongo) {
  // Repositories are imported during startup. Connect eagerly so the first
  // request is not slow, but never throw here: a cold-start network failure
  // would otherwise take down every route, including static health checks and
  // the diagnostic endpoint that reports the cause.
  try {
    await connect();
  } catch (error) {
    initError = error;
    console.error(`[mongo] initial connection failed: ${error.message}`);
  }
}

/** Connection state for health and diagnostic endpoints. */
export function mongoStatus() {
  return {
    useMongo,
    connected: Boolean(database),
    database: mongoDbName,
    error: initError ? String(initError.message || initError) : null,
  };
}

/** Collection accessor. */
export function collection(name) {
  if (!database) {
    throw new Error(
      `MongoDB is not connected${initError ? `: ${initError.message}` : ""}`,
    );
  }
  return database.collection(name);
}

function withSession(options = {}) {
  const session = sessionStorage.getStore();
  return session ? { ...options, session } : options;
}

export async function find(name, filter = {}, options = {}) {
  return collection(name).find(filter, withSession(options)).toArray();
}

export async function findOne(name, filter = {}, options = {}) {
  return collection(name).findOne(filter, withSession(options));
}

export async function insertOne(name, doc, options = {}) {
  return collection(name).insertOne(doc, withSession(options));
}

export async function insertMany(name, docs, options = {}) {
  if (!docs.length) return { insertedCount: 0 };
  return collection(name).insertMany(docs, withSession(options));
}

export async function updateOne(name, filter, update, options = {}) {
  return collection(name).updateOne(filter, update, withSession(options));
}

export async function updateMany(name, filter, update, options = {}) {
  return collection(name).updateMany(filter, update, withSession(options));
}

export async function deleteOne(name, filter, options = {}) {
  return collection(name).deleteOne(filter, withSession(options));
}

export async function deleteMany(name, filter, options = {}) {
  return collection(name).deleteMany(filter, withSession(options));
}

export async function count(name, filter = {}, options = {}) {
  return collection(name).countDocuments(filter, withSession(options));
}

export async function aggregate(name, pipeline, options = {}) {
  return collection(name).aggregate(pipeline, withSession(options)).toArray();
}

/** Insert already-built documents. */
export async function insertDocs(name, docs) {
  if (!docs.length) return { insertedCount: 0 };
  return collection(name).insertMany(docs, withSession({ ordered: true }));
}

/**
 * Upsert documents keyed by `keys`. An `id` field is only written when the
 * document is inserted, matching SQLite's AUTOINCREMENT behaviour.
 */
export async function upsertDocs(name, docs, keys) {
  if (!docs.length) return { upsertedCount: 0, modifiedCount: 0 };
  const operations = docs.map((doc) => {
    const filter = Object.fromEntries(keys.map((key) => [key, doc[key]]));
    const { id, ...rest } = doc;
    const update = { $set: rest };
    if (id !== undefined) update.$setOnInsert = { id };
    return { updateOne: { filter, update, upsert: true } };
  });
  return collection(name).bulkWrite(operations, withSession({ ordered: true }));
}

/** Reserve `count` consecutive ids, returning the first one. */
export async function nextIdBlock(name, count) {
  const size = Math.max(1, Number(count) || 1);
  const result = await collection("counters").findOneAndUpdate(
    { _id: name },
    { $inc: { seq: size } },
    { upsert: true, returnDocument: "after", ...withSession() },
  );
  const seq = Number(result?.seq ?? result?.value?.seq ?? size);
  return seq - size + 1;
}

/** Monotonic integer id for tables that used SQLite AUTOINCREMENT. */
export async function nextId(name) {
  const result = await collection("counters").findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after", ...withSession() },
  );
  const seq = result?.seq ?? result?.value?.seq;
  return Number(seq);
}

/** Set a counter after importing existing rows. */
export async function setCounter(name, value) {
  const seq = Math.max(0, Number(value) || 0);
  await collection("counters").updateOne(
    { _id: name },
    { $set: { seq } },
    { upsert: true, ...withSession() },
  );
}

/** Run `fn` in a MongoDB transaction, propagating the session to repositories. */
export async function transaction(fn) {
  await connect();
  const session = client.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await sessionStorage.run(session, fn);
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
    return result;
  } finally {
    await session.endSession();
  }
}

/** Strip Mongo's internal `_id` before returning a row to callers. */
export function clean(row) {
  if (!row) return row;
  const { _id, ...rest } = row;
  return rest;
}

export function cleanAll(rows) {
  return (rows || []).map(clean);
}

export async function close() {
  if (client) {
    await client.close();
    client = null;
    database = null;
    connecting = null;
  }
}

export const db = { close };

export const dbPath = useMongo ? `mongodb:${mongoDbName}` : null;
