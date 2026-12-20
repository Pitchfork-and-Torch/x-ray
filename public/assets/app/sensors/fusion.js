/**
 * The view: where the user is looking, relative to the room anchor.
 *
 *  - "world"  motion sensors drive it, so cards hold still in the room.
 *  - "look"   no sensors: drag, arrow keys, and a little pointer drift drive it.
 *  - "static" reduced motion: the same as look, with no easing and no drift.
 *
 * Everything downstream (cards, scene, radar, capture) reads state.view only.
 */
import { state } from "../state.js";
import { OneEuro, clamp, easeOutCubic, smoothDamp, smoothstep } from "./filter.js";
import { unwrapAngle, wrap180 } from "./pose.js";

const ROLL_LIMIT = 28;
const LOOK_PITCH_LIMIT = 38;
const REANCHOR_MS = 420;

const headingFilter = new OneEuro({ minCutoff: 1.1, beta: 0.05 });
const pitchFilter = new OneEuro({ minCutoff: 1.1, beta: 0.05 });
const rollFilter = new OneEuro({ minCutoff: 0.7, beta: 0.03 });

let rawHeading = 0;
let rawRoll = 0;
let rawPitch = 0;
let rawPole = false;
let lastSampleAt = 0;
let havePose = false;
/** Browsers stop sending readings when the phone holds still. Past this gap, settle by hand. */
const QUIET_MS = 45;

const look = { yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0, vYaw: 0, vPitch: 0, hx: 0, hy: 0, held: false };
const ease = { yaw: 0, pitch: 0, t0: 0, dur: 0 };
let calibUntil = 0;
let lastStep = 0;

export function resetPose() {
  havePose = false;
  headingFilter.reset();
  pitchFilter.reset();
  rollFilter.reset();
}

/** Feed one sensor reading in. Heading is kept continuous so filtering never sees a 360 jump. */
export function ingestLook(sample) {
  const t = (sample.t || performance.now()) / 1000;
  const lock = state.lock;
  rawHeading = havePose ? unwrapAngle(rawHeading, sample.heading) : sample.heading;
  rawRoll = havePose ? unwrapAngle(rawRoll, sample.roll) : sample.roll;
  const first = !havePose;
  havePose = true;
  rawPitch = sample.pitch;
  rawPole = !!sample.pole;
  lastSampleAt = t * 1000;
  applyPose(t);
  lock.absolute = !!sample.absolute;
  if (first && lock.pendingAnchor) {
    lock.pendingAnchor = false;
    lock.yaw0 = lock.heading;
    lock.pitch0 = lock.pitch;
  }
}

function applyPose(t) {
  const lock = state.lock;
  lock.heading = headingFilter.filter(rawHeading, t);
  lock.pitch = pitchFilter.filter(rawPitch, t);
  // Pointing at the floor or the sky there is no horizon to level against.
  if (!rawPole) lock.roll = rollFilter.filter(rawRoll, t);
}

/**
 * When the phone stops, the readings stop too, and the smoothing would be left
 * a degree short of where the phone really points. Keep easing toward the last
 * reading so cards finish their move instead of freezing just off their spot.
 */
function settlePose(now) {
  if (!havePose || now - lastSampleAt < QUIET_MS || now - lastSampleAt > 2000) return;
  const lock = state.lock;
  const left =
    Math.abs(rawHeading - lock.heading) + Math.abs(rawPitch - lock.pitch) + (rawPole ? 0 : Math.abs(rawRoll - lock.roll));
  if (left < 0.02) return;
  applyPose(now / 1000);
}

export function worldActive() {
  const lock = state.lock;
  return (
    !!state.settings.worldLock &&
    !state.settings.reducedMotion &&
    lock.available &&
    havePose &&
    (lock.status === "active" || lock.status === "calibrating")
  );
}

function startEase(yaw, pitch, now) {
  if (state.settings.reducedMotion) {
    ease.dur = 0;
    return;
  }
  ease.yaw = yaw;
  ease.pitch = pitch;
  ease.t0 = now;
  ease.dur = REANCHOR_MS;
}

/** Make the current look direction the room's straight-ahead. */
export function reanchor(now = performance.now()) {
  const lock = state.lock;
  if (worldActive()) {
    const yaw = wrap180(lock.heading - lock.yaw0);
    const pitch = lock.pitch - lock.pitch0;
    lock.yaw0 = lock.heading;
    lock.pitch0 = lock.pitch;
    startEase(yaw, pitch, now);
    lock.status = "calibrating";
    calibUntil = now + REANCHOR_MS + 60;
  } else {
    // Unwind to the nearest whole turn so the feed comes back the short way.
    const turns = Math.round(look.yaw / 360) * 360;
    look.targetYaw = turns;
    look.targetPitch = 0;
    if (state.settings.reducedMotion) {
      look.yaw = turns;
      look.pitch = 0;
    }
  }
  try {
    if (navigator.vibrate) navigator.vibrate(12);
  } catch (_) {}
}

