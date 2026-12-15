// Multi-row INSERT helper.
//
// Paper import used to write every question, option and translation with its
// own statement. Against a remote database that is one round-trip per row
// (a 100-question paper is ~1,500 round-trips), which makes uploads feel
// frozen. This helper packs rows into a handful of writes instead.
import { insertDocs, nextIdBlock, upsertDocs } from "./mongo.mjs";
import { run, useMongo } from "./connection.mjs";

// Tables whose primary key was SQLite AUTOINCREMENT. Bulk inserts must assign
// ids here because MongoDB has no implicit row ids.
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

/** Split `rows` into chunks of at most `size` items. */
function chunks(rows, size) {
  const out = [];
  for (let start = 0; start < rows.length; start += size) {
    out.push(rows.slice(start, start + size));
  }
  return out;
}

/** Extract the conflict columns from an `ON CONFLICT(...) DO ...` suffix. */
function conflictKeys(suffix) {
  const match = String(suffix || "").match(/ON\s+CONFLICT\s*\(([^)]+)\)/i);
  if (!match) return null;
  const keys = match[1].split(",").map((key) => key.trim()).filter(Boolean);
  return keys.length ? keys : null;
}

async function insertMongoRows(table, columns, list, chunkSize, suffix) {
  const keys = conflictKeys(suffix);
  for (const slice of chunks(list, chunkSize)) {
    const docs = slice.map((row) => {
      const doc = {};
      for (const column of columns) doc[column] = row[column];
      return doc;
    });
    if (ID_TABLES.has(table)) {
      const start = await nextIdBlock(table, docs.length);
      docs.forEach((doc, index) => { doc.id = start + index; });
    }
    if (keys) await upsertDocs(table, docs, keys);
    else await insertDocs(table, docs);
  }
}

/**
 * Insert rows into one table with multi-row VALUES statements.
 *
 * @param {string} table target table
 * @param {string[]} columns column names, in the order values are taken
 * @param {Array<Record<string, unknown>>} rows row objects keyed by column
 * @param {{chunk?:number, suffix?:string}} [options] rows per statement and SQL suffix
 */
export async function insertMany(table, columns, rows, options = {}) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  if (!list.length) return;

  const chunkSize = Math.max(1, Number(options.chunk) || 300);
  const suffix = options.suffix ? ` ${options.suffix}` : "";

  if (useMongo) return insertMongoRows(table, columns, list, chunkSize, suffix);

  const columnSql = columns.join(", ");
  const tupleSql = `(${columns.map(() => "?").join(",")})`;

  for (const slice of chunks(list, chunkSize)) {
    const values = [];
    for (const row of slice) {
      for (const column of columns) values.push(row[column]);
    }
    const tuples = new Array(slice.length).fill(tupleSql).join(",");
    await run(`INSERT INTO ${table} (${columnSql}) VALUES ${tuples}${suffix}`, values);
  }
}
