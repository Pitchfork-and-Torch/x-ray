#!/usr/bin/env node
/**
 * Build the site that gets deployed. No dependencies.
 *
 *   node scripts/build.mjs            public/ -> dist/
 *   node scripts/build.mjs --out DIR  build somewhere else
 *
 * The app is plain ES modules that import each other by relative path. If those
 * files keep the same address from one release to the next, any cache between
 * the server and the phone can hand a new page an old module, and the app stops
 * at the first import that no longer matches.
 *
 * So each build puts the stylesheet and every module in a folder named after
 * the release and a fingerprint of their contents:
 *
 *   /assets/r/4.2.0-1a2b3c4d5e/styles.css
 *   /assets/r/4.2.0-1a2b3c4d5e/app/main-v400.js
 *
 * The page names that folder, and the modules find each other inside it by
 * relative path. A new release is a new folder, so nothing cached from an older
 * one can be picked up, and the files in a folder can be cached forever.
 */
import path from "node:path";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set([".DS_Store", "Thumbs.db"]);

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else if (!SKIP.has(entry.name)) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

/** Swap one piece of text for another, and refuse to carry on if it is not there exactly once. */
function swap(text, from, to, what) {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error(`build: expected ${what} exactly once, found it ${parts.length - 1} times`);
  return parts.join(to);
}

/** The stylesheet and modules of a site folder, as paths under assets/. */
export async function codeFiles(site) {
  const modules = (await walk(path.join(site, "assets/app"))).filter((file) => file.endsWith(".js"));
  return ["styles.css", ...modules.map((file) => "app/" + file)];
}

export async function build({ src = path.join(root, "public"), out = path.join(root, "dist") } = {}) {
  const version = (await readFile(path.join(root, "VERSION"), "utf8")).trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`build: bad VERSION "${version}"`);

  const files = await codeFiles(src);
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file + "\0");
    hash.update(await readFile(path.join(src, "assets", file)));
    hash.update("\0");
  }
  const id = `${version}-${hash.digest("hex").slice(0, 10)}`;
  const base = `/assets/r/${id}`;

  await rm(out, { recursive: true, force: true });
  await cp(src, out, { recursive: true, filter: (file) => !SKIP.has(path.basename(file)) });

  const release = path.join(out, "assets/r", id);
  await mkdir(release, { recursive: true });
  await rename(path.join(out, "assets/app"), path.join(release, "app"));
  await rename(path.join(out, "assets/styles.css"), path.join(release, "styles.css"));

  const pagePath = path.join(out, "index.html");
  let page = await readFile(pagePath, "utf8");
  page = swap(page, 'href="/assets/styles.css"', `href="${base}/styles.css"`, "the stylesheet link");
  page = swap(page, 'src="/assets/app/main-v400.js"', `src="${base}/app/main-v400.js"`, "the entry script");
  page = swap(page, '<meta name="xray-build" content="dev" />', `<meta name="xray-build" content="${id}" />`, "the build tag");
  if (/["'(]\/assets\/(?:app\/|styles\.css)/.test(page)) throw new Error("build: the page still points at unreleased code");
  await writeFile(pagePath, page);

  const workerPath = path.join(out, "sw.js");
  let worker = await readFile(workerPath, "utf8");
  worker = swap(worker, 'const BUILD = "dev";', `const BUILD = "${id}";`, "the service worker build tag");
  const list = worker.match(/const CODE = \[[\s\S]*?\];/);
  if (!list) throw new Error("build: the service worker has no code list");
  worker = worker.replace(list[0], `const CODE = [\n${files.map((file) => `  "${file}",`).join("\n")}\n];`);
  await writeFile(workerPath, worker);

  // A page saved before releases had folders of their own still asks for the old
  // entry address. Answer it with the page's own recovery step, so it reloads
  // into this release instead of stopping on a missing file.
  const recover = page.match(/\/\* recover:start \*\/([\s\S]*?)\/\* recover:end \*\//);
  if (!recover) throw new Error("build: the page has no recovery step");
  await mkdir(path.join(out, "assets/app"), { recursive: true });
  await writeFile(
    path.join(out, "assets/app/main-v400.js"),
    `/* X-Ray moved its code to ${base}/. This reloads a page that was saved before the move. */\n` +
      recover[1].replace(/^ {4}/gm, "").trim() +
      "\nwindow.xrayRecover();\n",
  );

  return { id, version, base, out, files };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const done = await build(outAt >= 0 ? { out: path.resolve(args[outAt + 1]) } : {});
  console.log(`Built X-Ray ${done.version} (${done.files.length} files in ${done.base}/) -> ${path.relative(process.cwd(), done.out) || "."}`);
}
