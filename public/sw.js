/* X-Ray offline shell. Static files only: no camera data, captures, feeds, or sign-ins pass through here.

   Each release keeps its code in a folder of its own (/assets/r/<build>/), so a
   page can only ever be handed the modules it was built with. Pages are fetched
   fresh when the network answers and come from the saved copy when it does not. */
const CACHE = "xray-v4.1.0";
/* Stamped by scripts/build.mjs. "dev" means the files are served straight from public/. */
const BUILD = "dev";
const CODE_ROOT = BUILD === "dev" ? "/assets/" : `/assets/r/${BUILD}/`;
const CODE = [
  "styles.css",
  "app/ambient.js",
  "app/audio-spatial.js",
  "app/camera.js",
  "app/capture.js",
  "app/coach.js",
  "app/demo-posts.js",
  "app/features/captures.js",
  "app/features/feed-ui.js",
  "app/features/glass-ui.js",
  "app/features/places-ui.js",
  "app/features/room-ui.js",
  "app/features/x-ui.js",
  "app/gallery-idb.js",
  "app/gestures.js",
  "app/hub.js",
  "app/i18n.js",
  "app/insights.js",
  "app/landing-preview.js",
  "app/main-v400.js",
  "app/notes.js",
  "app/owned-feed.js",
  "app/pins.js",
  "app/places.js",
  "app/qr.js",
  "app/render/depth-stack.js",
  "app/render/legibility.js",
  "app/render/projection.js",
  "app/render/scenes.js",
  "app/sensors/filter.js",
  "app/sensors/fusion.js",
  "app/sensors/orientation.js",
  "app/sensors/pose.js",
  "app/share-protocol.js",
  "app/state.js",
  "app/ui.js",
  "app/wake.js",
  "app/webrtc-room.js",
  "app/x-live.js",
  "app/xr-hit.js",
];
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/og.jpg"];
const PRECACHE = SHELL.concat(CODE.map((file) => CODE_ROOT + file));

/** How long to wait on a weak signal before showing the saved copy. */
const NETWORK_WAIT_MS = 3500;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        // One missing file must not cost the whole offline shell. Ask the network, not the browser's own cache.
        Promise.all(PRECACHE.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {}))),
      )
      .then(() => self.skipWaiting()),
  );
});

/** Drop every other release: older caches, and older builds saved under this cache's name. */
async function prune() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
  if (BUILD === "dev") return;
  const cache = await caches.open(CACHE);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/assets/r/") && !path.startsWith(CODE_ROOT)) await cache.delete(req);
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    prune()
      .catch(() => {})
      .then(() => self.clients.claim()),
  );
});

/** Only a real, whole file from this site is worth keeping. A "not found" page is never saved as code. */
function keepable(res) {
  return !!res && res.status === 200 && res.type === "basic" && !res.redirected;
}

function keep(key, res) {
  if (!keepable(res)) return;
  const copy = res.clone();
  caches
    .open(CACHE)
    .then((cache) => cache.put(key, copy))
    .catch(() => {});
}

/** Network first, with the saved copy as the answer when the network is slow or gone. */
async function freshFirst(req, key) {
  const network = fetch(req).then((res) => {
    keep(key, res);
    return res;
  });
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), NETWORK_WAIT_MS);
  });
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    // Slow network: use the saved copy if there is one, else keep waiting.
    return (await caches.match(key)) || (await network);
  } catch (_) {
    return (await caches.match(key)) || Response.error();
  } finally {
    clearTimeout(timer);
    network.catch(() => {});
  }
}

/** A release folder never changes, so a saved file is always the right one. */
async function released(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  keep(req, res);
  return res;
}

/** Icons and the manifest: answer from the saved copy at once, and refresh it for next time. */
async function savedThenFresh(req, url) {
  const key = url.pathname;
  const hit = await caches.match(key);
  const network = fetch(req).then((res) => {
    keep(key, res);
    return res;
  });
  if (!hit) return network;
  network.catch(() => {});
  return hit;
}

/** A page asks which release this worker belongs to, to tell whether it is itself out of date. */
self.addEventListener("message", (event) => {
  if (event.data === "xray-build" && event.source) event.source.postMessage({ xrayBuild: BUILD });
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  // Sign-in and the live timeline always go straight to the network and are never saved.
  // So do the worker itself and the version file, or an old copy could hide a new release.
  if (path.startsWith("/api/") || path.startsWith("/__") || path === "/sw.js" || path === "/VERSION") return;
  if (req.mode === "navigate") {
    // Every link into the app is the same page with different query text. Save it once.
    if (path === "/") event.respondWith(freshFirst(req, "/"));
    return;
  }
  if (path.startsWith("/assets/r/")) event.respondWith(released(req));
  else if (path.startsWith("/assets/app/") || path === "/assets/styles.css") event.respondWith(freshFirst(req, req));
  else event.respondWith(savedThenFresh(req, url));
});
