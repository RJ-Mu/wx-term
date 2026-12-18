/* Bump V together with the ?v= in index.html on every release. */
var V = "10", CACHE = "wx-v" + V;
var ASSETS = ["./", "./index.html", "./styles.css?v=" + V, "./app.js?v=" + V,
  "./manifest.webmanifest", "./manifest-lavender.webmanifest", "./manifest-multi.webmanifest"];
["", "-lav", "-multi"].forEach(function (t) {
  ASSETS.push("./icon-192" + t + ".png", "./icon-512" + t + ".png", "./icon-512-maskable" + t + ".png", "./apple-touch-icon" + t + ".png");
});

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(ASSETS.map(function (u) { return new Request(u, { cache: "reload" }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    /* caches are shared by every app on rj-mu.github.io: only ever touch our own */
    return Promise.all(keys.map(function (k) { if (/^wx-v/.test(k) && k !== CACHE) return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* Network first for our own files, cache when offline. Weather calls pass through untouched. */
self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then(function (res) {
      if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
      return res;
    }).catch(function () {
      return caches.open(CACHE).then(function (c) { return c.match(e.request); }).then(function (hit) {
        if (hit) return hit;
        return e.request.mode === "navigate" ? caches.open(CACHE).then(function (c) { return c.match("./index.html"); }) : Response.error();
      });
    })
  );
});
