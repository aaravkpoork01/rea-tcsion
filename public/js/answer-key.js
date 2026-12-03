/* Answer Key Calculator — public response-sheet scoring. */
"use strict";

const state = {
  exams: [],
  selectedExam: null,
  calculating: false,
  meritExamId: "",
  meritCategories: [],
};

const $ = (selector, root = document) => root.querySelector(selector);

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

const num = (value, digits = 2) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "—";
  return parsed.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
};

const providerLabel = (provider) => ({
  auto: "Auto-detect",
  tcs: "TCS iON",
  eduquity: "Eduquity",
}[String(provider || "")] || "Official response sheet");

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}

function showAlert(message) {
  const alert = $("#calcAlert");
  alert.textContent = message;
  alert.hidden = !message;
}

function setBusy(busy) {
  state.calculating = busy;
  $("#busyPanel").hidden = !busy;
  const button = $("#calculateButton");
  button.disabled = busy || !state.selectedExam;
  button.classList.toggle("busy", busy);
  const label = button.querySelector(".ak-submit-label");
  if (label) label.textContent = busy ? "Calculating…" : "Calculate my result";
}

function examHint(exam) {
  if (!exam) return "";
  return `${providerLabel(exam.provider)} · +${num(exam.positiveMarks, 2)} for correct · −${num(exam.negativeMarks, 2)} for wrong · ${exam.totalQuestions || 0} questions · ${num(exam.maxMarks, 2)} max marks`;
}

function populateExams() {
  const select = $("#examSelect");
  if (!state.exams.length) {
    select.innerHTML = `<option value="">No published answer keys yet</option>`;
    select.disabled = true;
    $("#calculateButton").disabled = true;
    $("#examHint").textContent = "The administrator has not published an answer-key exam yet. Please check back after the answer key is released.";
    return;
  }
  select.disabled = false;
  select.innerHTML = state.exams.map((exam) => {
    const label = [exam.name, exam.examCode ? `(${exam.examCode})` : ""].filter(Boolean).join(" ");
    return `<option value="${esc(exam.id)}">${esc(label)}</option>`;
  }).join("");
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("exam") || "";
  const match = state.exams.find((exam) => exam.id === requested);
  if (match) select.value = match.id;
  applyExam();
}

function applyExam() {
  const examId = $("#examSelect").value;
  state.selectedExam = state.exams.find((exam) => exam.id === examId) || null;
  $("#examHint").textContent = examHint(state.selectedExam);
  $("#calculateButton").disabled = state.calculating || !state.selectedExam;
  if (state.selectedExam) {
    if (state.selectedExam.meritPublished) {
      $("#meritCategory").value = "";
      loadMerit(state.selectedExam.id);
    } else {
      $("#meritPanel").hidden = true;
      $("#meritCallout").hidden = true;
    }
  }
}

function prefillFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const mapping = {
    url: "#responseUrl",
    category: "#category",
    gender: "#gender",
    state: "#state",
    reservation: "#reservation",
    rollNo: "#rollNo",
  };
  for (const [key, selector] of Object.entries(mapping)) {
    const value = params.get(key);
    if (value) $(selector).value = value;
  }
}

function totalRow(result) {
  const total = result.total || {};
  return `<tr>
    <td><strong>Total</strong></td>
    <td class="num">${total.totalQuestion ?? 0}</td>
    <td class="num">${total.right ?? 0}</td>
    <td class="num">${total.wrong ?? 0}</td>
    <td class="num">${total.notAttempted ?? 0}</td>
    <td class="num">${total.bonus ?? 0}</td>
    <td class="num"><strong>${num(total.obtainedMarks, 2)} / ${num(total.maxMarks, 2)}</strong></td>
  </tr>`;
}

