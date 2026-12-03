// Signed-in candidates do not need the login form. The dashboard endpoint is
// used instead of a session check because inactive accounts must stay on the
// login page and receive the normal "not active" message.
(function () {
  "use strict";

  var hash = window.location.hash || "";
  var search = window.location.search || "";
  // An explicit registration visit must keep the form visible.
  if (hash.indexOf("register") !== -1) return;
  if (/[?&](?:register|new)=1(?:&|$)/.test(search)) return;
  if (!window.fetch) return;

  fetch("/IBA/api/dashboard", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json" },
  }).then(function (response) {
    if (response.ok) window.location.replace("dashboard.html");
  }).catch(function () {
    // Offline or signed out: leave the login form in place.
  });
})();
