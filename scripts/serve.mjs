#!/usr/bin/env node
/**
 * Local preview server. No dependencies.
 *
 *   node scripts/serve.mjs                 serve public/ on http://127.0.0.1:8788
 *   node scripts/serve.mjs --port 9000
 *   node scripts/serve.mjs --signal        also run the signaling worker in memory
 *   node scripts/serve.mjs --dist          serve the built site in dist/ (run scripts/build.mjs first)
 *   node scripts/serve.mjs --mock-x        switch on Sign in with X against a stand-in for X
 *
 * Pages are served with the same security headers as production (public/_headers),
 * so anything the Content-Security-Policy would block in production is blocked here too.
 * With --signal, Shared Reality rooms can be tried between two local browser windows
 * without touching the public signaling service.
 *
 * The /api/x/ endpoints run here from the same code that Cloudflare Pages runs
 * (functions/). Without X_CLIENT_ID and X_SESSION_SECRET in the environment they
 * answer "not set up", exactly as an unconfigured deployment does. With --mock-x
 * they are switched on against scripts/mock_x.mjs, so the whole sign-in and
 * timeline flow can be tried with no X account and no network.
 */
import http from "node:http";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOCK_AUTHORIZE = "/__mock-x/authorize";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

/** The headers listed under the catch-all rule in public/_headers. */
export async function siteHeaders(dir = path.join(root, "public")) {
  const out = {};
  let text = "";
  try {
    text = await readFile(path.join(dir, "_headers"), "utf8");
  } catch (_) {
    return out;
  }
  let inAll = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      inAll = line.trim() === "/*";
      continue;
    }
    if (!inAll) continue;
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function memoryKv() {
  const map = new Map();
  return {
    async get(key) {
      if (Array.isArray(key)) {
        const out = new Map();
        for (const k of key) out.set(k, map.has(k) ? map.get(k) : null);
        return out;
      }
      return map.has(key) ? map.get(key) : null;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { keys: [...map.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
    },
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Run one /api/x/ request through the Pages Functions code and write the answer.
 * `live` carries the environment and, in mock mode, the stand-in for X.
 */
async function serveLive(req, res, url, live) {
  const handler = live.routes[url.pathname];
  if (!handler) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" }).end('{"error":"not_found"}');
    return;
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
  }
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
  const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body });
  const out = await handler(request, live.env, live.mock ? { fetch: live.mock.fetch } : {});
  const reply = {};
  out.headers.forEach((value, key) => {
    if (key !== "set-cookie") reply[key] = value;
  });
  const cookies = out.headers.getSetCookie();
  if (cookies.length) reply["set-cookie"] = cookies;
  // The stand-in for X lives on this server, so send the visitor there instead of to x.com.
  if (live.mock && reply.location && reply.location.startsWith(live.authorizeUrl)) {
    reply.location = MOCK_AUTHORIZE + reply.location.slice(live.authorizeUrl.length);
  }
  res.writeHead(out.status, reply);
  res.end(req.method === "HEAD" ? undefined : Buffer.from(await out.arrayBuffer()));
}

export async function createServer({ signal = false, dist = false, mockX = false, env: liveEnv = null } = {}) {
  const pub = path.join(root, dist ? "dist" : "public");
  const headers = await siteHeaders(pub);
  let worker = null;
  let env = null;
  if (signal) {
    worker = (await import(pathToFileURL(path.join(root, "workers/signal/src/index.js")).href)).default;
    env = { ROOMS: memoryKv() };
  }

  const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);
  const { ROUTES } = await load("functions/_lib/handlers.js");
  const { AUTHORIZE_URL } = await load("functions/_lib/xauth.js");
  const live = {
    routes: ROUTES,
    authorizeUrl: AUTHORIZE_URL,
    mock: null,
    env: liveEnv || {
      X_CLIENT_ID: process.env.X_CLIENT_ID,
      X_CLIENT_SECRET: process.env.X_CLIENT_SECRET,
      X_SESSION_SECRET: process.env.X_SESSION_SECRET,
      X_REDIRECT_URI: process.env.X_REDIRECT_URI,
    },
  };
  if (mockX) {
    const { createMockX } = await load("scripts/mock_x.mjs");
    live.mock = typeof mockX === "object" ? mockX : createMockX();
    live.env = { X_CLIENT_ID: live.mock.clientId, X_SESSION_SECRET: randomBytes(32).toString("base64url") };
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://local");

      if (worker && url.pathname.startsWith("/__signal")) {
        const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
        const target = "https://signal.local" + (url.pathname.slice("/__signal".length) || "/") + url.search;
        const out = await worker.fetch(
          new Request(target, { method: req.method, headers: { "Content-Type": "application/json" }, body }),
          env,
        );
        res.writeHead(out.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(await out.text());
        return;
      }

      if (url.pathname.startsWith("/api/x/")) {
        await serveLive(req, res, url, live);
        return;
      }
      if (live.mock && url.pathname === MOCK_AUTHORIZE) {
        // What X does when the visitor taps Authorize (or Cancel, with ?deny=1).
        const back = live.mock.authorize(live.authorizeUrl + url.search, { deny: url.searchParams.get("deny") === "1" });
        res.writeHead(302, { Location: back, "Cache-Control": "no-store" }).end();
        return;
      }

      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const file = path.join(pub, path.normalize(rel));
      if (!file.startsWith(pub) || path.basename(file) === "_headers") {
        res.writeHead(404).end("Not found");
        return;
      }
      const info = await stat(file).catch(() => null);
      if (!info || !info.isFile()) {
        // Like production: a missing path gets the site's 404 page.
        const missing = await readFile(path.join(pub, "404.html")).catch(() => null);
        res
          .writeHead(404, { ...headers, "Content-Type": missing ? TYPES[".html"] : "text/plain", "Cache-Control": "no-store" })
          .end(missing || "Not found");
        return;
      }
      let data = await readFile(file);
      const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
      if (worker && file.endsWith("index.html")) {
        data = Buffer.from(
          data.toString("utf8").replace("<head>", '<head>\n  <meta name="xray-signal" content="/__signal" />'),
        );
      }
      res.writeHead(200, { ...headers, "Content-Type": type, "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain" }).end("Server error");
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const portAt = args.indexOf("--port");
  const port = portAt >= 0 ? Number(args[portAt + 1]) : 8788;
  const signal = args.includes("--signal");
  const dist = args.includes("--dist");
  const mockX = args.includes("--mock-x");
  const server = await createServer({ signal, dist, mockX });
  server.listen(port, "127.0.0.1", () => {
    const notes = [dist && "built site", signal && "local signaling on", mockX && "Sign in with X against a stand-in"].filter(Boolean);
    console.log(`X-Ray preview on http://127.0.0.1:${port}/${notes.length ? ` (${notes.join(", ")})` : ""}`);
  });
}
