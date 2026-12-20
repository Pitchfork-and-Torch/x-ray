/**
 * The rear camera, shown on the stage and nowhere else. The stream is only ever
 * attached to the on-page video element.
 *
 * Phones interrupt cameras: a call comes in, the tab goes to the background,
 * another app takes the lens. checkCamera() puts the picture back when it can
 * and says so when it cannot.
 */
import { state } from "./state.js";

let dropped = () => {};
let busy = null;

/** Be told when the camera stops without being asked to. */
export function onCameraDrop(fn) {
  dropped = typeof fn === "function" ? fn : () => {};
}

export function stopCamera() {
  if (state.stream) {
    state.stream.getTracks().forEach((tr) => tr.stop());
    state.stream = null;
  }
  const video = document.getElementById("arVideo");
  if (video) {
    video.srcObject = null;
    video.hidden = true;
  }
}

const WANTED = [
  { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
  { facingMode: { ideal: "environment" } },
  // Some cameras refuse every hint. Any camera is better than none.
  true,
];

async function openStream() {
  let last = null;
  for (const video of WANTED) {
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ audio: false, video }) };
    } catch (err) {
      last = err;
      const name = err && err.name;
      // Only a camera that cannot meet the request is worth asking again, more loosely.
      if (name !== "OverconstrainedError" && name !== "ConstraintNotSatisfiedError") break;
    }
  }
  return { error: last };
}

/** Ask for the rear camera and show it on the stage. */
export async function startCamera() {
  stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    state.cameraPerm = "unsupported";
    return { ok: false, reason: "unsupported" };
  }
  const { stream, error } = await openStream();
  if (!stream) {
    const name = error && error.name;
    const missing = name === "NotFoundError" || name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError";
    const inUse = name === "NotReadableError" || name === "AbortError";
    state.cameraPerm = missing ? "no camera" : inUse ? "in use" : "denied";
    return { ok: false, reason: missing ? "missing" : inUse ? "busy" : "denied" };
  }
  state.stream = stream;
  state.cameraPerm = "granted";
  const video = document.getElementById("arVideo");
  if (!video) {
    stopCamera();
    return { ok: false, reason: "unsupported" };
  }
  // Inline and muted, or a phone will refuse to play it without a tap.
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  video.hidden = false;
  await video.play().catch(() => {});
  for (const track of stream.getVideoTracks()) {
    // Fires when the system takes the camera away. Calling stop() ourselves does not fire it.
    track.addEventListener("ended", () => {
      if (state.stream === stream) dropped();
    });
    // A paused camera comes back muted, then unmutes. The video needs a nudge to follow.
    track.addEventListener("unmute", () => {
      if (state.stream === stream && video.paused) video.play().catch(() => {});
    });
  }
  return { ok: true, stream };
}

/**
 * Make sure the camera picture is still running.
 * Returns "ok", "restarted" (a new stream was opened), or "lost".
 */
export function checkCamera() {
  if (busy) return busy;
  busy = (async () => {
    const video = document.getElementById("arVideo");
    const track = state.stream && state.stream.getVideoTracks()[0];
    if (!video || !track || track.readyState === "ended") {
      const again = await startCamera();
      return again.ok ? "restarted" : "lost";
    }
    if (video.paused || video.ended) await video.play().catch(() => {});
    return "ok";
  })().finally(() => {
    busy = null;
  });
  return busy;
}
