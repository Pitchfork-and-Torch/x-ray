import { state } from "./state.js";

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

/**
 * Ask for the rear camera and show it on the stage. The stream is only ever
 * attached to the on-page video element.
 */
export async function startCamera() {
  stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    state.cameraPerm = "unsupported";
    return { ok: false, reason: "unsupported" };
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
  } catch (err) {
    const name = err && err.name;
    const missing = name === "NotFoundError" || name === "OverconstrainedError";
    const busy = name === "NotReadableError" || name === "AbortError";
    state.cameraPerm = missing ? "no camera" : busy ? "in use" : "denied";
    return { ok: false, reason: missing ? "missing" : busy ? "busy" : "denied" };
  }
  state.stream = stream;
  state.cameraPerm = "granted";
  const video = document.getElementById("arVideo");
  if (!video) {
    stopCamera();
    return { ok: false, reason: "unsupported" };
  }
  video.srcObject = stream;
  video.hidden = false;
  await video.play().catch(() => {});
  return { ok: true, stream };
}
