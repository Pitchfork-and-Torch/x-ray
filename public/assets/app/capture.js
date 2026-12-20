/**
 * Stills and Moments. Everything is drawn into a canvas in this tab and saved
 * to the local gallery. Nothing here touches the network.
 */
import { state } from "./state.js";
import { putCapture } from "./gallery-idb.js";
import { backdrop, stageMetrics } from "./render/depth-stack.js";
import { glassAlpha, textShadowStrength } from "./ambient.js";

const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
let busy = false;

export function captureBusy() {
  return busy;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function wrapText(ctx, text, x, y, maxW, lineH, maxLines) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  let line = "";
  let lines = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + " " + words[i] : words[i];
    if (ctx.measureText(test).width > maxW && line) {
      lines++;
      const last = lines >= maxLines;
      ctx.fillText(last ? line.replace(/\s*\S*$/, "") + "..." : line, x, y + (lines - 1) * lineH);
      if (last) return;
      line = words[i];
    } else line = test;
  }
  if (line && lines < maxLines) ctx.fillText(line, x, y + lines * lineH);
}

function fitText(ctx, text, maxW) {
  let out = String(text || "");
  if (ctx.measureText(out).width <= maxW) return out;
  while (out.length > 1 && ctx.measureText(out + "...").width > maxW) out = out.slice(0, -1);
  return out + "...";
}

/** Snapshot what the cards look like right now, so a Moment can redraw them cheaply. */
function readCards(stage) {
  const stageRect = stage.getBoundingClientRect();
  const parkedDim = document.getElementById("feedColumn")?.classList.contains("is-parked") ? 0.55 : 1;
  const out = [];
  const nodes = stage.querySelectorAll("#feedInner .post-card.is-visible, #roomLayer .room-pin:not(.is-off)");
  nodes.forEach((node) => {
    const box = node.classList.contains("room-pin") ? node.querySelector(".pin-card") || node : node;
    const r = box.getBoundingClientRect();
    if (r.width < 2 || r.bottom < stageRect.top || r.top > stageRect.bottom) return;
    if (r.right < stageRect.left || r.left > stageRect.right) return;
    const pin = node.classList.contains("room-pin");
    const head = node.querySelector(".post-head");
    const body = node.querySelector(".post-body");
    const bodyRect = body ? body.getBoundingClientRect() : null;
    const tiles = [];
    node.querySelectorAll(".media-item, .post-quote").forEach((tile) => {
      const t = tile.getBoundingClientRect();
      if (t.width > 2 && t.height > 2) tiles.push({ x: t.left - r.left, y: t.top - r.top, w: t.width, h: t.height });
    });
    out.push({
      headDy: head ? head.getBoundingClientRect().top - r.top : null,
      bodyDy: bodyRect ? bodyRect.top - r.top : null,
      bodyH: bodyRect ? bodyRect.height : 0,
      tiles,
      x: r.left - stageRect.left,
      y: r.top - stageRect.top,
      w: r.width,
      h: r.height,
      scale: r.width / Math.max(1, box.offsetWidth),
      opacity: pin ? 1 : parkedDim,
      chip: node.classList.contains("is-chip"),
      pin,
      ghost: node.classList.contains("is-ghost"),
      note: node.classList.contains("is-note"),
      focused: node.classList.contains("is-focused"),
      name: node.querySelector(".name")?.textContent || "",
      handle: node.querySelector(".handle")?.textContent || "",
      initials: node.querySelector(".avatar")?.textContent || "",
      hue: Number(node.querySelector(".avatar")?.style.getPropertyValue("--hue")) || 205,
      body: node.querySelector(".post-body")?.textContent || "",
    });
  });
  return out;
}

