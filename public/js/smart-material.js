/* Smart Material library, protected canvas PDF reader and UPI checkout. */
"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

const params = new URLSearchParams(location.search);
const materialId = String(params.get("id") || "").trim();

const libraryView = $("#libraryView");
const readerView = $("#readerView");
const lockedView = $("#smLocked");
const errorView = $("#smError");
const errorText = $("#smErrorText");
const backLink = $("#smBackLink");
const setBackLink = (label, shortLabel) => {
  backLink.innerHTML = `<span class="sm-back-long">${esc(label)}</span><span class="sm-back-short">${esc(shortLabel || label)}</span>`;
};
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

const lockedEyebrow = $("#smLockedEyebrow");
const lockedTitle = $("#smLockedTitle");
const lockedText = $("#smLockedText");
const lockedPrice = $("#smLockedPrice");
const lockedStatus = $("#smLockedStatus");
const lockedBuy = $("#smLockedBuy");

const checkoutModal = $("#smCheckout");
const checkoutTitle = $("#smCheckoutTitle");
const checkoutSummary = $("#smCheckoutSummary");
const checkoutPayment = $("#smCheckoutPayment");
const checkoutStatus = $("#smCheckoutStatus");
const paymentReference = $("#smPaymentReference");
const paymentNote = $("#smPaymentNote");
const submitPaymentButton = $("#smSubmitPayment");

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
  payment: null,
  checkoutMaterial: null,
};

let currentMaterial = null;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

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

const formatDate = (value) => {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
};

