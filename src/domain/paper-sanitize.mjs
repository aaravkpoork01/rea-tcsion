// Quiz XML answer-key handling.
//
// `correct="true"` on an <option> is the official answer key. It must never be
// readable from a static paper file: anyone could fetch quiz.xml and see the
// answers before submitting. Files on disk therefore store no correctness, and
// the server injects it only for the signed-in candidate's in-progress attempt.
const OPTION_TAG_RE = /<option\b[^>]*>/gi;
const QUESTION_OPEN_RE = /<question\b[^>]*>/i;
const QUESTION_CLOSE_RE = /^<\/question\s*>/i;
const CORRECT_ATTR_RE = /\s+correct\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i;
const OPTION_ID_RE = /\boptionID\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const QUESTION_ID_RE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

const attrValue = (tag, pattern) => {
  const match = pattern.exec(tag);
  return match ? String(match[1] ?? match[2] ?? match[3] ?? "") : "";
};

/** Remove every `correct` attribute from option tags. */
export function stripCorrectAttributes(xml) {
  return String(xml ?? "").replace(OPTION_TAG_RE, (tag) => tag.replace(CORRECT_ATTR_RE, ""));
}

/**
 * Inject correctness from the database into a quiz XML string.
 *
 * @param {string} xml sanitized (or unsanitized) quiz XML
 * @param {Map<string, Map<string, boolean>>} correctnessByQuestion
 *   question external id -> option external id -> is correct
 */
export function injectCorrectAttributes(xml, correctnessByQuestion = new Map()) {
  let questionId = "";
  return String(xml ?? "").replace(
    /<question\b[^>]*>|<\/question\s*>|<option\b[^>]*>/gi,
    (tag) => {
      if (QUESTION_OPEN_RE.test(tag)) {
        questionId = attrValue(tag, QUESTION_ID_RE);
        return tag.replace(CORRECT_ATTR_RE, "");
      }
      if (QUESTION_CLOSE_RE.test(tag)) {
        questionId = "";
        return tag;
      }

      const optionId = attrValue(tag, OPTION_ID_RE);
      const options = questionId ? correctnessByQuestion.get(questionId) : null;
      const clean = tag.replace(CORRECT_ATTR_RE, "");
      if (!optionId || !options || !options.has(optionId)) return clean;
      const value = options.get(optionId) ? "true" : "false";
      return clean.replace(/\/?>$/, (end) => ` correct="${value}"${end}`);
    },
  );
}

/** Build the lookup used by `injectCorrectAttributes` from repository rows. */
export function correctnessLookup(rows = []) {
  const lookup = new Map();
  for (const row of rows) {
    const questionId = String(row.question_ext_id ?? row.questionExtId ?? "");
    const optionId = String(row.ext_id ?? row.extId ?? "");
    if (!questionId || !optionId) continue;
    if (!lookup.has(questionId)) lookup.set(questionId, new Map());
    lookup.get(questionId).set(optionId, Boolean(Number(row.correct)));
  }
  return lookup;
}
