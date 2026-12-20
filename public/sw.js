/* X-Ray offline shell. Static files only: no camera data, captures, or feeds pass through here.
   Pages and app code are fetched fresh when the network answers, so a bad
   release cannot stick, and come from the cache when it does not. */
const CACHE = "xray-v4.1.0";
const PRECACHE = [
  "/",
  "/index.html",
  "/assets/styles.css?v=4.1.0",
  "/assets/app/main-v400.js?v=4.1.0",
  "/assets/app/ambient.js",
  "/assets/app/audio-spatial.js",
  "/assets/app/camera.js",
  "/assets/app/capture.js",
  "/assets/app/coach.js",
  "/assets/app/demo-posts.js",
  "/assets/app/features/captures.js",
  "/assets/app/features/feed-ui.js",
  "/assets/app/features/glass-ui.js",
  "/assets/app/features/places-ui.js",
  "/assets/app/features/room-ui.js",
  "/assets/app/features/x-ui.js",
  "/assets/app/gallery-idb.js",
  "/assets/app/gestures.js",
  "/assets/app/hub.js",
  "/assets/app/i18n.js",
  "/assets/app/insights.js",
  "/assets/app/landing-preview.js",
  "/assets/app/notes.js",
  "/assets/app/owned-feed.js",
  "/assets/app/pins.js",
  "/assets/app/places.js",
  "/assets/app/qr.js",
  "/assets/app/render/depth-stack.js",
  "/assets/app/render/legibility.js",
  "/assets/app/render/projection.js",
  "/assets/app/render/scenes.js",
  "/assets/app/sensors/filter.js",
  "/assets/app/sensors/fusion.js",
  "/assets/app/sensors/orientation.js",
  "/assets/app/sensors/pose.js",
  "/assets/app/share-protocol.js",
  "/assets/app/state.js",
  "/assets/app/ui.js",
  "/assets/app/wake.js",
  "/assets/app/webrtc-room.js",
  "/assets/app/x-live.js",
  "/assets/app/xr-hit.js",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png?v=4.1.0",
  "/og.jpg",
];

/** How long to wait on a weak signal before showing the saved copy. */
const NETWORK_WAIT_MS = 3500;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        // One missing file must not cost the whole offline shell.
        Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {}))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isAppShell(url) {
  if (url.pathname === "/" || url.pathname.endsWith(".html")) return true;
  if (url.pathname.startsWith("/assets/app/") && url.pathname.endsWith(".js")) return true;
  if (url.pathname === "/sw.js") return true;
  return false;
}

function keep(req, res) {
  if (!res || !res.ok) return;
  const copy = res.clone();
  caches
    .open(CACHE)
    .then((cache) => cache.put(req, copy))
    .catch(() => {});
}

/** The saved copy of a request. Pages fall back to the app shell; code never does. */
async function saved(req) {
  const hit = (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true }));
  if (hit) return hit;
  if (req.mode === "navigate") return caches.match("/index.html");
  return undefined;
}

async function freshFirst(req) {
  const network = fetch(req).then((res) => {
    keep(req, res);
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
    return (await saved(req)) || (await network);
  } catch (_) {
    return (await saved(req)) || Response.error();
  } finally {
    clearTimeout(timer);
    network.catch(() => {});
  }
}

async function savedFirst(req, url) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".jpg") ||
    url.pathname.endsWith(".webmanifest")
  ) {
    keep(req, res);
  }
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(isAppShell(url) ? freshFirst(req) : savedFirst(req, url));
});
