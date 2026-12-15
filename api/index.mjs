// Vercel Serverless Function Entrypoint
let appPromise = null;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function diagnose() {
  const out = {
    node: process.version,
    hasUri: Boolean(process.env.MONGODB_URI),
    hasDb: Boolean(process.env.MONGODB_DB),
    db: process.env.MONGODB_DB || null,
    hasDatabaseUrl: Boolean(process.env.DATABASE_URL),
  };
  try {
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(process.env.MONGODB_URI || "", {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });
    await client.connect();
    const db = out.db || "exam_intelligence";
    await client.db(db).command({ ping: 1 });
    await client.close();
    out.mongo = "ok";
  } catch (error) {
    out.mongo = "error";
    out.mongoError = String(error?.message || error).replace(/\/\/[^@]*@/g, "//***@");
  }
  try {
    const mongo = await import("../src/db/mongo.mjs");
    out.mongoModule = mongo.mongoStatus();
  } catch (error) {
    out.mongoModule = { error: String(error?.stack || error).slice(0, 1200) };
  }
  try {
    await import("../src/app.mjs");
    out.appModule = "ok";
  } catch (error) {
    out.appModule = "error";
    out.appError = String(error?.stack || error).slice(0, 1500);
  }
  return out;
}

export default async function vercelHandler(req, res) {
  const incoming = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const isDiag = incoming.searchParams.get("_prefix") === "api/admin"
    && incoming.searchParams.get("path") === "diag";

  if (isDiag) {
    try {
      return json(res, 200, { ok: true, ...(await diagnose()) });
    } catch (error) {
      return json(res, 200, { ok: false, diagError: String(error?.stack || error).slice(0, 1500) });
    }
  }

  try {
    if (!appPromise) appPromise = import("../src/app.mjs");
    const { default: app } = await appPromise;
    return await app(req, res);
  } catch (error) {
    return json(res, 500, {
      ok: false,
      error: "app-import-failed",
      detail: String(error?.stack || error).slice(0, 2000),
    });
  }
}
