#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const L = await import(pathToFileURL(path.join(root, "public/assets/app/render/legibility.js")).href);

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

ok(Math.abs(L.contrast([255, 255, 255], [0, 0, 0]) - 21) < 0.01, "white on black is 21:1");
ok(Math.abs(L.contrast([0, 0, 0], [0, 0, 0]) - 1) < 0.01, "same colour is 1:1");
ok(L.requiredAlpha(0) === 0, "dark backdrop needs no glass");
ok(L.requiredAlpha(1) > 0.5 && L.requiredAlpha(1) < 0.8, "white backdrop needs real glass");

// The slider range and the default.
ok(L.GLASS_MIN === 0.1 && L.GLASS_MAX === 0.85, "slider runs from 10% to 85%");
ok(L.GLASS_DEFAULT >= 0.35 && L.GLASS_DEFAULT <= 0.45, "default is light and airy");
ok(L.glassFromPercent(40) === 0.4 && L.glassFromPercent(2) === 0.1 && L.glassFromPercent(99) === 0.85, "percent is clamped to the range");
ok(L.glassFromPercent(undefined) === L.GLASS_DEFAULT && L.glassFromPercent("x") === L.GLASS_DEFAULT, "a missing setting uses the default");

const SCENES = Array.from({ length: 51 }, (_, i) => i / 50);
const BLENDS = [0.1, 0.15, 0.25, 0.4, 0.6, 0.85];

// The promise of 4.2: with auto-tint off, the glass is exactly what was asked
// for, in any light, with or without the shadow.
for (const bright of SCENES) {
  for (const glass of BLENDS) {
    for (const textShadow of [true, false]) {
      const look = L.chooseGlass(bright, { glass, textShadow, autoTint: false });
      ok(near(look.alpha, glass), `blend is never overridden at ${bright}/${glass}/${textShadow}`);
    }
  }
}
ok(near(L.chooseGlass(1, { glass: 0.1 }).alpha, 0.1), "10% stays 10% over a white wall");
ok(near(L.chooseGlass(1, { glass: 0.2 }).alpha, 0.2), "20% stays 20% over a white wall (it used to land near 70%)");
ok(near(L.chooseGlass(0.9).alpha, L.GLASS_DEFAULT), "defaults: auto-tint off");
ok(L.chooseGlass(0.9).shadow > 0, "defaults: text shadow on");

// Text shadow: the dark edge behind each glyph keeps the post at 7:1 or better
// and secondary text at 4.5:1, even on the clearest glass over full daylight.
for (const bright of SCENES) {
  for (const glass of BLENDS) {
    const look = L.chooseGlass(bright, { glass, textShadow: true });
    const halo = L.haloColor(L.surfaceColor(bright, look.alpha), look.shadow);
    const muted = look.brightText ? L.MUTED_BRIGHT_RGB : L.MUTED_RGB;
    ok(look.shadow >= 0.35 && look.shadow <= 1, `shadow strength in range at ${bright}/${glass}`);
    ok(L.contrast(L.TEXT_RGB, halo) >= 7, `post text over its shadow at ${bright}/${glass}`);
    ok(L.contrast(muted, halo) >= 4.5, `secondary text over its shadow at ${bright}/${glass}`);
  }
}
ok(L.chooseGlass(1, { glass: 0.1 }).shadow === 1, "clear glass in daylight gets the full shadow");
ok(L.chooseGlass(0.05, { glass: 0.85 }).shadow < 0.5, "frosted glass in a dark room gets a faint one");
ok(L.chooseGlass(0.8, { glass: 0.4, textShadow: false }).shadow === 0, "shadow off means no shadow");
{
  let previous = 0;
  for (const bright of SCENES) {
    const s = L.chooseGlass(bright, { glass: 0.25 }).shadow;
    ok(s >= previous - 1e-9, `shadow never fades as the scene brightens (${bright})`);
    previous = s;
  }
}

