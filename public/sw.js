// Installable app shell (PWA). The site itself is the app: HTML, JS and CSS
// are network-first so a website update reaches installed apps on the next
// visit, while images and fonts fall back to the cache when offline.
const VERSION = "18.12.12";
const CACHE = `ion-app-${VERSION}`;
const PRECACHE = [
  "/offline.html",
  "/manifest.webmanifest",
  "/images/app-icon-192.png?v=18.12.09",
];

const isApi = (pathname) =>
  pathname.startsWith("/IBA/") ||
  pathname.startsWith("/IBACC/") ||
  pathname.startsWith("/api/");

const cachePut = async (request, response) => {
  if (!response || response.status !== 200 || response.type !== "basic") return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  } catch {
    // Cache quotas and opaque responses are non-fatal.
  }
};

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isApi(url.pathname)) return;
  // The admin console is not part of the installable app; leave it entirely
  // to the network so cached scripts can never interfere with it.
  if (url.pathname.startsWith("/admin/")) return;

  // Pages: always ask the network, fall back to the last copy or offline page.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: "no-store" });
        await cachePut(request, response);
        return response;
      } catch {
        return (await caches.match(request)) || (await caches.match("/offline.html"));
      }
    })());
    return;
  }

  // Images and fonts: cache-first is safe because releases bump their URLs.
  if (request.destination === "image" || request.destination === "font") {
    event.respondWith((async () => {
      const hit = await caches.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      await cachePut(request, response);
      return response;
    })());
    return;
  }

  // Scripts, styles and everything else: revalidate, then use the cache.
  event.respondWith((async () => {
    try {
      const response = await fetch(request, { cache: "no-cache" });
      await cachePut(request, response);
      return response;
    } catch {
      const hit = await caches.match(request);
      if (hit) return hit;
      throw new Error("offline");
    }
  })());
});
