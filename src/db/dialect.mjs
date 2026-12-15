// Which storage engine this process talks to.
//
// MONGODB_URI set       → MongoDB (row-shaped collections)
// DATABASE_URL set      → Postgres/Neon
// neither               → local SQLite file via `node:sqlite`
//
// One codebase, all targets — every repository already awaits.
import "../../config/index.mjs";

const mongoUri = String(process.env.MONGODB_URI || process.env.MONGO_URL || "").trim();

export const useMongo = Boolean(mongoUri);
export const usePostgres = !useMongo && Boolean(String(process.env.DATABASE_URL || "").trim());

export const dialect = useMongo ? "mongodb" : usePostgres ? "postgres" : "sqlite";
