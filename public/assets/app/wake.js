/**
 * Keep the screen on while the room is open, so a phone does not dim and lock
 * mid-walk. The browser drops the hold by itself whenever the tab is hidden,
 * so it has to be asked for again each time the tab comes back.
 */
let lock = null;
let asking = false;

export function wakeSupported() {
  return typeof navigator !== "undefined" && "wakeLock" in navigator;
}

export async function holdAwake() {
  if (!wakeSupported() || lock || asking || document.hidden) return false;
  asking = true;
  try {
    const next = await navigator.wakeLock.request("screen");
    next.addEventListener("release", () => {
      if (lock === next) lock = null;
    });
    lock = next;
    return true;
  } catch (_) {
    // Low battery, or the browser said no. The room works the same without it.
    return false;
  } finally {
    asking = false;
  }
}

export function letSleep() {
  const held = lock;
  lock = null;
  if (held) held.release().catch(() => {});
}

export function awake() {
  return !!lock;
}