// Auto-tint with Text shadow on: a nudge, never a takeover.
for (const bright of SCENES) {
  for (const glass of BLENDS) {
    const look = L.chooseGlass(bright, { glass, textShadow: true, autoTint: true });
    ok(look.alpha >= glass - 1e-9, `subtle tint keeps at least the blend at ${bright}/${glass}`);
    ok(look.alpha <= glass + L.TINT_LIFT + 1e-9, `subtle tint adds at most ${L.TINT_LIFT} at ${bright}/${glass}`);
  }
}
ok(near(L.chooseGlass(0.1, { glass: 0.2, autoTint: true }).alpha, 0.2), "subtle tint leaves dark scenes alone");
ok(near(L.chooseGlass(1, { glass: 0.2, autoTint: true }).alpha, 0.4), "subtle tint tops out at blend + 20 points");

// Auto-tint with Text shadow off: the glass alone carries the text, as in 4.1.
{
  let previous = 0;
  for (const bright of SCENES) {
    for (const glass of BLENDS) {
      const look = L.chooseGlass(bright, { glass, textShadow: false, autoTint: true });
      const surface = L.surfaceColor(bright, look.alpha);
      const muted = look.brightText ? L.MUTED_BRIGHT_RGB : L.MUTED_RGB;
      ok(look.alpha >= glass - 1e-9 && look.alpha <= 0.97, `full tint bounds at ${bright}/${glass}`);
      ok(L.contrast(L.TEXT_RGB, surface) >= L.BODY_RATIO - 0.03, `full tint: post text at ${bright}/${glass}`);
      ok(L.contrast(muted, surface) >= 4.5 - 0.02, `full tint: secondary text at ${bright}/${glass}`);
    }
    const alpha = L.chooseGlass(bright, { glass: 0.1, textShadow: false, autoTint: true }).alpha;
    ok(alpha >= previous - 1e-9, `full tint never thins as the scene brightens (${bright})`);
    previous = alpha;
  }
}

// Ghost mode: no glass at all, text carried by the shadow alone.
for (const bright of SCENES) {
  const ghost = L.chooseGlass(bright, { glass: 0.6, ghost: true, textShadow: false });
  ok(ghost.alpha === 0 && ghost.blur === 0 && ghost.shadow === 1, `ghost is bare text at ${bright}`);
  const halo = L.haloColor(L.surfaceColor(bright, 0), ghost.shadow);
  ok(L.contrast(L.TEXT_RGB, halo) >= 7 && L.contrast(L.MUTED_BRIGHT_RGB, halo) >= 4.5, `ghost text stays readable at ${bright}`);
}

// High contrast still means solid cards.
ok(L.chooseGlass(0.2, { glass: 0.1, highContrast: true }).alpha >= 0.92, "high contrast is solid");
ok(L.chooseGlass(1, { glass: 0.1, highContrast: true, ghost: false }).alpha <= 0.97, "never fully opaque");

// Frost follows the glass: clear glass does not blur the world behind it.
ok(L.frostBlur(0.1) === 0 && L.frostBlur(0.12) === 0, "clear glass has no blur");
ok(L.frostBlur(0.85) === 16, "frosted glass has the full blur");
ok(L.frostBlur(0.4) > 2 && L.frostBlur(0.4) < 9, "the default has a light blur");
{
  let previous = -1;
  for (let a = 0; a <= 1.0001; a += 0.05) {
    ok(L.frostBlur(a) >= previous, `blur grows with the glass (${a.toFixed(2)})`);
    previous = L.frostBlur(a);
  }
}

// Secondary text tone follows what is actually on screen.
ok(L.chooseGlass(0.1, { glass: 0.4 }).brightText === false, "dark scene keeps normal secondary text");
ok(L.chooseGlass(0.95, { glass: 0.4 }).brightText === true, "bright scene lifts secondary text");

if (fails.length) {
  console.error("FAIL", fails.slice(0, 12).join(", "), fails.length > 12 ? `(+${fails.length - 12} more)` : "");
  process.exit(1);
}
console.log("LEGIBILITY OK");