function toast(message, kind = "") {
  clearTimeout(state.toastTimer);
  toastNode.textContent = message;
  toastNode.className = `toast ${kind}`.trim();
  toastNode.hidden = false;
  state.toastTimer = setTimeout(() => { toastNode.hidden = true; }, 4200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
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

function hideViews() {
  libraryView.hidden = true;
  readerView.hidden = true;
  if (lockedView) lockedView.hidden = true;
  errorView.hidden = true;
}

function showError(message) {
  hideViews();
  errorView.hidden = false;
  errorText.textContent = message || "Something went wrong. Please try again.";
}

function setPageTitle(title, eyebrow = "Smart Material") {
  document.title = `${title} - Smart Material`;
  libraryTitle.textContent = title;
  libraryEyebrow.textContent = eyebrow;
  readerTitle.textContent = title;
}

function setLoading(visible, text = "Loading...") {
  loading.hidden = !visible;
  if (visible) loadingText.textContent = text;
}

/* ------------------------------------------------------------------------- */
/* library                                                                   */
/* ------------------------------------------------------------------------- */

function priceLine(material) {
  const final = Number(material.finalPricePaise) || 0;
  const list = Number(material.pricePaise) || 0;
  const discount = Number(material.discountPercent) || 0;
  if (!final) return `<span class="sm-price is-free">Free</span>`;
  if (material.owned) return `<span class="sm-price is-owned">Purchased</span>`;
  if (material.purchaseStatus === "pending") return `<span class="sm-price is-pending">Payment pending</span>`;
  return `<span class="sm-price">${money(final)}</span>${
    discount > 0 && list > final ? `<span class="sm-price-was">${money(list)}</span>` : ""
  }`;
}

function materialCard(material) {
  const base = `smart-material.html?id=${encodeURIComponent(material.id)}`;
  const href = material.locked ? `${base}&buy=1` : base;
  const pages = Number(material.pageCount) || 0;
  const meta = [
    pages ? `${pages} page${pages === 1 ? "" : "s"}` : null,
    sizeLabel(material.sizeBytes) || null,
  ].filter(Boolean).join(" \u00b7 ");
  const action = material.locked
    ? (material.purchaseStatus === "pending"
      ? `<a class="btn small secondary" href="${href}">Payment pending</a>`
      : material.purchaseStatus === "rejected"
        ? `<a class="btn small" href="${href}">Try payment again</a>`
        : `<a class="btn small" href="${href}">Buy for ${money(material.finalPricePaise)}</a>`)
    : `<a class="btn small" href="${base}">Read material</a>`;
  return `<article class="sm-card">
    <a class="sm-cover ${material.coverUrl ? "" : "is-empty"}" href="${href}" aria-label="${material.locked ? "Buy" : "Read"} ${esc(material.name)}">
      ${material.coverUrl
        ? `<img src="${esc(material.coverUrl)}" alt="" loading="lazy" />`
        : `<span>PDF</span>`}
      ${material.locked ? `<span class="sm-cover-badge">Paid</span>` : ""}
    </a>
    <div class="sm-card-body">
      <h2>${esc(material.name)}</h2>
      <div class="sm-card-meta">${esc(meta || "PDF material")}</div>
      <div class="sm-card-price">${priceLine(material)}</div>
      ${action}
    </div>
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

async function showLibrary() {
  hideViews();
  libraryView.hidden = false;
  backLink.href = "dashboard.html";
  setBackLink("Back to dashboard", "Back");
  try {
    const data = await api("/IBA/api/smart-materials");
    const materials = data.materials || [];
    setPageTitle("Smart Material", "Book library");
    document.title = "Smart Material - Exam Intelligence";
    if (!materials.length) {
      grid.innerHTML = `<div class="sm-empty"><strong>No Smart Material yet</strong>Your administrator has not added any books. Check back soon.</div>`;
      return;
    }
    const hasSubjects = materials.some((material) => String(material.subject || "").trim());
    grid.innerHTML = hasSubjects
      ? materialGroups(materials).map((group) => `
          <div class="sm-subject-head">
            <h2>${esc(group.label)}</h2>
            <span>${group.items.length} book${group.items.length === 1 ? "" : "s"}</span>
          </div>
          ${group.items.map(materialCard).join("")}
        `).join("")
      : materials.map(materialCard).join("");
  } catch (error) {
    showError(error.message);
  }
}

/* ------------------------------------------------------------------------- */
/* paid material                                                             */
/* ------------------------------------------------------------------------- */

function showLocked(material) {
  hideViews();
  lockedView.hidden = false;
  backLink.href = "dashboard.html";
  setBackLink("Back to dashboard", "Back");
  setPageTitle(material.name || "Smart Material", "Smart Material");

  const pending = material.pendingOrder;
  const rejected = material.rejectedOrder;
  lockedEyebrow.textContent = pending ? "Payment submitted" : rejected ? "Payment needs attention" : "Paid material";
  lockedTitle.textContent = material.name || "Unlock this material";
  if (pending) {
    lockedText.textContent = "Your payment reference is waiting for administrator verification. The book unlocks as soon as it is approved.";
  } else if (rejected) {
    lockedText.textContent = "Your previous payment was not approved. Check the reason below and submit the correct UPI reference.";
  } else {
    lockedText.textContent = "Pay with UPI and submit the transaction reference. Your book unlocks permanently after the administrator verifies the payment.";
  }

  const final = Number(material.finalPricePaise) || 0;
  const list = Number(material.pricePaise) || 0;
  const discount = Number(material.discountPercent) || 0;
  lockedPrice.innerHTML = `<strong>${money(final)}</strong>${
    discount > 0 && list > final
      ? `<span class="sm-price-was">${money(list)}</span><span class="sm-discount-tag">${discount}% off</span>`
      : ""
  }`;

  if (pending || rejected) {
    lockedStatus.hidden = false;
    lockedStatus.className = `sm-lock-status ${pending ? "is-pending" : "is-rejected"}`;
    lockedStatus.innerHTML = pending
      ? `Reference <strong>${esc(pending.paymentReference)}</strong> submitted ${esc(formatDate(pending.createdAt))}.`
      : `Reference <strong>${esc(rejected.paymentReference)}</strong>: ${esc(rejected.rejectionReason || "The payment could not be verified.")}`;
  } else {
    lockedStatus.hidden = true;
    lockedStatus.innerHTML = "";
  }

  lockedBuy.textContent = pending ? "Update payment reference" : rejected ? "Try payment again" : "Buy now";
  lockedBuy.onclick = () => openCheckout(material);
}

/* ------------------------------------------------------------------------- */
/* checkout                                                                  */
/* ------------------------------------------------------------------------- */

function upiUri(payment, material, amountPaise) {
  // The bundled QR encoder counts UTF-16 units, so keep the note ASCII-only.
  const title = String(material.name || "").replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();
  const note = `Smart Material${title ? ` - ${title}` : ""}`.slice(0, 80);
  return "upi://pay"
    + `?pa=${encodeURIComponent(payment.upiId || "")}`
    + `&pn=${encodeURIComponent(payment.payeeName || "Exam Intelligence")}`
    + `&am=${(Math.max(0, Number(amountPaise) || 0) / 100).toFixed(2)}`
    + "&cu=INR"
    + `&tn=${encodeURIComponent(note)}`;
}

function renderUpiQr(target, uri) {
  const QR = window.QRCode;
  if (!target || !QR) return;
  try {
    const level = window.QRErrorCorrectLevel ? window.QRErrorCorrectLevel.M : 0;
    const qr = new QR(-1, level);
    qr.addData(uri);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    const scale = Math.max(2, Math.floor(240 / (count + quiet * 2)));
    const size = (count + quiet * 2) * scale;
    target.width = size;
    target.height = size;
    const context = target.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size, size);
    context.fillStyle = "#0b1f3a";
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) {
          context.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
        }
      }
    }
  } catch {
    target.replaceWith(Object.assign(document.createElement("div"), {
      className: "sm-qr-empty",
      textContent: "QR could not be generated",
    }));
  }
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast("UPI ID copied.", "success");
  } catch {
    const input = document.createElement("input");
    input.value = value;
    document.body.appendChild(input);
    input.select();
    try { document.execCommand("copy"); toast("UPI ID copied.", "success"); }
    catch { toast("Copy the UPI ID manually.", "error"); }
    input.remove();
  }
}

function renderPayment(payment, material) {
  const amount = Number(material.finalPricePaise) || 0;
  if (!payment || !payment.enabled) {
    checkoutPayment.innerHTML = `<div class="sm-pay-missing">
      <strong>Payments are not configured yet.</strong>
      Ask your administrator to add a UPI ID or QR image in the admin console, then try again.
    </div>`;
    submitPaymentButton.disabled = true;
    return;
  }

  submitPaymentButton.disabled = false;
  const instructions = String(payment.instructions || "").trim();
  const qr = payment.qrUrl
    ? `<img class="sm-qr-img" src="${esc(payment.qrUrl)}" alt="UPI QR code" />`
    : payment.upiId
      ? `<canvas id="smUpiQr" class="sm-qr-canvas" aria-label="UPI QR code"></canvas>`
      : `<div class="sm-qr-empty">No QR image</div>`;

  checkoutPayment.innerHTML = `
    <div class="sm-pay-grid">
      <div class="sm-pay-qr">${qr}</div>
      <div class="sm-pay-copy">
        <div class="sm-pay-amount">Pay ${money(amount)}</div>
        ${payment.upiId ? `<div class="sm-upi">
          <span>UPI ID</span>
          <strong>${esc(payment.upiId)}</strong>
          <button type="button" class="sm-copy-btn" data-copy-upi="${esc(payment.upiId)}">Copy</button>
        </div>
        <a class="sm-upi-open" href="${esc(upiUri(payment, material, amount))}">Open UPI app</a>` : ""}
        ${payment.payeeName ? `<div class="sm-payee">Payee: <strong>${esc(payment.payeeName)}</strong></div>` : ""}
        ${instructions ? `<p class="sm-pay-note">${esc(instructions).replace(/\n/g, "<br>")}</p>` : ""}
        <p class="sm-pay-note">Pay the exact amount, then enter the UTR / reference number below. The administrator verifies it and unlocks the book permanently.</p>
      </div>
    </div>`;

  if (!payment.qrUrl && payment.upiId) {
    renderUpiQr(checkoutPayment.querySelector("#smUpiQr"), upiUri(payment, material, amount));
  }
  checkoutPayment.querySelectorAll("[data-copy-upi]").forEach((button) => {
    button.addEventListener("click", () => copyText(button.dataset.copyUpi));
  });
}

async function openCheckout(material) {
  if (!material) return;
  state.checkoutMaterial = material;
  checkoutModal.hidden = false;
  document.body.classList.add("sm-modal-open");
  checkoutTitle.textContent = material.name || "Buy material";

  const final = Number(material.finalPricePaise) || 0;
  const list = Number(material.pricePaise) || 0;
  const discount = Number(material.discountPercent) || 0;
  checkoutSummary.innerHTML = `
    <div class="sm-summary-row"><span>${esc(material.name || "Smart Material")}</span><strong>${money(final)}</strong></div>
    ${discount > 0 && list > final ? `
      <div class="sm-summary-row is-muted"><span>List price</span><span>${money(list)}</span></div>
      <div class="sm-summary-row is-muted"><span>Discount</span><span>${discount}% off</span></div>` : ""}`;

  const pending = material.pendingOrder;
  const rejected = material.rejectedOrder;
  if (pending || rejected) {
    checkoutStatus.hidden = false;
    checkoutStatus.className = `sm-checkout-status ${pending ? "is-pending" : "is-rejected"}`;
    checkoutStatus.innerHTML = pending
      ? `Payment reference <strong>${esc(pending.paymentReference)}</strong> was submitted ${esc(formatDate(pending.createdAt))}. You can update it below.`
      : `The previous payment was rejected: <strong>${esc(rejected.rejectionReason || "could not be verified")}</strong>. Submit a new reference.`;
  } else {
    checkoutStatus.hidden = true;
    checkoutStatus.innerHTML = "";
  }

  paymentReference.value = pending?.paymentReference || rejected?.paymentReference || "";
  paymentNote.value = pending?.paymentNote || "";
  submitPaymentButton.textContent = pending ? "Update reference" : "Submit payment";
  submitPaymentButton.disabled = true;
  checkoutPayment.innerHTML = `<p class="muted small">Loading payment details...</p>`;

  try {
    const data = await api("/IBA/api/smart-materials/payment");
    state.payment = data.payment || {};
    renderPayment(state.payment, material);
  } catch (error) {
    checkoutPayment.innerHTML = `<div class="sm-pay-missing">${esc(error.message)}</div>`;
    submitPaymentButton.disabled = true;
  }
  setTimeout(() => paymentReference.focus(), 60);
}

function closeCheckout() {
  checkoutModal.hidden = true;
  document.body.classList.remove("sm-modal-open");
  state.checkoutMaterial = null;
}

async function submitPayment() {
  const material = state.checkoutMaterial;
  if (!material) return;
  const reference = paymentReference.value.trim();
  if (reference.length < 4) {
    toast("Enter the UPI transaction reference (UTR).", "error");
    paymentReference.focus();
    return;
  }
  const label = submitPaymentButton.textContent;
  submitPaymentButton.disabled = true;
  submitPaymentButton.textContent = "Submitting...";
  try {
    const data = await api(`/IBA/api/smart-materials/${encodeURIComponent(material.id)}/orders`, {
      method: "POST",
      body: {
        paymentReference: reference,
        paymentNote: paymentNote.value.trim(),
      },
    });
    const order = data.order || null;
    const updated = {
      ...material,
      purchaseStatus: "pending",
      pendingOrder: order,
      rejectedOrder: null,
    };
    if (currentMaterial && currentMaterial.id === material.id) currentMaterial = updated;
    closeCheckout();
    toast(data.updated
      ? "Payment reference updated. The administrator will verify it."
      : "Payment submitted. The administrator will verify it.", "success");
    if (!lockedView.hidden) showLocked(updated);
    else if (!libraryView.hidden) await showLibrary();
  } catch (error) {
    toast(error.message, "error");
    submitPaymentButton.disabled = false;
    submitPaymentButton.textContent = label;
  }
}

/* ------------------------------------------------------------------------- */
/* reader                                                                    */
/* ------------------------------------------------------------------------- */

function updateControls() {
  const total = state.pdf ? state.pdf.numPages : 0;
  pagesTotal.textContent = String(total || "-");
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
  setLoading(true, "Rendering page...");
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
  setLoading(true, "Opening material...");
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
  hideViews();
  backLink.href = "smart-material.html";
  setBackLink("All material");
  try {
    const data = await api(`/IBA/api/smart-materials/${encodeURIComponent(materialId)}`);
    const material = data.material || {};
    currentMaterial = material;
    setPageTitle(material.name || "Smart Material");
    if (material.locked) {
      showLocked(material);
      if (params.get("buy") === "1") openCheckout(material);
      return;
    }
    readerView.hidden = false;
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
  if (event.key === "Escape" && !checkoutModal.hidden) {
    closeCheckout();
    return;
  }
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

checkoutModal.querySelectorAll("[data-sm-close]").forEach((node) => {
  node.addEventListener("click", closeCheckout);
});
submitPaymentButton.addEventListener("click", submitPayment);

window.addEventListener("pagehide", () => {
  try { state.task?.destroy(); } catch { /* ignore */ }
});

/* ------------------------------------------------------------------------- */
/* boot                                                                      */
/* ------------------------------------------------------------------------- */

if (materialId) {
  showReader();
} else {
  showLibrary();
}
