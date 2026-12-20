#!/usr/bin/env node
/**
 * Local preview server. No dependencies.
 *
 *   node scripts/serve.mjs                 serve public/ on http://127.0.0.1:8788
 *   node scripts/serve.mjs --port 9000
 *   node scripts/serve.mjs --signal        also run the signaling worker in memory
 *
 * Pages are served with the same security headers as production (public/_headers),
 * so anything the Content-Security-Policy would block in production is blocked here too.
 * With --signal, Shared Reality rooms can be tried between two local browser windows
 * without touching the public signaling service.
 */
import http from "node:http";
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pub = path.join(root, "public");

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
export async function siteHeaders() {
  const out = {};
  let text = "";
  try {
    text = await readFile(path.join(pub, "_headers"), "utf8");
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

export async function createServer({ signal = false } = {}) {
  const headers = await siteHeaders();
  let worker = null;
  let env = null;
  if (signal) {
    worker = (await import(pathToFileURL(path.join(root, "workers/signal/src/index.js")).href)).default;
    env = { ROOMS: memoryKv() };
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

      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const file = path.join(pub, path.normalize(rel));
      if (!file.startsWith(pub) || path.basename(file) === "_headers") {
        res.writeHead(404).end("Not found");
        return;
      }
      const info = await stat(file).catch(() => null);
      if (!info || !info.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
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
  const server = await createServer({ signal });
  server.listen(port, "127.0.0.1", () => {
    console.log(`X-Ray preview on http://127.0.0.1:${port}/${signal ? " (local signaling on)" : ""}`);
  });
}
