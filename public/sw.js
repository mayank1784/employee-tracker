// Jainco Work Tracker service worker: app shell offline + push notifications. Never caches /api.
const CACHE = 'jwt-v4';
const SHELL = ['/', '/app.js', '/style.css', '/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== 'jwt-meta').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // network first, so updates show up at once; cache is only the fallback when offline
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then((m) => m || caches.match('/'))));
});

// ---- push: the push carries no text; we fetch the user's new notifications with their login cookie ----
const META = 'jwt-meta';
async function lastShown() { const r = await (await caches.open(META)).match('/__last'); return r ? Number(await r.text()) || 0 : 0; }
async function setLastShown(id) { await (await caches.open(META)).put('/__last', new Response(String(id))); }
const show = (n, silent) => {
  const sos = n.type === 'emergency';
  return self.registration.showNotification(n.title, {
    body: n.body || '', tag: 'n-' + n.id, renotify: !silent || sos, icon: '/icon-192.png', badge: '/icon-192.png', data: { id: n.id },
    requireInteraction: sos, vibrate: sos ? [400, 200, 400, 200, 800] : undefined, silent: false,
  });
};

self.addEventListener('push', (e) => e.waitUntil((async () => {
  let d = null;
  try { const r = await fetch('/api/notifications/feed?after=' + (await lastShown()), { credentials: 'include', cache: 'no-store' }); if (r.ok) d = await r.json(); } catch {}
  if (d && d.items.length) {
    for (const n of d.items.slice(0, 4).reverse()) await show(n);
    await setLastShown(Math.max(...d.items.map((n) => n.id)));
  } else if (d && d.latest) {
    await show(d.latest, true); // nothing new: quietly re-show the latest (a push must always show something)
  } else {
    await self.registration.showNotification('Jainco Work Tracker', { body: 'Naya update hai. App kholke dekho.', tag: 'generic', icon: '/icon-192.png' });
  }
  if (d && self.navigator.setAppBadge) { try { d.unread ? await self.navigator.setAppBadge(d.unread) : await self.navigator.clearAppBadge(); } catch {} }
})()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.id;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((c) => new URL(c.url).origin === location.origin);
    if (w) { await w.focus(); if (id) w.postMessage({ type: 'open-notif', id }); }
    else await self.clients.openWindow(id ? '/?n=' + id : '/');
  })());
});
