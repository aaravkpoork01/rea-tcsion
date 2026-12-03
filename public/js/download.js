// Public download hub: renders the four platform cards and handles installs.
(function () {
  "use strict";

  var DEFAULT_APPS = [
    { key: "windows", label: "Windows", shortLabel: "Windows", hint: "Windows 10 or later", available: false },
    { key: "macos", label: "macOS", shortLabel: "Mac", hint: "macOS 11 or later", available: false },
    { key: "android", label: "Android", shortLabel: "Android", hint: "Android 8 or later", available: false },
    { key: "ios", label: "iOS", shortLabel: "iPhone / iPad", hint: "iOS 15 or later", available: false },
  ];

  var ICONS = {
    windows: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5.6 10.4 4.5v7.1H3V5.6Zm8.8-1.3L21.5 3v8.6h-9.7V4.3ZM3 12.9h7.4v7.1L3 18.9v-6Zm8.8 0h9.7V21l-9.7-1.4v-6.7Z"/></svg>',
    macos: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.7c0-2.1 1.7-3.1 1.8-3.2-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.6.8-3.3.8-.7 0-1.7-.8-2.8-.8-1.4 0-2.8.9-3.5 2.2-1.5 2.6-.4 6.4 1.1 8.5.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.9-.7 1.3 0 1.7.7 2.9.7 1.2 0 1.9-1.1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.5-.1 0-2.4-.9-2.4-3.3ZM14.3 6.3c.6-.7 1-1.7.9-2.7-.9 0-2 .6-2.6 1.3-.6.6-1.1 1.7-.9 2.6 1 .1 2-.5 2.6-1.2Z"/></svg>',
    android: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7.6 7.8h8.8c.4 0 .7.3.7.7v7.9c0 .4-.3.7-.7.7h-.8v2.3c0 .5-.4.9-.9.9s-.9-.4-.9-.9v-2.3h-1.1v2.3c0 .5-.4.9-.9.9s-.9-.4-.9-.9v-2.3H8.4v2.3c0 .5-.4.9-.9.9s-.9-.4-.9-.9v-2.3h-.8a.7.7 0 0 1-.7-.7V8.5c0-.4.3-.7.7-.7h1.8Zm-.9 8.1c.4 0 .7-.3.7-.8V11c0-.4-.3-.8-.7-.8s-.7.3-.7.8v4.1c0 .4.3.8.7.8Zm10.6 0c.4 0 .7-.3.7-.8V11c0-.4-.3-.8-.7-.8s-.7.3-.7.8v4.1c0 .4.3.8.7.8ZM8.5 3.6l-.9-1.5c-.1-.2 0-.4.1-.5.2-.1.4 0 .5.1l.9 1.6c.7-.3 1.4-.4 2.2-.4s1.6.2 2.2.4l.9-1.6c.1-.2.3-.2.5-.1.2.1.2.3.1.5l-.9 1.5c1.4.7 2.3 1.8 2.5 3.2H5.9c.2-1.4 1.2-2.5 2.6-3.2Zm2.2 2c.3 0 .5-.2.5-.5s-.2-.5-.5-.5-.5.2-.5.5.2.5.5.5Zm3.1 0c.3 0 .5-.2.5-.5s-.2-.5-.5-.5-.5.2-.5.5.2.5.5.5Z"/></svg>',
    ios: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.7c0-2.1 1.7-3.1 1.8-3.2-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.6.8-3.3.8-.7 0-1.7-.8-2.8-.8-1.4 0-2.8.9-3.5 2.2-1.5 2.6-.4 6.4 1.1 8.5.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.9-.7 1.3 0 1.7.7 2.9.7 1.2 0 1.9-1.1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.5-.1 0-2.4-.9-2.4-3.3ZM14.3 6.3c.6-.7 1-1.7.9-2.7-.9 0-2 .6-2.6 1.3-.6.6-1.1 1.7-.9 2.6 1 .1 2-.5 2.6-1.2Z"/></svg>',
  };

  var COPY = {
    windows: "The desktop app launches the candidate console in its own window and adds a Start-menu shortcut.",
    macos: "The Mac app opens the candidate console in its own window and keeps you signed in between visits.",
    android: "Install the web app for a home-screen icon and a full-screen assessment experience.",
    ios: "The web app installs from Safari and behaves like a native app on your iPhone or iPad.",
  };

  var HELP = {
    windows: "Open this site in <b>Chrome or Edge</b>, choose <b>Install app</b> from the address bar (monitor icon), or open the browser menu and choose <b>Install Exam Intelligence</b>.",
    macos: "Open this site in <b>Chrome, Edge or Safari</b>. In Chrome or Edge choose <b>Install app</b> from the address bar. In Safari choose <b>File → Add to Dock</b>.",
    android: "Open this site in <b>Chrome</b>, tap the <b>three-dot menu</b>, then choose <b>Install app</b> or <b>Add to Home screen</b>.",
    ios: "Open this site in <b>Safari</b>, tap the <b>Share</b> button, scroll down and choose <b>Add to Home Screen</b>, then tap <b>Add</b>.",
  };

  var $ = function (selector) { return document.querySelector(selector); };
  var esc = function (value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  };
  var formatBytes = function (bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + " B";
    if (value < 1024 * 1024) return (value / 1024).toFixed(0) + " KB";
    if (value < 1024 * 1024 * 1024) return (value / (1024 * 1024)).toFixed(value >= 100 * 1024 * 1024 ? 0 : 1) + " MB";
    return (value / (1024 * 1024 * 1024)).toFixed(1) + " GB";
  };
  var formatDate = function (value) {
    if (!value) return "";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" });
  };

  var year = $("#year");
  if (year) year.textContent = String(new Date().getFullYear());

  function detectPlatform() {
    var ua = navigator.userAgent.toLowerCase();
    if (/android/.test(ua)) return "android";
    if (/iphone|ipad|ipod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
    if (/mac os|macintosh/.test(ua)) return "macos";
    if (/windows/.test(ua)) return "windows";
    return "";
  }

  var recommended = detectPlatform();

  function cardHtml(app) {
    var isRecommended = app.key === recommended;
    var available = Boolean(app.available);
    var installLabel = app.key === "ios" ? "Add to Home Screen" : "Install web app";
    var meta = [];
    if (available) {
      meta.push('<span class="ready">Installer available</span>');
      if (app.version) meta.push("<span>Version " + esc(app.version) + "</span>");
      if (app.sizeBytes) meta.push("<span>" + esc(formatBytes(app.sizeBytes)) + "</span>");
      if (app.updatedAt) meta.push("<span>Updated " + esc(formatDate(app.updatedAt)) + "</span>");
    } else {
      meta.push("<span>Web app</span>");
      meta.push("<span>No extra download</span>");
    }
    var download = available && app.downloadUrl
      ? '<a class="btn btn-download" href="' + esc(app.downloadUrl) + '" download>' +
        (app.key === "ios" ? "Download IPA" : "Download installer") + "</a>"
      : "";
    return '' +
      '<article class="platform-card' + (isRecommended ? " recommended" : "") + '" data-platform="' + esc(app.key) + '">' +
        (isRecommended ? '<span class="platform-recommended-tag">This device</span>' : "") +
        '<div class="platform-head">' +
          '<span class="platform-icon">' + (ICONS[app.key] || "") + "</span>" +
          "<div><h3>" + esc(app.label) + "</h3><span>" + esc(app.hint || "") + "</span></div>" +
        "</div>" +
        '<p class="platform-copy">' + esc(COPY[app.key] || "") + "</p>" +
        '<div class="platform-meta">' + meta.join("") + "</div>" +
        (app.notes ? '<p class="platform-copy">' + esc(app.notes) + "</p>" : "") +
        '<div class="platform-actions">' +
          download +
          '<button type="button" class="btn btn-muted" data-install="' + esc(app.key) + '">' + esc(installLabel) + "</button>" +
          '<a class="btn btn-quiet" href="dashboard.html">Open dashboard</a>' +
        "</div>" +
        '<details class="platform-help"><summary>How to install</summary><p>' + (HELP[app.key] || "") + "</p></details>" +
      "</article>";
  }

  function markInstalled() {
    document.documentElement.classList.add("pwa-installed");
    var hero = $("#installHero");
    if (hero) {
      hero.textContent = "App installed";
      hero.disabled = true;
    }
    document.querySelectorAll("[data-install]").forEach(function (button) {
      button.disabled = true;
      button.textContent = "Installed";
    });
  }

  function render(apps) {
    var grid = $("#platformGrid");
    if (!grid) return;
    var byKey = {};
    (apps || []).forEach(function (app) { byKey[app.key] = app; });
    var merged = DEFAULT_APPS.map(function (fallback) {
      return Object.assign({}, fallback, byKey[fallback.key] || {});
    });
    grid.innerHTML = merged.map(cardHtml).join("");
    if (window.IonPWA && window.IonPWA.isStandalone && window.IonPWA.isStandalone()) markInstalled();
  }

  function showHelp(key) {
    var card = document.querySelector('[data-platform="' + key + '"]');
    if (!card) return;
    var help = card.querySelector(".platform-help");
    if (help) {
      help.open = true;
      help.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  async function install(key) {
    if (window.IonPWA && window.IonPWA.canInstall && window.IonPWA.canInstall()) {
      var accepted = await window.IonPWA.promptInstall();
      if (accepted) { markInstalled(); return; }
    }
    showHelp(key || recommended || "android");
  }

  document.addEventListener("click", function (event) {
    var button = event.target.closest("[data-install]");
    if (button) {
      event.preventDefault();
      install(button.getAttribute("data-install"));
    }
  });

  var heroButton = $("#installHero");
  if (heroButton) {
    heroButton.addEventListener("click", function () {
      if (window.IonPWA && window.IonPWA.isStandalone && window.IonPWA.isStandalone()) return;
      install(recommended || "android");
    });
  }

  var retry = $("#platformRetry");
  if (retry) retry.addEventListener("click", function () { load(true); });

  async function load(retryLoad) {
    var error = $("#platformError");
    var loading = $("#platformLoading");
    if (error) error.hidden = true;
    if (loading) loading.hidden = false;
    try {
      var response = await fetch("/IBA/api/apps", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Could not load apps.");
      var data = await response.json();
      render(data.apps || []);
    } catch (err) {
      // The web app does not depend on this list; still show install options.
      render([]);
      if (error) {
        error.hidden = false;
        error.firstChild.textContent = "Installer details could not be loaded. The web app is still available. ";
      }
    } finally {
      var loadingNode = $("#platformLoading");
      if (loadingNode) loadingNode.hidden = true;
    }
  }

  document.addEventListener("ion-pwa-available", function () {
    var hero = $("#installHero");
    if (hero) hero.disabled = false;
  });
  document.addEventListener("ion-pwa-installed", markInstalled);

  render([]);
  load();
})();
