import { state } from "./state.js";
import { wrap180 } from "./sensors/pose.js";

let ctx = null;
let master = null;
let nodes = [];

export function setSpatialAudioEnabled(on) {
  stopAll();
  if (!on) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    if (!master) {
      master = ctx.createGain();
      master.gain.value = 0.08;
      master.connect(ctx.destination);
    }
    // A soft tone for each pin, panned to where it sits in the room.
    nodes = [];
    const nearCards = document.querySelectorAll("#arRoom .room-pin:not(.is-ghost)");
    nearCards.forEach((card, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      osc.type = "sine";
      osc.frequency.value = 220 + i * 40;
      g.gain.value = 0.0001;
      osc.connect(g);
      if (panner) {
        g.connect(panner);
        panner.connect(master);
      } else {
        g.connect(master);
      }
      osc.start();
      nodes.push({ osc, g, panner, card });
    });
  } catch (_) {
    // No audio on this device. The room works without it.
  }
}

export function updateSpatialAudio() {
  if (!state.settings.spatialAudio || !ctx || !nodes.length) return;
  nodes.forEach((n, i) => {
    const az = Number(n.card.dataset.az || 0);
    const rel = wrap180(az - state.view.yaw);
    const t = ctx.currentTime;
    if (n.panner) n.panner.pan.setTargetAtTime(Math.sin((rel * Math.PI) / 180), t, 0.08);
    // Quieter behind you, with a slow breath so it never reads as a steady hum.
    const ahead = 0.35 + 0.65 * Math.max(0, Math.cos((rel * Math.PI) / 180));
    const pulse = (0.002 + 0.004 * (0.5 + 0.5 * Math.sin(t * 2 + i))) * ahead;
    n.g.gain.setTargetAtTime(pulse, t, 0.05);
  });
}

function stopAll() {
  nodes.forEach((n) => {
    try {
      n.osc.stop();
      n.osc.disconnect();
      n.g.disconnect();
      n.panner?.disconnect();
    } catch (_) {}
  });
  nodes = [];
}

export function disposeAudio() {
  stopAll();
  try {
    ctx?.close();
  } catch (_) {}
  ctx = null;
  master = null;
}
