/**
 * Shutter, Moments, the gallery, and the viewer.
 * Captures are made in this tab and kept in this browser's gallery only.
 */
import { state } from "../state.js";
import { t } from "../i18n.js";
import { captureBusy, captureMoment, captureStill, momentsSupported } from "../capture.js";
import { captureBlob, captureExtension, deleteCapture, listCaptures, putCapture } from "../gallery-idb.js";
import { $, announce, closeSheets, downloadBlob, onSheetClose, openSheet, sheetOpen, timeAgo, toast } from "../ui.js";
import { hub } from "../hub.js";

const RING = 226.2;
const HOLD_MS = 380;

let gridUrls = [];
let thumbUrl = "";
let viewerUrl = "";
let current = null;

function release(url) {
  if (url) URL.revokeObjectURL(url);
}

function clearGrid() {
  gridUrls.forEach(release);
  gridUrls = [];
}

function sizeText(bytes) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileName(item) {
  const d = new Date(item.createdAt || Date.now());
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `xray-${stamp}.${captureExtension(item)}`;
}

async function safeList() {
  try {
    return await listCaptures();
  } catch (_) {
    return [];
  }
}

/** Show the newest capture on the gallery button. */
export async function refreshGalleryThumb(pop = false) {
  const items = await safeList();
  state.galleryCount = items.length;
  const thumb = $("#galleryThumb");
  if (thumb) {
    const blob = items.length ? captureBlob(items[0], "thumb") : null;
    const usable = blob && blob.type.startsWith("image/");
    release(thumbUrl);
    thumbUrl = usable ? URL.createObjectURL(blob) : "";
    thumb.style.backgroundImage = thumbUrl ? `url("${thumbUrl}")` : "";
    thumb.classList.toggle("has-image", !!thumbUrl);
    if (pop && thumbUrl) {
      thumb.classList.remove("is-new");
      void thumb.offsetWidth;
      thumb.classList.add("is-new");
    }
  }
  const btn = $("#btnGallery");
  if (btn) btn.setAttribute("aria-label", items.length ? `Gallery, ${items.length} saved` : "Gallery");
  hub.updatePulse();
  return items;
}

async function renderGallery() {
  const grid = $("#galleryGrid");
  if (!grid) return;
  const items = await refreshGalleryThumb();
  clearGrid();
  grid.textContent = "";
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = t(state, "emptyGallery");
    grid.appendChild(empty);
    return;
  }
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "gallery-item";
    const isMoment = item.kind === "moment";
    btn.setAttribute("aria-label", `${isMoment ? "Moment" : "Still"}, ${timeAgo(item.createdAt)}`);
    const blob = captureBlob(item, "thumb");
    if (blob && blob.type.startsWith("image/")) {
      const url = URL.createObjectURL(blob);
      gridUrls.push(url);
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      btn.appendChild(img);
    }
    if (isMoment) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = item.seconds ? `MOMENT ${item.seconds}s` : "MOMENT";
      btn.appendChild(tag);
    }
    btn.addEventListener("click", () => openViewer(item));
    grid.appendChild(btn);
  }
}

export async function openGallery() {
  await renderGallery();
  openSheet("gallerySheet");
}

function clearViewer() {
  const video = $("#captureVideo");
  const img = $("#captureImg");
  if (video) {
    try {
      video.pause();
    } catch (_) {}
    video.removeAttribute("src");
    video.load?.();
    video.hidden = true;
  }
  if (img) {
    img.removeAttribute("src");
    img.hidden = true;
  }
  release(viewerUrl);
  viewerUrl = "";
  current = null;
}

function canShareFiles(file) {
  try {
    return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
  } catch (_) {
    return false;
  }
}

function asFile(item) {
  const blob = captureBlob(item);
  if (!blob) return null;
  try {
    return new File([blob], fileName(item), { type: blob.type || item.mime || "application/octet-stream" });
  } catch (_) {
    return null;
  }
}

export function openViewer(item) {
  const blob = captureBlob(item);
  if (!blob) {
    toast("That capture could not be opened.");
    return;
  }
  openSheet("captureSheet");
  clearViewer();
  current = item;
  viewerUrl = URL.createObjectURL(blob);
  const isMoment = item.kind === "moment";
  const video = $("#captureVideo");
  const img = $("#captureImg");
  if (isMoment && video) {
    video.src = viewerUrl;
    video.muted = true;
    video.hidden = false;
    video.play().catch(() => {});
  } else if (img) {
    img.src = viewerUrl;
    img.hidden = false;
  }
  const bits = [
    isMoment ? (item.seconds ? `Moment, ${item.seconds} seconds` : "Moment") : "Still",
    item.w && item.h ? `${item.w} x ${item.h}` : "",
    sizeText(blob.size),
    timeAgo(item.createdAt),
  ].filter(Boolean);
  const meta = $("#captureMeta");
  if (meta) meta.textContent = bits.join(" - ");
  const title = $("#captureSheet-title");
  if (title) title.textContent = isMoment ? "Moment" : "Still";
  const share = $("#btnShare");
  if (share) {
    const file = asFile(item);
    share.hidden = !(file && canShareFiles(file));
  }
}

