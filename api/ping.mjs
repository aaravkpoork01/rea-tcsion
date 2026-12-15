// Temporary deployment diagnostic. Removed after the MongoDB cutover.
export default async function handler(_req, res) {
  const out = {
    node: process.version,
    hasUri: Boolean(process.env.MONGODB_URI),
    hasDb: Boolean(process.env.MONGODB_DB),
    db: process.env.MONGODB_DB || null,
  };

  try {
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(process.env.MONGODB_URI || "", {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });
    await client.connect();
    await client.db(out.db || "exam_intelligence").command({ ping: 1 });
    await client.close();
    out.mongo = "ok";
  } catch (error) {
    out.mongo = "error";
    out.mongoError = String(error?.message || error).replace(/\/\/[^@]*@/g, "//***@");
  }

  try {
    await import("../src/app.mjs");
    out.app = "ok";
  } catch (error) {
    out.app = "error";
    out.appError = String(error?.stack || error?.message || error).slice(0, 1200);
  }

  res.status(200).json(out);
}
