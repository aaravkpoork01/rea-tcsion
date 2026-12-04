// Strip the official answer key from every quiz.xml on disk.
//
// Run after importing papers or upgrading an installation:
//   node tools/sanitize-papers.mjs
//
// The database keeps correctness; the server injects it only for a signed-in
// candidate's in-progress attempt. Static files must never contain it.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { stripCorrectAttributes } from "../src/domain/paper-sanitize.mjs";

const roots = ["public", "raw"].map((name) => resolve(process.cwd(), name));
let scanned = 0;
let changed = 0;

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path);
      continue;
    }
    if (entry.name.toLowerCase() !== "quiz.xml" || !statSync(path).isFile()) continue;
    scanned += 1;
    const xml = readFileSync(path, "utf8");
    const next = stripCorrectAttributes(xml);
    if (next === xml) continue;
    writeFileSync(path, next, "utf8");
    changed += 1;
  }
}

for (const root of roots) {
  if (existsSync(root)) walk(root);
}

console.log(`quiz.xml files scanned: ${scanned}; sanitized: ${changed}`);
