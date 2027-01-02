/* Group Calendar service worker: offline shell cache + Web Push handling. */

// Bump BUILD together with the ?v= numbers in index.html.
const BUILD = "34";
const CACHE = `gc-shell-v${BUILD}`;
const SHELL = [
  "./",
  "./index.html",
  `./styles.css?v=${BUILD}`,
  `./app.js?v=${BUILD}`,
  "./config.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./fonts/cormorant-garamond-latin-600-normal.woff2",
  "./fonts/lora-latin-wght-normal.woff2",
  "./fonts/lora-latin-wght-italic.woff2",
  "./lib/ui.js",
  "./lib/pages.js",
  "./lib/supabase.js",
  "./lib/tz.js",
  "./lib/recurrence.js",
  "./lib/expand.js",
  "./lib/access.js",
  "./lib/devices.js",
  "./vendor/supabase-js.js",
  "./vendor/rrule.js",
  "./lib/events.js",
  "./lib/ics.js",
  "./lib/feed.js",
  "./lib/auth.js",
  "./lib/bible.js",
  "./lib/push.js",
  "./lib/calendar.js",
  "./lib/chat.js",
  "./lib/photos.js",
  "./lib/places.js",
  "./lib/scripture.js",
  "./lib/plans.js",
  "./lib/signup.js",
  "./lib/themes.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      // Pages opened before this update compare this with their own build.
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((list) => list.forEach((c) => c.postMessage({ type: "version", build: BUILD })))
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Only handle our own origin. Supabase/CDN calls always go to the network.
  if (url.origin !== self.location.origin) return;

  // Navigations: network first, fall back to cached shell (offline).
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("./index.html", copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Static assets: stale-while-revalidate. Serve the cached copy immediately
  // (fast, offline-safe), but always refetch in the background and update the
  // cache, so the next load is current even if the SW version wasn't bumped.
  event.respondWith(
    caches.match(req).then((hit) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || fresh;
    })
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = {}; }
  const title = data.title || "Connection Group";
  const options = {
    body: data.body || "",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: data.tag || undefined,
    data: { url: data.url || "./" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
