// Shows notifications while Tudumm is closed, and a page of its own when there is no internet.
// It keeps no copies of prices, calls or pages: an old price is worse than none.
const OFFLINE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tudumm: no internet</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0b0d;color:#eeeae0;font:16px/1.5 system-ui,sans-serif;text-align:center"><div style="padding:24px">
<svg width="56" height="56" viewBox="0 0 32 32" aria-hidden="true"><circle cx="9.6" cy="20.6" r="3.3" fill="#F5B841" opacity=".78"/><circle cx="20.2" cy="12.8" r="6.4" fill="#F5B841"/></svg>
<h1 style="font-size:22px;margin:16px 0 8px">No internet connection</h1><p style="margin:0 0 20px;color:#a9a69a">Tudumm shows only current prices, so it needs a connection.</p>
<a href="" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#f5b841;color:#1a1305;font-weight:600;text-decoration:none">Try again</a></div></body></html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(Promise.all([self.clients.claim(), self.registration.navigationPreload ? self.registration.navigationPreload.enable() : undefined]));
});

self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(
    (async () => {
      try {
        return (await e.preloadResponse) || (await fetch(e.request));
      } catch {
        return new Response(OFFLINE, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      }
    })(),
  );
});

self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    /* shown as a plain note below */
  }
  // a browser takes the permission away from sites that get a message and show nothing
  e.waitUntil(
    self.registration.showNotification(m.t || "Tudumm", {
      body: m.b || "Open Tudumm to see what changed.",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: m.g || undefined,
      data: { link: m.l },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let url = new URL("/app", self.location.origin);
  try {
    const to = new URL(e.notification.data.link, self.location.origin);
    if (to.origin === self.location.origin) url = to;
  } catch {
    /* the app's first page */
  }
  e.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = open.find((c) => new URL(c.url).pathname.startsWith("/app"));
      if (!tab) return self.clients.openWindow(url.href);
      await tab.focus();
      tab.postMessage({ go: url.pathname + url.search + url.hash });
    })(),
  );
});