function renderResult(data) {
  const submission = data.submission || {};
  const result = data.result || {};
  const exam = data.exam || state.selectedExam || {};

  $("#resultExam").textContent = exam.name || "Calculated result";
  const candidateBits = [];
  if (submission.candidateName) candidateBits.push(submission.candidateName);
  if (submission.rollNo) candidateBits.push(`Roll ${submission.rollNo}`);
  if (submission.category) candidateBits.push(submission.category);
  $("#resultCandidate").textContent = candidateBits.length
    ? candidateBits.join(" · ")
    : "Scored from your official response sheet.";

  $("#resultScore").textContent = `${num(submission.score, 2)} / ${num(submission.maxMarks, 2)}`;
  $("#resultPercentage").textContent = `${num(submission.percentage, 2)}%`;

  $("#resultRank").textContent = submission.rank ? `#${submission.rank}` : "—";
  $("#resultRankTotal").textContent = submission.totalSubmissions
    ? `of ${submission.totalSubmissions} submission${submission.totalSubmissions === 1 ? "" : "s"}`
    : "no submissions yet";
  $("#resultCategoryRank").textContent = submission.categoryRank ? `#${submission.categoryRank}` : "—";
  $("#resultCategory").textContent = submission.category
    ? `within ${submission.category}`
    : "add a category before calculating for a category rank";
  $("#resultPercentile").textContent = submission.percentile === 0 || submission.percentile
    ? `${num(submission.percentile, 2)}th`
    : "—";

  const meta = [];
  const info = result.examInfo || {};
  for (const key of ["Subject", "Exam Date", "Exam Time", "Centre", "Post"]) {
    if (info[key]) meta.push(`<span><strong>${esc(key)}:</strong> ${esc(info[key])}</span>`);
  }
  if (!meta.length) {
    meta.push(`<span><strong>Provider:</strong> ${esc(providerLabel(result.provider || submission.provider))}</span>`);
  }
  $("#resultMeta").innerHTML = meta.join("");

  const total = result.total || {};
  $("#resultCounts").textContent = `${total.right || 0} right · ${total.wrong || 0} wrong · ${total.notAttempted || 0} not attempted${total.bonus ? ` · ${total.bonus} bonus` : ""}`;

  const sections = Array.isArray(result.sections) ? result.sections : [];
  $("#sectionTable").innerHTML = sections.length
    ? `<table>
        <thead><tr><th>Section</th><th class="num">Questions</th><th class="num">Right</th><th class="num">Wrong</th><th class="num">Not attempted</th><th class="num">Bonus</th><th class="num">Marks</th></tr></thead>
        <tbody>
          ${sections.map((section) => `<tr>
            <td>${esc(section.name || "Section")}</td>
            <td class="num">${section.totalQuestion ?? 0}</td>
            <td class="num">${section.right ?? 0}</td>
            <td class="num">${section.wrong ?? 0}</td>
            <td class="num">${section.notAttempted ?? 0}</td>
            <td class="num">${section.bonus ?? 0}</td>
            <td class="num">${num(section.obtainedMarks, 2)} / ${num(section.maxMarks, 2)}</td>
          </tr>`).join("")}
          ${totalRow(result)}
        </tbody>
      </table>`
    : `<div class="ak-note" style="padding:14px">No section data was returned for this sheet.</div>`;

  $("#questionDetails").innerHTML = sections.length
    ? sections.map((section) => `<div class="ak-question-group">
        <h4>${esc(section.name || "Section")}</h4>
        <div class="ak-table-wrap"><table>
          <thead><tr><th>Q</th><th>Your answer</th><th>Result</th><th class="num">Marks</th></tr></thead>
          <tbody>${(section.questions || []).map((question) => {
            const resultClass = {
              right: "ak-right", wrong: "ak-wrong", bonus: "ak-bonus", notAttempted: "ak-blank",
            }[question.result] || "ak-blank";
            const resultLabel = {
              right: "Right", wrong: "Wrong", bonus: "Bonus", notAttempted: "Not attempted",
            }[question.result] || "—";
            return `<tr>
              <td class="num">${question.number ?? ""}</td>
              <td>${esc(question.chosen || "—")}</td>
              <td class="${resultClass}">${resultLabel}</td>
              <td class="num">${num(question.marks, 2)}</td>
            </tr>`;
          }).join("")}</tbody>
        </table></div>
      </div>`).join("")
    : `<div class="ak-note">No question-level detail is available.</div>`;

  const callout = $("#meritCallout");
  if (data.meritPublished) {
    callout.innerHTML = `<strong>Temporary merit list published.</strong> Your rank above is based on all submissions received so far. The list is provisional and may change as more candidates calculate their result.`;
    callout.hidden = false;
    loadMerit(exam.id, $("#meritCategory").value || "");
  } else {
    callout.innerHTML = `<strong>Temporary merit list not published yet.</strong> Your score is final for this response sheet, but the exam administrator has not released the merit list. Check back later.`;
    callout.hidden = false;
    $("#meritPanel").hidden = true;
  }

  $("#resultPanel").hidden = false;
}