function drawCard(ctx, c, k) {
  const s = c.scale * k;
  const x = c.x * k;
  const y = c.y * k;
  const w = c.w * k;
  const h = c.h * k;
  const root = document.documentElement.classList;
  const bright = root.contains("bright-scene");
  // Ghost mode shows bare text, so a capture does too.
  const bare = root.contains("ghost-mode") && !c.chip;
  const edge = textShadowStrength();
  ctx.save();
  ctx.globalAlpha = c.opacity;
  roundRect(ctx, x, y, w, h, (c.chip ? 22 : 16) * s);
  if (!bare) {
    ctx.fillStyle = `rgba(12,14,18,${Math.min(0.97, glassAlpha() + (c.pin ? 0.08 : 0)).toFixed(3)})`;
    ctx.fill();
  }
  ctx.lineWidth = Math.max(1, 1.2 * s);
  ctx.strokeStyle = c.focused
    ? "rgba(29,155,240,0.95)"
    : c.ghost
      ? "rgba(255,255,255,0.45)"
      : c.note
        ? "rgba(245,165,36,0.6)"
        : c.pin
          ? "rgba(0,186,124,0.6)"
          : "rgba(255,255,255,0.16)";
  if (c.ghost) ctx.setLineDash([5 * s, 4 * s]);
  if (!bare || c.focused || c.pin) ctx.stroke();
  ctx.setLineDash([]);
  ctx.clip();

  const pad = (c.chip ? 8 : 14) * s;
  const av = (c.chip ? 24 : 34) * s;
  const headTop = c.headDy != null && !c.chip ? y + c.headDy * k : y + pad;
  for (const tile of c.tiles || []) {
    roundRect(ctx, x + tile.x * k, y + tile.y * k, tile.w * k, tile.h * k, 12 * s);
    ctx.fillStyle = "rgba(255,255,255,0.1)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.stroke();
  }
  if (edge > 0) {
    // The same dark edge the page draws behind text, so captures match the screen.
    ctx.shadowColor = `rgba(0,0,0,${(0.92 * edge).toFixed(3)})`;
    ctx.shadowBlur = 5 * s;
    ctx.shadowOffsetY = 1 * s;
  }
  ctx.fillStyle = `hsl(${c.hue} 55% 42%)`;
  ctx.beginPath();
  ctx.arc(x + pad + av / 2, headTop + av / 2, av / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${(c.chip ? 10 : 12) * s}px ${FONT}`;
  ctx.fillText(c.initials.trim(), x + pad + av / 2, headTop + av / 2 + 0.5 * s);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  const tx = x + pad + av + 10 * s;
  const tw = w - (tx - x) - pad;
  if (c.chip) {
    ctx.fillStyle = "#e7e9ea";
    ctx.font = `600 ${12 * s}px ${FONT}`;
    ctx.fillText(fitText(ctx, c.handle, tw), tx, y + h / 2 + 4 * s);
  } else {
    ctx.fillStyle = "#e7e9ea";
    ctx.font = `700 ${14 * s}px ${FONT}`;
    ctx.fillText(fitText(ctx, c.name, tw), tx, headTop + 14 * s);
    ctx.fillStyle = bright ? "#bec7d0" : "#8b98a5";
    ctx.font = `500 ${12.5 * s}px ${FONT}`;
    ctx.fillText(fitText(ctx, c.handle, tw), tx, headTop + 30 * s);
    ctx.fillStyle = "#e7e9ea";
    ctx.font = `400 ${(c.pin ? 13 : 15) * s}px ${FONT}`;
    const lineH = (c.pin ? 18 : 21) * s;
    const top = c.bodyDy != null ? y + c.bodyDy * k + lineH * 0.76 : headTop + av + 22 * s;
    const room = c.bodyH ? Math.round((c.bodyH * k) / lineH) : Math.floor((y + h - pad - top + lineH) / lineH);
    wrapText(ctx, c.body, x + pad, top, w - pad * 2, lineH, Math.max(1, Math.min(room, c.pin ? 12 : 14)));
  }
  ctx.restore();
}

function drawBackdrop(ctx, W, H) {
  const bd = backdrop();
  ctx.fillStyle = "#05070a";
  ctx.fillRect(0, 0, W, H);
  if (!bd) return;
  if (bd.top) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, bd.top);
    g.addColorStop(1, bd.bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  try {
    if (bd.roll) {
      // Draw a wider slice so the corners stay covered once it is tilted level.
      const grow = 1.6;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate((-bd.roll * Math.PI) / 180);
      ctx.drawImage(
        bd.source,
        bd.sx - (bd.sw * (grow - 1)) / 2,
        bd.sy - (bd.sh * (grow - 1)) / 2,
        bd.sw * grow,
        bd.sh * grow,
        (-W * grow) / 2,
        (-H * grow) / 2,
        W * grow,
        H * grow,
      );
      ctx.restore();
    } else {
      ctx.drawImage(bd.source, bd.sx, bd.sy, bd.sw, bd.sh, 0, 0, W, H);
    }
  } catch (_) {
    // A frame that is not ready yet leaves the plain background.
  }
}

function drawFrame(ctx, W, H, cards, k) {
  drawBackdrop(ctx, W, H);
  cards.filter((c) => !c.pin).forEach((c) => drawCard(ctx, c, k));
  cards.filter((c) => c.pin).forEach((c) => drawCard(ctx, c, k));

  const label = "X-Ray - on-device";
  ctx.save();
  ctx.font = `600 ${11 * k}px ${FONT}`;
  const tw = ctx.measureText(label).width;
  roundRect(ctx, 12 * k, H - 36 * k, tw + 20 * k, 24 * k, 12 * k);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fill();
  ctx.fillStyle = "#6cc4ff";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 22 * k, H - 24 * k + 0.5 * k);
  ctx.restore();
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch (_) {
      resolve(null);
    }
  });
}

async function thumbnail(source) {
  const w = 360;
  const h = Math.max(1, Math.round((source.height / source.width) * w));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(source, 0, 0, w, h);
  return canvasBlob(c, "image/jpeg", 0.72);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

async function store(record) {
  try {
    await putCapture(record);
  } catch (_) {
    // Some browsers cannot keep binary data in site storage. Fall back to text.
    const { blob, thumb, ...rest } = record;
    await putCapture({ ...rest, dataUrl: await blobToDataUrl(blob) });
  }
  return record;
}

function stageSize(maxLong) {
  const m = stageMetrics();
  const stage = document.getElementById("arStage");
  const w = m.w || stage.clientWidth;
  const h = m.h || stage.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const k = Math.min(dpr, maxLong / Math.max(w, h));
  return { w, h, k, W: Math.max(2, Math.round((w * k) / 2) * 2), H: Math.max(2, Math.round((h * k) / 2) * 2) };
}

export async function captureStill() {
  if (busy) return null;
  busy = true;
  try {
    const stage = document.getElementById("arStage");
    const { k, W, H } = stageSize(2560);
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    drawFrame(canvas.getContext("2d"), W, H, readCards(stage), k);
    const blob = await canvasBlob(canvas, "image/jpeg", 0.9);
    if (!blob) throw new Error("encode");
    const id = Date.now();
    return await store({
      id,
      kind: "still",
      blob,
      thumb: await thumbnail(canvas),
      createdAt: id,
      mime: blob.type || "image/jpeg",
      w: W,
      h: H,
    });
  } finally {
    busy = false;
  }
}

export function momentsSupported() {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    !!HTMLCanvasElement.prototype.captureStream
  );
}

function pickMime() {
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
}

/**
 * Record the stage for a few seconds. `onProgress` gets 0..1.
 * The canvas keeps one size for the whole clip so the recording never breaks
 * if the window is resized or the phone is rotated part way through.
 */
export async function captureMoment(seconds = 3, onProgress) {
  if (busy) return null;
  busy = true;
  let stream = null;
  let raf = 0;
  try {
    const secs = Math.max(2, Math.min(6, Number(seconds) || 3));
    const stage = document.getElementById("arStage");
    const { w, k, W, H } = stageSize(1280);
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    const draw = () => {
      // Follow the stage if it changes size, but keep the clip's own dimensions.
      const live = stageMetrics().w || w;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawFrame(ctx, W, H, readCards(stage), (k * w) / live);
    };
    draw();
    const thumb = await thumbnail(canvas);

    stream = canvas.captureStream(state.settings.batterySaver ? 24 : 30);
    const mime = pickMime();
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4_000_000 } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise((resolve, reject) => {
      rec.onstop = () => resolve();
      rec.onerror = () => reject(new Error("recorder"));
    });

    rec.start(200);
    const start = performance.now();
    await new Promise((resolve) => {
      const tick = (now) => {
        const p = Math.min(1, (now - start) / (secs * 1000));
        draw();
        onProgress?.(p);
        if (p < 1) raf = requestAnimationFrame(tick);
        else resolve();
      };
      raf = requestAnimationFrame(tick);
      // Timers keep the clip bounded if the tab is hidden and frames stop.
      setTimeout(resolve, secs * 1000 + 400);
    });
    cancelAnimationFrame(raf);
    if (rec.state !== "inactive") rec.stop();
    await stopped;

    const blob = new Blob(chunks, { type: rec.mimeType || mime || "video/webm" });
    if (!blob.size) throw new Error("empty");
    const id = Date.now();
    return await store({
      id,
      kind: "moment",
      blob,
      thumb,
      createdAt: id,
      mime: blob.type || "video/webm",
      w: W,
      h: H,
      seconds: secs,
    });
  } finally {
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((track) => track.stop());
    onProgress?.(0);
    busy = false;
  }
}
