#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const version = fs.readFileSync(path.join(root, "VERSION"), "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("bad VERSION", version);
  process.exit(1);
}
const files = {
  "public/assets/app/state.js": 'export const VERSION = "' + version + '"',
  "public/sw.js": 'const CACHE = "xray-v' + version + '"',
  "public/llms.txt": "Version: " + version,
  "public/index.html": '"softwareVersion": "' + version + '"',
};
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const fails = [];
if (fs.readFileSync(path.join(root, "public/VERSION"), "utf8").trim() !== version) fails.push("public/VERSION");
if (!fs.readFileSync(path.join(root, "README.md"), "utf8").startsWith("# X-Ray " + version + " ")) fails.push("README title");
if (!fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8").includes("\n## " + version + " - ")) fails.push("CHANGELOG entry");
if (!html.includes("<h3>v" + version + " - ")) fails.push("on-page changelog");
if (html.split("?v=").slice(1).some((rest) => !rest.startsWith(version))) fails.push("a ?v= stamp with another version");
if (!html.includes("og.jpg?v=" + version)) fails.push("og cache-bust");
if (!html.includes("X-Ray " + version + " - Grounded Reality")) fails.push("title");
if (!html.includes('id="pulse-panel"')) fails.push("pulse panel");
if (!html.includes("/assets/app/main-v400.js")) fails.push("entry");
const i18n = fs.readFileSync(path.join(root, "public/assets/app/i18n.js"), "utf8");
if (!i18n.includes(version + " Grounded Reality")) fails.push("i18n whatsNewBody");
const webrtc = fs.readFileSync(path.join(root, "public/assets/app/webrtc-room.js"), "utf8");
const worker = fs.readFileSync(path.join(root, "workers/signal/src/index.js"), "utf8");
const alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
if (!webrtc.includes(alpha)) fails.push("webrtc room alphabet");
if (!worker.includes(alpha)) fails.push("signal worker alphabet");
Object.entries(files).forEach(([rel, needle]) => {
  const t = fs.readFileSync(path.join(root, rel), "utf8");
  if (!t.includes(needle)) fails.push(rel);
});
if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("LOCKSTEP OK", version);
