// Keeps the till usable with no internet. Pages: network first, then the copy saved here.
// Built files under /_next/static never change once published, so they come from the cache first.
// Each release registers this file under its own name, so it gets its own copies and the old ones go.
const CACHE = `pos-${new URL(self.location.href).searchParams.get("v") || "1"}`;
const PAGES = ["/order", "/tables", "/kitchen", "/orders", "/reports", "/setup"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const page of PAGES) {
        try {
          const res = await fetch(page, { cache: "no-store" });
          if (!res.ok) continue;
          await cache.put(page, res.clone());
          // Save the scripts and styles each page needs, so a page never visited online still opens offline.
          const html = await res.text();
          const assets = new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []);
          await Promise.all([...assets].map((a) => cache.add(a).catch(() => {})));
        } catch {
          // Offline during install: pages are saved as they are visited instead.
        }
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Only the till's own screens. Pages for guests always come from the network.
  if (req.mode === "navigate" && (url.pathname === "/" || PAGES.includes(url.pathname))) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(url.pathname, copy));
          }
          return res;
        } catch {
          const cache = await caches.open(CACHE);
          return (await cache.match(url.pathname)) || (await cache.match("/order")) || Response.error();
        }
      })(),
    );
  }
});
