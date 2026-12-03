/* Smart Material library and protected canvas PDF reader. */
"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

const params = new URLSearchParams(location.search);
const materialId = String(params.get("id") || "").trim();
const assessmentId = String(params.get("assessment") || "").trim();

const libraryView = $("#libraryView");
const readerView = $("#readerView");
const errorView = $("#smError");
const errorText = $("#smErrorText");
const backLink = $("#smBackLink");
const libraryEyebrow = $("#smLibraryEyebrow");
const libraryTitle = $("#smLibraryTitle");
const grid = $("#smGrid");
const stage = $("#smStage");
const canvas = $("#smCanvas");
const loading = $("#smLoading");
const loadingText = loading.querySelector("p");
const pageInput = $("#smPage");
const pagesTotal = $("#smPages");
const prevButton = $("#smPrev");
const nextButton = $("#smNext");
const fitButton = $("#smFit");
const zoomOutButton = $("#smZoomOut");
const zoomInButton = $("#smZoomIn");
const fullscreenButton = $("#smFullscreen");
const readerTitle = $("#smReaderTitle");
const toastNode = $("#smToast");

const state = {
  pdf: null,
  task: null,
  page: 1,
  zoom: 1,
  fitScale: 1,
  renderSerial: 0,
  toastTimer: null,
  touch: null,
  resizeTimer: null,
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const sizeLabel = (bytes) => {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return value ? `${value} B` : "";
};

function toast(message, kind = "") {
  clearTimeout(state.toastTimer);
  toastNode.textContent = message;
  toastNode.className = `toast ${kind}`.trim();
  toastNode.hidden = false;
  state.toastTimer = setTimeout(() => { toastNode.hidden = true; }, 3600);
}

async function api(path) {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { ok: false, error: text }; }
  if (response.status === 401) {
    location.replace("index.html?726");
    throw new Error("Sign in to view Smart Material.");
  }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function showError(message) {
  libraryView.hidden = true;
  readerView.hidden = true;
  errorView.hidden = false;
  errorText.textContent = message || "Something went wrong. Please try again.";
}

function setPageTitle(title, eyebrow = "Smart Material") {
  document.title = `${title} — Smart Material`;
  libraryTitle.textContent = title;
  libraryEyebrow.textContent = eyebrow;
  readerTitle.textContent = title;
}

function setLoading(visible, text = "Loading…") {
  loading.hidden = !visible;
  if (visible) loadingText.textContent = text;
}

/* ------------------------------------------------------------------------- */
/* library                                                                   */
/* ------------------------------------------------------------------------- */

function materialCard(material) {
  const href = `smart-material.html?id=${encodeURIComponent(material.id)}`;
  const pages = Number(material.pageCount) || 0;
  const meta = [
    pages ? `${pages} page${pages === 1 ? "" : "s"}` : null,
    sizeLabel(material.sizeBytes) || null,
  ].filter(Boolean).join(" · ");
  return `<article class="sm-card">
    <a class="sm-cover ${material.coverUrl ? "" : "is-empty"}" href="${href}" aria-label="Read ${esc(material.name)}">
      ${material.coverUrl
        ? `<img src="${esc(material.coverUrl)}" alt="" loading="lazy" />`
        : `<span>PDF</span>`}
    </a>
    <div class="sm-card-body">
      <h2>${esc(material.name)}</h2>
      <div class="sm-card-meta">${esc(meta || "PDF material")}</div>
      <a class="btn small" href="${href}">Read material</a>
    </div>
  </article>`;
}

async function showLibrary() {
  libraryView.hidden = false;
  backLink.href = "dashboard.html";
  backLink.textContent = "Back to dashboard";
  try {
    const data = await api(`/IBA/api/smart-materials?assessment=${encodeURIComponent(assessmentId)}`);
    const assessment = data.assessment || {};
    const materials = data.materials || [];
    setPageTitle(assessment.name || assessment.id || "Smart Material");
    document.title = `Smart Material — ${assessment.name || assessment.id || "Exam Intelligence"}`;
    grid.innerHTML = materials.length
      ? materials.map(materialCard).join("")
      : `<div class="sm-empty"><strong>No Smart Material yet</strong>Your administrator has not added a PDF for this exam.</div>`;
  } catch (error) {
    showError(error.message);
  }
}

/* ------------------------------------------------------------------------- */
/* reader                                                                    */
/* ------------------------------------------------------------------------- */

function updateControls() {
  const total = state.pdf ? state.pdf.numPages : 0;
  pagesTotal.textContent = String(total || "—");
  pageInput.value = String(state.page);
  pageInput.max = String(total || 1);
  prevButton.disabled = !state.pdf || state.page <= 1;
  nextButton.disabled = !state.pdf || state.page >= total;
  fitButton.textContent = `${Math.round(state.zoom * 100)}%`;
}

async function renderPage(number, { resetScroll = true } = {}) {
  if (!state.pdf) return;
  const total = state.pdf.numPages;
  state.page = clamp(Math.round(Number(number) || 1), 1, total);
  updateControls();

  const serial = ++state.renderSerial;
  canvas.hidden = true;
  setLoading(true, "Rendering page…");
  try {
    const page = await state.pdf.getPage(state.page);
    if (serial !== state.renderSerial) return;

    const base = page.getViewport({ scale: 1 });
    const pad = window.innerWidth < 720 ? 20 : 40;
    state.fitScale = clamp((stage.clientWidth - pad) / Math.max(1, base.width), 0.12, 4);
    const scale = clamp(state.fitScale * state.zoom, 0.1, 6);
    const viewport = page.getViewport({ scale });
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const context = canvas.getContext("2d", { alpha: false });
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: context,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    }).promise;
    if (serial !== state.renderSerial) return;

    page.cleanup();
    canvas.hidden = false;
    setLoading(false);
    updateControls();
    if (resetScroll) stage.scrollTo({ top: 0, left: 0, behavior: "auto" });
  } catch (error) {
    if (serial !== state.renderSerial) return;
    setLoading(false);
    canvas.hidden = false;
    toast(error?.message || "Could not render this page.", "error");
  }
}

