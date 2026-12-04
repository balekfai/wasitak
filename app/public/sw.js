// عامل خدمة: (1) يخزّن الهيكل الثابت فقط، لا يخزّن أبداً /api ولا بيانات المستخدم. (2) يستقبل إشعارات Push ويعرضها حتى لو التطبيق مسكّر.
const CACHE = 'wasitak-v3';
const SHELL = ['/', '/app.js', '/app.css', '/icon.svg', '/manifest.webmanifest', '/sounds/wasitak.wav'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.status === 200 && SHELL.includes(u.pathname)) caches.open(CACHE).then(c => c.put(e.request, r.clone())); return r; })
    .catch(() => caches.match(e.request).then(m => m || caches.match('/'))));
});

// ---------- Push ----------
// الحمولة من الخادم (src/server/push.ts): { title, body, icon, badge, tag, renotify, requireInteraction, vibrate, lang, dir, data: { url, nid, type } }
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const data = d.data || {};
  const opts = {
    body: d.body || '', icon: d.icon || '/icon-192.png', badge: d.badge || '/badge-96.png', tag: d.tag || undefined, renotify: !!d.tag && d.renotify !== false,
    requireInteraction: !!d.requireInteraction, vibrate: d.vibrate || [200, 100, 200, 100, 400], lang: d.lang || 'ar', dir: d.dir || 'rtl', data,
  };
  e.waitUntil((async () => {
    // إن كان التطبيق مفتوحاً (ظاهراً أو في الخلفية) نطلب من نافذة واحدة فقط تشغيل نغمة وسيطك الخاصة.
    // والإشعار يُعرض دائماً (آيفون وكروم يشترطان عرض إشعار لكل Push)، وصوته الافتراضي يحدده نظام الجوال.
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find(c => c.visibilityState === 'visible') || wins[0];
    if (w) w.postMessage({ type: 'play-sound', nid: data.nid });
    await self.registration.showNotification(d.title || 'وسيطك', opts);
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find(c => c.visibilityState === 'visible') || wins[0];
    if (w) { await w.focus(); w.postMessage({ type: 'navigate', url }); return; }   // التطبيق مفتوح: ننتقل داخله بدون إعادة تحميل
    await self.clients.openWindow(url);
  })());
});
