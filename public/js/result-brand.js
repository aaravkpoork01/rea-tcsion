// Result pages: follow the admin-managed brand used by the public landing page.
// The static markup already shows the built-in Exam Intelligence brand; this
// script refreshes the name, logo and footer once the landing config arrives.
(function () {
  "use strict";

  var fallbackName = "Exam Intelligence";
  var fallbackSubtitle = "Assessment Platform";

  function setText(selector, value) {
    if (!value) return;
    document.querySelectorAll(selector).forEach(function (node) {
      node.textContent = String(value);
    });
  }

  function splitName(value) {
    var name = String(value || "").trim();
    var cut = name.lastIndexOf(" ");
    if (cut < 1) return { first: "", last: name };
    return { first: name.slice(0, cut), last: name.slice(cut + 1) };
  }

  function setName(value) {
    var name = String(value || "").trim();
    if (!name) return;
    var parts = splitName(name);
    document.querySelectorAll("[data-brand-name]").forEach(function (node) {
      var last = node.querySelector("[data-brand-name-last]");
      if (!last) {
        node.textContent = name;
        return;
      }
      var first = node.firstChild;
      if (!first || first.nodeType !== 3) {
        first = document.createTextNode("");
        node.insertBefore(first, last);
      }
      first.nodeValue = parts.first ? parts.first + " " : "";
      last.textContent = parts.last;
    });
  }

  function apply(landing) {
    if (!landing || typeof landing !== "object") return;
    var name = landing.brandName || fallbackName;
    var subtitle = landing.brandSubtitle || fallbackSubtitle;

    setText("[data-brand-subtitle]", subtitle);
    setText("[data-brand-footer]", name + " " + subtitle);
    setName(name);

    // Keep the built-in mark in place until an administrator uploads one.
    var logo = landing.logo || "images/brand/ei-mark-white.svg";
    // Uploaded and built-in marks are full-colour images. Only the old
    // monochrome default needs the stylesheet silhouette treatment.
    var custom = !/collegelogo\.png$/i.test(logo);
    document.querySelectorAll("[data-brand-logo]").forEach(function (img) {
      img.setAttribute("src", logo);
      img.setAttribute("alt", name + " logo");
      img.classList.toggle("is-custom", custom);
    });
  }

  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());

  fetch("/IBA/api/landing")
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) { if (data && data.landing) apply(data.landing); })
    .catch(function () { /* keep the built-in brand */ });
})();
