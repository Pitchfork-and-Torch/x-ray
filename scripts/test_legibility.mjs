#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const L = await import(pathToFileURL(path.join(root, "public/assets/app/render/legibility.js")).href);

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

ok(Math.abs(L.contrast([255, 255, 255], [0, 0, 0]) - 21) < 0.01, "white on black is 21:1");
ok(Math.abs(L.contrast([0, 0, 0], [0, 0, 0]) - 1) < 0.01, "same colour is 1:1");
ok(L.requiredAlpha(0) === 0, "dark backdrop needs no glass");
ok(L.requiredAlpha(1) > 0.5 && L.requiredAlpha(1) < 0.8, "white backdrop needs real glass");

// The promise: whatever the backdrop and whatever the user picked, the post
// clears 9:1 and secondary text clears 4.5:1 on the glass the app chooses.
let previous = 0;
for (let i = 0; i <= 50; i++) {
  const bright = i / 50;
  for (const floor of [0.2, 0.5, 0.72, 0.95]) {
    const glass = L.chooseGlass(bright, floor);
    const under = [bright * 255, bright * 255, bright * 255];
    const surface = L.mix(L.GLASS_RGB, under, glass.alpha);
    const muted = glass.brightText ? L.MUTED_BRIGHT_RGB : L.MUTED_RGB;
    ok(glass.alpha >= floor - 1e-9, `keeps the chosen blend at ${bright}/${floor}`);
    ok(glass.alpha <= 0.97, `never fully opaque at ${bright}/${floor}`);
    ok(L.contrast(L.TEXT_RGB, surface) >= L.BODY_RATIO - 0.03, `body text at ${bright}/${floor}`);
    ok(L.contrast(muted, surface) >= 4.5 - 0.02, `secondary text at ${bright}/${floor}`);
  }
  const alpha = L.chooseGlass(bright, 0.2).alpha;
  ok(alpha >= previous - 1e-9, `glass never thins as the scene brightens (${bright})`);
  previous = alpha;
}

// Dark rooms keep the light, see-through look.
ok(L.chooseGlass(0.1, 0.5).alpha === 0.5, "dark scene keeps the user's blend");
ok(L.chooseGlass(0.1, 0.5).brightText === false, "dark scene keeps normal secondary text");
ok(L.chooseGlass(0.95, 0.5).brightText === true, "bright scene lifts secondary text");

if (fails.length) {
  console.error("FAIL", fails.slice(0, 12).join(", "), fails.length > 12 ? `(+${fails.length - 12} more)` : "");
  process.exit(1);
}
console.log("LEGIBILITY OK");