/** Point the anchor at a known sensor heading, for example when a saved place opens. */
export function setAnchor(heading, pitch) {
  const lock = state.lock;
  if (Number.isFinite(heading)) lock.yaw0 = heading;
  if (Number.isFinite(pitch)) lock.pitch0 = pitch;
  lock.pendingAnchor = false;
}

/** Anchor on the very next reading. Used when the sensors have just been switched on. */
export function anchorOnNextReading() {
  state.lock.pendingAnchor = true;
  if (havePose) {
    state.lock.pendingAnchor = false;
    state.lock.yaw0 = state.lock.heading;
    state.lock.pitch0 = state.lock.pitch;
  }
}

export function lookHeld(on) {
  look.held = !!on;
  if (on) {
    look.vYaw = 0;
    look.vPitch = 0;
  }
}

/** Turn the virtual view by a number of degrees. `direct` skips easing, for a finger on the glass. */
export function lookBy(dYaw, dPitch = 0, direct = false) {
  look.targetYaw += dYaw;
  look.targetPitch = clamp(look.targetPitch + dPitch, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT);
  if (direct || state.settings.reducedMotion) {
    look.yaw = look.targetYaw;
    look.pitch = look.targetPitch;
  }
}

/** Ease the virtual view to face a room direction, the short way round. */
export function lookAt(az, el = 0) {
  const current = wrap180(look.yaw);
  look.targetYaw = look.yaw + wrap180(az - current);
  look.targetPitch = clamp(el, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT);
  if (state.settings.reducedMotion) {
    look.yaw = look.targetYaw;
    look.pitch = look.targetPitch;
  }
}

export function resetLook() {
  look.yaw = look.pitch = look.targetYaw = look.targetPitch = 0;
  look.vYaw = look.vPitch = look.hx = look.hy = 0;
  ease.dur = 0;
}

/** Advance the view one frame. Returns state.view. */
export function stepView(now = performance.now()) {
  const dt = lastStep ? clamp((now - lastStep) / 1000, 0, 0.1) : 0.016;
  lastStep = now;
  const view = state.view;
  const lock = state.lock;
  const reduced = !!state.settings.reducedMotion;

  if (lock.status === "calibrating" && now >= calibUntil) lock.status = "active";

  let yaw;
  let pitch;
  let roll = 0;

  if (worldActive()) {
    settlePose(now);
    yaw = wrap180(lock.heading - lock.yaw0);
    pitch = lock.pitch - lock.pitch0;
    const level = 1 - smoothstep(50, 75, Math.abs(lock.pitch));
    roll = clamp(wrap180(lock.roll), -ROLL_LIMIT, ROLL_LIMIT) * level;
    view.mode = "world";
  } else {
    if (reduced) {
      look.yaw = look.targetYaw;
      look.pitch = look.targetPitch;
      look.hx = look.hy = 0;
    } else {
      if (!look.held) {
        [look.yaw, look.vYaw] = smoothDamp(look.yaw, look.targetYaw, look.vYaw, 0.16, dt);
        [look.pitch, look.vPitch] = smoothDamp(look.pitch, look.targetPitch, look.vPitch, 0.16, dt);
      }
      const k = 1 - Math.exp(-dt * 7);
      look.hx += (state.pointerParallax.x - look.hx) * k;
      look.hy += (state.pointerParallax.y - look.hy) * k;
    }
    if (Math.abs(look.yaw) > 1440 && !look.held) {
      const turns = Math.round(look.yaw / 360) * 360;
      look.yaw -= turns;
      look.targetYaw -= turns;
    }
    yaw = wrap180(look.yaw + look.hx * 4);
    pitch = look.pitch - look.hy * 3;
    view.mode = reduced ? "static" : "look";
  }

  if (ease.dur > 0) {
    const p = (now - ease.t0) / ease.dur;
    if (p >= 1) {
      ease.dur = 0;
    } else {
      const left = 1 - easeOutCubic(p);
      yaw = wrap180(yaw + ease.yaw * left);
      pitch += ease.pitch * left;
    }
  }

  view.yaw = yaw;
  view.pitch = pitch;
  view.roll = roll;
  return view;
}

/** The room direction at the center of the screen, for pins and notes. */
export function gazeAngles() {
  return {
    az: Math.round(state.view.yaw * 10) / 10,
    el: Math.round(state.view.pitch * 10) / 10,
  };
}