async function shareCurrent() {
  if (!current) return;
  const file = asFile(current);
  if (!file || !canShareFiles(file)) {
    toast("Sharing files is not available here. Use Download.");
    return;
  }
  try {
    await navigator.share({ files: [file], title: "X-Ray" });
    toast(t(state, "toastShare"));
  } catch (_) {
    /* the share sheet was dismissed */
  }
}

async function deleteCurrent() {
  const item = current;
  if (!item) return;
  try {
    await deleteCapture(item.id);
  } catch (_) {
    toast("Could not delete that capture.");
    return;
  }
  const left = await refreshGalleryThumb();
  if (left.length) await openGallery();
  else closeSheets();
  toast("Deleted from this device", {
    action: "Undo",
    onAction: async () => {
      try {
        await putCapture(item);
      } catch (_) {
        toast("Could not restore that capture.");
        return;
      }
      await refreshGalleryThumb(true);
      if (sheetOpen() === "gallerySheet") await renderGallery();
    },
  });
}

function flash() {
  if (state.settings.reducedMotion) return;
  const el = $("#captureFlash");
  if (!el) return;
  el.classList.remove("is-on");
  void el.offsetWidth;
  el.classList.add("is-on");
}

function saved(record, message) {
  void refreshGalleryThumb(true);
  announce(message);
  toast(message, { action: "View", onAction: () => openViewer(record) });
}

export async function takeStill() {
  if (!state.arOpen || captureBusy()) return;
  const shutter = $("#btnCapture");
  shutter?.classList.add("is-busy");
  flash();
  try {
    if (navigator.vibrate) navigator.vibrate(10);
  } catch (_) {}
  try {
    const record = await captureStill();
    if (record) saved(record, t(state, "toastCap"));
  } catch (_) {
    toast("Could not save that capture. Storage may be full.");
  } finally {
    shutter?.classList.remove("is-busy");
  }
}

function setRecording(on, seconds) {
  $("#arStage")?.classList.toggle("is-recording", on);
  $("#btnCapture")?.classList.toggle("is-recording", on);
  $("#btnMoment")?.classList.toggle("is-recording", on);
  const badge = $("#recBadge");
  if (badge) badge.hidden = !on;
  const ring = $("#shutterProgress");
  if (ring) ring.style.strokeDashoffset = String(RING);
  if (on) {
    const text = $("#recText");
    if (text) text.textContent = `REC ${seconds}s`;
  }
}

export async function takeMoment() {
  if (!state.arOpen || captureBusy()) return;
  if (!momentsSupported()) {
    toast("Moments are not supported in this browser. Stills still work.");
    return;
  }
  const seconds = Number(state.settings.momentSeconds) === 5 ? 5 : 3;
  const ring = $("#shutterProgress");
  const text = $("#recText");
  let shown = -1;
  setRecording(true, seconds);
  announce(t(state, "recording"));
  try {
    const record = await captureMoment(seconds, (p) => {
      if (ring) ring.style.strokeDashoffset = String(RING * (1 - p));
      const left = Math.max(0, Math.ceil(seconds * (1 - p)));
      if (left !== shown && text) {
        shown = left;
        text.textContent = `REC ${left}s`;
      }
    });
    if (record) saved(record, t(state, "toastMoment"));
  } catch (_) {
    toast("Could not record that Moment.");
  } finally {
    setRecording(false, seconds);
  }
}

export function bindCaptures() {
  const shutter = $("#btnCapture");
  if (shutter) {
    // Tap for a still. Hold for a Moment.
    let holdTimer = 0;
    let held = false;
    const cancel = () => {
      clearTimeout(holdTimer);
      holdTimer = 0;
    };
    shutter.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      held = false;
      cancel();
      if (!momentsSupported()) return;
      holdTimer = setTimeout(() => {
        held = true;
        void takeMoment();
      }, HOLD_MS);
    });
    shutter.addEventListener("pointerup", cancel);
    shutter.addEventListener("pointerleave", cancel);
    shutter.addEventListener("pointercancel", cancel);
    shutter.addEventListener("contextmenu", (e) => e.preventDefault());
    shutter.addEventListener("click", () => {
      if (held) {
        held = false;
        return;
      }
      void takeStill();
    });
  }

  const moment = $("#btnMoment");
  if (moment) {
    if (!momentsSupported()) moment.hidden = true;
    moment.addEventListener("click", () => void takeMoment());
  }

  $("#btnGallery")?.addEventListener("click", () => void openGallery());
  $("#btnViewerGallery")?.addEventListener("click", () => void openGallery());
  $("#btnDownload")?.addEventListener("click", () => {
    if (!current) return;
    const blob = captureBlob(current);
    if (blob) downloadBlob(blob, fileName(current));
  });
  $("#btnShare")?.addEventListener("click", () => void shareCurrent());
  $("#btnDeleteCapture")?.addEventListener("click", () => void deleteCurrent());

  onSheetClose((id) => {
    if (id === "captureSheet") clearViewer();
    if (id === "gallerySheet") clearGrid();
  });
}
