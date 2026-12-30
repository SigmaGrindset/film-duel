// Makes the app installable and shows an offline page when a page can't load. It stores only the offline page, the
// app's hashed static files and the icons, once, when it installs. Nothing else is touched, above all not /api/:
// answers and logins must always come from the server.

// Change the name when the offline page or the icons change, so the phone stores them again.
const CACHE = "film-duel-offline-2";
const ICONS = ["/icons/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const page = await fetch("/offline", { cache: "reload" });
      if (!page.ok) throw new Error("The offline page did not load");
      // The files the page needs, named in its HTML.
      const files = new Set((await page.clone().text()).match(/\/_next\/static\/[^"'\s\\)]+/g));
      const cache = await caches.open(CACHE);
      await cache.addAll([...files, ...ICONS]);
      await cache.put("/offline", page); // last, so it is never there without its files
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE && name.startsWith("film-duel-")) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin || request.method !== "GET") return;

  if (request.mode === "navigate" && !pathname.startsWith("/api/")) {
    // A server answer, also an error, is passed on. Only a failed connection shows the offline page.
    event.respondWith(
      fetch(request).catch(() =>
        pathname === "/offline" ? caches.match("/offline") : Response.redirect("/offline", 302),
      ),
    );
  } else if (pathname.startsWith("/_next/static/") || pathname.startsWith("/icons/")) {
    event.respondWith(caches.match(request).then((stored) => stored || fetch(request)));
  }
});
