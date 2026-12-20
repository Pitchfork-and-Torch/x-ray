/**
 * Room angles to stage pixels. No DOM.
 *
 * A pin lives at an azimuth and elevation relative to the anchor. The view is
 * where the camera looks relative to that same anchor. Two models:
 *
 *  - "lens" matches a real camera (rectilinear), so pins sit still against live video.
 *  - "arc" is linear in angle and matches the painted demo scenes, which wrap 360 degrees.
 */
import { wrap180 } from "../sensors/pose.js";

const RAD = Math.PI / 180;

/** Field of view along the long side of a typical phone main camera, in degrees. */
export const CAMERA_LONG_FOV = 66;

/**
 * Focal length in stage pixels for media that covers the stage (object-fit: cover).
 * Without media dimensions a 16:9 frame along the stage's long side is assumed.
 */
export function focalLength(stageW, stageH, mediaW, mediaH, longFov = CAMERA_LONG_FOV) {
  const w = Math.max(1, Number(stageW) || 0);
  const h = Math.max(1, Number(stageH) || 0);
  let mw = Number(mediaW) || 0;
  let mh = Number(mediaH) || 0;
  if (!(mw > 0 && mh > 0)) {
    mw = w >= h ? 16 : 9;
    mh = w >= h ? 9 : 16;
  }
  const cover = Math.max(w / mw, h / mh);
  const longPx = Math.max(mw, mh) * cover;
  return longPx / 2 / Math.tan((longFov * RAD) / 2);
}

/** Stage pixels per degree at the center of the view. */
export function pxPerDegree(f) {
  return f * RAD;
}

/**
 * Project a room direction into stage pixels, measured from the stage center
 * (x right, y down). `front` is false when the direction is behind the camera
 * or too far round to draw. `bearing` is the signed turn needed to face it.
 */
export function project(az, el, view, f, model = "arc") {
  const bearing = wrap180((Number(az) || 0) - (view.yaw || 0));
  const elevation = Number(el) || 0;
  const pitch = view.pitch || 0;

  if (model !== "lens") {
    return {
      x: f * bearing * RAD,
      y: -f * (elevation - pitch) * RAD,
      front: Math.abs(bearing) < 120,
      bearing,
      lift: elevation - pitch,
    };
  }

  const b = bearing * RAD;
  const e = elevation * RAD;
  const p = pitch * RAD;
  const dx = Math.cos(e) * Math.sin(b);
  const dy = Math.sin(e);
  const dz = Math.cos(e) * Math.cos(b);
  const y1 = dy * Math.cos(p) - dz * Math.sin(p);
  const z1 = dy * Math.sin(p) + dz * Math.cos(p);
  if (z1 <= 0.12) {
    return { x: 0, y: 0, front: false, bearing, lift: elevation - pitch };
  }
  return {
    x: (f * dx) / z1,
    y: (-f * y1) / z1,
    front: true,
    bearing,
    lift: elevation - pitch,
  };
}

/**
 * Where to park a hint for something outside the view.
 * Returns null while the point is inside the safe box.
 */
export function edgeHint(point, halfW, halfH, inset = 0) {
  const limitX = halfW - inset;
  const inside = point.front && Math.abs(point.x) <= limitX && Math.abs(point.y) <= halfH;
  if (inside) return null;
  const side = point.bearing < 0 ? "left" : "right";
  const y = point.front ? point.y : -point.lift * RAD * halfH;
  const t = Math.max(-1, Math.min(1, y / (halfH || 1)));
  return { side, t, degrees: Math.round(Math.abs(point.bearing)) };
}

/** Depth cues per plane: scale, opacity, and how much a plane shifts when the view moves. */
export function planeDepth(plane, spread = 1) {
  const s = Math.max(0.6, Math.min(1.6, Number(spread) || 1));
  if (plane === "near") return { scale: 1, opacity: 1, gain: 1 + 0.1 * s, z: 2 };
  if (plane === "far") return { scale: 1 - 0.1 * s, opacity: 0.8, gain: 1 - 0.1 * s, z: 0 };
  return { scale: 1 - 0.045 * s, opacity: 0.92, gain: 1, z: 1 };
}
