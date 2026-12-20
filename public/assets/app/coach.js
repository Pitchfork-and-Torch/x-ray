/**
 * First-run tour: three short steps, each one finished by doing the thing.
 * It never blocks the room and can be skipped at any point.
 */
import { state, saveSettings } from "./state.js";
import { wrap180 } from "./sensors/pose.js";

const STEPS = [
  {
    id: "look",
    text: {
      world: "Turn your phone to look around. The cards stay where they are in the room.",
      look: "Drag anywhere to look around. The cards stay where they are in the room.",
    },
  },
  {
    id: "pin",
    text: {
      world: "Tap a card, turn to a spot you like, then tap Pin here to leave it there.",
      look: "Tap a card, then Pin here. It leaves the feed and takes a spot in the room.",
    },
  },
  {
    id: "reanchor",
    text: {
      world: "Moved? Re-anchor brings the feed back in front of you. The ring shows where your pins are.",
      look: "Lost? Re-anchor brings the feed back in front of you. The ring shows where your pins are.",
    },
  },
];

let step = -1;
let lastYaw = null;
let turned = 0;

const el = (id) => document.getElementById(id);

export function coachActive() {
  return step >= 0;
}

function render() {
  const box = el("coach");
  if (!box) return;
  const root = document.documentElement;
  if (step < 0) {
    box.hidden = true;
    root.classList.remove("coach-on");
    return;
  }
  const s = STEPS[step];
  const mode = state.view.mode === "world" ? "world" : "look";
  el("coachCount").textContent = `${step + 1} of ${STEPS.length}`;
  el("coachText").textContent = s.text[mode];
  el("coachNext").textContent = step === STEPS.length - 1 ? "Done" : "Next";
  box.hidden = false;
  // Restart the entrance so each step reads as new.
  box.style.animation = "none";
  void box.offsetWidth;
  box.style.animation = "";
  // Toasts sit below the tour card instead of on top of it.
  root.style.setProperty("--coach-h", `${box.offsetHeight}px`);
  root.classList.add("coach-on");
}

function finish() {
  step = -1;
  state.settings.seenCoach410 = true;
  saveSettings();
  render();
}

function advance() {
  if (step < 0) return;
  if (step >= STEPS.length - 1) {
    finish();
    return;
  }
  step += 1;
  lastYaw = null;
  turned = 0;
  render();
}

export function startCoach(force = false) {
  if (!force && state.settings.seenCoach410) return;
  step = 0;
  lastYaw = null;
  turned = 0;
  render();
}

export function stopCoach() {
  step = -1;
  render();
}

/** Tell the tour something happened: "pin" or "reanchor". */
export function coachEvent(name) {
  if (step < 0) return;
  if (STEPS[step].id === name) advance();
}

/** Called every frame with the view so the first step can notice looking around. */
export function coachTick(view) {
  if (step !== 0) return;
  if (lastYaw != null) turned += Math.abs(wrap180(view.yaw - lastYaw));
  lastYaw = view.yaw;
  if (turned > 28) advance();
}

export function bindCoach() {
  el("coachNext")?.addEventListener("click", advance);
  el("coachSkip")?.addEventListener("click", finish);
}
