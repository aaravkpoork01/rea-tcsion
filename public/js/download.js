// Public download hub: renders the four platform cards and handles installs.
(function () {
  "use strict";

  var WINDOWS_INSTALLER_URL = "/IBA/api/apps/windows/download";

  var DEFAULT_APPS = [
    {
      key: "windows",
      label: "Windows",
      shortLabel: "Windows",
      hint: "Windows 10 or later",
      available: true,
      source: "shortcut",
      fileName: "Exam-Intelligence-Windows.zip",
      version: "1.0",
      notes: "Creates a Desktop and Start-menu shortcut that opens the app in its own window. Requires Google Chrome or Microsoft Edge.",
      downloadUrl: WINDOWS_INSTALLER_URL,
    },
    { key: "macos", label: "macOS", shortLabel: "Mac", hint: "macOS 11 or later", available: false },
    { key: "android", label: "Android", shortLabel: "Android", hint: "Android 8 or later", available: false },
    { key: "ios", label: "iOS", shortLabel: "iPhone / iPad", hint: "iOS 15 or later", available: false },
  ];

  var windowsApp = DEFAULT_APPS[0];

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
    windows: "Open this site in <b>Chrome or Edge</b>, choose <b>Install app</b> from the address bar (monitor icon), or open the browser menu and choose <b>Install Exam Intelligence</b>. If you use Firefox, download the <b>Windows app</b> below and run its installer.",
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

  // Browser and device detection. The install button behaves differently on
  // Firefox and Safari because they do not expose `beforeinstallprompt`.
  var ua = String(navigator.userAgent || "");
  var isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var isAndroid = /android/i.test(ua) && !isIOS;
  var isWindows = /windows/i.test(ua) && !isIOS;
  var isMac = !isIOS && /mac os|macintosh/i.test(ua);
  var isEdge = /edg(?:e|ios|a)?\//i.test(ua);
  var isFirefox = /firefox|fxios/i.test(ua);
  var isChrome = !isEdge && /chrome|crios/i.test(ua);
  var isSafari = !isChrome && !isEdge && !isFirefox && /safari/i.test(ua);

  function detectPlatform() {
    if (isAndroid) return "android";
    if (isIOS) return "ios";
    if (isMac) return "macos";
    if (isWindows) return "windows";
    return "";
  }

  var recommended = detectPlatform();

  function isStandalone() {
    try {
      if (window.IonPWA && window.IonPWA.isStandalone) return window.IonPWA.isStandalone();
      return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    } catch {
      return false;
    }
  }

  function canPrompt() {
    return Boolean(window.IonPWA && window.IonPWA.canInstall && window.IonPWA.canInstall());
  }

  function installLabel(key) {
    // Only the current device gets a direct install label. Other cards explain
    // how to install on that platform instead.
    if (recommended && key !== recommended) return "How to install";
    if (key === "ios") return isSafari ? "Add to Home Screen" : "How to install";
    if (key === "android") return isChrome || isEdge ? "Install web app" : "How to install";
    if (key === "windows") return isFirefox ? "How to install" : "Install web app";
    if (key === "macos") return isSafari ? "Add to Dock" : isFirefox ? "How to install" : "Install web app";
    return "How to install";
  }

  function platformReason(key) {
    if (key === "ios") return isIOS && isSafari ? "ios-safari" : isIOS ? "ios-other" : "ios-desktop";
    if (key === "android") return isAndroid ? (isChrome || isEdge ? "android-chrome" : "android-other") : "android-desktop";
    if (key === "macos") return isMac ? (isSafari ? "macos-safari" : isFirefox ? "macos-firefox" : "macos-chrome") : "macos-desktop";
    if (key === "windows") return isWindows ? (isFirefox ? "windows-firefox" : "windows-chrome") : "windows-desktop";
    return "desktop-other";
  }

  function windowsDownloadKind() {
    return windowsApp && windowsApp.source ? windowsApp.source : "shortcut";
  }

  function windowsDownloadLabel() {
    var kind = windowsDownloadKind();
    if (kind === "link") return "Download Windows app";
    if (kind === "file") return "Download Windows installer";
    return "Download Windows app (.zip)";
  }

  function windowsDownloadHtml() {
    var kind = windowsDownloadKind();
    if (kind === "link") return "download the <b>Windows app</b> from the link below.";
    if (kind === "file") return "download the <b>Windows installer</b> below.";
    return "download the <b>Windows app ZIP</b> below. It creates a Desktop and Start-menu shortcut.";
  }

  function windowsDownloadText() {
    var kind = windowsDownloadKind();
    if (kind === "link") return "download the Windows app from the link below.";
    if (kind === "file") return "download the Windows installer below.";
    return "download the Windows app ZIP below. It creates a Desktop and Start-menu shortcut.";
  }

  function actionSet(reason) {
    var actions = [];
    if (reason.indexOf("windows") === 0) {
      actions.push({ href: WINDOWS_INSTALLER_URL, label: windowsDownloadLabel(), download: true, primary: true });
    }
    if (reason === "windows-firefox" || reason === "windows-desktop" || reason === "macos-firefox" || reason === "android-other" || reason === "desktop-other") {
      actions.push({ href: "https://www.google.com/chrome/", label: "Download Chrome", external: true });
      actions.push({ href: "https://www.microsoft.com/edge", label: "Download Edge", external: true });
    }
    actions.push({ copy: true, label: "Copy page link" });
    return actions;
  }

  function reasonCopy(reason) {
    var windowsDownload = "If the install prompt does not appear, " + windowsDownloadHtml();
    switch (reason) {
      case "windows-firefox":
        return {
          title: "Install on Windows",
          banner: "Firefox cannot install web apps on Windows. Open this page in Chrome or Edge, or " + windowsDownloadText(),
          body: "<p><b>Firefox cannot install web apps on Windows.</b></p><p>Open this page in <b>Google Chrome</b> or <b>Microsoft Edge</b>, or " + windowsDownloadHtml() + "</p>",
        };
      case "windows-chrome":
        return {
          title: "Install on Windows",
          banner: "Use the install icon in the address bar, or " + windowsDownloadText(),
          body: "<p>Use the <b>Install</b> icon in the address bar (a monitor with a down arrow), or open the browser menu and choose <b>Install Exam Intelligence</b>.</p><p>" + windowsDownload + "</p>",
        };
      case "windows-desktop":
        return {
          title: "Install on Windows",
          banner: "Open this page on a Windows PC in Chrome or Edge, or " + windowsDownloadText(),
          body: "<p>Open this page on a <b>Windows 10 or later</b> PC in <b>Chrome</b> or <b>Edge</b>.</p><p>" + windowsDownload + "</p>",
        };
      case "macos-safari":
        return {
          title: "Add to Dock on Mac",
          banner: "In Safari, choose File → Add to Dock to install the app.",
          body: "<p>In <b>Safari</b>, open the <b>File</b> menu and choose <b>Add to Dock</b>. On macOS Sonoma or later this installs the app in its own window.</p><p>You can also open this page in Chrome or Edge and use the <b>Install</b> icon in the address bar.</p>",
        };
      case "macos-firefox":
        return {
          title: "Install on Mac",
          banner: "Firefox cannot install web apps on macOS. Open this page in Chrome, Edge or Safari.",
          body: "<p><b>Firefox cannot install web apps on macOS.</b></p><p>Open this page in <b>Google Chrome</b> or <b>Microsoft Edge</b> and use the <b>Install</b> icon in the address bar. In <b>Safari</b>, choose <b>File → Add to Dock</b>.</p>",
        };
      case "macos-chrome":
        return {
          title: "Install on Mac",
          banner: "Use the install icon in the address bar, or the browser menu.",
          body: "<p>Use the <b>Install</b> icon in the address bar, or open the browser menu and choose <b>Install Exam Intelligence</b>.</p><p>In Safari, the same app can be added with <b>File → Add to Dock</b>.</p>",
        };
      case "macos-desktop":
        return {
          title: "Install on Mac",
          banner: "Open this page on a Mac in Chrome, Edge or Safari.",
          body: "<p>Open this page on a <b>Mac</b> in <b>Chrome</b>, <b>Edge</b> or <b>Safari</b>.</p><p>Chrome and Edge use the <b>Install</b> icon in the address bar. Safari uses <b>File → Add to Dock</b>.</p>",
        };
      case "ios-safari":
        return {
          title: "Add to Home Screen",
          banner: "Tap Share, then Add to Home Screen.",
          body: "<p>Tap the <b>Share</b> button in Safari, scroll down and choose <b>Add to Home Screen</b>, then tap <b>Add</b>.</p>",
        };
      case "ios-other":
        return {
          title: "Add to Home Screen",
          banner: "Open this page in Safari to add the app to your Home Screen.",
          body: "<p>Open this page in <b>Safari</b> on your iPhone or iPad. Tap the <b>Share</b> button, choose <b>Add to Home Screen</b>, then tap <b>Add</b>.</p>",
        };
      case "ios-desktop":
        return {
          title: "Add to Home Screen",
          banner: "Open this page on an iPhone or iPad in Safari.",
          body: "<p>Open this page on an <b>iPhone or iPad</b> in <b>Safari</b>. Tap <b>Share</b>, then <b>Add to Home Screen</b>.</p>",
        };
      case "android-chrome":
        return {
          title: "Install on Android",
          banner: "Open the three-dot menu and choose Install app.",
          body: "<p>Open the <b>three-dot menu</b> in Chrome and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>",
        };
      case "android-other":
        return {
          title: "Install on Android",
          banner: "Open this page in Chrome on Android to install the app.",
          body: "<p>Open this page in <b>Chrome</b> on your Android device. Open the <b>three-dot menu</b> and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>",
        };
      case "android-desktop":
        return {
          title: "Install on Android",
          banner: "Open this page on an Android device in Chrome.",
          body: "<p>Open this page on an <b>Android</b> device in <b>Chrome</b>, then choose <b>Install app</b> from the three-dot menu.</p>",
        };
      default:
        return {
          title: "Install the app",
          banner: "Open this page in Chrome or Edge to install the web app.",
          body: "<p>Open this page in <b>Google Chrome</b> or <b>Microsoft Edge</b> and use the <b>Install</b> icon in the address bar.</p>",
        };
    }
  }

  function createAction(action, compact) {
    var node;
    if (action.copy) {
      node = document.createElement("button");
      node.type = "button";
      node.className = "btn btn-muted" + (compact ? " btn-sm" : "");
      node.setAttribute("data-copy-link", "");
      node.textContent = action.label;
      return node;
    }
    node = document.createElement("a");
    node.className = "btn " + (action.primary ? "btn-download" : "btn-muted") + (compact ? " btn-sm" : "");
    node.href = action.href;
    node.textContent = action.label;
    if (action.download) node.setAttribute("download", "");
    if (action.external) {
      node.target = "_blank";
      node.rel = "noopener";
    }
    return node;
  }

  function renderActions(container, reason, compact) {
    if (!container) return;
    container.textContent = "";
    actionSet(reason).forEach(function (action) {
      container.appendChild(createAction(action, compact));
    });
  }

  function cardHtml(app) {
    var isRecommended = app.key === recommended;
    var available = Boolean(app.available);
    var label = installLabel(app.key);
    var meta = [];
    if (available) {
      meta.push('<span class="ready">' + (app.source === "shortcut" ? "Windows app" : "Installer available") + "</span>");
      if (app.version) meta.push("<span>Version " + esc(app.version) + "</span>");
      if (app.sizeBytes) meta.push("<span>" + esc(formatBytes(app.sizeBytes)) + "</span>");
      if (app.updatedAt) meta.push("<span>Updated " + esc(formatDate(app.updatedAt)) + "</span>");
    } else {
      meta.push("<span>Web app</span>");
      meta.push("<span>No extra download</span>");
    }
    var downloadLabel = app.key === "ios" ? "Download IPA" : app.source === "shortcut" ? "Download Windows app" : "Download installer";
    var download = available && app.downloadUrl
      ? '<a class="btn btn-download" href="' + esc(app.downloadUrl) + '" download>' + downloadLabel + "</a>"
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
        (app.notes ? '<p class="platform-copy platform-note">' + esc(app.notes) + "</p>" : "") +
        '<div class="platform-actions">' +
          download +
          '<button type="button" class="btn btn-muted" data-install="' + esc(app.key) + '">' + esc(label) + "</button>" +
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
    hideBanner();
    closeDialog();
  }

  function render(apps) {
    var grid = $("#platformGrid");
    if (!grid) return;
    var byKey = {};
    (apps || []).forEach(function (app) { byKey[app.key] = app; });
    var merged = DEFAULT_APPS.map(function (fallback) {
      var live = byKey[fallback.key] || {};
      var app = Object.assign({}, fallback, live);
      // Keep the built-in Windows shortcut offer even if an older API reply
      // (or a cached one) does not know about it yet.
      if (fallback.key === "windows" && !live.downloadUrl) {
        app.available = true;
        app.source = "shortcut";
        app.fileName = fallback.fileName;
        app.version = fallback.version;
        app.notes = fallback.notes;
        app.downloadUrl = fallback.downloadUrl;
      }
      return app;
    });
    windowsApp = merged.filter(function (app) { return app.key === "windows"; })[0] || windowsApp;
    grid.innerHTML = merged.map(cardHtml).join("");
    updateInstallUi();
    if (isStandalone()) markInstalled();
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

  function bannerFor() {
    return platformReason(recommended || "desktop");
  }

  function showBanner() {
    var banner = $("#installBanner");
    if (!banner || isStandalone()) return;
    var reason = bannerFor();
    var copy = reasonCopy(reason);
    var title = $("#installBannerTitle");
    var text = $("#installBannerText");
    var actions = $("#installBannerActions");
    if (title) title.textContent = copy.title;
    if (text) text.innerHTML = copy.banner;
    renderActions(actions, reason, true);
    banner.hidden = false;
  }

  function hideBanner() {
    var banner = $("#installBanner");
    if (banner) banner.hidden = true;
  }

  var bannerTimer = null;
  function scheduleBanner() {
    if (isStandalone() || canPrompt()) return;
    if (isFirefox || isSafari || isIOS || (isAndroid && !(isChrome || isEdge))) {
      showBanner();
      return;
    }
    if (bannerTimer) return;
    bannerTimer = window.setTimeout(function () {
      bannerTimer = null;
      if (!canPrompt() && !isStandalone()) showBanner();
    }, 5000);
  }

  function updateInstallUi() {
    var prompt = canPrompt();
    var hero = $("#installHero");
    if (hero && !isStandalone()) {
      hero.textContent = prompt ? "Install web app" : installLabel(recommended || "desktop");
      hero.disabled = false;
    }
    document.querySelectorAll("[data-install]").forEach(function (button) {
      if (isStandalone()) return;
      var key = button.getAttribute("data-install");
      button.textContent = prompt && key === recommended ? "Install web app" : installLabel(key);
      button.disabled = false;
    });
    if (prompt) hideBanner();
    else scheduleBanner();
  }

  function openDialog(key) {
    var dialog = $("#installDialog");
    if (!dialog) {
      showHelp(key);
      return;
    }
    var reason = platformReason(key || recommended || "windows");
    var copy = reasonCopy(reason);
    var title = $("#installDialogTitle");
    var body = $("#installDialogBody");
    var actions = $("#installDialogActions");
    if (title) title.textContent = copy.title;
    if (body) body.innerHTML = copy.body;
    renderActions(actions, reason, false);
    if (typeof dialog.showModal === "function") {
      if (dialog.open) dialog.close();
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    var close = $("#installDialogClose");
    if (close && typeof close.focus === "function") close.focus();
  }

  function closeDialog() {
    var dialog = $("#installDialog");
    if (!dialog) return;
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  async function copyLink(button) {
    var link = window.location.href;
    var original = button ? button.textContent : "";
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(link);
      } else {
        var field = document.createElement("textarea");
        field.value = link;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.appendChild(field);
        field.select();
        document.execCommand("copy");
        field.remove();
      }
      if (button) {
        button.textContent = "Link copied";
        window.setTimeout(function () { button.textContent = original; }, 1800);
      }
    } catch {
      window.prompt("Copy this link:", link);
    }
  }

  async function install(key) {
    var target = key || recommended || "desktop";
    var current = !recommended || target === recommended;
    if (current && canPrompt()) {
      try {
        var accepted = await window.IonPWA.promptInstall();
        if (accepted) {
          markInstalled();
          return;
        }
        // The user dismissed the browser prompt; do not nag with instructions.
        return;
      } catch {
        // Fall through to the manual instructions.
      }
    }
    openDialog(target);
  }

  document.addEventListener("click", function (event) {
    var target = event.target instanceof Element ? event.target : event.target && event.target.parentElement;
    if (!target) return;

    var installButton = target.closest("[data-install]");
    if (installButton) {
      event.preventDefault();
      install(installButton.getAttribute("data-install"));
      return;
    }

    var copyButton = target.closest("[data-copy-link]");
    if (copyButton) {
      event.preventDefault();
      copyLink(copyButton);
    }
  });

  var heroButton = $("#installHero");
  if (heroButton) {
    heroButton.addEventListener("click", function () {
      if (isStandalone()) return;
      install(recommended || "desktop");
    });
  }

  var dialog = $("#installDialog");
  if (dialog) {
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) closeDialog();
    });
  }

  var closeButton = $("#installDialogClose");
  if (closeButton) closeButton.addEventListener("click", closeDialog);

  var retry = $("#platformRetry");
  if (retry) retry.addEventListener("click", function () { load(); });

  async function load() {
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
    hideBanner();
    updateInstallUi();
  });
  document.addEventListener("ion-pwa-installed", markInstalled);

  render([]);
  load();
})();
