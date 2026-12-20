#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (rel) => import(pathToFileURL(path.join(root, "public/assets/app", rel)).href);
const pose = await load("sensors/pose.js");
const filter = await load("sensors/filter.js");
const proj = await load("render/projection.js");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}
function near(a, b, name, eps = 0.01) {
  if (!(Math.abs(a - b) <= eps)) fails.push(`${name} (got ${a}, want ${b})`);
}

// Phone upright, screen facing the user, camera looking north.
let look = pose.lookFromEuler(0, 90, 0);
near(look.heading, 0, "upright heading");
near(look.pitch, 0, "upright pitch");
near(look.roll, 0, "upright roll");

// Turning the body right moves the heading clockwise and nothing else.
look = pose.lookFromEuler(270, 90, 0);
near(look.heading, 90, "turn right heading");
near(look.pitch, 0, "turn right pitch");
near(look.roll, 0, "turn right roll");

look = pose.lookFromEuler(90, 90, 0);
near(look.heading, -90, "turn left heading");

// Tilting the top of the phone back looks up.
look = pose.lookFromEuler(0, 110, 0);
near(look.pitch, 20, "look up pitch");
near(look.heading, 0, "look up heading");
look = pose.lookFromEuler(0, 60, 0);
near(look.pitch, -30, "look down pitch");

// Flat on a table the camera faces the floor and the top edge carries the heading.
look = pose.lookFromEuler(0, 0, 0);
near(look.pitch, -90, "flat pitch");
ok(look.pole === true, "flat pole");
near(look.heading, 0, "flat heading");
look = pose.lookFromEuler(270, 0, 0);
near(look.heading, 90, "flat turned heading");

// Heading stays continuous while upright, where raw alpha would flip.
let prev = null;
let worst = 0;
for (let beta = 70; beta <= 110; beta += 1) {
  const l = pose.lookFromEuler(40, beta, 3);
  if (prev != null) worst = Math.max(worst, Math.abs(pose.wrap180(l.heading - prev)));
  prev = l.heading;
}
ok(worst < 2, "heading continuous through upright (" + worst.toFixed(2) + ")");

// Rolling the phone about the camera axis changes roll only.
function rollAboutCamera(deg) {
  // Upright, facing north, then rotated about the view axis (earth north).
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  // Device x, y, z as earth columns: x = (c, 0, -s), y = (s, 0, c), z = (0, -1, 0).
  return [c, s, 0, 0, 0, -1, -s, c, 0];
}
look = pose.lookFromMatrix(rollAboutCamera(15));
near(look.roll, 15, "roll clockwise");
near(look.heading, 0, "roll keeps heading");
near(look.pitch, 0, "roll keeps pitch");
look = pose.lookFromMatrix(rollAboutCamera(-20));
near(look.roll, -20, "roll counter-clockwise");

// Landscape: the device is rotated 90 degrees but the screen angle cancels it.
look = pose.lookFromMatrix(rollAboutCamera(-90), 90);
near(look.roll, 0, "landscape reads level");
near(look.heading, 0, "landscape heading");

// Rotation matrices stay orthonormal for any reading.
for (const [a, b, g] of [
  [0, 90, 0],
  [123, 80, 12],
  [300, 100, -25],
  [45, 45, 30],
  [200, 120, 5],
]) {
  const m = pose.matrixFromEuler(a, b, g);
  near(Math.hypot(m[0], m[3], m[6]), 1, "unit column x");
  near(Math.hypot(m[2], m[5], m[8]), 1, "unit column z");
  near(m[0] * m[1] + m[3] * m[4] + m[6] * m[7], 0, "columns orthogonal");
  const l = pose.lookFromMatrix(m);
  ok(Number.isFinite(l.heading) && Math.abs(l.pitch) <= 90 && Math.abs(l.roll) <= 180, `finite look ${a}/${b}/${g}`);
}

// Upright is where raw alpha and gamma fold together. Both turn the view about
// the vertical there, so the heading must be the same whichever one carries it.
const viaGamma = pose.lookFromEuler(0, 90, 10);
const viaAlpha = pose.lookFromEuler(10, 90, 0);
near(pose.wrap180(viaGamma.heading - viaAlpha.heading), 0, "alpha and gamma agree while upright");
near(viaGamma.roll, 0, "no roll from gamma while upright", 0.01);
near(viaGamma.pitch, 0, "no pitch from gamma while upright", 0.01);

near(pose.wrap180(190), -170, "wrap180 high");
near(pose.wrap180(-190), 170, "wrap180 low");
near(pose.unwrapAngle(170, -170), 190, "unwrap forward");
near(pose.unwrapAngle(-170, 170), -190, "unwrap backward");

