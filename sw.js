// عامل الخدمة: يفتح واجهة التطبيق فوراً من الجهاز ويحدّثها في الخلفية. لا يخزن أي بيانات طلاب أو معلمين.
var CACHE = 'amjad-shell-v35';
var SHELL = ['./', 'index.html', 'styles.css', 'i18n.js', 'app.js', 'ios.js', 'config.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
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
