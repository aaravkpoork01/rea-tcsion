// Shared light/dark appearance for the public website and the admin console.
// Quiz, login and protected result screens do not load this file.
(function () {
  "use strict";

  var STORAGE_KEY = "ei-theme";
  var DEFAULT_KEY = "ei-theme-default-v2";
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var defaultMode = "light";
  var currentMode = "light";
  var loadedDefault = false;

  function normalise(value) {
    var mode = String(value || "").trim().toLowerCase();
    return mode === "light" || mode === "dark" || mode === "system" ? mode : "light";
  }

  function effective(mode) {
    if (mode === "light" || mode === "dark") return mode;
    return media && media.matches ? "dark" : "light";
  }

  function storedMode() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      return value === "light" || value === "dark" ? value : "";
    } catch {
      return "";
    }
  }

  function cachedDefault() {
    try {
      return normalise(window.localStorage.getItem(DEFAULT_KEY));
    } catch {
      return "light";
    }
  }

  function paint(mode) {
    currentMode = normalise(mode);
    var actual = effective(currentMode);
    root.setAttribute("data-theme", actual);
    root.setAttribute("data-theme-mode", currentMode);
    root.style.colorScheme = actual;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", actual === "dark" ? "#0b1220" : "#0b1f3a");
    document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
      var next = actual === "dark" ? "light" : "dark";
      button.setAttribute("aria-label", "Switch to " + next + " theme");
      button.setAttribute("title", "Switch to " + next + " theme");
      button.setAttribute("data-theme-state", actual);
    });
  }

  function setMode(mode, persist) {
    var next = normalise(mode);
    paint(next);
    if (persist) {
      try {
        if (next === "system") window.localStorage.removeItem(STORAGE_KEY);
        else window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Private browsing can disable storage; the in-page theme still works.
      }
    }
    return next;
  }

  function applyDefault(mode) {
    defaultMode = normalise(mode);
    loadedDefault = true;
    try {
      window.localStorage.setItem(DEFAULT_KEY, defaultMode);
    } catch {
      // Storage can be disabled; the in-page theme still works.
    }
    // A visitor's explicit choice always wins over the site default.
    if (!storedMode()) paint(defaultMode);
  }

  function toggle() {
    var actual = effective(currentMode);
    setMode(actual === "dark" ? "light" : "dark", true);
  }

  function icon(name) {
    if (name === "sun") {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6"/></svg>';
    }
    if (name === "moon") {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15.2A8.4 8.4 0 0 1 8.8 4a8.5 8.5 0 1 0 11.2 11.2Z"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2.2"/><path d="M8 21h8M12 17v4"/></svg>';
  }

  function makeButton(extraClass) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "theme-toggle" + (extraClass ? " " + extraClass : "");
    button.setAttribute("data-theme-toggle", "");
    button.innerHTML =
      '<span class="theme-toggle-icon theme-toggle-sun">' + icon("sun") + "</span>" +
      '<span class="theme-toggle-icon theme-toggle-moon">' + icon("moon") + "</span>" +
      '<span class="theme-toggle-icon theme-toggle-auto">' + icon("auto") + "</span>";
    button.addEventListener("click", toggle);
    return button;
  }

  function installToggle(slot, target) {
    if (!slot || slot.querySelector("[data-theme-toggle]")) return;
    var button = makeButton();
    if (target) slot.insertBefore(button, target);
    else slot.appendChild(button);
  }

  function installToggles() {
    document.querySelectorAll(".site-nav").forEach(function (nav) {
      installToggle(nav, nav.querySelector(".login-btn"));
    });
    document.querySelectorAll(".topbar-right").forEach(function (row) {
      installToggle(row, row.firstElementChild);
    });
    document.querySelectorAll("[data-theme-slot]").forEach(function (slot) {
      installToggle(slot);
    });
    document.querySelectorAll("[data-theme-toggle]:not([data-theme-bound])").forEach(function (button) {
      button.setAttribute("data-theme-bound", "");
      button.addEventListener("click", toggle);
    });
    paint(currentMode);
  }

  // Apply a saved choice before the stylesheets paint. If there is none, reuse
  // the last known site default, then refresh it from the server after load.
  defaultMode = cachedDefault();
  paint(storedMode() || defaultMode);

  if (media) {
    var onSystemChange = function () {
      if (!storedMode() && currentMode === "system") paint("system");
    };
    if (media.addEventListener) media.addEventListener("change", onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }

  document.addEventListener("DOMContentLoaded", installToggles);

  // Admin-managed default. The fetch is skipped when the visitor already chose
  // a theme; failures simply keep the light default.
  window.addEventListener("load", function () {
    if (loadedDefault || storedMode()) return;
    fetch("/IBA/api/landing", { credentials: "same-origin" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.landing && data.landing.theme && !storedMode()) applyDefault(data.landing.theme);
      })
      .catch(function () { /* keep the system default */ });
  });

  window.EITheme = {
    get mode() { return currentMode; },
    get effective() { return effective(currentMode); },
    setMode: setMode,
    applyDefault: applyDefault,
  };
})();
