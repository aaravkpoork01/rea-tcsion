// Regression tests for the security fixes that do not need a database.
// Run: node tools/test-security.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

import { LEGAL_ACCEPTANCE_ERROR, LEGAL_VERSION, hasAcceptedLegalTerms } from "../src/domain/legal.mjs";
import { correctnessLookup, injectCorrectAttributes, stripCorrectAttributes } from "../src/domain/paper-sanitize.mjs";
import { createResultToken, verifyResultToken } from "../src/domain/result-token.mjs";
import { snapshotMatchesAttempt } from "../src/domain/snapshot-guard.mjs";
import { normalisePhone, validateSupportRequest } from "../src/domain/support-request.mjs";
import { attr, child, children, descendants, parseXml, text } from "../src/core/xml.mjs";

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
assert.ok(registrationPage.includes('id="regPhotoFile"'));
assert.ok(!registrationPage.includes('Candidate photo <span class="reg-req">*</span>'),
  "the registration photo must be optional");
assert.ok(registrationPage.includes("default photo will be used"));
assert.ok(!registrationScript.includes("Please upload a candidate photo"));
assert.ok(registrationScript.includes("photo: photo"));
assert.ok(privacyPage.includes("default profile image"));
const registrationService = readFileSync(
  new URL("../src/services/registration.service.mjs", import.meta.url),
  "utf8",
);
assert.ok(registrationService.includes("normalisePhoto(body.photo) || DEFAULT_CANDIDATE_PHOTO"),
  "registrations without a photo must fall back to the default image");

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

/* ------------------------------------------------------------------------- */
/* X-Ray Assistant papers stay complete and answer-free on disk              */
/* ------------------------------------------------------------------------- */

const XRAY_PAPERS = [
  { id: "M105", number: 1, any: 0, bonus: 0, references: 50, files: 30 },
  { id: "M106", number: 2, any: 1, bonus: 1, references: 75, files: 51 },
  { id: "M107", number: 3, any: 1, bonus: 1, references: 18, files: 14 },
  { id: "M108", number: 4, any: 1, bonus: 1, references: 2, files: 2 },
  { id: "M109", number: 5, any: 0, bonus: 0, references: 50, files: 30 },
];

// Subject-wise sections from the published X-Ray Assistant syllabus.
const XRAY_PART_A = [
  ["Reasoning & Data Interpretation", 30],
  ["Quantitative Aptitude", 30],
  ["Constitution of India", 10],
  ["Current Affairs", 10],
  ["Comprehension", 10],
];
const XRAY_PART_B = {
  M105: [["Physics", 50], ["Chemistry", 30], ["English", 20], ["Biology", 20]],
  M106: [["Physics", 50], ["Chemistry", 30], ["Biology", 20], ["English", 20]],
  M107: [["Physics", 50], ["Chemistry", 30], ["Biology", 20], ["English", 20]],
  M108: [["Physics", 30], ["Chemistry", 50], ["Biology", 20], ["English", 20]],
  M109: [["Physics", 50], ["Chemistry", 30], ["English", 20], ["Biology", 20]],
};