function setZoom(next) {
  state.zoom = clamp(next, 0.5, 4);
  updateControls();
  renderPage(state.page, { resetScroll: false });
}

async function loadDocument() {
  setLoading(true, "Opening material…");
  try {
    const pdfjs = await import("/vendor/pdfjs/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
    state.task = pdfjs.getDocument({
      url: `/IBA/api/smart-materials/${encodeURIComponent(materialId)}/file`,
      withCredentials: true,
      isEvalSupported: false,
      cMapUrl: "/vendor/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    });
    state.pdf = await state.task.promise;
    state.page = 1;
    updateControls();
    await renderPage(1);
  } catch (error) {
    setLoading(false);
    showError(error?.message || "This PDF could not be opened. Please try again.");
  }
}

async function showReader() {
  readerView.hidden = false;
  backLink.href = "dashboard.html";
  backLink.textContent = "Back to dashboard";
  try {
    const data = await api(`/IBA/api/smart-materials/${encodeURIComponent(materialId)}`);
    const material = data.material || {};
    const assessment = material.assessment || {};
    setPageTitle(material.name || "Smart Material", assessment.name || "Smart Material");
    backLink.href = `smart-material.html?assessment=${encodeURIComponent(assessment.id || "")}`;
    backLink.textContent = "All material";
    await loadDocument();
  } catch (error) {
    showError(error.message);
  }
}

/* ------------------------------------------------------------------------- */
/* controls                                                                  */
/* ------------------------------------------------------------------------- */

prevButton.addEventListener("click", () => {
  if (state.pdf && state.page > 1) renderPage(state.page - 1);
});
nextButton.addEventListener("click", () => {
  if (state.pdf && state.page < state.pdf.numPages) renderPage(state.page + 1);
});
pageInput.addEventListener("change", () => renderPage(pageInput.value));
pageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    pageInput.blur();
    renderPage(pageInput.value);
  }
});
zoomOutButton.addEventListener("click", () => setZoom(state.zoom / 1.2));
zoomInButton.addEventListener("click", () => setZoom(state.zoom * 1.2));
fitButton.addEventListener("click", () => {
  state.zoom = 1;
  updateControls();
  renderPage(state.page, { resetScroll: false });
});

if (!document.fullscreenEnabled) {
  fullscreenButton.hidden = true;
} else {
  fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast("Fullscreen is not available in this browser.", "error");
    }
  });
  document.addEventListener("fullscreenchange", () => {
    fullscreenButton.textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
    setTimeout(() => {
      if (state.pdf) renderPage(state.page, { resetScroll: false });
    }, 80);
  });
}

window.addEventListener("resize", () => {
  clearTimeout(state.resizeTimer);
  state.resizeTimer = setTimeout(() => {
    if (state.pdf) renderPage(state.page, { resetScroll: false });
  }, 180);
});

document.addEventListener("keydown", (event) => {
  const target = event.target;
  const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
  const key = String(event.key || "").toLowerCase();
  if ((event.ctrlKey || event.metaKey) && (key === "p" || key === "s")) {
    event.preventDefault();
    return;
  }
  if (typing || !state.pdf) return;
  if (key === "arrowleft" || key === "pageup") {
    event.preventDefault();
    if (state.page > 1) renderPage(state.page - 1);
  } else if (key === "arrowright" || key === "pagedown") {
    event.preventDefault();
    if (state.page < state.pdf.numPages) renderPage(state.page + 1);
  } else if (key === "+" || key === "=") {
    event.preventDefault();
    setZoom(state.zoom * 1.2);
  } else if (key === "-" || key === "_") {
    event.preventDefault();
    setZoom(state.zoom / 1.2);
  } else if (key === "0") {
    event.preventDefault();
    state.zoom = 1;
    updateControls();
    renderPage(state.page, { resetScroll: false });
  }
});

stage.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch") return;
  state.touch = { x: event.clientX, y: event.clientY };
});
stage.addEventListener("pointerup", (event) => {
  if (event.pointerType !== "touch" || !state.touch) return;
  const dx = event.clientX - state.touch.x;
  const dy = event.clientY - state.touch.y;
  state.touch = null;
  if (!state.pdf || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
  if (stage.scrollWidth > stage.clientWidth + 8) return;
  if (dx > 0 && state.page > 1) renderPage(state.page - 1);
  else if (dx < 0 && state.page < state.pdf.numPages) renderPage(state.page + 1);
});
stage.addEventListener("pointercancel", () => { state.touch = null; });

readerView.addEventListener("contextmenu", (event) => event.preventDefault());
canvas.addEventListener("dragstart", (event) => event.preventDefault());

window.addEventListener("pagehide", () => {
  try { state.task?.destroy(); } catch { /* ignore */ }
});

/* ------------------------------------------------------------------------- */
/* boot                                                                      */
/* ------------------------------------------------------------------------- */

if (materialId) {
  showReader();
} else if (assessmentId) {
  showLibrary();
} else {
  showError("Choose an exam from your dashboard to open its Smart Material.");
}
