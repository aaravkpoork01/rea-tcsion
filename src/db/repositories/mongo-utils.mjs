// Small helpers shared by the MongoDB repositories.

export function escapeRegex(value) {
  return String(value ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** SQL LIKE '%term%' equivalent (case-insensitive). */
export function like(value) {
  return { $regex: escapeRegex(value), $options: "i" };
}

/** SQL LOWER(column) = LOWER(?) equivalent. */
export function equalsIgnoreCase(value) {
  return { $regex: `^${escapeRegex(String(value ?? "").trim())}$`, $options: "i" };
}

export function asInt(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** Positive integer primary key, or null when the value cannot be one. */
export function toNumericId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

export function asBoolInt(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  return value ? 1 : 0;
}

export function trimOrEmpty(value) {
  return value === undefined || value === null ? "" : String(value);
}

/** Convert an array of rows into a Map keyed by one field. */
export function keyBy(rows, field = "id") {
  return new Map((rows || []).map((row) => [String(row[field]), row]));
}

export function lowerSort(a, b) {
  const left = String(a ?? "").toLowerCase();
  const right = String(b ?? "").toLowerCase();
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Stable multi-key sort used by list endpoints. */
export function sortRows(rows, ...comparators) {
  return [...(rows || [])].sort((a, b) => {
    for (const compare of comparators) {
      const result = compare(a, b);
      if (result) return result;
    }
    return 0;
  });
}
