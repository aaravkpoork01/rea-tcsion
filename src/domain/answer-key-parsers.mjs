// Official response-sheet parsing and answer-key scoring.
//
// TCS iON sheets carry both the candidate's chosen option and the official
// right answer, so they can seed an admin answer key and be scored against it.
// Eduquity sheets are split into PART pages and colour-code each question as
// right/wrong/bonus; those statuses are used directly.
import * as cheerio from "cheerio";

const clean = (value) => String(value ?? "")
  .replace(/\u00a0/g, " ")
  .replace(/\s+/g, " ")
  .trim();

const round = (value, digits = 4) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
};

const numberOr = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/** Null/blank means "inherit the exam default", not zero. */
const numberOrBlank = (value, fallback) =>
  value === null || value === undefined || value === "" ? fallback : numberOr(value, fallback);

/** "Right Ans : 2", "2", "Option 2" -> "2"; bonus/dropped -> "BONUS". */
export function normalizeCorrect(value) {
  const text = clean(value);
  if (!text) return "";
  if (/\b(?:bonus|dropped|challenge|cancell?ed|invalid)\b/i.test(text)) return "BONUS";
  if (/^(?:--|-.|-)$/.test(text)) return "";
  const option = /\b(?:option|opt|ans(?:wer)?)\s*[:\-]?\s*([1-9])\b/i.exec(text)
    || /^\s*([1-9])\s*$/.exec(text)
    || /\b([1-9])\b/.exec(text);
  return option ? option[1] : "";
}

/** Candidate answer: "2", "Option 2", or an option id; "--" is unattempted. */
export function normalizeChosen(value) {
  const text = clean(value);
  if (!text || /^(?:--|-.|-)$/.test(text) || /^not\s+answered$/i.test(text)) return "";
  const option = /^\s*([1-9])\s*$/.exec(text) || /\b(?:option|opt)\s*[:\-]?\s*([1-9])\b/i.exec(text);
  return option ? option[1] : "";
}

function normalizeStatus(value) {
  return clean(value).replace(/\s+/g, " ").toLowerCase();
}

function isNotAnsweredStatus(status) {
  return /not\s+answered/.test(normalizeStatus(status));
}

