/**
 * Card glass controls: the Glass blend slider, Text shadow, Bright-scene
 * auto-tint, and Ghost mode. They live in two places, the Settings sheet and a
 * small panel above the tools, and both stay in step.
 */
import { saveSettings, state } from "../state.js";
import { refreshGlass } from "../ambient.js";
import { GLASS_MAX, GLASS_MIN, glassFromPercent } from "../render/legibility.js";
import { invalidate } from "../render/depth-stack.js";
import { $, $$, announce, toast } from "../ui.js";
import { hub } from "../hub.js";

const PREFS = ["textShadow", "autoTint", "ghost"];

function percent() {
  return Math.round(glassFromPercent(state.settings.glass) * 100);
}

function isOn(key) {
  return key === "textShadow" ? state.settings.textShadow !== false : !!state.settings[key];
}

/** Bring every glass control in line with the settings, and redraw the cards. */
export function syncGlass() {
  const value = percent();
  const ghost = isOn("ghost");
  $$("[data-glass-slider]").forEach((slider) => {
    slider.min = String(GLASS_MIN * 100);
    slider.max = String(GLASS_MAX * 100);
    if (Number(slider.value) !== value) slider.value = String(value);
    slider.setAttribute("aria-valuetext", ghost ? "Ghost mode, no glass" : `${value} percent`);
  });
  $$("[data-glass-value]").forEach((out) => (out.textContent = ghost ? "Ghost" : `${value}%`));
  for (const key of PREFS) {
    const on = isOn(key);
    $$(`[data-glass-toggle="${key}"]`).forEach((el) => {
      if (el.type === "checkbox") el.checked = on;
      else el.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  const chip = $("#ghostChip");
  if (chip) chip.setAttribute("aria-pressed", ghost ? "true" : "false");
  refreshGlass();
  invalidate();
}

/** Set the blend from a slider. Moving it while Ghost mode is on brings the glass back. */
export function setGlass(value, { save = false } = {}) {
  state.settings.glass = Math.round(glassFromPercent(value) * 100);
  if (state.settings.ghost) state.settings.ghost = false;
  if (save) saveSettings();
  syncGlass();
}

export function setGlassPref(key, on, { quiet = false } = {}) {
  if (!PREFS.includes(key)) return;
  state.settings[key] = !!on;
  let line = "";
  if (key === "ghost") {
    if (on && state.settings.highContrast) {
      // The two cannot both hold: one is solid cards, the other is none.
      state.settings.highContrast = false;
      hub.applyPrefs();
    }
    line = on ? "Ghost mode on. Text only, no glass." : "Ghost mode off.";
  } else if (key === "textShadow") {
    line = on ? "Text shadow on." : "Text shadow off.";
  } else {
    line = on ? "Auto-tint on. Glass darkens a little in bright light." : "Auto-tint off. Your blend holds in any light.";
  }
  saveSettings();
  syncGlass();
  if (!quiet) toast(line);
  announce(line);
}

export function toggleGhost() {
  setGlassPref("ghost", !isOn("ghost"));
}

function panelOpen() {
  const panel = $("#glassPanel");
  return !!panel && !panel.hidden;
}

export function closeGlassPanel() {
  const panel = $("#glassPanel");
  if (!panel || panel.hidden) return false;
  panel.hidden = true;
  $("#btnGlass")?.setAttribute("aria-expanded", "false");
  return true;
}

export function toggleGlassPanel() {
  const panel = $("#glassPanel");
  if (!panel) return;
  if (panelOpen()) {
    closeGlassPanel();
    $("#btnGlass")?.focus({ preventScroll: true });
    return;
  }
  panel.hidden = false;
  $("#btnGlass")?.setAttribute("aria-expanded", "true");
  syncGlass();
}

export function bindGlass() {
  $$("[data-glass-slider]").forEach((slider) => {
    slider.addEventListener("input", () => setGlass(slider.value));
    slider.addEventListener("change", () => setGlass(slider.value, { save: true }));
  });
  $$("[data-glass-toggle]").forEach((el) => {
    const key = el.dataset.glassToggle;
    if (el.type === "checkbox") el.addEventListener("change", () => setGlassPref(key, el.checked, { quiet: true }));
    else el.addEventListener("click", () => setGlassPref(key, !isOn(key), { quiet: true }));
  });
  $("#ghostChip")?.addEventListener("click", toggleGhost);
  $("#btnGlass")?.addEventListener("click", toggleGlassPanel);
  $("#btnGlassClose")?.addEventListener("click", () => {
    closeGlassPanel();
    $("#btnGlass")?.focus({ preventScroll: true });
  });
  syncGlass();
}
