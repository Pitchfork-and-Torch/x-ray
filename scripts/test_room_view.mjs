#!/usr/bin/env node
/** Where things land on screen: projection, pin spacing, and view smoothing. */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (rel) => import(pathToFileURL(path.join(root, "public/assets/app", rel)).href);
const P = await load("render/projection.js");
const pins = await load("pins.js");
const F = await load("sensors/filter.js");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

/* ---------- projection ---------- */

const f = P.focalLength(390, 844);
ok(f > 0 && near(P.pxPerDegree(f), (f * Math.PI) / 180), "pixels per degree follows the focal length");
ok(P.focalLength(844, 390) === f, "same lens in portrait and landscape");
ok(P.focalLength(0, 0) > 0, "no stage yet is not a crash");

for (const model of ["arc", "lens"]) {
  const dead = P.project(20, 5, { yaw: 20, pitch: 5 }, f, model);
  ok(dead.front && near(dead.x, 0) && near(dead.y, 0), `${model}: looking straight at a pin centres it`);
  const right = P.project(30, 0, { yaw: 20, pitch: 0 }, f, model);
  const left = P.project(10, 0, { yaw: 20, pitch: 0 }, f, model);
  ok(right.x > 0 && left.x < 0 && near(right.x, -left.x, 1e-6), `${model}: left and right mirror`);
  const up = P.project(20, 10, { yaw: 20, pitch: 0 }, f, model);
  ok(up.y < 0, `${model}: higher in the room is higher on screen`);
  const seam = P.project(-179, 0, { yaw: 179, pitch: 0 }, f, model);
  ok(seam.front && seam.bearing === 2 && seam.x > 0, `${model}: the +/-180 seam is just a small turn`);
}
ok(P.project(200, 0, { yaw: 0, pitch: 0 }, f, "lens").front === false, "lens: nothing is drawn behind the camera");
ok(P.project(180, 0, { yaw: 0, pitch: 0 }, f, "arc").front === false, "arc: nothing is drawn from behind");

// Arc is linear, so turning the view slides a pin by the same number of pixels everywhere.
const a1 = P.project(40, 0, { yaw: 0, pitch: 0 }, f, "arc").x;
const a2 = P.project(40, 0, { yaw: 10, pitch: 0 }, f, "arc").x;
ok(near(a1 - a2, 10 * P.pxPerDegree(f), 1e-6), "arc: ten degrees is ten degrees of pixels");
// Lens matches a real camera: a point 45 degrees off axis sits one focal length out.
ok(near(P.project(45, 0, { yaw: 0, pitch: 0 }, f, "lens").x, f, 1e-6), "lens: 45 degrees is one focal length");

const mid = P.planeDepth("mid");
const nearP = P.planeDepth("near");
const far = P.planeDepth("far");
ok(nearP.scale > mid.scale && mid.scale > far.scale, "nearer cards draw larger");
ok(nearP.z > mid.z && mid.z > far.z, "nearer cards draw on top");
ok(P.planeDepth("far", 99).scale >= 0.8, "depth spread is clamped");

ok(P.edgeHint({ front: true, x: 10, y: 10, bearing: 1, lift: 0 }, 200, 400) === null, "no hint for something in view");
ok(P.edgeHint({ front: false, x: 0, y: 0, bearing: -140, lift: 0 }, 200, 400).side === "left", "hint points the short way");

/* ---------- pin spacing ---------- */

const gap = { az: 20, el: 8 };
ok(pins.clearSpot({ az: 10, el: 0 }, [], gap).el === 0, "an empty room needs no nudge");
const nudged = pins.clearSpot({ az: 10, el: 0 }, [{ az: 12, el: 1 }], gap);
ok(nudged.az === 10 && Math.abs(nudged.el - 1) >= gap.el, "a taken spot moves the new pin clear");
const stacked = pins.clearSpot({ az: 10, el: 0 }, [{ az: 10, el: 0 }, { az: 10, el: 8 }, { az: 10, el: -8 }], gap);
ok([{ el: 0 }, { el: 8 }, { el: -8 }].every((o) => Math.abs(o.el - stacked.el) >= gap.el), "clears a whole stack");
ok(pins.clearSpot({ az: 10, el: 0 }, [{ az: 80, el: 0 }], gap).el === 0, "a pin across the room is not in the way");
ok(pins.clearSpot({ az: 179, el: 0 }, [{ az: -179, el: 0 }], gap).el !== 0, "neighbours across the seam count");
ok(Math.abs(pins.clearSpot({ az: 0, el: 0 }, Array.from({ length: 30 }, (_, i) => ({ az: 0, el: i * 4 - 60 })), gap).el) <= 40, "never pushed out of reach");

const pinned = pins.pinCard({ id: "a", body: "x" }, { az: 12.5, el: -3 });
ok(pinned.pinned === true && pinned.az === 12.5 && pinned.el === -3 && pinned.body === "x", "pinning keeps the card and adds a direction");
ok(pins.unpinCard(pinned).pinned === false && pins.unpinCard(pinned).body === "x", "unpinning sends it back intact");
ok(pins.pinCard(null, {}) === null && pins.unpinCard(undefined) === null, "nothing to pin");

/* ---------- smoothing ---------- */

// Still phone, noisy sensor: the output barely moves.
{
  const filter = new F.OneEuro({ minCutoff: 1.1, beta: 0.05 });
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < 240; i++) {
    const v = filter.filter(10 + (i % 2 ? 0.25 : -0.25), i / 60);
    if (i > 60) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  ok(hi - lo < 0.12, `jitter is smoothed away (${(hi - lo).toFixed(3)})`);
}
// Fast turn: the output keeps up.
{
  const filter = new F.OneEuro({ minCutoff: 1.1, beta: 0.05 });
  let out = 0;
  for (let i = 0; i <= 60; i++) out = filter.filter(i * 2, i / 60);
  ok(120 - out < 6, `a fast turn lags by little (${(120 - out).toFixed(2)})`);
  // Readings stop when the phone stops. Feeding the last one again finishes the move.
  for (let i = 61; i <= 110; i++) out = filter.filter(120, i / 60);
  ok(Math.abs(120 - out) < 0.05, `settles on the last reading (${(120 - out).toFixed(3)})`);
}
// A slept tab does not smear the old angle across the gap.
{
  const filter = new F.OneEuro();
  filter.filter(0, 0);
  filter.filter(0, 0.016);
  ok(filter.filter(90, 5) === 90, "a long gap starts fresh");
  ok(filter.filter(NaN, 5.1) === 90, "a bad reading is ignored");
}
{
  let value = 0;
  let velocity = 0;
  let overshoot = false;
  for (let i = 0; i < 120; i++) {
    [value, velocity] = F.smoothDamp(value, 30, velocity, 0.16, 1 / 60);
    if (value > 30.0001) overshoot = true;
  }
  ok(!overshoot && near(value, 30, 0.01), "easing reaches the target without overshooting");
  ok(F.clamp(5, 0, 3) === 3 && F.clamp(-5, 0, 3) === 0 && F.clamp(2, 0, 3) === 2, "clamp");
}

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("ROOM VIEW OK");
