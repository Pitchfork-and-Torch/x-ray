/**
 * Touch, mouse, wheel, and keyboard for the room.
 *
 *  - Drag the backdrop to look around when motion sensors are not driving the view.
 *  - Pinch to change how far apart the depth layers sit.
 *  - Scrolling the stream stays native; a sideways drag on it turns the room.
 *    With a mouse, a vertical drag on the stream scrolls it.
 */
import { state, saveSettings } from "./state.js";
import { lookBy, lookHeld, worldActive } from "./sensors/fusion.js";
import { stageMetrics } from "./render/depth-stack.js";

const DRAG_START = 7;
const FLING_MIN = 40; // degrees per second
const FLING_GAIN = 0.22; // seconds of glide

function isControl(target) {
  return !!(
    target &&
    target.closest &&
    target.closest("button, a, input, textarea, select, label, [data-no-drag], .room-pin")
  );
}

export function bindGestures({ root, onDepthScale, onLook, onScrollFeed } = {}) {
  const stage = root || document.getElementById("arStage");
  if (!stage) return () => {};

  const pointers = new Map();
  let pinchStart = 0;
  let scaleStart = 1;
  let drag = null;
  let swallowClick = false;

  const canLook = () => !worldActive();

  function spread() {
    const pts = [...pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  function endDrag(fling) {
    if (!drag) return;
    const d = drag;
    drag = null;
    stage.classList.remove("is-dragging");
    lookHeld(false);
    if (d.active && fling && !state.settings.reducedMotion) {
      const v = d.vx;
      if (Math.abs(v) > FLING_MIN) lookBy(Math.max(-70, Math.min(70, v * FLING_GAIN)), 0);
    }
  }

  function onDown(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (isControl(e.target)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      endDrag(false);
      pinchStart = spread();
      scaleStart = state.settings.depthScale || 1;
      return;
    }
    if (pointers.size === 1) {
      const inFeed = !!e.target.closest("#feedScroll");
      drag = {
        id: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        x: e.clientX,
        y: e.clientY,
        t: e.timeStamp,
        vx: 0,
        active: false,
        // Inside the stream, vertical movement belongs to scrolling.
        horizontalOnly: inFeed,
      };
    }
  }

  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;

    if (pointers.size >= 2 && pinchStart > 0) {
      const next = Math.max(0.6, Math.min(1.6, scaleStart * (spread() / pinchStart)));
      if (Math.abs(next - (state.settings.depthScale || 1)) > 0.005) {
        state.settings.depthScale = next;
        onDepthScale?.(next);
      }
      return;
    }

    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      const tx = e.clientX - drag.x0;
      const ty = e.clientY - drag.y0;
      if (Math.hypot(tx, ty) < DRAG_START) return;
      if (drag.horizontalOnly && Math.abs(ty) > Math.abs(tx)) {
        // A finger scrolls the stream by itself. A mouse cannot, so its vertical drag scrolls it here.
        if (e.pointerType !== "mouse") {
          drag = null;
          return;
        }
        drag.scroll = true;
      } else if (!canLook()) {
        drag = null;
        return;
      }
      drag.active = true;
      stage.classList.add("is-dragging");
      if (!drag.scroll) lookHeld(true);
      try {
        stage.setPointerCapture(e.pointerId);
      } catch (_) {}
    }
    if (drag.scroll) {
      onScrollFeed?.(-dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.t = e.timeStamp;
      return;
    }
    const ppd = stageMetrics().ppd || 10;
    const dYaw = -dx / ppd;
    const dPitch = drag.horizontalOnly ? 0 : dy / ppd;
    lookBy(dYaw, dPitch, true);
    const dt = Math.max(1, e.timeStamp - drag.t) / 1000;
    drag.vx = drag.vx * 0.6 + (dYaw / dt) * 0.4;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.t = e.timeStamp;
    onLook?.();
  }

  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pinchStart > 0 && pointers.size < 2) {
      pinchStart = 0;
      saveSettings();
    }
    if (drag && drag.id === e.pointerId) {
      if (drag.active) {
        swallowClick = true;
        setTimeout(() => {
          swallowClick = false;
        }, 0);
      }
      // A finger that stopped before lifting should not fling.
      const stale = e.timeStamp - drag.t > 90;
      endDrag(e.type === "pointerup" && !stale);
    }
  }

  function onClickCapture(e) {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }

  function onMouseMove(e) {
    if (e.pointerType && e.pointerType !== "mouse") return;
    if (state.settings.reducedMotion || !canLook() || drag?.active) return;
    // Reaching for a control should not nudge the room.
    if (e.target.closest && e.target.closest(".chrome, .dock, .coach, .edge-hint")) return;
    const rect = stage.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    state.pointerParallax.x = Math.max(-1, Math.min(1, nx)) * 0.6;
    state.pointerParallax.y = Math.max(-1, Math.min(1, ny)) * 0.6;
  }

  function onLeave() {
    state.pointerParallax.x = 0;
    state.pointerParallax.y = 0;
  }

  function onWheel(e) {
    if (e.ctrlKey) return;
    if (e.target.closest && e.target.closest(".sheet, textarea, input")) return;
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (sideways) {
      if (!canLook()) return;
      e.preventDefault();
      const ppd = stageMetrics().ppd || 10;
      lookBy(e.deltaX / ppd, 0, true);
      onLook?.();
      return;
    }
    if (e.target.closest && e.target.closest("#feedScroll")) return;
    e.preventDefault();
    onScrollFeed?.(e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY);
  }

  stage.addEventListener("pointerdown", onDown);
  stage.addEventListener("pointermove", onMove);
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onUp);
  stage.addEventListener("click", onClickCapture, true);
  stage.addEventListener("pointermove", onMouseMove);
  stage.addEventListener("pointerleave", onLeave);
  stage.addEventListener("wheel", onWheel, { passive: false });

  return () => {
    stage.removeEventListener("pointerdown", onDown);
    stage.removeEventListener("pointermove", onMove);
    stage.removeEventListener("pointerup", onUp);
    stage.removeEventListener("pointercancel", onUp);
    stage.removeEventListener("click", onClickCapture, true);
    stage.removeEventListener("pointermove", onMouseMove);
    stage.removeEventListener("pointerleave", onLeave);
    stage.removeEventListener("wheel", onWheel);
  };
}