for (const paper of XRAY_PAPERS) {
  const folder = new URL(
    `../public/per/g03/pub/726/ASM/OnlineAssessment/${paper.id}/`,
    import.meta.url,
  );
  const quizPath = new URL("quiz.xml", folder);
  assert.ok(existsSync(quizPath), `${paper.id}: quiz.xml must exist`);
  const raw = readFileSync(quizPath, "utf8");

  assert.equal(/\scorrect\s*=/.test(raw), false, `${paper.id}: static quiz.xml must not contain answers`);
  assert.match(raw, /questionPaperTotalTime="180"/, `${paper.id}: duration must be 180 minutes`);
  assert.match(raw, /totalMarks="210"/, `${paper.id}: paper must total 210 marks`);

  const root = parseXml(raw);
  const groups = children(child(root, "groups"), "group");
  assert.equal(groups.length, 1, `${paper.id}: expected one paper group`);
  const group = groups[0];
  assert.equal(text(group, "groupDisplayText"), `X-Ray Assistant ${paper.number}`,
    `${paper.id}: group must be named after the paper`);
  assert.equal(attr(group, "totalMarks"), "210",
    `${paper.id}: the paper group must total 210 marks`);

  const expectedSections = [...XRAY_PART_A, ...XRAY_PART_B[paper.id]];
  const sections = children(child(group, "sections"), "section");
  assert.equal(sections.length, expectedSections.length,
    `${paper.id}: expected nine subject sections`);
  sections.forEach((section, sectionIndex) => {
    const [name, marks] = expectedSections[sectionIndex];
    assert.equal(text(section, "sectionDisplayText"), name,
      `${paper.id}: section ${sectionIndex + 1} must be ${name}`);
    assert.equal(attr(section, "totalMarks"), String(marks),
      `${paper.id}: ${name} must total ${marks} marks`);
    const sectionQuestions = descendants(section, "question");
    assert.equal(sectionQuestions.length, marks,
      `${paper.id}: ${name} must contain ${marks} questions`);
  });

  const questions = descendants(root, "question");
  assert.equal(questions.length, 210, `${paper.id}: expected 210 questions`);
  assert.equal(new Set(questions.map((question) => attr(question, "id"))).size, 210,
    `${paper.id}: question ids must be unique`);

  const optionIds = [];
  for (const question of questions) {
    const langs = children(child(question, "languageSpecificData"), "lang");
    assert.equal(langs.length, 2, `${paper.id}: every question must carry both languages`);
    for (const lang of langs) {
      const options = children(child(lang, "allOptions"), "option");
      assert.equal(options.length, 4, `${paper.id}: every language needs four options`);
      options.forEach((option, index) => {
        assert.equal(attr(option, "sequenceID"), String(index + 1),
          `${paper.id}: option sequence must be 1-4`);
        optionIds.push(attr(option, "optionID"));
      });
    }
  }
  assert.equal(optionIds.length, 1680, `${paper.id}: expected 840 options across two languages`);
  assert.equal(new Set(optionIds).size, 840, `${paper.id}: option ids must be unique`);

  assert.equal((raw.match(/scoring="any"/g) || []).length, paper.any,
    `${paper.id}: unexpected multi-correct question count`);
  assert.equal((raw.match(/scoring="bonus"/g) || []).length, paper.bonus,
    `${paper.id}: unexpected bonus question count`);

  const conf = readFileSync(new URL("confDetails.xml", folder), "utf8");
  assert.match(conf, /<AssessmentName>Exam Intelligence Mock Assessment<\/AssessmentName>/,
    `${paper.id}: assessment must use the common name`);
  assert.match(conf,
    new RegExp(`<AssessmentDescription>X-Ray Assistant Mock Paper ${paper.number}</AssessmentDescription>`),
    `${paper.id}: assessment description must identify the paper`);
  assert.match(conf, /<AssessmentDuration>180<\/AssessmentDuration>/,
    `${paper.id}: conf must declare a 180 minute duration`);

  const custom = readFileSync(new URL("custInstructions.xml", folder), "utf8");
  assert.ok(custom.includes("Part A — 90 marks"), `${paper.id}: instructions must state Part A marks`);
  assert.ok(custom.includes("Part B — 120 marks"), `${paper.id}: instructions must state Part B marks`);
  for (const [name, marks] of [...XRAY_PART_A, ...XRAY_PART_B[paper.id]]) {
    assert.ok(custom.includes(`${name}: Questions`) && custom.includes(`(${marks} marks)`),
      `${paper.id}: instructions must describe ${name}`);
  }
  assert.ok([...custom].some((char) => char.codePointAt(0) >= 0x0a80 && char.codePointAt(0) <= 0x0aff),
    `${paper.id}: instructions must carry the Gujarati translation`);
  assert.equal(custom.includes("\uFFFD"), false, `${paper.id}: instructions must be valid UTF-8`);

  const fixture = JSON.parse(readFileSync(
    new URL(`../src/db/fixtures/xray/${paper.id}.json`, import.meta.url),
    "utf8",
  ));
  assert.equal(fixture.questions.length, 210, `${paper.id}: answer fixture must have 210 rows`);
  const fixtureSeqs = new Set(fixture.questions.map((row) => row.seq));
  for (let seq = 1; seq <= 210; seq += 1) {
    assert.ok(fixtureSeqs.has(seq), `${paper.id}: answer fixture is missing question ${seq}`);
  }

  const fixtureBySeq = new Map(fixture.questions.map((row) => [row.seq, row]));
  questions.forEach((question, index) => {
    const row = fixtureBySeq.get(index + 1);
    assert.equal(row.id, attr(question, "id"), `${paper.id}: fixture question ${index + 1} is misaligned`);
    const langs = children(child(question, "languageSpecificData"), "lang");
    const primary = children(child(langs[0], "allOptions"), "option").map((option) => attr(option, "optionID"));
    const secondary = children(child(langs[1], "allOptions"), "option").map((option) => attr(option, "optionID"));
    assert.deepEqual(row.options, primary, `${paper.id}: fixture options must match display order`);
    assert.deepEqual(new Set(secondary), new Set(primary),
      `${paper.id}: both languages must expose the same option ids`);
    assert.ok(row.correct.every((optionId) => row.options.includes(optionId)),
      `${paper.id}: correct option must be displayed`);

    const scoring = attr(question, "scoring", "exact");
    assert.equal(row.scoring, scoring, `${paper.id}: fixture scoring must match the XML`);
    if (scoring === "exact") assert.equal(row.correct.length, 1, `${paper.id}: exact question needs one key`);
    if (scoring === "any") assert.ok(row.correct.length > 1, `${paper.id}: multi-correct question needs several keys`);
    if (scoring === "bonus") assert.equal(row.correct.length, 0, `${paper.id}: bonus question has no key`);
  });

  const references = [...raw.matchAll(/src="tkcimages\/([^"]+)"/g)].map((match) => match[1]);
  assert.equal(references.length, paper.references, `${paper.id}: unexpected image reference count`);
  for (const filename of new Set(references)) {
    assert.ok(existsSync(new URL(`tkcimages/${filename}`, folder)),
      `${paper.id}: missing image ${filename}`);
  }
  assert.equal(readdirSync(new URL("tkcimages/", folder)).length, paper.files,
    `${paper.id}: unexpected image file count`);
}

console.log("security regressions: all assertions passed");