function sectionKey(name) {
  return clean(name)
    .toLowerCase()
    .replace(/\b(?:section|part|paper)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tablePairs($, table) {
  const pairs = [];
  $(table).find("tr").each((_, row) => {
    const cells = $(row).find("td, th").toArray();
    for (let index = 0; index + 1 < cells.length; index += 2) {
      const key = clean($(cells[index]).text()).replace(/\s*:\s*$/, "");
      const value = clean($(cells[index + 1]).text());
      if (key && value) pairs.push([key, value]);
    }
  });
  return pairs;
}

function classifyInfoKey(rawKey) {
  const key = clean(rawKey).toLowerCase();
  if (!key) return "";
  if (/(?:roll|participant|registration|candidate\s*id|login\s*id|application\s*(?:no|number))/.test(key)) return "Roll Number";
  if (/(?:candidate|applicant|participant)\s*name/.test(key)) return "Candidate Name";
  if (/^(?:name|your name)$/.test(key)) return "Candidate Name";
  if (/(?:subject|test\s*name|exam\s*name|paper\s*name|post\s*name|stream applied|assessment name)/.test(key)) return "Subject";
  if (/(?:exam|test)\s*date|^date$/.test(key)) return "Exam Date";
  if (/(?:exam|test)\s*time|shift\s*time|^time$/.test(key)) return "Exam Time";
  if (/(?:centre|center|venue)/.test(key)) return "Centre";
  if (/(?:post|designation)/.test(key)) return "Post";
  return "";
}

function extractExamInfo($) {
  const info = {};
  const tables = $(".main-info-pnl table").toArray();
  const infoTables = tables.filter((table) => {
    const text = clean($(table).text());
    return /(?:roll|participant|candidate|subject|exam date|test date|centre|center|registration)/i.test(text);
  });
  const selected = infoTables.length ? infoTables : tables.slice(0, 3);
  for (const table of selected) {
    for (const [rawKey, value] of tablePairs($, table)) {
      const key = classifyInfoKey(rawKey);
      if (key && !info[key]) info[key] = value;
    }
  }
  return info;
}

function extractExamOrganisation($) {
  const strong = $(".main-info-pnl strong").first();
  const text = clean(strong.text());
  if (text) return text;
  const image = $(".main-info-pnl img").first();
  const alt = clean(image.attr("alt"));
  if (alt) return alt;
  return clean($("title").first().text());
}

function parseTcsQuestions($, questionPanels) {
  const questions = [];
  questionPanels.each((index, panel) => {
    const node = $(panel);
    const panelText = clean(node.text());
    const question = {
      id: "",
      number: index + 1,
      chosen: "",
      correct: "",
      status: "",
    };

    const rightNode = node.find("td.rightAns, .rightAns").first();
    let rightText = clean(rightNode.text());
    if (!rightText) {
      const match = /right\s*(?:ans|answer)\s*[:\-]?\s*([^\s<]+)/i.exec(panelText);
      if (match) rightText = match[1];
    }
    question.correct = normalizeCorrect(rightText);

    const options = [];
    let chosenRaw = "";
    const cells = node.find(".menu-tbl td").toArray();
    for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
      const text = clean($(cells[cellIndex]).text());
      const next = clean($(cells[cellIndex + 1]).text());
      const optionMatch = /^option\s*(\d+)\s*id\s*:?$/i.exec(text);
      if (optionMatch) {
        options.push({ number: optionMatch[1], id: next });
      } else if (/^chosen\s*option(?:\s*id)?\s*:?$/i.test(text)) {
        chosenRaw = next;
      } else if (/^question\s*id\s*:?$/i.test(text)) {
        question.id = next;
      } else if (/^status\s*:?$/i.test(text)) {
        question.status = next;
      }
    }

    if (chosenRaw && !/^(?:--|-.|-)$/.test(chosenRaw)) {
      const optionById = options.find((option) => option.id === chosenRaw);
      if (optionById) question.chosen = optionById.number;
      else question.chosen = normalizeChosen(chosenRaw);
    }
    if (isNotAnsweredStatus(question.status) && !question.chosen) question.chosen = "";
    if (!question.id) {
      const idMatch = /question\s*id\s*[:\-]?\s*([A-Za-z0-9_-]+)/i.exec(panelText);
      if (idMatch) question.id = idMatch[1];
    }
    const labelledNumber = /\bquestion\s*(?:no|number)\.?\s*[:\-]?\s*(\d+)/i.exec(panelText);
    if (labelledNumber) {
      question.number = Number(labelledNumber[1]);
    } else {
      const firstCell = node.find(".questionRowTbl td").first();
      if (firstCell.length && !firstCell.hasClass("rightAns")) {
        const cellText = clean(firstCell.text());
        if (/^\d{1,4}$/.test(cellText)) question.number = Number(cellText);
      }
    }
    if (!question.number) question.number = index + 1;
    questions.push(question);
  });
  return questions;
}

/** Parse a TCS iON answer-key / response-sheet page. */
export function parseTcsSheet(html) {
  const $ = cheerio.load(String(html || ""));
  const examInfo = extractExamInfo($);
  if (!examInfo["Candidate Name"]) {
    const nameMatch = /candidate\s*name\s*[:\-]?\s*([^\n<]{2,80})/i.exec(clean($("body").text()));
    if (nameMatch) examInfo["Candidate Name"] = clean(nameMatch[1]);
  }
  const examOrg = extractExamOrganisation($);
  const sections = [];
  const groups = $("body .grp-cntnr");

  const pushSection = (sectionNode, fallbackName) => {
    const node = $(sectionNode);
    const title = clean(node.find(".section-lbl .bold").first().text())
      || clean(node.find(".section-lbl").first().text())
      || clean(node.find(".section-name, .section-title").first().text())
      || fallbackName;
    const panels = node.find(".question-pnl");
    if (!panels.length) return false;
    sections.push({ name: title || `Section ${sections.length + 1}`, questions: parseTcsQuestions($, panels) });
    return true;
  };

  if (groups.length) {
    groups.each((groupIndex, group) => {
      const sectionNodes = $(group).find(".section-cntnr");
      if (sectionNodes.length) {
        sectionNodes.each((sectionIndex, section) => {
          pushSection(section, `Section ${sections.length + 1}`);
        });
      } else {
        const panels = $(group).find(".question-pnl");
        if (panels.length) {
          const groupTitle = clean($(group).find(".grp-lbl .bold, .group-lbl .bold, .grp-lbl, .group-lbl").first().text());
          sections.push({
            name: groupTitle || `Group ${groupIndex + 1}`,
            questions: parseTcsQuestions($, panels),
          });
        }
      }
    });
  } else {
    const sectionNodes = $("body .section-cntnr");
    if (sectionNodes.length) {
      sectionNodes.each((sectionIndex, section) => {
        pushSection(section, `Section ${sections.length + 1}`);
      });
    } else {
      const panels = $("body .question-pnl");
      if (panels.length) {
        sections.push({ name: "All Questions", questions: parseTcsQuestions($, panels) });
      }
    }
  }

  return {
    provider: "tcs",
    examOrg,
    examInfo,
    sections: sections.filter((section) => section.questions.length),
  };
}

function eduquityQuestionStatus(tableHtml) {
  const html = String(tableHtml || "").toLowerCase();
  if (html.includes("taken up for challenge") || /(?:bgcolor=["']?purple|background-color\s*:\s*purple)/i.test(html)) {
    return "bonus";
  }
  if (/(?:bgcolor=["']?green|background-color\s*:\s*green|color\s*:\s*green)/i.test(html)) return "right";
  if (/(?:bgcolor=["']?red|background-color\s*:\s*red|color\s*:\s*red)/i.test(html)) return "wrong";
  return "notAttempted";
}

/** Parse one Eduquity response-sheet part. */
export function parseEduquitySheet(html, url = "") {
  const $ = cheerio.load(String(html || ""));
  const examInfo = {};
  const allTables = $("table").toArray();
  for (const table of allTables) {
    for (const [rawKey, value] of tablePairs($, table)) {
      const key = classifyInfoKey(rawKey);
      if (key && !examInfo[key]) examInfo[key] = value;
    }
  }
  const examOrg = clean($("h1, h2, .header-title, title").first().text()) || "Eduquity Response Sheet";
  const sectionName = clean($("#lblsubject").first().text())
    || clean($("[id*=lblsubject], [class*=section-title]").first().text())
    || (() => {
      try { return new URL(url).searchParams.get("Part") || "Response Sheet"; } catch { return "Response Sheet"; }
    })();

  const questions = [];
  const seen = new Set();
  $("table").each((_, table) => {
    const node = $(table);
    const tableHtml = $.html(node) || "";
    const text = clean(node.text()).toLowerCase();
    if (!/q\.?\s*no/.test(text)) return;
    const bgcolor = clean(node.attr("bgcolor")).toLowerCase();
    const style = clean(node.attr("style")).toLowerCase();
    const looksLikeQuestion = bgcolor.includes("d4cab6")
      || style.includes("#e8edf3")
      || /(?:bgcolor=["']?(?:green|red|purple)|background-color\s*:\s*(?:green|red|purple))/i.test(tableHtml);
    if (!looksLikeQuestion) return;

    const noMatch = /q\.?\s*no\.?\s*[:\-]?\s*(\d+)/i.exec(text);
    const idMatch = /question\s*id\s*[:\-]?\s*([a-z0-9_-]+)/i.exec(text);
    const number = noMatch ? Number(noMatch[1]) : questions.length + 1;
    const id = idMatch ? idMatch[1].toUpperCase() : "";
    const key = id || `part-${sectionName}-${number}`;
    if (seen.has(key)) return;
    seen.add(key);
    questions.push({
      id,
      number,
      chosen: "",
      correct: "",
      status: "",
      result: eduquityQuestionStatus(tableHtml),
    });
  });

  return {
    provider: "eduquity",
    examOrg,
    examInfo,
    sections: questions.length ? [{ name: sectionName, questions }] : [],
  };
}

/**
 * Find the PART pages of an Eduquity response sheet. The first page often has
 * "Click Here for PART-B" buttons; links/forms are also supported.
 */
export function discoverEduquityParts(html, url) {
  const $ = cheerio.load(String(html || ""));
  const urls = [];
  const add = (candidate) => {
    try {
      const absolute = new URL(candidate, url).href;
      if (!urls.includes(absolute)) urls.push(absolute);
    } catch {
      // Ignore malformed links.
    }
  };

  $("input[type=submit]").each((_, input) => {
    const value = clean($(input).attr("value"));
    if (!/click\s+here\s+for\s+part[- ]?[a-z0-9]/i.test(value)) return;
    const page = $(input).closest("form").attr("action");
    if (page) add(page);
    const href = $(input).attr("formaction") || $(input).attr("onclick");
    const match = /ViewCandResponse\d*\.(?:html|aspx)[^'"\s]*/i.exec(String(href || ""));
    if (match) add(match[0]);
  });
  $("a[href]").each((_, link) => {
    const href = $(link).attr("href") || "";
    if (/ViewCandResponse\d*\.(?:html|aspx)/i.test(href)) add(href);
  });
  $("form[action]").each((_, form) => {
    const action = $(form).attr("action") || "";
    if (/ViewCandResponse\d*\.(?:html|aspx)/i.test(action)) add(action);
  });

  if (!urls.length) {
    // Build the conventional part URLs when the page exposes buttons but no
    // usable action. This mirrors the official Eduquity viewer layout.
    const encKey = (() => {
      try {
        const parsed = new URL(url);
        return parsed.searchParams.get("EncKey") || parsed.searchParams.get("enckey") || "";
      } catch { return ""; }
    })();
    const extension = /\.html(?:\?|$)/i.test(url) ? ".html" : ".aspx";
    const base = String(url).replace(/ViewCandResponse\d*\.(?:html|aspx).*$/i, "");
    const partButtons = [];
    $("input[type=submit]").each((_, input) => {
      const value = clean($(input).attr("value"));
      if (/click\s+here\s+for\s+part[- ]?[a-z0-9]/i.test(value)) partButtons.push(value);
    });
    partButtons.forEach((_, index) => {
      const name = `ViewCandResponse${index === 0 ? "" : index + 1}${extension}`;
      add(base + name + (encKey ? `?EncKey=${encodeURIComponent(encKey)}` : ""));
    });
  }

  return urls;
}

/** Pick the parser for a response sheet using both URL and page markers. */
export function detectProvider(url, html = "") {
  const combined = `${url} ${String(html).slice(0, 20000)}`.toLowerCase();
  if (/digialm|tcsion|question-pnl|menu-tbl|rightans/.test(combined)) return "tcs";
  if (/eduquity|sscexam|cbexams|ssccbt|viewcandresponse|lblsubject/.test(combined)) return "eduquity";
  return "tcs";
}

function keyQuestionFor(section, question, index) {
  if (!section || !Array.isArray(section.questions)) return null;
  if (question.id) {
    const byId = section.questions.find((item) => String(item.id || "") === String(question.id));
    if (byId) return byId;
  }
  if (question.number) {
    const byNumber = section.questions.find((item) => Number(item.number) === Number(question.number));
    if (byNumber) return byNumber;
  }
  return section.questions[index] || null;
}

/**
 * Score one parsed response sheet against an exam's marking scheme and key.
 * The candidate's own sheet is the source of chosen answers; the admin key
 * (when present) overrides the right answer printed on the sheet.
 */
export function scoreResponseSheet(exam, sheet) {
  const defaultPlus = numberOr(exam.positiveMarks, 1);
  const defaultMinus = numberOr(exam.negativeMarks, 0);
  const examSections = Array.isArray(exam.sections) ? exam.sections : [];
  const keyByTitle = new Map();
  examSections.forEach((section) => {
    const key = sectionKey(section.name);
    if (key && !keyByTitle.has(key)) keyByTitle.set(key, section);
  });

  const total = {
    totalQuestion: 0,
    right: 0,
    wrong: 0,
    notAttempted: 0,
    bonus: 0,
    obtainedMarks: 0,
    maxMarks: 0,
  };
  const sections = [];

  (sheet.sections || []).forEach((sheetSection, sectionIndex) => {
    const keySection = keyByTitle.get(sectionKey(sheetSection.name))
      || examSections[sectionIndex]
      || null;
    const plus = numberOrBlank(keySection?.positiveMarks, defaultPlus);
    const minus = numberOrBlank(keySection?.negativeMarks, defaultMinus);
    const counts = { right: 0, wrong: 0, notAttempted: 0, bonus: 0, totalQuestion: 0, obtainedMarks: 0 };
    const questions = [];

    (sheetSection.questions || []).forEach((question, questionIndex) => {
      const keyQuestion = keyQuestionFor(keySection, question, questionIndex);
      const correct = keyQuestion?.correct || question.correct || "";
      let result;
      if (sheet.provider === "eduquity" && question.result) {
        result = ["right", "wrong", "bonus", "notAttempted"].includes(question.result)
          ? question.result : "notAttempted";
      } else if (normalizeCorrect(correct) === "BONUS") {
        result = "bonus";
      } else if (!question.chosen && isNotAnsweredStatus(question.status)) {
        result = "notAttempted";
      } else if (!question.chosen) {
        result = "notAttempted";
      } else if (!correct) {
        result = "notAttempted";
      } else if (normalizeChosen(question.chosen) === normalizeCorrect(correct)) {
        result = "right";
      } else {
        result = "wrong";
      }

      counts.totalQuestion += 1;
      if (result === "right") counts.right += 1;
      else if (result === "wrong") counts.wrong += 1;
      else if (result === "bonus") counts.bonus += 1;
      else counts.notAttempted += 1;

      const marks = result === "right" || result === "bonus" ? plus : result === "wrong" ? -minus : 0;
      counts.obtainedMarks += marks;
      questions.push({
        id: String(question.id || keyQuestion?.id || ""),
        number: Number(question.number || questionIndex + 1),
        chosen: normalizeChosen(question.chosen),
        correct: normalizeCorrect(correct),
        status: clean(question.status),
        result,
        marks: round(marks, 4),
      });
    });

    counts.obtainedMarks = round(counts.obtainedMarks, 4);
    total.totalQuestion += counts.totalQuestion;
    total.right += counts.right;
    total.wrong += counts.wrong;
    total.bonus += counts.bonus;
    total.notAttempted += counts.notAttempted;
    total.obtainedMarks += counts.obtainedMarks;
    total.maxMarks += counts.totalQuestion * plus;
    sections.push({
      name: sheetSection.name || `Section ${sectionIndex + 1}`,
      positiveMarks: plus,
      negativeMarks: minus,
      totalQuestion: counts.totalQuestion,
      right: counts.right,
      wrong: counts.wrong,
      notAttempted: counts.notAttempted,
      bonus: counts.bonus,
      obtainedMarks: counts.obtainedMarks,
      maxMarks: round(counts.totalQuestion * plus, 4),
      questions,
    });
  });

  const maxMarks = round(total.maxMarks, 4);
  const obtainedMarks = round(total.obtainedMarks, 4);
  return {
    provider: sheet.provider,
    examOrg: sheet.examOrg || "",
    examInfo: sheet.examInfo || {},
    sections,
    total: {
      totalQuestion: total.totalQuestion,
      right: total.right,
      wrong: total.wrong,
      notAttempted: total.notAttempted,
      bonus: total.bonus,
      obtainedMarks,
      maxMarks,
      percentage: maxMarks > 0 ? round((obtainedMarks / maxMarks) * 100, 2) : 0,
    },
  };
}

/** Total questions and maximum marks for an admin answer key. */
export function summarizeAnswerKey(sections, positiveMarks, negativeMarks) {
  let totalQuestions = 0;
  let maxMarks = 0;
  for (const section of Array.isArray(sections) ? sections : []) {
    const questions = Array.isArray(section.questions) ? section.questions.length : 0;
    const plus = numberOrBlank(section.positiveMarks, numberOr(positiveMarks, 1));
    totalQuestions += questions;
    maxMarks += questions * plus;
  }
  return {
    totalQuestions,
    maxMarks: round(maxMarks, 4),
    positiveMarks: numberOrBlank(positiveMarks, 1),
    negativeMarks: numberOrBlank(negativeMarks, 0.25),
  };
}

/** Normalise an admin-supplied key section list before storing it. */
export function normalizeKeySections(sections) {
  return (Array.isArray(sections) ? sections : []).map((section, sectionIndex) => ({
    name: clean(section?.name) || `Section ${sectionIndex + 1}`,
    positiveMarks: section?.positiveMarks === null || section?.positiveMarks === undefined || section?.positiveMarks === ""
      ? null : numberOr(section.positiveMarks, null),
    negativeMarks: section?.negativeMarks === null || section?.negativeMarks === undefined || section?.negativeMarks === ""
      ? null : numberOr(section.negativeMarks, null),
    questions: (Array.isArray(section?.questions) ? section.questions : []).map((question, questionIndex) => ({
      id: clean(question?.id),
      number: Number(question?.number) || questionIndex + 1,
      correct: normalizeCorrect(question?.correct) || clean(question?.correct),
    })),
  })).filter((section) => section.questions.length);
}

// ---- Exam auto-detection ---------------------------------------------------
//
// A candidate pastes only a response-sheet link, so the exam has to be found
// from the sheet itself. Question ids are the strongest signal (they are the
// same across every candidate sheet and the official key), followed by the
// stored answer-key page path, section titles with question numbers, and
// finally the subject/exam name printed on the sheet.

const MATCH_STOP_WORDS = new Set([
  "answer", "assessment", "candidate", "exam", "final", "key", "online",
  "paper", "question", "response", "sheet", "test",
]);

/** Public URL identity: host + path, ignoring query strings/EncKey values. */
export function urlSignature(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  const path = parsed.pathname.replace(/\/+$/, "") || "/";
  return `${parsed.host.toLowerCase()}${path}`;
}

function matchTokens(value) {
  return new Set(
    clean(value)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 1 && !MATCH_STOP_WORDS.has(token)),
  );
}

function questionIdentity(sections) {
  const ids = new Set();
  const numbers = new Set();
  let total = 0;
  for (const section of Array.isArray(sections) ? sections : []) {
    for (const question of Array.isArray(section?.questions) ? section.questions : []) {
      total += 1;
      const id = clean(question?.id).toLowerCase();
      if (id) ids.add(id);
      const number = Number(question?.number);
      if (Number.isFinite(number) && number > 0) numbers.add(number);
    }
  }
  return { ids, numbers, total };
}

function titledSections(sections) {
  const names = new Set();
  for (const section of Array.isArray(sections) ? sections : []) {
    const key = sectionKey(section?.name);
    if (key && !/^\d+$/.test(key)) names.add(key);
  }
  return names;
}

/** Score one exam against a parsed response sheet for auto-detection. */
export function scoreExamMatch(exam, sheet, urls = []) {
  const examKey = questionIdentity(exam?.sections);
  const sheetKey = questionIdentity(sheet?.sections);
  let idHits = 0;
  for (const id of sheetKey.ids) if (examKey.ids.has(id)) idHits += 1;
  let numberHits = 0;
  for (const number of sheetKey.numbers) if (examKey.numbers.has(number)) numberHits += 1;
  const examSections = titledSections(exam?.sections);
  const sheetSections = titledSections(sheet?.sections);
  let sectionHits = 0;
  for (const name of sheetSections) if (examSections.has(name)) sectionHits += 1;
  const examWords = new Set([
    ...matchTokens(exam?.name),
    ...matchTokens(exam?.examCode),
  ]);
  const sheetWords = new Set([
    ...matchTokens(sheet?.examInfo?.Subject),
    ...matchTokens(sheet?.examInfo?.["Exam Name"]),
    ...matchTokens(sheet?.examInfo?.Post),
    ...matchTokens(sheet?.examOrg),
  ]);
  let nameHits = 0;
  for (const word of examWords) if (sheetWords.has(word)) nameHits += 1;
  const examUrl = urlSignature(exam?.answerKeyUrl);
  const urlMatch = Boolean(examUrl && urls.some((url) => urlSignature(url) === examUrl));
  return {
    exam,
    urlMatch,
    idHits,
    numberHits,
    sectionHits,
    nameHits,
    hasQuestionIds: examKey.ids.size > 0 && sheetKey.ids.size > 0,
    keyQuestions: examKey.total,
    sheetQuestions: sheetKey.total,
  };
}

function uniqueBest(items, weight) {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => weight(b) - weight(a));
  const best = weight(sorted[0]) || 0;
  if (best <= 0) return null;
  if (sorted[1] && weight(sorted[1]) === best) return null;
  return sorted[0];
}

/** Pick exactly one exam for a sheet, or null when no unambiguous match exists. */
export function detectExam(exams, sheet, urls = []) {
  const scored = (Array.isArray(exams) ? exams : [])
    .map((exam) => scoreExamMatch(exam, sheet, urls));
  if (!scored.length) return null;

  const idMatch = uniqueBest(
    scored.filter((item) => item.hasQuestionIds && item.idHits > 0),
    (item) => item.idHits,
  );
  if (idMatch) return idMatch.exam;

  const urlMatches = scored.filter((item) => item.urlMatch);
  if (urlMatches.length === 1) return urlMatches[0].exam;

  const numericMatch = uniqueBest(
    scored.filter((item) => !item.hasQuestionIds && item.sectionHits > 0 && item.numberHits >= 5),
    (item) => item.numberHits + item.sectionHits * 10,
  );
  if (numericMatch) return numericMatch.exam;

  const nameMatch = uniqueBest(
    scored.filter((item) => item.nameHits >= 2),
    (item) => item.nameHits,
  );
  if (nameMatch) return nameMatch.exam;

  if (scored.length === 1) return scored[0].exam;
  return null;
}

/** Remove answer-key values before sending a result to a candidate. */
export function publicResult(result) {
  return {
    provider: result.provider,
    examOrg: result.examOrg,
    examInfo: result.examInfo,
    total: result.total,
    sections: result.sections.map((section) => ({
      name: section.name,
      positiveMarks: section.positiveMarks,
      negativeMarks: section.negativeMarks,
      totalQuestion: section.totalQuestion,
      right: section.right,
      wrong: section.wrong,
      notAttempted: section.notAttempted,
      bonus: section.bonus,
      obtainedMarks: section.obtainedMarks,
      maxMarks: section.maxMarks,
      questions: section.questions.map((question) => ({
        number: question.number,
        chosen: question.chosen,
        status: question.status,
        result: question.result,
        marks: question.marks,
      })),
    })),
  };
}
