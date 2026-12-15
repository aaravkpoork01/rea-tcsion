// Temporary entrypoint probe: load the real app lazily so an import-time
// failure is reported as JSON instead of a bare FUNCTION_INVOCATION_FAILED.
export async function handler(req, res) {
  try {
    const { appHandler } = await import("./app.main.mjs");
    return await appHandler(req, res);
  } catch (error) {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({
      ok: false,
      diag: "app-load",
      node: process.version,
      error: String(error?.stack || error).slice(0, 3000),
    }));
  }
}

export default handler;