function renderMerit(data) {
  const panel = $("#meritPanel");
  if (!data.published) {
    panel.hidden = true;
    return;
  }
  const rows = Array.isArray(data.rows) ? data.rows : [];
  $("#meritTitle").textContent = `Temporary merit — ${data.exam?.name || "Exam"}`;
  $("#meritNote").textContent = data.note || "Provisional list based on submissions received so far.";

  $("#meritTable").innerHTML = rows.length
    ? `<table>
        <thead><tr><th>Rank</th><th>Candidate</th><th>Roll number</th><th>Category</th><th class="num">Score</th><th class="num">Percent</th></tr></thead>
        <tbody>${rows.map((row) => `<tr>
          <td><strong>#${row.rank}</strong>${row.categoryRank ? `<div class="ak-muted">${esc(row.category || "")} #${row.categoryRank}</div>` : ""}</td>
          <td>${esc(row.name || "Candidate")}</td>
          <td>${esc(row.rollNo || "—")}</td>
          <td>${esc(row.category || "—")}</td>
          <td class="num">${num(row.score, 2)} / ${num(row.maxMarks, 2)}</td>
          <td class="num">${num(row.percentage, 2)}%</td>
        </tr>`).join("")}</tbody>
      </table>`
    : `<div class="ak-note" style="padding:14px">No submissions have been recorded for this exam yet.</div>`;

  $("#meritFooter").textContent = data.total
    ? `Showing ${rows.length} of ${data.total} entr${data.total === 1 ? "y" : "ies"}. Names and roll numbers are partially masked for privacy.`
    : "";
  panel.hidden = false;
}

async function loadMerit(examId, category = "") {
  if (!examId) return;
  state.meritExamId = examId;
  const query = new URLSearchParams({ exam: examId });
  if (category) query.set("category", category);
  try {
    const data = await api(`/IBA/api/answer-key/merit?${query.toString()}`);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (!category) {
      const categories = [...new Set(rows.map((row) => row.category).filter(Boolean))];
      state.meritCategories = categories;
      const select = $("#meritCategory");
      const current = select.value;
      select.innerHTML = `<option value="">All categories</option>${categories.map((item) => `<option value="${esc(item)}">${esc(item)}</option>`).join("")}`;
      if (current && categories.includes(current)) select.value = current;
    }
    renderMerit(data);
  } catch (error) {
    $("#meritPanel").hidden = true;
    showAlert(error.message);
  }
}

function resetResult() {
  $("#resultPanel").hidden = true;
  $("#calcAlert").hidden = true;
  $("#responseUrl").value = "";
  $("#rollNo").value = "";
  $("#responseUrl").focus();
  $("#calcForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("#calcForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.calculating) return;
  showAlert("");
  const examId = $("#examSelect").value;
  const url = $("#responseUrl").value.trim();
  if (!examId) {
    showAlert("Choose the exam this response sheet belongs to.");
    return;
  }
  if (!url) {
    showAlert("Paste the official response-sheet URL.");
    $("#responseUrl").focus();
    return;
  }
  setBusy(true);
  try {
    const data = await api("/IBA/api/answer-key/calculate", {
      method: "POST",
      body: {
        examId,
        url,
        category: $("#category").value,
        gender: $("#gender").value,
        state: $("#state").value.trim(),
        reservation: $("#reservation").value,
        rollNo: $("#rollNo").value.trim(),
      },
    });
    renderResult(data);
    $("#resultPanel").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showAlert(error.message);
  } finally {
    setBusy(false);
  }
});

$("#examSelect").addEventListener("change", applyExam);
$("#resetButton").addEventListener("click", resetResult);
$("#meritCategory").addEventListener("change", () => {
  if (state.meritExamId) loadMerit(state.meritExamId, $("#meritCategory").value);
});

(async function boot() {
  prefillFromQuery();
  try {
    const data = await api("/IBA/api/answer-key/exams");
    state.exams = Array.isArray(data.exams) ? data.exams : [];
  } catch (error) {
    showAlert(`Could not load the published answer keys. ${error.message}`);
    state.exams = [];
  }
  populateExams();
})();
