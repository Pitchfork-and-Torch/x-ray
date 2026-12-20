#!/usr/bin/env node
/**
 * Checks that the app hangs together without opening a browser:
 * every import resolves, the page has every element the code reaches for,
 * the offline cache lists every module, and the browser never talks to X's API.
 */
import path from "node:path";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pub = path.join(root, "public");
const appDir = path.join(pub, "assets/app");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const rel = (file) => path.relative(appDir, file).split(path.sep).join("/");
const files = await walk(appDir);
const source = new Map();
for (const file of files) source.set(file, await readFile(file, "utf8"));

/* ---------- imports and exports ---------- */

function exportsOf(text) {
  const names = new Set();
  for (const m of text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
    names.add(m[1]);
  }
  for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name);
    }
  }
  if (/^export\s+default\b/m.test(text)) names.add("default");
  return names;
}

function importsOf(text) {
  const out = [];
  // Statements only: a line that starts with `import`, up to its module string.
  for (const m of text.matchAll(/^import\s+([^"';]*?)\s*from\s*["']([^"']+)["']/gm)) {
    const clause = m[1];
    const names = [];
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of braces[1].split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (name) names.push(name);
      }
    }
    if (/^[A-Za-z_$]/.test(clause.trim())) names.push("default");
    out.push({ from: m[2], names });
  }
  for (const m of text.matchAll(/^import\s*["']([^"']+)["']/gm)) out.push({ from: m[1], names: [] });
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push({ from: m[1], names: [] });
  return out;
}

const entry = path.join(appDir, "main-v400.js");
ok(existsSync(entry), "entry module exists");
const reached = new Set();
const queue = [entry];
while (queue.length) {
  const file = queue.pop();
  if (reached.has(file)) continue;
  reached.add(file);
  const text = source.get(file);
  if (text == null) {
    fails.push(`missing module ${rel(file)}`);
    continue;
  }
  for (const imp of importsOf(text)) {
    if (!imp.from.startsWith(".")) {
      fails.push(`${rel(file)} imports "${imp.from}", which is not a local file`);
      continue;
    }
    const target = path.resolve(path.dirname(file), imp.from.split("?")[0]);
    const targetText = source.get(target);
    if (targetText == null) {
      fails.push(`${rel(file)} imports ${imp.from}, which does not exist`);
      continue;
    }
    const have = exportsOf(targetText);
    for (const name of imp.names) {
      if (!have.has(name)) fails.push(`${rel(file)} imports { ${name} } from ${imp.from}, which does not export it`);
    }
    queue.push(target);
  }
}
for (const file of files) ok(reached.has(file), `${rel(file)} is never loaded`);

/* ---------- the page has what the code reaches for ---------- */

const html = await readFile(path.join(pub, "index.html"), "utf8");
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const idSet = new Set(ids);
ok(idSet.size === ids.length, `duplicate ids: ${ids.filter((id, i) => ids.indexOf(id) !== i).join(", ")}`);

// Ids the code builds itself (a rename field, for example) count as present.
const madeInCode = new Set();
for (const text of source.values()) {
  for (const m of text.matchAll(/\sid="([\w-]+)"/g)) madeInCode.add(m[1]);
  for (const m of text.matchAll(/\.id = "([\w-]+)"/g)) madeInCode.add(m[1]);
}
const hasId = (id) => idSet.has(id) || madeInCode.has(id);

