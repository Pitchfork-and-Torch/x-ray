#!/usr/bin/env node
/**
 * Run every check in scripts/.
 *
 *   node scripts/test_all.mjs               everything
 *   node scripts/test_all.mjs --no-browser  skip the headless browser walk-through
 */
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const skipBrowser = process.argv.includes("--no-browser");
const tests = readdirSync(dir)
  .filter((name) => /^test_.+\.m?js$/.test(name) && name !== "test_all.mjs")
  .filter((name) => !(skipBrowser && name === "test_browser.mjs"))
  .sort();

let failed = 0;
for (const name of tests) {
  const run = spawnSync(process.execPath, [path.join(dir, name)], { stdio: "inherit" });
  if (run.status !== 0) {
    failed += 1;
    console.error(`FAILED ${name}`);
  }
}
console.log(failed ? `${failed} of ${tests.length} checks failed` : `ALL ${tests.length} CHECKS OK`);
process.exit(failed ? 1 : 0);
