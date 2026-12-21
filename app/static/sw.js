/* QSO Log Service Worker：缓存页面本身，断网时也能打开记录页（只在 HTTPS 或本机访问时生效）。
 * 只缓存静态文件；/api/ 请求一律走网络，不缓存任何日志数据。 */
'use strict';
var CACHE = 'qsolog-shell-v1.8.2-rc1-cw4';
// 按需下载的数据（CW 四位电码表等）：不在安装时预下载，第一次用到时下载并缓存，之后断网也能用
var LAZY = /^\/static\/cw_[a-z]+\.json$/;
var SHELL = ['/', '/static/app.css', '/static/app.js', '/static/calc.js', '/static/famous.js', '/static/dsp.js', '/static/cwgrid.js', '/static/cwfix.js', '/static/cwview.js', '/static/cwpy.js', '/static/cwlang.js', '/static/cwkey.js', '/static/dspworker.js', '/static/cwreview.js', '/static/cwhsmm.js', '/static/oldbrowser.js', '/static/edgefix.js', '/static/print-portrait.css', '/static/aprs.js', '/static/regions.json', '/static/countries.json',
  '/static/pinyin.json', '/static/world.json', '/static/manifest.webmanifest', '/static/icon.svg', '/static/icon-180.png', '/static/icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// 网络优先：联网时总是拿最新版本并更新缓存；网络失败（或 4 秒没响应）时用缓存
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.indexOf('/api/') === 0) return;
  var key = req.mode === 'navigate' ? '/' : url.pathname;
  e.respondWith(new Promise(function (resolve) {
    var done = false;
    var fallback = function () {
      if (done) return;
      caches.match(key).then(function (hit) { if (hit && !done) { done = true; resolve(hit); } });
    };
    var timer = setTimeout(fallback, 4000);
    fetch(req).then(function (res) {
      clearTimeout(timer);
      if (res.ok && (SHELL.indexOf(key) >= 0 || LAZY.test(key))) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(key, copy); }); }
      if (!done) { done = true; resolve(res); }
    }, function () {
      clearTimeout(timer);
      caches.match(key).then(function (hit) { if (!done) { done = true; resolve(hit || new Response('离线，且没有缓存', { status: 503 })); } });
    });
  }));
});
