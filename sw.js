/* 仅用于满足“安装到屏幕”条件；不缓存任何内容，避免旧版本问题 */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () {});
