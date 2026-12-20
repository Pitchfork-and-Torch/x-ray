#!/usr/bin/env node
/**
 * Checks the built site: every release's code lives at an address of its own,
 * nothing a cache could mix up is left at a shared address, the caching headers
 * say what they mean, and the service worker keeps to its job.
 */
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build, codeFiles } from "./build.mjs";
import { headerRules, headersFor } from "./serve.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else out.push("/" + path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

const tmp = await mkdtemp(path.join(os.tmpdir(), "xray-build-"));
try {
  const version = (await readFile(path.join(root, "VERSION"), "utf8")).trim();
  const out = path.join(tmp, "dist");
  const made = await build({ out });
  const { id, base } = made;

  /* ---------- where things are ---------- */

  ok(new RegExp(`^${version.replace(/\./g, "\\.")}-[0-9a-f]{10}$`).test(id), `build is named after the release and its contents (${id})`);
  const page = await readFile(path.join(out, "index.html"), "utf8");
  ok(page.includes(`<link rel="stylesheet" href="${base}/styles.css" />`), "page asks for this build's stylesheet");
  ok(page.includes(`<script type="module" src="${base}/app/main-v400.js" data-xray-main="1"`), "page asks for this build's entry module");
  ok(page.includes(`<meta name="xray-build" content="${id}" />`), "page names its build");
  ok(!/["'(]\/assets\/(?:app\/|styles\.css)/.test(page), "page points at no code outside its build");

  const source = await codeFiles(path.join(root, "public"));
  ok(source.length > 30, "the app's modules were found");
  for (const file of source) {
    const built = path.join(out, "assets/r", id, file);
    ok(existsSync(built), `${file} is in the build folder`);
    if (existsSync(built)) {
      const same = (await readFile(built)).equals(await readFile(path.join(root, "public/assets", file)));
      ok(same, `${file} is unchanged by the build`);
    }
  }
  ok(!existsSync(path.join(out, "assets/styles.css")), "no stylesheet is left at the old shared address");
  const left = await readdir(path.join(out, "assets/app"));
  ok(left.join() === "main-v400.js", `only the reload helper is left at the old code address (${left.join(", ")})`);
  const helper = await readFile(path.join(out, "assets/app/main-v400.js"), "utf8");
  ok(!/^\s*(?:import|export)\b/m.test(helper), "the reload helper loads nothing else");
  ok(/sessionStorage\.getItem\("xray-recovered"\)/.test(helper) && /window\.xrayRecover\(\);\s*$/.test(helper), "the reload helper reloads once, not forever");
  ok(existsSync(path.join(out, "404.html")), "a missing file is answered with a 404 page, never with the app page");
  ok(existsSync(path.join(out, "_headers")), "the headers file ships with the site");

  // Modules find each other by relative path only, so they can never leave their build folder.
  for (const file of source.filter((f) => f.endsWith(".js"))) {
    const text = await readFile(path.join(out, "assets/r", id, file), "utf8");
    for (const m of text.matchAll(/(?:^import\s[^"';]*?from\s*|^import\s*|\bimport\(\s*)["']([^"']+)["']/gm)) {
      ok(m[1].startsWith("./") || m[1].startsWith("../"), `${file} imports ${m[1]} by a fixed address`);
      const target = path.resolve(path.dirname(path.join(out, "assets/r", id, file)), m[1]);
      ok(existsSync(target) && target.startsWith(path.join(out, "assets/r", id)), `${file} imports ${m[1]}, which is not in its build folder`);
    }
    ok(!/["'`]\/assets\/(?:app\/|styles\.css)/.test(text), `${file} names a shared code address`);
  }

  /* ---------- a change of code is a change of address ---------- */

  const again = await build({ out: path.join(tmp, "again") });
  ok(again.id === id, "the same files always build to the same address");
  const edited = path.join(tmp, "src");
  await cp(path.join(root, "public"), edited, { recursive: true });
  const target = path.join(edited, "assets/app/wake.js");
  await writeFile(target, (await readFile(target, "utf8")) + "\n// one more line\n");
  const changed = await build({ src: edited, out: path.join(tmp, "changed") });
  ok(changed.id !== id && changed.id.startsWith(version + "-"), "editing any module moves the whole release to a new address");
  const css = path.join(edited, "assets/styles.css");
  await writeFile(css, (await readFile(css, "utf8")) + "\n/* one more line */\n");
  const restyled = await build({ src: edited, out: path.join(tmp, "restyled") });
  ok(restyled.id !== changed.id, "editing the stylesheet does too");

  /* ---------- caching headers ---------- */

  const rules = await headerRules(out);
  const cacheOf = (p) => headersFor(rules, p)["Cache-Control"] || "";
  const served = (await walk(out)).filter((p) => p !== "/_headers").map((p) => (p === "/index.html" ? "/" : p));
  for (const p of served) {
    const value = cacheOf(p);
    const policies = (value.match(/max-age|no-store|no-cache/g) || []).length;
    ok(policies <= 1, `${p} is given two caching rules at once (${value})`);
    if (p.startsWith(base + "/")) ok(value === "public, max-age=31536000, immutable", `${p} can be kept forever (${value})`);
  }
  for (const p of ["/", "/sw.js", "/VERSION", "/assets/app/main-v400.js"]) {
    ok(/no-store|max-age=0, must-revalidate/.test(cacheOf(p)), `${p} is always asked for again (${cacheOf(p)})`);
    ok(headersFor(rules, p)["Cloudflare-CDN-Cache-Control"] === "no-store", `${p} asks the CDN not to keep a copy`);
  }
  for (const p of ["/", base + "/app/main-v400.js", "/404.html"]) {
    ok(/default-src 'self'/.test(headersFor(rules, p)["Content-Security-Policy"] || ""), `${p} carries the security headers`);
  }

  /* ---------- the service worker ---------- */

  const workerText = await readFile(path.join(out, "sw.js"), "utf8");
  ok(workerText.includes(`const CACHE = "xray-v${version}";`), "service worker cache is named after the release");
  ok(workerText.includes(`const BUILD = "${id}";`), "service worker knows its build");

  const origin = "https://x-ray.test";
  const abs = (input) => new URL(typeof input === "string" ? input : input.url, origin).href;
  class FakeRequest {
    constructor(input, init = {}) {
      this.url = abs(input);
      this.method = init.method || "GET";
      this.mode = init.mode || "cors";
    }
  }
  function fakeCaches() {
    const stores = new Map();
    const open = (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name);
      return {
        async add(req) {
          const res = await sandbox.fetch(req);
          if (!res.ok) throw new TypeError("bad response");
          map.set(abs(req), res);
        },
        async put(req, res) {
          map.set(abs(req), res);
        },
        async match(req) {
          return map.has(abs(req)) ? map.get(abs(req)).clone() : undefined;
        },
        async keys() {
          return [...map.keys()].map((url) => ({ url }));
        },
        async delete(req) {
          return map.delete(abs(req));
        },
      };
    };
    return {
      stores,
      open: async (name) => open(name),
      keys: async () => [...stores.keys()],
      delete: async (name) => stores.delete(name),
      async match(req) {
        for (const name of stores.keys()) {
          const hit = await open(name).match(req);
          if (hit) return hit;
        }
        return undefined;
      },
    };
  }

  const net = { online: true, calls: [], pageText: page };
  const listeners = {};
  const sandbox = {
    URL,
    Response,
    Request: FakeRequest,
    Promise,
    setTimeout,
    clearTimeout,
    caches: fakeCaches(),
    async fetch(input) {
      const url = new URL(abs(input));
      net.calls.push(url.pathname);
      if (!net.online) throw new TypeError("offline");
      const file = url.pathname === "/" ? "/index.html" : url.pathname;
      const full = path.join(out, file);
      const res = existsSync(full)
        ? new Response(url.pathname === "/" ? net.pageText : await readFile(full), { status: 200 })
        : new Response("not found", { status: 404 });
      Object.defineProperty(res, "type", { value: "basic" });
      return res;
    },
    self: {
      location: { origin },
      addEventListener: (type, fn) => (listeners[type] = fn),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };
  vm.runInNewContext(workerText, sandbox);

  const lifecycle = async (type) => {
    let work = Promise.resolve();
    listeners[type]({ waitUntil: (p) => (work = p) });
    await work;
  };
  /** Hand the worker a request. Returns its answer, or null when it leaves the request to the browser. */
  const ask = async (target, init) => {
    let answer = null;
    listeners.fetch({ request: new FakeRequest(target, init), respondWith: (p) => (answer = p) });
    return answer ? await answer : null;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  // An older release left its files behind.
  const stale = await sandbox.caches.open("xray-v0.0.1");
  await stale.put("/assets/app/state.js", new Response("old"));
  const current = await sandbox.caches.open(`xray-v${version}`);
  await current.put("/assets/r/0.0.0-older/app/state.js", new Response("older build"));

  await lifecycle("install");
  const saved = new Set((await current.keys()).map((k) => new URL(k.url).pathname));
  for (const file of source) ok(saved.has(`${base}/${file}`), `install saves ${file} for offline use`);
  ok(saved.has("/") && saved.has("/manifest.webmanifest"), "install saves the page and the manifest");

  await lifecycle("activate");
  ok(!sandbox.caches.stores.has("xray-v0.0.1"), "activating drops an earlier release's cache");
  ok(!(await current.match("/assets/r/0.0.0-older/app/state.js")), "activating drops older builds of this release");
  ok(!!(await current.match(`${base}/app/state.js`)), "activating keeps this build");

  for (const p of ["/api/x/feed", "/api/x/me", "/api/x/login", "/api/x/callback?code=1&state=2", "/sw.js", `/sw.js?v=${id}`, "/VERSION"]) {
    ok((await ask(p)) === null, `service worker leaves ${p} to the network`);
    ok((await ask(p, { mode: "navigate" })) === null, `service worker leaves a visit to ${p} to the network`);
  }
  ok((await ask("/api/x/logout", { method: "POST" })) === null, "service worker leaves POST requests alone");
  ok((await ask("https://pbs.twimg.com/media/a.jpg")) === null, "service worker leaves other sites alone");
  for (const key of await current.keys()) ok(!new URL(key.url).pathname.startsWith("/api/"), "nothing from /api/ is ever saved");

  net.calls.length = 0;
  const module = await ask(`${base}/app/state.js`);
  ok(module && module.status === 200 && net.calls.length === 0, "a saved module is answered without the network");
  const missing = await ask(`${base}/app/not-a-module.js`);
  await settle();
  ok(missing && missing.status === 404, "a missing module is reported as missing");
  ok(!(await current.match(`${base}/app/not-a-module.js`)), "a missing module is never saved");

  net.pageText = page.replace("<title>", "<title>NEWER ");
  const fresh = await ask("/?xray=1", { mode: "navigate" });
  ok(fresh && (await fresh.text()).includes("<title>NEWER "), "a visit gets the newest page when the network answers");
  await settle();
  net.online = false;
  const offline = await ask("/?x=connected", { mode: "navigate" });
  ok(offline && (await offline.text()).includes("<title>NEWER "), "offline, a visit gets the last saved page, whatever its query");
  const offlineModule = await ask(`${base}/app/main-v400.js`);
  ok(offlineModule && offlineModule.status === 200, "offline, the page's modules are all there");
  ok((await ask("/docs/anything", { mode: "navigate" })) === null, "other addresses are left to the browser");
} finally {
  await rm(tmp, { recursive: true, force: true });
}

if (fails.length) {
  console.error("FAIL\n - " + fails.join("\n - "));
  process.exit(1);
}
console.log("BUILD OK");
