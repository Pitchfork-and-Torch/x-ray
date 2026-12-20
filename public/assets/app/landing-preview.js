/**
 * The small live room on the landing page. It uses the same painted scene and
 * the same projection as the real room, so what you see is what you step into.
 */
import { state } from "./state.js";
import { DEMO_POSTS } from "./demo-posts.js";
import { project, pxPerDegree } from "./render/projection.js";
import { paintScene, scenePlacement } from "./render/scenes.js";

const DETAIL = 5;
const FOV_TALL = 62;

let canvas = null;
let room = null;
let scene = null;
let chips = [];
let raf = 0;
let running = false;
let onScreen = true;
let size = { w: 0, h: 0, ppd: 8, f: 460 };
let t0 = 0;
let hover = 0;
let hoverTarget = 0;

function chip(post, az, el, pin) {
  const node = document.createElement("span");
  node.className = "float-chip" + (pin ? " is-pin" : "");
  const handle = document.createElement("span");
  handle.className = "handle";
  handle.textContent = pin ? `${post.handle} - pinned` : post.handle;
  const body = document.createElement("span");
  body.className = "body";
  body.textContent = post.body.length > 84 ? post.body.slice(0, 82).trimEnd() + "..." : post.body;
  node.append(handle, body);
  room.appendChild(node);
  return { node, az, el, gain: pin ? 1 : 1.08 };
}

function build() {
  room.textContent = "";
  const stream = DEMO_POSTS.filter((p) => !p.pinned);
  const pinned = DEMO_POSTS.filter((p) => p.pinned);
  chips = [];
  if (stream[0]) chips.push(chip(stream[0], 0, 9, false));
  if (stream[1]) chips.push(chip(stream[1], 0, -7, false));
  if (pinned[0]) chips.push(chip(pinned[0], 44, 5, true));
  if (pinned[2]) chips.push(chip(pinned[2], -44, -1, true));
}

function measure() {
  const box = canvas.parentElement;
  size.w = box.clientWidth;
  size.h = box.clientHeight;
  size.ppd = size.h / FOV_TALL;
  size.f = size.ppd / (Math.PI / 180);
}

function frame(now) {
  raf = 0;
  if (!running) return;
  if (!t0) t0 = now;
  const t = (now - t0) / 1000;
  hover += (hoverTarget - hover) * 0.08;
  const still = state.settings.reducedMotion;
  const view = {
    yaw: still ? 12 : 30 * Math.sin(t * 0.32) + hover * 14,
    pitch: still ? 0 : 1.6 * Math.sin(t * 0.5),
  };
  const place = scenePlacement(scene.g, view, size.ppd);
  canvas.style.transform = `translate3d(${(-place.cx * place.scale).toFixed(1)}px,${(-place.cy * place.scale).toFixed(1)}px,0) scale(${place.scale.toFixed(4)})`;
  for (const c of chips) {
    const p = project(c.az, c.el, view, size.f, "arc");
    c.node.style.transform = `translate3d(${(p.x * c.gain).toFixed(1)}px,${(p.y * c.gain).toFixed(1)}px,0) translate(-50%,-50%)`;
  }
  if (!still && onScreen && !document.hidden) raf = requestAnimationFrame(frame);
}

function kick() {
  if (running && !raf) raf = requestAnimationFrame(frame);
}

/** Start, or restart, the preview. Safe to call more than once. */
export function startPreview() {
  canvas = document.getElementById("previewScene");
  room = document.getElementById("previewRoom");
  if (!canvas || !room || state.arOpen) return;
  const id = state.settings.scene || "studio";
  if (!scene || scene.id !== id || !canvas.width) scene = paintScene(canvas, id, DETAIL);
  if (!chips.length) build();
  measure();
  if (!size.h) return;
  running = true;
  kick();
}

/** Stop drawing and give the scene's memory back while the real room is open. */
export function stopPreview() {
  running = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  scene = null;
}

export function bindPreview(onOpen) {
  const btn = document.getElementById("landingPreview");
  if (!btn) return;
  btn.addEventListener("click", () => onOpen());
  btn.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const r = btn.getBoundingClientRect();
    hoverTarget = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2;
  });
  btn.addEventListener("pointerleave", () => {
    hoverTarget = 0;
  });
  if (typeof IntersectionObserver !== "undefined") {
    new IntersectionObserver((entries) => {
      onScreen = entries.some((entry) => entry.isIntersecting);
      if (onScreen) kick();
    }).observe(btn);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) kick();
  });
  window.addEventListener("resize", () => {
    if (!running) return;
    measure();
    kick();
  });
  // Paint after the page has had a chance to show itself.
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 120));
  idle(() => startPreview());
}
