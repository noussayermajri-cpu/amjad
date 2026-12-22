// عامل الخدمة: يفتح واجهة التطبيق فوراً من الجهاز ويحدّثها في الخلفية. لا يخزن أي بيانات طلاب أو معلمين.
var CACHE = 'amjad-shell-v111', BADGE = 'amjad-badge';
var SHELL = ['./', 'index.html', 'styles.css', 'i18n.js', 'app.js', 'ios.js', 'config.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== BADGE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // طلبات الخادم لا تمر من هنا
  var key = req.mode === 'navigate' ? './' : req;
  // من الجهاز فوراً (سريع)، مع تحديث النسخة المحفوظة في الخلفية
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(key, { ignoreSearch: req.mode === 'navigate' }).then(function (hit) {
      var net = fetch(req, { cache: 'no-cache' }).then(function (r) {
        if (r && r.ok && r.type === 'basic') c.put(key, r.clone()); // نحفظ الردود السليمة فقط
        return r;
      });
      if (hit) { try { e.waitUntil(net.catch(function () {})); } catch (x) { net.catch(function () {}); } return hit; }
      return net.catch(function () { return req.mode === 'navigate' ? c.match('index.html') : Response.error(); });
    });
  }));
});

// الرقم على أيقونة التطبيق: يسأل الخادم عن عدد ما يحتاج متابعة ويضعه على الأيقونة (حتى والتطبيق مغلق حيث يدعم الجهاز ذلك)
function badgeUpdate() {
  return caches.open(BADGE).then(function (c) { return c.match('cfg'); }).then(function (r) { return r ? r.json() : null; }).then(function (cfg) {
    if (!cfg || !cfg.token || !cfg.api) return;
    return fetch(cfg.api, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'home', token: cfg.token }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ok) return;
        var b = (j.home && j.home.badges) || {}, t = 0;
        Object.keys(b).forEach(function (k) { var n = Number(b[k].n) || 0; if (cfg.seen && cfg.seen[k] && b[k].k && cfg.seen[k] === b[k].k) n = 0; t += n; });
        if (self.navigator && self.navigator.setAppBadge) return t ? self.navigator.setAppBadge(t) : self.navigator.clearAppBadge();
      });
  }).catch(function () {});
}
self.addEventListener('periodicsync', function (e) { if (e.tag === 'badge') e.waitUntil(badgeUpdate()); });
self.addEventListener('message', function (e) { if (e.data === 'badge') e.waitUntil(badgeUpdate()); });
