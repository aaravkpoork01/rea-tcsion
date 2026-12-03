// Shared PWA helper: registers the service worker and exposes the install
// prompt to any page that has an install button.
(function () {
  "use strict";

  var deferredPrompt = null;

  function isStandalone() {
    try {
      return window.matchMedia("(display-mode: standalone)").matches ||
        window.navigator.standalone === true;
    } catch {
      return false;
    }
  }

  function announce() {
    document.dispatchEvent(new CustomEvent("ion-pwa-available"));
  }

  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
    announce();
  });

  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    document.documentElement.classList.add("pwa-installed");
    document.dispatchEvent(new CustomEvent("ion-pwa-installed"));
  });

  window.IonPWA = {
    canInstall: function () { return Boolean(deferredPrompt); },
    isStandalone: isStandalone,
    promptInstall: async function () {
      if (!deferredPrompt) return false;
      var prompt = deferredPrompt;
      deferredPrompt = null;
      try {
        prompt.prompt();
        var choice = await prompt.userChoice;
        return Boolean(choice && choice.outcome === "accepted");
      } catch {
        return false;
      }
    },
  };

  if (!("serviceWorker" in navigator)) return;

  window.addEventListener("load", function () {
    navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    }).then(function (registration) {
      var refresh = function () {
        registration.update().catch(function () {});
      };
      // Check periodically and whenever the app comes back to the foreground.
      setInterval(refresh, 60 * 60 * 1000);
      window.addEventListener("online", refresh);
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden) refresh();
      });
      registration.addEventListener("updatefound", function () {
        var worker = registration.installing;
        if (!worker) return;
        worker.addEventListener("statechange", function () {
          if (worker.state === "installed" && navigator.serviceWorker.controller) {
            worker.postMessage("SKIP_WAITING");
          }
        });
      });
    }).catch(function () {
      // The site stays fully usable without a service worker.
    });
  });
})();
