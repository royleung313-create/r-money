/**
 * R! Money — PWA Offline Service Worker (v9)
 * Strategy: Network-First with Cache Fallback
 * - Online: Always fetches latest HTML/CSS/JS/JSON and silently refreshes local cache
 * - Offline (airplane mode / underground / no SIM): Serves full app shell & last market/rules data so screen is NEVER blank
 */

const CACHE_NAME = "rmoney-offline-v9";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json",
  "./icon.png?v=3",
  "./icon.png",
  "./data/static-rules.json",
  "./data/market.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          CORE_ASSETS.map((url) =>
            cache.add(url).catch(() => {
              /* ignore optional asset fetch failure */
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Only intercept same-origin app files & data JSON (let external FX/Weather APIs fail gracefully to app.js offline fallback)
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return networkRes;
      })
      .catch(async () => {
        // Offline fallback: match exact URL first, then ignore query strings (e.g. ?t=123), then fallback to index.html for navigation
        const exact = await caches.match(req);
        if (exact) return exact;

        const withoutQuery = await caches.match(url.pathname);
        if (withoutQuery) return withoutQuery;

        if (req.mode === "navigate") {
          const indexFallback = await caches.match("./index.html");
          if (indexFallback) return indexFallback;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});
