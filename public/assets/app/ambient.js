/**
 * Reads the backdrop a few times a second, on this device, and tunes the card
 * glass to it: a tint that matches the room, and enough opacity that text stays
 * readable over a bright window or a busy street. Nothing sampled here is kept.
 */
import { state } from "./state.js";
import { chooseGlass } from "./render/legibility.js";

const SIZE = 24;
let canvas;
let ctx;
let last = 0;
let alpha = 0;
let written = "";

function ensureCanvas() {
  if (canvas) return;
  canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  ctx = canvas.getContext("2d", { willReadFrequently: true });
}

function apply(stats, instant) {
  const root = document.documentElement;
  const floor = state.settings.highContrast ? 0.92 : (state.settings.blend || 72) / 100;
  const glass = chooseGlass(stats.bright, floor);
  alpha = instant || !alpha ? glass.alpha : alpha + (glass.alpha - alpha) * 0.4;
  const shown = Math.round(alpha * 50) / 50;
  const key = `${shown}|${glass.brightText}|${stats.r >> 3}|${stats.g >> 3}|${stats.b >> 3}`;
  if (key === written) return;
  written = key;
  state.ambient = { r: stats.r, g: stats.g, b: stats.b, luma: stats.luma, bright: stats.bright };
  root.style.setProperty("--glass-alpha", String(shown));
  root.style.setProperty("--ambient-tint", `rgb(${stats.r},${stats.g},${stats.b})`);
  root.style.setProperty("--ambient-soft", `rgba(${stats.r},${stats.g},${stats.b},0.18)`);
  root.style.setProperty("--ambient-luma", stats.luma.toFixed(3));
  root.classList.toggle("bright-scene", glass.brightText);
}

function measure(source, sx, sy, sw, sh) {
  ensureCanvas();
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, SIZE, SIZE);
  const data = ctx.getImageData(0, 0, SIZE, SIZE).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let sum = 0;
  let sumSq = 0;
  const n = SIZE * SIZE;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    const y = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    sum += y;
    sumSq += y * y;
  }
  const luma = sum / n;
  const spread = Math.sqrt(Math.max(0, sumSq / n - luma * luma));
  return {
    r: Math.round(r / n),
    g: Math.round(g / n),
    b: Math.round(b / n),
    luma,
    // Text has to survive the lighter patches, not just the average.
    bright: Math.min(1, luma + spread),
  };
}

/**
 * `backdrop` describes what is behind the cards right now:
 * { source, sx, sy, sw, sh } for a video or canvas region, or null for none.
 */
export function sampleAmbient(now, backdrop, force = false) {
  const gap = state.settings.batterySaver ? 900 : 300;
  if (!force && now - last < gap) return;
  last = now;
  if (!backdrop || !backdrop.source || !(backdrop.sw > 0) || !(backdrop.sh > 0)) return;
  try {
    apply(measure(backdrop.source, backdrop.sx, backdrop.sy, backdrop.sw, backdrop.sh), force);
  } catch (_) {
    // The frame was not ready. Try again on the next pass.
  }
}

/** The glass opacity on screen right now, for drawing captures that match. */
export function glassAlpha() {
  return alpha || (state.settings.blend || 72) / 100;
}

/** Re-apply after a setting that changes the glass, without waiting for the next sample. */
export function refreshGlass() {
  written = "";
  apply(
    {
      r: state.ambient.r,
      g: state.ambient.g,
      b: state.ambient.b,
      luma: state.ambient.luma,
      bright: state.ambient.bright == null ? state.ambient.luma : state.ambient.bright,
    },
    true,
  );
}
