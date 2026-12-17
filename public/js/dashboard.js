/* Candidate dashboard: subject-grouped exams, start/resume, results and profile. */
"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

const state = { data: null, tab: "overview", busy: false };
let toastTimer = null;

const round = (value) => Math.round(Number(value) || 0);
const fmtMarks = (value) => {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
};
const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
};

const sizeLabel = (bytes) => {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return value ? `${value} B` : "";
};

const money = (paise) => {
  const value = Math.max(0, Number(paise) || 0);
  return `\u20B9${(value / 100).toLocaleString("en-IN", {
    minimumFractionDigits: value % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
};

const initials = (name) => {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "C";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "Candidate";

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
    cache: "no-store",
  });
  let data = null;
  try { data = await response.json(); } catch { /* non-JSON error */ }
  if (!response.ok || !data || !data.ok) {
    const error = new Error((data && data.error) || "Unable to reach the assessment server.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message, kind = "") {
  const node = $("#toast");
  node.textContent = message;
  node.className = "toast " + kind;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3800);
}

function resultHref(result) {
  const token = (result && result.resultToken) || "";
  return "result.html?token=" + encodeURIComponent(token);
}

/* ------------------------------------------------------------------------- */
/* rendering                                                                 */
/* ------------------------------------------------------------------------- */

function render() {
  const data = state.data || {};
  const candidate = data.candidate || {};
  const stats = data.stats || {};

  $("#candidateChip").hidden = false;
  $("#logoutButton").hidden = false;
  $("#chipAvatar").textContent = initials(candidate.name);
  $("#chipName").textContent = candidate.name || "Candidate";
  $("#chipLogin").textContent = candidate.login ? "Login ID " + candidate.login : "";
  $("#welcomeName").textContent = firstName(candidate.name);

  $("#statsGrid").innerHTML = [
    {
      label: "Exams taken",
      value: stats.examsTaken || 0,
      note: `${stats.submitted || 0} submitted attempt${Number(stats.submitted) === 1 ? "" : "s"}`,
      cls: "accent",
    },
    {
      label: "Average score",
      value: round(stats.averageScore),
      suffix: "%",
      note: "Across submitted attempts",
      cls: "green",
    },
    {
      label: "Best score",
      value: round(stats.bestScore),
      suffix: "%",
      note: "Your highest result so far",
      cls: "amber",
    },
    {
      label: "Available exams",
      value: stats.assessments || 0,
      note: `${stats.subjects || 0} subject${Number(stats.subjects) === 1 ? "" : "s"} · ${stats.inProgress || 0} in progress`,
      cls: "violet",
    },
  ].map((card) => `
    <article class="stat-card ${card.cls}">
      <div class="stat-label">${esc(card.label)}</div>
      <div class="stat-value">${esc(card.value)}${card.suffix ? `<small>${esc(card.suffix)}</small>` : ""}</div>
      <div class="stat-note">${esc(card.note)}</div>
    </article>`).join("");

  renderContinue(data.continue);
  renderOverviewSubjects(data.subjects || []);
  renderOverviewResults(data.results || []);
  renderExams(data.subjects || []);
  renderMaterials(data.materials || []);
  renderResults(data.results || []);
  renderProfile(candidate, stats);

  setTab(state.tab);
}

function renderContinue(active) {
  const slot = $("#continueSlot");
  if (!active) {
    slot.innerHTML = "";
    return;
  }
  const total = Number(active.totalQuestions) || 0;
  const answered = Number(active.answered) || 0;
  const percent = total ? Math.min(100, Math.round((answered / total) * 100)) : 0;
  slot.innerHTML = `
    <div class="continue-card">
      <span class="continue-icon" aria-hidden="true">&#9654;</span>
      <div class="continue-copy">
        <strong>Continue ${esc(active.assessmentName)}</strong>
        <span>${answered} of ${total || "?"} questions answered &middot; last opened ${esc(formatDate(active.lastSeenAt))}</span>
        <div class="progress" aria-hidden="true"><i style="width:${percent}%"></i></div>
      </div>
      <button class="btn" type="button" data-start="${esc(active.assessmentId)}">Resume exam</button>
    </div>`;
}

function renderOverviewSubjects(subjects) {
  const box = $("#overviewSubjects");
  if (!subjects.length) {
    box.innerHTML = `<div class="result-empty"><strong>No assessments available yet</strong>Check back once your administrator publishes an exam.</div>`;
    return;
  }
  box.innerHTML = `<div class="subject-summary">${subjects.map((subject) => `
    <button class="subject-summary-row" type="button" data-open-subject="${esc(subject.id)}">
      <span class="summary-dot" style="--subject-color:${esc(subject.color || "#2d70b6")}"></span>
      <span class="summary-copy">
        <strong>${esc(subject.name)}</strong>
        <small>${esc(subject.description || "Open to see its assessments")}</small>
      </span>
      <span class="summary-count">${subject.assessments.length} exam${subject.assessments.length === 1 ? "" : "s"}</span>
    </button>`).join("")}</div>`;
}

function renderOverviewResults(results) {
  const box = $("#overviewResults");
  if (!results.length) {
    box.innerHTML = `<div class="result-empty"><strong>No results yet</strong>Finish an assessment and your score will appear here.</div>`;
    return;
  }
  box.innerHTML = `<div class="result-list">${results.slice(0, 3).map(resultRow).join("")}</div>`;
}

function renderExams(subjects) {
  const total = subjects.reduce((sum, subject) => sum + subject.assessments.length, 0);
  $("#examCount").textContent = `${total} exam${total === 1 ? "" : "s"} in ${subjects.length} subject${subjects.length === 1 ? "" : "s"}`;
  const box = $("#subjectList");
  if (!subjects.length) {
    box.innerHTML = `<div class="card"><div class="result-empty"><strong>No assessments available yet</strong>Your administrator has not published any active assessments.</div></div>`;
    return;
  }

  // Start every subject collapsed. Candidates expand the subject they want,
  // so a long legacy catalogue cannot bury the papers they actually need.
  box.innerHTML = subjects.map((subject) => `
    <article class="subject-group" data-subject="${esc(subject.id)}">
      <button class="subject-head" type="button" aria-expanded="false">
        <span class="subject-swatch" style="--subject-color:${esc(subject.color || "#2d70b6")}"></span>
        <span class="subject-copy">
          <strong>${esc(subject.name)}</strong>
          <small>${esc(subject.description || "Assessments in this subject")}</small>
        </span>
        <span class="subject-meta">${subject.assessments.length} exam${subject.assessments.length === 1 ? "" : "s"}</span>
        <span class="chevron" aria-hidden="true"></span>
      </button>
      <div class="subject-body">
        <div class="assessment-list">${subject.assessments.map(assessmentRow).join("")}</div>
      </div>
    </article>`).join("");
}

function assessmentRow(assessment) {
  const status = assessment.status || "not_started";
  const statusLabel = status === "in_progress" ? "In progress" : status === "submitted" ? "Completed" : "Not started";
  const groups = assessment.groups || [];
  const meta = [
    assessment.questions ? `${assessment.questions} questions` : null,
    assessment.durationMin ? `${assessment.durationMin} minutes` : null,
    assessment.totalMarks ? `${assessment.totalMarks} marks` : null,
    assessment.attemptsCount ? `${assessment.attemptsCount} attempt${assessment.attemptsCount === 1 ? "" : "s"} used` : null,
  ].filter(Boolean).map((text) => `<span>${esc(text)}</span>`).join("");

  const actions = [];
  if (assessment.action === "resume") {
    actions.push(`<button class="btn small" type="button" data-start="${esc(assessment.id)}">Resume</button>`);
  } else if (assessment.canStart) {
    actions.push(`<button class="btn small" type="button" data-start="${esc(assessment.id)}">${assessment.attemptsCount ? "Retake exam" : "Start exam"}</button>`);
  }
  if (assessment.resultAttempt) {
    actions.push(`<a class="btn small secondary" href="${resultHref(assessment.resultAttempt)}">View result</a>`);
  }
  if (!actions.length) {
    actions.push(`<button class="btn small secondary" type="button" disabled>Completed</button>`);
  }

  const resultAttempt = assessment.resultAttempt;
  const score = resultAttempt ? round(resultAttempt.percentage) : null;
  return `
    <div class="assessment-row">
      <div class="assessment-main">
        <div class="assessment-title">
          <strong>${esc(assessment.name)}</strong>
          <span class="pill ${esc(status)}">${esc(statusLabel)}</span>
        </div>
        ${groups.length ? `<div class="assessment-groups">${groups.map((name) => `<span class="group-tag">${esc(name)}</span>`).join("")}</div>` : ""}
        <div class="assessment-sub">${meta || `<span>${esc(assessment.description || "Ready when you are")}</span>`}</div>
      </div>
      ${score === null ? "" : `<div class="assessment-score"><strong>${score}%</strong><small>${fmtMarks(resultAttempt.score)} / ${fmtMarks(resultAttempt.maxScore)} marks</small></div>`}
      <div class="assessment-action">${actions.join("")}</div>
    </div>`;
}

function resultRow(result) {
  const percent = round(result.percentage);
  const tone = percent < 40 ? "low" : percent < 70 ? "mid" : "";
  const groups = result.groupNames || [];
  return `
    <div class="result-row">
      <div class="result-badge ${tone}">${percent}%</div>
      <div class="result-copy">
        <strong>${esc(result.assessmentName)}</strong>
        ${groups.length ? `<div class="result-groups">${groups.map((name) => `<span class="group-tag">${esc(name)}</span>`).join("")}</div>` : ""}
        <small>${fmtMarks(result.score)} / ${fmtMarks(result.maxScore)} marks &middot; ${esc(result.subjectName || "General")} &middot; Attempt ${esc(result.attemptNo)} &middot; ${esc(formatDate(result.submittedAt))}</small>
      </div>
      <div class="result-action">
        <a class="btn small secondary" href="${resultHref(result)}">View result</a>
      </div>
    </div>`;
}

function materialCard(material) {
  const base = `smart-material.html?id=${encodeURIComponent(material.id)}`;
  const href = material.locked ? `${base}&buy=1` : base;
  const pages = Number(material.pageCount) || 0;
  const meta = [
    pages ? `${pages} page${pages === 1 ? "" : "s"}` : null,
    sizeLabel(material.sizeBytes) || null,
  ].filter(Boolean).join(" · ");
  const final = Number(material.finalPricePaise) || 0;
  const list = Number(material.pricePaise) || 0;
  const discount = Number(material.discountPercent) || 0;
  const price = !final
    ? `<span class="material-price is-free">Free</span>`
    : material.owned
      ? `<span class="material-price is-owned">Purchased</span>`
      : material.purchaseStatus === "pending"
        ? `<span class="material-price is-pending">Payment pending</span>`
        : `<span class="material-price">${money(final)}</span>${discount > 0 && list > final
          ? `<span class="material-price-was">${money(list)}</span>` : ""}`;
  const action = material.locked
    ? (material.purchaseStatus === "pending"
      ? `<a class="btn small secondary material-open" href="${href}">Payment pending</a>`
      : material.purchaseStatus === "rejected"
        ? `<a class="btn small material-open" href="${href}">Try again</a>`
        : `<a class="btn small material-open" href="${href}">Buy ${money(final)}</a>`)
    : `<a class="btn small secondary material-open" href="${base}">Read</a>`;
  return `<article class="material-card">
    <a class="material-cover ${material.coverUrl ? "" : "is-empty"}" href="${href}" aria-label="${material.locked ? "Buy" : "Read"} ${esc(material.name)}">
      ${material.coverUrl
        ? `<img src="${esc(material.coverUrl)}" alt="" loading="lazy" />`
        : `<span>PDF</span>`}
      ${material.locked ? `<span class="material-lock">Paid</span>` : ""}
    </a>
    <div class="material-copy">
      <strong>${esc(material.name)}</strong>
      <small>${esc(meta || "PDF material")}</small>
      <div class="material-price-row">${price}</div>
    </div>
    ${action}
  </article>`;
}

function materialGroups(materials) {
  const groups = new Map();
  for (const material of materials) {
    const label = String(material.subject || "").trim() || "General";
    const key = label.toLocaleLowerCase();
    if (!groups.has(key)) groups.set(key, { label, items: [] });
    groups.get(key).items.push(material);
  }
  return [...groups.values()].sort((a, b) => {
    const aGeneral = a.label.toLocaleLowerCase() === "general";
    const bGeneral = b.label.toLocaleLowerCase() === "general";
    if (aGeneral !== bGeneral) return aGeneral ? 1 : -1;
    return a.label.localeCompare(b.label);
  });
}

function renderMaterials(materials) {
  const count = $("#materialCount");
  if (count) count.textContent = `${materials.length} book${materials.length === 1 ? "" : "s"}`;
  const box = $("#materialGrid");
  if (!box) return;
  if (!materials.length) {
    box.innerHTML = `<div class="material-empty"><strong>No Smart Material yet</strong>Your administrator has not added any books. Check back soon.</div>`;
    return;
  }
  const hasSubjects = materials.some((material) => String(material.subject || "").trim());
  if (!hasSubjects) {
    box.innerHTML = materials.map(materialCard).join("");
    return;
  }
  box.innerHTML = materialGroups(materials).map((group) => `
    <div class="material-subject-head">
      <h3>${esc(group.label)}</h3>
      <span>${group.items.length} book${group.items.length === 1 ? "" : "s"}</span>
    </div>
    ${group.items.map(materialCard).join("")}
  `).join("");
}

function renderResults(results) {
  $("#resultCount").textContent = `${results.length} result${results.length === 1 ? "" : "s"}`;
  const card = $("#resultsCard");
  if (!results.length) {
    card.innerHTML = `<div class="result-empty"><strong>No submitted results yet</strong>Take an assessment and submit it to see your score here.</div>`;
    return;
  }
  card.innerHTML = `<div class="result-list">${results.map(resultRow).join("")}</div>`;
}

function renderProfile(candidate, stats) {
  $("#profileCard").innerHTML = `
    <div class="profile-head">
      <span class="profile-avatar">${esc(initials(candidate.name))}</span>
      <div>
        <h2>${esc(candidate.name || "Candidate")}</h2>
        <p>${candidate.login ? `Login ID ${esc(candidate.login)}` : "Candidate account"}</p>
      </div>
    </div>
    <div class="profile-list">
      <div class="profile-item"><span>Login ID</span><strong>${esc(candidate.login || "—")}</strong></div>
      <div class="profile-item"><span>Email</span><strong>${esc(candidate.email || "—")}</strong></div>
      <div class="profile-item"><span>Phone</span><strong>${esc(candidate.phone || "—")}</strong></div>
      <div class="profile-item"><span>Member since</span><strong>${esc(formatDate(candidate.createdAt))}</strong></div>
      <div class="profile-item"><span>Last login</span><strong>${esc(formatDate(candidate.lastLoginAt))}</strong></div>
    </div>`;

  const login = candidate.login || "";
  $("#profileStatsCard").innerHTML = `
    <div class="card-head"><h2>Your statistics</h2></div>
    <div class="profile-stats">
      <div class="profile-stat"><span>Exams taken</span><strong>${stats.examsTaken || 0}</strong></div>
      <div class="profile-stat"><span>Attempts</span><strong>${stats.attempts || 0}</strong></div>
      <div class="profile-stat"><span>Average score</span><strong>${round(stats.averageScore)}%</strong></div>
      <div class="profile-stat"><span>Best score</span><strong>${round(stats.bestScore)}%</strong></div>
    </div>
    <div class="profile-actions">
      <button class="btn small" type="button" data-goto="results">View my results</button>
    </div>`;
}

/* ------------------------------------------------------------------------- */
/* interaction                                                               */
/* ------------------------------------------------------------------------- */

function setTab(name) {
  const allowed = ["overview", "exams", "materials", "results", "profile"];
  if (!allowed.includes(name)) name = "overview";
  state.tab = name;
  $$(".tab").forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });
  $$("[data-panel]").forEach((panel) => { panel.hidden = panel.dataset.panel !== name; });
}

function openSubjectGroup(id) {
  const group = $$(".subject-group").find((node) => node.dataset.subject === String(id));
  if (!group) return;
  group.classList.add("open");
  const head = $(".subject-head", group);
  if (head) head.setAttribute("aria-expanded", "true");
  group.scrollIntoView({ behavior: "smooth", block: "start" });
}

function storeExamSession(data) {
  const candidate = data.candidate || {};
  const assessment = data.assessment || {};
  const attempt = data.attempt || {};

  sessionStorage.cand_master_id = candidate.id || sessionStorage.cand_master_id || "";
  sessionStorage.attemptId = String(attempt.id || 0);
  sessionStorage.username = candidate.name || sessionStorage.username || "";
  sessionStorage.orgId = assessment.orgId || sessionStorage.orgId || "";
  sessionStorage.assessmentId = assessment.id || "";
  sessionStorage.qp_id = assessment.id || "";
  // A resumed attempt opens quiz.html directly and skips instructions.html,
  // which is the only other place that seeds this. top.js reads it while
  // building the header, so seed it here before navigating.
  sessionStorage.assessmentName = assessment.name || sessionStorage.assessmentName || "";
  sessionStorage.qpLanguages = assessment.languages || "";
  sessionStorage.defaultLang = assessment.primaryLanguage ? String(assessment.primaryLanguage.id) : "";
  sessionStorage.duration = assessment.duration != null ? String(assessment.duration) : "";
  sessionStorage.questionCount = assessment.questionCount != null ? String(assessment.questionCount) : "";
  sessionStorage.isResumed = attempt.resumed ? "1" : "0";
  sessionStorage.showfeedbackpage = assessment.showFeedback ? "1" : "0";
  sessionStorage.enableFullscreen = assessment.enableFullscreen ? "1" : "0";
  sessionStorage.requireFullscreen = assessment.requireFullscreen ? "1" : "0";
  sessionStorage.trackFullscreen = assessment.trackFullscreen ? "1" : "0";
  sessionStorage.consoleVersion = assessment.version || "17.07.00";
  document.cookie = "consoleVersion=" + encodeURIComponent(sessionStorage.consoleVersion) + "; path=/";

  let paperBase = String(assessment.basePath || "").replace(/\\/g, "/");
  if (paperBase && paperBase.charAt(paperBase.length - 1) !== "/") paperBase += "/";
  if (paperBase) {
    sessionStorage.xmlFilePath = paperBase;
    // The legacy quiz page reads the paper from the protected path stored by
    // the login flow. The dashboard replaces that flow, so seed it here.
    sessionStorage.xmlProcQuizPath = paperBase + "quiz.xml";
    sessionStorage.assessmentUpdatedDate = String(Date.now());
    document.cookie = "xmlFilePath=" + paperBase + "; path=/";
  }

  sessionStorage.assessType = "Mock";
  sessionStorage.notificationPrompt = "false";
  sessionStorage.isOnline = "1";
  sessionStorage.operatingSystem = "";
  if (typeof sessionStorage.userdefinedcandconsole === "undefined") {
    sessionStorage.userdefinedcandconsole = "0";
  }
  try {
    sessionStorage.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    sessionStorage.timeZone = "Asia/Kolkata";
  }
}

function instructionsUrl() {
  return "instructions.html?"
    + encodeURIComponent(sessionStorage.orgId || "") + "@@"
    + encodeURIComponent(sessionStorage.assessmentId || "") + "@@"
    + encodeURIComponent(sessionStorage.userdefinedcandconsole || "0");
}

/**
 * Resume goes straight back to the paper. The instructions wizard is only
 * for a fresh start (it asks for the default language and the agreement), so
 * a resumed attempt must not be sent through it again.
 */
function quizUrl() {
  return "quiz.html?"
    + encodeURIComponent(sessionStorage.orgId || "") + "@@"
    + encodeURIComponent(sessionStorage.assessmentId || "") + "@@"
    + encodeURIComponent(sessionStorage.attemptId || "0") + "@@"
    + encodeURIComponent(sessionStorage.cand_master_id || "0") + "@@"
    + (sessionStorage.isResumed === "1" ? "1" : "0") + "@@0";
}

async function startAssessment(assessmentId, button) {
  if (state.busy) return;
  state.busy = true;
  const label = button ? button.textContent : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Starting…";
  }
  try {
    const data = await api("/IBA/api/dashboard/start", {
      method: "POST",
      body: { assessmentId },
    });
    storeExamSession(data);
    window.location.href = data.attempt && data.attempt.resumed ? quizUrl() : instructionsUrl();
  } catch (error) {
    state.busy = false;
    if (button) {
      button.disabled = false;
      button.textContent = label;
    }
    if (error.status === 401) {
      location.replace("index.html?726");
      return;
    }
    toast(error.message, "error");
  }
}

async function logout() {
  try { await fetch("/IBA/api/logout", { method: "POST", credentials: "same-origin" }); } catch { /* ignore */ }
  try { sessionStorage.clear(); } catch { /* ignore */ }
  window.location.href = "index.html?726";
}

/* ------------------------------------------------------------------------- */
/* boot                                                                      */
/* ------------------------------------------------------------------------- */

async function boot() {
  $("#loadingPanel").hidden = false;
  $("#errorPanel").hidden = true;
  $("#app").hidden = true;
  try {
    const data = await api("/IBA/api/dashboard");
    state.data = data;
    render();
    $("#loadingPanel").hidden = true;
    $("#app").hidden = false;
  } catch (error) {
    $("#loadingPanel").hidden = true;
    if (error.status === 401) {
      window.location.replace("index.html?726");
      return;
    }
    $("#errorPanel").hidden = false;
    $("#errorText").textContent = error.message;
  }
}

document.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-tab]");
  if (tab) { setTab(tab.dataset.tab); return; }

  const goto = event.target.closest("[data-goto]");
  if (goto) { setTab(goto.dataset.goto); return; }

  const start = event.target.closest("[data-start]");
  if (start) {
    event.preventDefault();
    startAssessment(start.dataset.start, start);
    return;
  }

  const subjectLink = event.target.closest("[data-open-subject]");
  if (subjectLink) {
    setTab("exams");
    openSubjectGroup(subjectLink.dataset.openSubject);
    return;
  }

  const head = event.target.closest(".subject-head");
  if (head) {
    const group = head.closest(".subject-group");
    const open = group.classList.toggle("open");
    head.setAttribute("aria-expanded", open ? "true" : "false");
  }
});

$("#retryButton").addEventListener("click", boot);
$("#logoutButton").addEventListener("click", logout);

const year = $("#year");
if (year) year.textContent = String(new Date().getFullYear());

boot();