// One Euro: settles on a constant, rejects jitter, follows a fast turn.
const f = new filter.OneEuro({ minCutoff: 1.2, beta: 0.06 });
let t = 0;
let out = 0;
for (let i = 0; i < 120; i++) {
  t += 1 / 60;
  out = f.filter(10 + (i % 2 ? 0.4 : -0.4), t);
}
near(out, 10, "one euro rejects jitter", 0.2);
const g2 = new filter.OneEuro({ minCutoff: 1.2, beta: 0.06 });
t = 0;
let v = 0;
for (let i = 0; i < 60; i++) {
  t += 1 / 60;
  v = g2.filter(i * 2, t);
}
ok(118 - v < 14, "one euro follows a fast turn (lag " + (118 - v).toFixed(1) + ")");
ok(Number.isFinite(g2.filter(NaN, t + 0.1)), "one euro ignores NaN");

let [val, vel] = [0, 0];
for (let i = 0; i < 120; i++) [val, vel] = filter.smoothDamp(val, 100, vel, 0.25, 1 / 60);
near(val, 100, "smoothDamp arrives", 0.5);
let peak = 0;
[val, vel] = [0, 0];
for (let i = 0; i < 240; i++) {
  [val, vel] = filter.smoothDamp(val, 100, vel, 0.25, 1 / 60);
  peak = Math.max(peak, val);
}
ok(peak <= 100.0001, "smoothDamp does not overshoot");
near(filter.smoothstep(0, 10, 5), 0.5, "smoothstep mid");

// Circular mean handles the wrap at +/-180 and settles on a steady offset.
const cm = new filter.CircularMean(0.1);
ok(cm.value() === null, "circular mean starts empty");
for (let i = 0; i < 200; i++) cm.add(i % 2 ? 178 : -178);
near(Math.abs(cm.value()), 180, "circular mean across the wrap", 1);
const cm2 = new filter.CircularMean(0.1);
for (let i = 0; i < 200; i++) cm2.add(42 + (i % 2 ? 3 : -3));
near(cm2.value(), 42, "circular mean steady", 0.5);
near(filter.easeOutCubic(1), 1, "ease end");

// Projection.
const fl = proj.focalLength(390, 844, 1080, 1920);
ok(fl > 500 && fl < 800, "portrait focal length plausible (" + fl.toFixed(0) + ")");
near(proj.focalLength(844, 390, 1920, 1080), fl, "focal length is orientation independent", 0.5);
ok(proj.focalLength(390, 844) > 0, "focal length without media");

const view = { yaw: 30, pitch: 5 };
let p = proj.project(30, 5, view, fl, "lens");
near(p.x, 0, "lens center x");
near(p.y, 0, "lens center y");
ok(p.front, "lens center in front");
p = proj.project(40, 5, view, fl, "lens");
ok(p.x > 0, "lens right of view is right on screen");
p = proj.project(30, 15, view, fl, "lens");
ok(p.y < 0, "lens above view is up on screen");
p = proj.project(210, 0, view, fl, "lens");
ok(!p.front, "lens behind is hidden");
near(Math.abs(p.bearing), 180, "bearing to behind");

p = proj.project(35, 5, view, fl, "arc");
near(p.x, proj.pxPerDegree(fl) * 5, "arc is linear in angle");
p = proj.project(-170, 0, { yaw: 170, pitch: 0 }, fl, "arc");
near(p.bearing, 20, "arc wraps the short way");
// Both models agree near the center, so switching modes does not jolt pins.
const a1 = proj.project(32, 6, view, fl, "arc");
const l1 = proj.project(32, 6, view, fl, "lens");
ok(Math.abs(a1.x - l1.x) < 1.5 && Math.abs(a1.y - l1.y) < 1.5, "models agree near center");

ok(proj.edgeHint({ x: 0, y: 0, front: true, bearing: 0, lift: 0 }, 200, 400) === null, "no hint in view");
let hint = proj.edgeHint({ x: 900, y: 0, front: true, bearing: 50, lift: 0 }, 200, 400);
ok(hint && hint.side === "right" && hint.degrees === 50, "hint right");
hint = proj.edgeHint({ x: 0, y: 0, front: false, bearing: -150, lift: 0 }, 200, 400);
ok(hint && hint.side === "left", "hint left for behind");

const nearPlane = proj.planeDepth("near");
const farPlane = proj.planeDepth("far");
ok(nearPlane.gain > farPlane.gain && nearPlane.scale > farPlane.scale, "near plane leads far plane");

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("POSE OK");
