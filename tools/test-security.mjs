// Regression tests for the security fixes that do not need a database.
// Run: node tools/test-security.mjs
import assert from "node:assert/strict";

import { correctnessLookup, injectCorrectAttributes, stripCorrectAttributes } from "../src/domain/paper-sanitize.mjs";
import { createResultToken, verifyResultToken } from "../src/domain/result-token.mjs";
import { snapshotMatchesAttempt } from "../src/domain/snapshot-guard.mjs";

/* ------------------------------------------------------------------------- */
/* result links are signed and name one exact attempt                        */
/* ------------------------------------------------------------------------- */

const token = createResultToken({
  candidateId: "C11111",
  assessmentId: "M62",
  attemptId: 7,
});
const payload = verifyResultToken(token);
assert.equal(payload.candidateId, "C11111");
assert.equal(payload.assessmentId, "M62");
assert.equal(payload.attemptId, 7);

// A changed signature is rejected.
const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
assert.equal(verifyResultToken(tampered), null);

// An expired token is rejected even when its signature is valid.
assert.equal(verifyResultToken(createResultToken({
  candidateId: "C11111",
  assessmentId: "M62",
  attemptId: 7,
  expiresAt: 1,
})), null);

// Garbage never authenticates.
assert.equal(verifyResultToken(""), null);
assert.equal(verifyResultToken("not-a-token"), null);
assert.equal(verifyResultToken("a.b.c"), null);

// A token cannot be minted without all three identifiers.
assert.equal(createResultToken({ candidateId: "C11111", assessmentId: "M62" }), "");

/* ------------------------------------------------------------------------- */
/* quiz XML never ships the answer key in static files                       */
/* ------------------------------------------------------------------------- */

const quiz = `<?xml version="1.0"?>
<questionPaperXML>
  <question id="Q1" type="MCQ">
    <allOptions>
      <option optionID="Q1O1" sequenceID="1" correct="true">A</option>
      <option optionID="Q1O2" sequenceID="2" correct="false">B</option>
    </allOptions>
  </question>
</questionPaperXML>`;

const stripped = stripCorrectAttributes(quiz);
assert.equal(/correct\s*=/.test(stripped), false, "stored quiz XML must not contain correctness");

const lookup = correctnessLookup([
  { question_ext_id: "Q1", ext_id: "Q1O1", correct: 1 },
  { question_ext_id: "Q1", ext_id: "Q1O2", correct: 0 },
]);
const injected = injectCorrectAttributes(stripped, lookup);
assert.match(injected, /optionID="Q1O1"[^>]*correct="true"/);
assert.match(injected, /optionID="Q1O2"[^>]*correct="false"/);
assert.equal((injected.match(/correct=/g) || []).length, 2);

// Options for an unknown question stay clean.
const unknown = injectCorrectAttributes(stripped.replace("Q1", "Q9"), lookup);
assert.equal(/correct\s*=/.test(unknown), false);

/* ------------------------------------------------------------------------- */
/* a stale tab cannot overwrite another attempt                              */
/* ------------------------------------------------------------------------- */

const attempt = { id: 7, assessment_id: "M62", candidate_id: "C11111" };
assert.equal(snapshotMatchesAttempt({ attemptId: 7, mockId: "M62", candMasterId: "C11111" }, attempt), true);
assert.equal(snapshotMatchesAttempt({ attemptId: 8, mockId: "M62", candMasterId: "C11111" }, attempt), false);
assert.equal(snapshotMatchesAttempt({ attemptID: 8, mockId: "M62" }, attempt), false);

console.log("security regressions: all assertions passed");
