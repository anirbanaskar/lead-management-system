/* Admissions CRM service worker.
 * Caching (app shell only, no offline data in Phase 1):
 * - /_next/static/* and icons: cache-first (they are content-hashed / immutable)
 * - page navigations: network-first, falling back to the cached /offline page
 * - /api/*: never cached
 * - registered as /sw.js?cache=off in development, where chunks aren't immutable: no caching.
 * Push: shows notifications sent by the server (lib/push) and opens the right screen on tap.
 */
const VERSION = "v2";
const STATIC_CACHE = `static-${VERSION}`;
const PAGES_CACHE = `pages-${VERSION}`;
const OFFLINE_URL = "/offline";
const CACHING = new URL(self.location.href).searchParams.get("cache") !== "off";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (CACHING
      ? caches
          .open(PAGES_CACHE)
          .then((cache) => cache.addAll([OFFLINE_URL, "/icons/192", "/icons/badge", "/manifest.webmanifest"]))
      : Promise.resolve()
    ).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => !CACHING || ![STATIC_CACHE, PAGES_CACHE].includes(k)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (!CACHING) return;
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL)));
  }
});

// ── Push notifications ────────────────────────────────────────────────────────

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Admissions CRM";
  const show = self.registration.showNotification(title, {
    body: data.body || "",
    tag: data.tag,
    renotify: Boolean(data.tag),
    icon: "/icons/192",
    badge: "/icons/badge",
    data: { url: data.url || "/" },
  });
  // Let open tabs refresh their bell / work queue right away.
  const tellTabs = self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((tabs) => tabs.forEach((tab) => tab.postMessage({ type: "push" })));
  event.waitUntil(Promise.all([show, tellTabs]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (tabs) => {
      const tab = tabs.find((t) => new URL(t.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        if ("navigate" in tab) return tab.navigate(target.href).catch(() => self.clients.openWindow(target.href));
        return undefined;
      }
      return self.clients.openWindow(target.href);
    }),
  );
});
