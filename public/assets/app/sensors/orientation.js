/**
 * Motion sensor stream. Readings never leave this module except through the
 * callback, and nothing here touches the network.
 *
 * A browser can expose the orientation API on a machine with no sensors at all,
 * so "started" only counts once a real reading arrives.
 */
import { lookFromEuler, wrap180 } from "./pose.js";
import { CircularMean } from "./filter.js";

let sink = null;
let bound = false;
let session = 0;
let firstReading = null;
let relHeading = null;
const north = new CircularMean(0.02, 20);

function screenAngle() {
  if (typeof screen !== "undefined" && screen.orientation && typeof screen.orientation.angle === "number") {
    return screen.orientation.angle;
  }
  return typeof window.orientation === "number" ? window.orientation : 0;
}

function hasReading(e) {
  return e && e.alpha != null && e.beta != null && e.gamma != null;
}

function onOrientation(e) {
  if (!sink || !hasReading(e)) return;
  const look = lookFromEuler(e.alpha, e.beta, e.gamma, screenAngle());
  relHeading = look.heading;
  if (e.absolute === true) north.add(0);
  sink({ ...look, absolute: e.absolute === true, t: performance.now() });
  if (firstReading) {
    firstReading(true);
    firstReading = null;
  }
}

/**
 * The compass stream is jumpier than the gyro stream, so it never drives the view.
 * It only teaches us, slowly, how far the smooth stream is from north.
 */
function onAbsolute(e) {
  if (!sink || !hasReading(e) || relHeading == null) return;
  const look = lookFromEuler(e.alpha, e.beta, e.gamma, screenAngle());
  if (look.pole) return;
  north.add(wrap180(look.heading - relHeading));
}

export function orientationSupported() {
  return typeof window !== "undefined" && "DeviceOrientationEvent" in window;
}

export function needsOrientationPermission() {
  return (
    typeof DeviceOrientationEvent !== "undefined" &&
    typeof DeviceOrientationEvent.requestPermission === "function"
  );
}

/** Phones and tablets have motion sensors. A desk machine with a mouse almost never does. */
export function likelyHasMotionSensors() {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  return !!coarse || (navigator.maxTouchPoints || 0) > 0;
}

/**
 * Degrees to add to a sensor heading to get a compass heading, or null when
 * this device has not shown a usable compass yet.
 */
export function northOffset() {
  return north.value();
}

function unbind() {
  if (!bound) return;
  window.removeEventListener("deviceorientation", onOrientation, true);
  window.removeEventListener("deviceorientationabsolute", onAbsolute, true);
  bound = false;
}

/**
 * Ask for permission where the browser wants that, then wait for a real reading.
 * Call from a user gesture on iOS.
 * Resolves { ok: true } or { ok: false, reason: "unsupported" | "denied" | "silent" }.
 */
export async function startOrientation(onLook, { timeout = 1500 } = {}) {
  stopOrientation();
  if (!orientationSupported()) return { ok: false, reason: "unsupported" };
  const mine = ++session;

  if (needsOrientationPermission()) {
    let answer = "denied";
    try {
      answer = await DeviceOrientationEvent.requestPermission();
    } catch (_) {
      answer = "denied";
    }
    if (mine !== session) return { ok: false, reason: "cancelled" };
    if (answer !== "granted") return { ok: false, reason: "denied" };
  }

  sink = onLook;
  window.addEventListener("deviceorientation", onOrientation, true);
  window.addEventListener("deviceorientationabsolute", onAbsolute, true);
  bound = true;

  const heard = await new Promise((resolve) => {
    firstReading = resolve;
    setTimeout(() => resolve(false), timeout);
  });
  if (mine !== session) return { ok: false, reason: "cancelled" };
  if (!heard) {
    stopOrientation();
    return { ok: false, reason: "silent" };
  }
  return { ok: true };
}

export function stopOrientation() {
  session++;
  unbind();
  if (firstReading) {
    firstReading(false);
    firstReading = null;
  }
  sink = null;
  relHeading = null;
  north.reset();
}
