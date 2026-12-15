// Copy the local SQLite database into MongoDB.
//
//   node tools/migrate-sqlite-to-mongo.mjs [--force] [--source path]
//
// The app used to run on SQLite/Postgres with one table per entity. MongoDB
// keeps the same row shape: one collection per table, snake_case fields and
// JSON text columns left as strings. Integer primary keys are preserved and
// the `counters` collection is advanced so new rows never reuse an id.
//
// The source file is copied (with its WAL/SHM sidecars) to a temp directory
// before it is opened, so a running dev server cannot corrupt the copy.
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { close, collection, connect, mongoDbName, setCounter } from "../src/db/mongo.mjs";

const ID_TABLES = new Set([
  "admins",
  "answer_key_submissions",
  "attempts",
  "audit_log",
  "comprehensions",
  "feedback",
  "groups",
  "option_languages",
  "options",
  "question_languages",
  "questions",
  "responses",
  "sections",
  "support_requests",
]);

function argument(name, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const force = process.argv.includes("--force");
const source = resolve(argument("--source", join(process.cwd(), "data", "ion.db")));

if (!existsSync(source)) {
  console.error(`SQLite database not found: ${source}`);
  process.exit(1);
}

const tempDir = mkdtempSync(join(tmpdir(), "ion-mongo-"));
const tempDb = join(tempDir, "ion.db");
copyFileSync(source, tempDb);
for (const suffix of ["-wal", "-shm"]) {
  if (existsSync(`${source}${suffix}`)) copyFileSync(`${source}${suffix}`, `${tempDb}${suffix}`);
}

const sqlite = new DatabaseSync(tempDb);
const tables = sqlite
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
  .all()
  .map((row) => row.name)
  .filter((name) => name !== "sqlite_sequence");

console.log(`source ${source}`);
console.log(`target mongodb:${mongoDbName}`);
console.log(`tables ${tables.join(", ")}`);

await connect();

const existing = [];
for (const table of tables) {
  const count = await collection(table).countDocuments();
  if (count > 0) existing.push(`${table}=${count}`);
}
if (existing.length && !force) {
  console.error(`Target already has data (${existing.join(", ")}). Re-run with --force to replace it.`);
  await close();
  sqlite.close();
  rmSync(tempDir, { recursive: true, force: true });
  process.exit(1);
}

if (force) {
  for (const table of tables) await collection(table).deleteMany({});
  await collection("counters").deleteMany({});
  console.log("cleared existing application collections");
}

const summary = [];
for (const table of tables) {
  const rows = sqlite.prepare(`SELECT * FROM "${table}"`).all();
  if (!rows.length) {
    summary.push(`${table}=0`);
    continue;
  }
  const docs = rows.map((row) => ({ ...row }));
  for (let start = 0; start < docs.length; start += 500) {
    await collection(table).insertMany(docs.slice(start, start + 500), { ordered: true });
  }
  summary.push(`${table}=${docs.length}`);
}

for (const table of ID_TABLES) {
  const rows = sqlite.prepare(`SELECT id FROM "${table}"`).all();
  const max = rows.reduce((value, row) => Math.max(value, Number(row.id) || 0), 0);
  if (max > 0) await setCounter(table, max);
}

console.log("copied:", summary.join(", "));
console.log("counters:", [...ID_TABLES].join(", "));

sqlite.close();
await close();
rmSync(tempDir, { recursive: true, force: true });
