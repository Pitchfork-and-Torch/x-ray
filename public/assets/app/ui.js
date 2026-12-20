/** Small shared UI pieces: lookups, toast, sheets, and screen reader announcements. */
import { state } from "./state.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ---------- toast ---------- */

let toastTimer = 0;
let toastHandler = null;

/**
 * Show a short message. Pass { action, onAction } for a one-tap follow-up such
 * as Undo or View; the toast then stays a little longer.
 */
export function toast(message, opts = {}) {
  const el = $("#toast");
  const text = $("#toastText");
  const btn = $("#toastAction");
  if (!el || !text) return;
  text.textContent = message;
  toastHandler = typeof opts.onAction === "function" ? opts.onAction : null;
  if (btn) {
    btn.hidden = !(opts.action && toastHandler);
    btn.textContent = opts.action || "";
  }
  el.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, opts.duration || (toastHandler ? 6000 : 2600));
}

export function hideToast() {
  clearTimeout(toastTimer);
  $("#toast")?.classList.remove("is-on");
  toastHandler = null;
}

function bindToast() {
  $("#toastAction")?.addEventListener("click", () => {
    const run = toastHandler;
    hideToast();
    run?.();
  });
}

/* ---------- announcements ---------- */

export function announce(message) {
  const live = $("#lockLive");
  if (!live || !message) return;
  live.textContent = "";
  requestAnimationFrame(() => {
    live.textContent = message;
  });
}

/* ---------- sheets ---------- */

let returnFocus = null;
let openId = "";
const closeListeners = new Set();

export function onSheetClose(fn) {
  closeListeners.add(fn);
}

export function sheetOpen() {
  return openId;
}

function setBackgroundInert(on) {
  for (const id of ["landing", "arRoot"]) {
    const el = document.getElementById(id);
    if (!el) continue;
    // The landing page stays inert while the room covers it.
    const inert = on || (id === "landing" && state.arOpen);
    if (inert) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }
  document.documentElement.classList.toggle("sheet-open", on);
}

export function syncInert() {
  setBackgroundInert(!!openId);
}

function focusables(root) {
  return $$(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    root,
  ).filter((el) => !el.hidden && el.offsetParent !== null);
}

export function openSheet(id, opts = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const prev = document.activeElement;
  const keep = openId ? returnFocus : prev && prev !== document.body ? prev : null;
  if (openId && openId !== id) closeSheets({ restore: false });
  returnFocus = keep;
  openId = id;
  el.classList.add("is-open");
  el.setAttribute("aria-hidden", "false");
  setBackgroundInert(true);
  const sheet = el.querySelector(".sheet");
  const body = el.querySelector(".sheet-body");
  if (body) body.scrollTop = 0;
  if (sheet) {
    sheet.style.transform = "";
    const target = opts.focus ? el.querySelector(opts.focus) : null;
    (target || sheet).focus({ preventScroll: true });
  }
}

export function closeSheets(opts = {}) {
  const was = openId;
  $$(".sheet-backdrop.is-open").forEach((el) => {
    el.classList.remove("is-open");
    el.setAttribute("aria-hidden", "true");
    const sheet = el.querySelector(".sheet");
    if (sheet) sheet.style.transform = "";
  });
  openId = "";
  setBackgroundInert(false);
  const back = returnFocus;
  returnFocus = null;
  if (was) closeListeners.forEach((fn) => fn(was));
  if (opts.restore !== false && back && typeof back.focus === "function" && document.contains(back)) {
    back.focus({ preventScroll: true });
  }
}

function bindSheets() {
  $$("[data-close-sheet]").forEach((btn) => btn.addEventListener("click", () => closeSheets()));
  $$(".sheet-backdrop").forEach((backdrop) => {
    let downOnBackdrop = false;
    backdrop.addEventListener("pointerdown", (e) => {
      downOnBackdrop = e.target === backdrop;
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop && downOnBackdrop) closeSheets();
    });

    // Keep Tab inside the open sheet.
    backdrop.addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      const sheet = backdrop.querySelector(".sheet");
      const list = focusables(sheet);
      if (!list.length) {
        e.preventDefault();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === sheet)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    });

    // Drag the header down to dismiss.
    const sheet = backdrop.querySelector(".sheet");
    const head = backdrop.querySelector(".sheet-head");
    const grip = backdrop.querySelector(".sheet-grip");
    let startY = 0;
    let dy = 0;
    let dragging = false;
    const down = (e) => {
      if (e.target.closest("button")) return;
      dragging = true;
      startY = e.clientY;
      dy = 0;
      sheet.style.transition = "none";
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (_) {}
    };
    const move = (e) => {
      if (!dragging) return;
      dy = Math.max(0, e.clientY - startY);
      sheet.style.transform = `translateY(${dy}px)`;
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      sheet.style.transition = "";
      if (dy > 90) closeSheets();
      else sheet.style.transform = "";
    };
    for (const handle of [head, grip]) {
      if (!handle) continue;
      handle.addEventListener("pointerdown", down);
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    }
  });
}

export function bindUi() {
  bindToast();
  bindSheets();
}

/* ---------- small helpers ---------- */

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }
}

export function timeAgo(then, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Number(then || 0)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
