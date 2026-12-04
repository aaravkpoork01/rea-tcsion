// Regression tests for the security fixes that do not need a database.
// Run: node tools/test-security.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { LEGAL_ACCEPTANCE_ERROR, LEGAL_VERSION, hasAcceptedLegalTerms } from "../src/domain/legal.mjs";
import { correctnessLookup, injectCorrectAttributes, stripCorrectAttributes } from "../src/domain/paper-sanitize.mjs";
import { createResultToken, verifyResultToken } from "../src/domain/result-token.mjs";
import { snapshotMatchesAttempt } from "../src/domain/snapshot-guard.mjs";
import { normalisePhone, validateSupportRequest } from "../src/domain/support-request.mjs";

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

/* ------------------------------------------------------------------------- */
/* registration requires explicit legal acceptance                           */
/* ------------------------------------------------------------------------- */

assert.equal(hasAcceptedLegalTerms(true), true);
for (const value of [false, "true", 1, "yes", null, undefined, {}]) {
  assert.equal(hasAcceptedLegalTerms(value), false, `acceptance must reject ${JSON.stringify(value)}`);
}
assert.match(LEGAL_VERSION, /^\d{4}-\d{2}-\d{2}$/);
assert.match(LEGAL_ACCEPTANCE_ERROR, /Terms & Conditions/);

const readPublic = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const termsPage = readPublic("terms.html");
const privacyPage = readPublic("privacy.html");
const contactPage = readPublic("contact.html");
const registrationPage = readPublic("index.html");
const registrationScript = readPublic("js/registration.js");

for (const page of [termsPage, privacyPage]) {
  assert.ok(page.includes(LEGAL_VERSION), "legal pages must publish the stored acceptance version");
  assert.ok(page.includes('href="terms.html"'), "legal pages must link to the Terms");
  assert.ok(page.includes('href="privacy.html"'), "legal pages must link to the Privacy Policy");
  assert.ok(page.includes('href="contact.html"'), "legal pages must provide a contact route");
}
assert.ok(termsPage.includes("live webcam or microphone proctoring"));
assert.ok(privacyPage.includes("live webcam or microphone proctoring"));
assert.ok(termsPage.includes("not affiliated with, sponsored by"));
assert.ok(privacyPage.includes("do not sell personal data"));

assert.ok(registrationPage.includes('id="regLegal"'));
assert.ok(registrationPage.includes('href="privacy.html"'));
assert.ok(registrationScript.includes("acceptTerms: legalConsentInput.checked === true"));

assert.match(contactPage, /id="contactForm"/);
assert.match(contactPage, /js\/contact\.js/);
assert.match(contactPage, /id="contactConsent"/);

const contactLegalCard = contactPage.slice(contactPage.indexOf('<h2>Legal documents</h2>'));
const contactLegalList = contactLegalCard.slice(0, contactLegalCard.indexOf("</ol>"));
assert.ok(contactLegalList.includes('href="terms.html"'), "contact legal card must link the Terms");
assert.ok(contactLegalList.includes('href="privacy.html"'), "contact legal card must link the Privacy Policy");
assert.ok(!contactLegalList.includes("answer-key.html"), "contact legal card must not mix in the Answer Key tool");
assert.ok(!contactLegalList.includes("Candidate login"), "contact legal card must not mix in candidate login");

const adminPage = readPublic("admin/index.html");
const adminScript = readPublic("admin/admin.js");
assert.ok(adminPage.includes('id="supportCount"'), "Feedback nav must show an unread count badge");
assert.ok(adminScript.includes("refreshSupportCount"), "admin script must refresh the unread count");
assert.ok(adminScript.includes("markSupportRead"), "opening Feedback must mark visible requests read");
assert.ok(adminScript.includes('api("/support/count")'));
assert.ok(adminScript.includes('api("/support/read"'));

/* ------------------------------------------------------------------------- */
/* the public contact form rejects incomplete or malformed submissions       */
/* ------------------------------------------------------------------------- */

const support = validateSupportRequest({
  name: "  Asha   Rao  ",
  email: "  ASHA@Example.COM ",
  phone: "+91 98765 43210",
  login: "1234567890",
  topic: "privacy",
  message: "  Please delete my account and all related data.  ",
});
assert.deepEqual(support, {
  name: "Asha Rao",
  email: "asha@example.com",
  phone: "9876543210",
  login: "1234567890",
  topic: "privacy",
  message: "Please delete my account and all related data.",
});

assert.equal(normalisePhone("098765 43210"), "9876543210");
assert.equal(validateSupportRequest({
  name: "Asha Rao",
  phone: "9876543210",
  topic: "not-a-topic",
  message: "A valid message with enough detail.",
}).topic, "general");

assert.throws(() => validateSupportRequest({
  name: "A", email: "asha@example.com", message: "A valid message with enough detail.",
}), /full name/i);
assert.throws(() => validateSupportRequest({
  name: "Asha Rao", email: "not-an-email", message: "A valid message with enough detail.",
}), /valid email/i);
assert.throws(() => validateSupportRequest({
  name: "Asha Rao", phone: "12345", message: "A valid message with enough detail.",
}), /10-digit phone/i);
assert.throws(() => validateSupportRequest({
  name: "Asha Rao", message: "A valid message with enough detail.",
}), /email address or a 10-digit phone/i);
assert.throws(() => validateSupportRequest({
  name: "Asha Rao", email: "asha@example.com", login: "123",
  message: "A valid message with enough detail.",
}), /Login ID/i);
assert.throws(() => validateSupportRequest({
  name: "Asha Rao", email: "asha@example.com", message: "too short",
}), /at least 10/i);
assert.throws(() => validateSupportRequest({
  name: "Asha Rao", email: "asha@example.com", message: "x".repeat(3001),
}), /3,000/i);

console.log("security regressions: all assertions passed");