for (const [file, text] of source) {
  const wanted = new Set();
  for (const m of text.matchAll(/getElementById\(\s*"([\w-]+)"\s*\)/g)) wanted.add(m[1]);
  for (const m of text.matchAll(/\bel\(\s*"([\w-]+)"\s*\)/g)) wanted.add(m[1]);
  for (const m of text.matchAll(/\$\$?\(\s*"#([\w-]+)"\s*\)/g)) wanted.add(m[1]);
  for (const m of text.matchAll(/openSheet\(\s*"([\w-]+)"/g)) wanted.add(m[1]);
  for (const id of wanted) ok(hasId(id), `${rel(file)} looks for #${id}, which is not in index.html`);
}

for (const m of html.matchAll(/aria-(?:labelledby|controls|describedby)="([^"]+)"/g)) {
  for (const id of m[1].split(/\s+/)) ok(idSet.has(id), `aria reference to missing #${id}`);
}
for (const m of html.matchAll(/<label[^>]*\sfor="([^"]+)"/g)) ok(idSet.has(m[1]), `label for missing #${m[1]}`);
// No version stamps here: scripts/build.mjs gives every release's code an address of its own.
ok(/<script type="module" src="\/assets\/app\/main-v400\.js" data-xray-main="1" onerror="xrayRecover\(\)">/.test(html), "page loads the entry module");
ok(/<link rel="stylesheet" href="\/assets\/styles\.css" \/>/.test(html), "page loads the stylesheet");
ok(/<meta name="xray-build" content="dev" \/>/.test(html), "page carries a build tag for the build to fill in");
ok(/window\.xrayRecover = function/.test(html), "page can recover from a saved copy that outlived its release");
ok(!/<script(?![^>]*type="(?:module|application\/ld\+json)")[^>]*src="\/assets\/app/.test(html), "no classic app scripts");

/* ---------- offline cache ---------- */

const sw = await readFile(path.join(pub, "sw.js"), "utf8");
const list = (name) => {
  const m = sw.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
  ok(!!m, `service worker lists its ${name.toLowerCase()} files`);
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
};
const code = list("CODE");
const shell = list("SHELL");
for (const file of code) ok(existsSync(path.join(pub, "assets", file)), `service worker lists ${file}, which is not in public/assets/`);
for (const url of shell) ok(existsSync(path.join(pub, url === "/" ? "index.html" : url)), `service worker lists ${url}, which is not in public/`);
for (const file of files) ok(code.includes("app/" + rel(file)), `service worker does not save app/${rel(file)} for offline use`);
ok(code.includes("styles.css"), "service worker saves the stylesheet");
ok(new Set(code).size === code.length && new Set(shell).size === shell.length, "service worker lists nothing twice");
ok(/^const BUILD = "dev";$/m.test(sw), "service worker carries a build tag for the build to fill in");
const precache = shell.concat(code);

/* ---------- privacy: the browser never talks to X's API, and the CSP agrees ---------- */

// The one place allowed to ask for a live timeline asks this site, never X.
const liveClient = source.get(path.join(appDir, "x-live.js")) || "";
ok(/^const API = "\/api\/x";$/m.test(liveClient), "x-live.js talks to this site's own /api/x");
ok(/credentials: "same-origin"/.test(liveClient), "x-live.js sends the session to this site only");
ok(!/localStorage|sessionStorage|document\.cookie/.test(liveClient), "x-live.js keeps no sign-in in script-readable storage");
for (const [file, text] of source) {
  ok(!/access_token|refresh_token|client_secret|code_verifier/i.test(text), `${rel(file)} handles sign-in secrets in the browser`);
}

const bannedHosts = /api\.x\.com|api\.twitter\.com|twitter\.com\/i\/api|syndication\.twitter|cdn\.syndication|publish\.twitter/i;
for (const [file, text] of source) {
  ok(!bannedHosts.test(text), `${rel(file)} mentions an X API host`);
  for (const m of text.matchAll(/\bfetch\(\s*([^,)]+)/g)) {
    const arg = m[1].trim();
    const fine =
      (rel(file) === "x-live.js" && arg === "API + path") || // this site's own endpoints
      rel(file) === "webrtc-room.js" || // signaling: SDP and ICE only
      (rel(file) === "insights.js" && /XAI|api\.x\.ai|url|endpoint/i.test(arg)); // optional, user's own key
    ok(fine, `${rel(file)} calls fetch(${arg})`);
  }
  ok(!/XMLHttpRequest|sendBeacon|new WebSocket|EventSource\(/.test(text), `${rel(file)} opens another network channel`);
}

const headers = await readFile(path.join(pub, "_headers"), "utf8");
const csp = (headers.match(/Content-Security-Policy:\s*(.+)/) || [])[1] || "";
const directive = (name) => (csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(name + " ")) || "").split(/\s+/).slice(1);
ok(directive("default-src").join() === "'self'", "CSP default-src is self only");
// Pictures in a signed-in visitor's timeline come from X's image hosts. Nothing else is allowed.
ok(
  directive("img-src").every((s) => ["'self'", "data:", "blob:", "https://pbs.twimg.com", "https://abs.twimg.com"].includes(s)),
  "CSP img-src allows this site and X's image hosts only",
);
ok(directive("media-src").every((s) => ["'self'", "blob:"].includes(s)), "CSP media-src stays on device");
ok(directive("object-src").join() === "'none'", "CSP blocks plugins");
const connect = directive("connect-src");
ok(connect.length > 0 && connect.every((s) => s === "'self'" || /^https:\/\/([\w*-]+\.)*(x\.ai|jonbailey\.xyz|cloudflareinsights\.com)$/.test(s)), `CSP connect-src is limited (${connect.join(" ")})`);
ok(!connect.some((s) => /(^|\.)x\.com$|twitter/.test(s)), "CSP does not allow X hosts");

/* ---------- the page and the string pack say the same thing ---------- */

const { I18N } = await import(pathToFileURL(path.join(appDir, "i18n.js")).href);
for (const m of html.matchAll(/data-i18n="([\w-]+)"[^>]*>([^<]*)</g)) {
  const want = I18N.en[m[1]];
  const have = m[2].replace(/\s+/g, " ").trim();
  ok(want != null, `string pack has no "${m[1]}"`);
  if (want != null && have) ok(want === have, `"${m[1]}" reads differently in index.html and i18n.js`);
}
for (const m of html.matchAll(/data-i18n-(?:aria|placeholder)="([\w-]+)"/g)) {
  ok(I18N.en[m[1]] != null, `string pack has no "${m[1]}"`);
}

/* ---------- public copy ---------- */

const manifest = JSON.parse(await readFile(path.join(pub, "manifest.webmanifest"), "utf8"));
ok(manifest.name === "X-Ray" && manifest.display === "standalone", "manifest basics");
for (const icon of manifest.icons || []) ok(existsSync(path.join(pub, icon.src)), `manifest icon ${icon.src}`);
for (const shortcut of manifest.shortcuts || []) {
  ok(typeof shortcut.name === "string" && shortcut.url.startsWith("/"), `manifest shortcut ${shortcut.name}`);
}

const copy = {
  "index.html": html,
  "llms.txt": await readFile(path.join(pub, "llms.txt"), "utf8"),
  "manifest.webmanifest": JSON.stringify(manifest),
  "assets/app/i18n.js": source.get(path.join(appDir, "i18n.js")) || "",
};
for (const [name, text] of Object.entries(copy)) {
  const odd = text.match(/[^\x09\x0A\x0D\x20-\x7E]/);
  ok(!odd, `${name} has a non-ASCII character (${odd ? JSON.stringify(odd[0]) : ""})`);
}

if (fails.length) {
  console.error("FAIL\n - " + fails.join("\n - "));
  process.exit(1);
}
console.log(`APP SHELL OK (${reached.size} modules, ${idSet.size} ids, ${precache.length} cached files)`);
