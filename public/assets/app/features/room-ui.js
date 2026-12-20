/**
 * Shared Reality: pair two browsers and see each other's pins.
 * Only small JSON messages travel: pin positions, handle labels, short pin text, reactions.
 * Every message in and out passes the allow-list in share-protocol.js.
 */
import { state, saveSettings } from "../state.js";
import { t } from "../i18n.js";
import {
  MAX_SHARE_BYTES,
  buildAnchors,
  buildBye,
  buildNoteShare,
  buildPresence,
  buildReaction,
  ghostsFromMessage,
  parseShare,
  shareByteLength,
} from "../share-protocol.js";
import {
  createRoom,
  getPeerId,
  joinRoom,
  leaveRoom,
  phaseLabel,
  probeSignal,
  roomIdFromInput,
  roomInviteUrl,
  send,
  setRoomOpenHandler,
} from "../webrtc-room.js";
import { encodeQr, qrPath } from "../qr.js";
import { cardNode, roomCards } from "../render/depth-stack.js";
import { $, announce, copyText, openSheet, toast } from "../ui.js";
import { hub } from "../hub.js";

let wasConnected = false;
let busy = false;
let qrFor = "";

const connected = () => state.room.phase === "live" || state.room.phase === "local";

function sendSafe(msg) {
  const parsed = parseShare(msg);
  if (!parsed.ok || !state.room.id) return false;
  return send(parsed.msg);
}

export function handlesList() {
  return (state.settings.handles || "")
    .split(/[,;\s]+/)
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.startsWith("@") ? h : `@${h}`))
    .slice(0, 12);
}

function anchorsMessage() {
  const base = {
    peerId: getPeerId(),
    origin: { yaw0: state.lock.yaw0, pitch0: state.lock.pitch0 },
    cards: roomCards(),
    placeName: state.place?.name || "",
  };
  const full = buildAnchors({ ...base, includeBody: true });
  return shareByteLength(full) > MAX_SHARE_BYTES ? buildAnchors({ ...base, includeBody: false }) : full;
}

/** Tell a connected peer where our pins are now. */
export function publishAnchors() {
  if (!connected()) return;
  sendSafe(anchorsMessage());
}

export function sendNote(note) {
  if (connected()) sendSafe(buildNoteShare(getPeerId(), note));
}

export function sendReaction(cardId) {
  if (!connected()) return;
  // A peer knows its own card by its own id, not by our local ghost id.
  const id = String(cardId || "").replace(/^ghost-[0-9a-f]+-/, "");
  sendSafe(buildReaction(getPeerId(), id));
}

function sendHello() {
  sendSafe(buildPresence(getPeerId(), handlesList()));
  sendSafe(anchorsMessage());
}

export function burst(node, mark) {
  if (!node) return;
  const el = node.querySelector(".react-burst");
  if (el) {
    el.textContent = mark || "✦";
    el.hidden = false;
  }
  node.classList.add("is-react");
  setTimeout(() => {
    if (el) el.hidden = true;
    node.classList.remove("is-react");
  }, 900);
}

function dropPeer(peerId) {
  state.room.peers = state.room.peers.filter((id) => id !== peerId);
  state.room.peerCount = state.room.peers.length;
  state.ghosts = (state.ghosts || []).filter((g) => g.peerId !== peerId);
}

function onRoomMessage(raw) {
  const parsed = parseShare(raw);
  if (!parsed.ok) return;
  const msg = parsed.msg;
  if (!msg.peerId || msg.peerId === getPeerId()) return;
  const known = state.room.peers.includes(msg.peerId);

  if (msg.type === "bye") {
    dropPeer(msg.peerId);
    hub.rebuild();
    refreshRoomUi();
    toast("The other device left the room.");
    return;
  }

  if (!known) {
    state.room.peers = state.room.peers.concat(msg.peerId);
    state.room.peerCount = state.room.peers.length;
    // Someone new: make sure they have our pins, however they reached us.
    if (msg.type === "presence") sendHello();
    refreshRoomUi();
  }

  if (msg.type === "handles" && msg.handles.length) {
    state.settings.handles = msg.handles.join(", ");
    saveSettings();
    const input = $("#handlesInput");
    if (input) input.value = state.settings.handles;
    hub.rebuild();
    return;
  }

  if (msg.type === "anchor" || msg.type === "place" || msg.type === "ghost" || msg.type === "note") {
    const incoming = ghostsFromMessage(msg);
    const ids = new Set(incoming.map((g) => g.id));
    state.ghosts = (state.ghosts || [])
      .filter((g) => (msg.type === "note" ? !ids.has(g.id) : g.peerId !== msg.peerId))
      .concat(incoming);
    hub.rebuild();
    const pins = state.ghosts.filter((g) => g.pinned).length;
    announce(pins === 1 ? "1 pin from the other device" : `${pins} pins from the other device`);
    return;
  }

  if (msg.type === "reaction") {
    const node = cardNode(msg.cardId) || cardNode(`ghost-${msg.peerId}-${msg.cardId}`);
    burst(node, msg.reaction);
  }
}

function onPhase(phase) {
  if (phase === "connecting") {
    // Reaches a tab in this browser even when no direct connection forms.
    sendSafe(buildPresence(getPeerId(), handlesList()));
  }
  if ((phase === "live" || phase === "local") && !wasConnected) {
    wasConnected = true;
    sendHello();
    const line = phase === "live" ? "Connected. You can see each other's pins." : "Connected to another tab in this browser.";
    toast(line);
    announce(line);
  } else if (phase === "live") {
    sendHello();
  }
  if (phase === "lost" || phase === "failed") {
    const had = (state.ghosts || []).length;
    state.ghosts = [];
    state.room.peers = [];
    state.room.peerCount = 0;
    if (had) hub.rebuild();
    const line =
      phase === "lost"
        ? "Room connection dropped. Your own pins are still here."
        : "Could not connect. Some networks block direct connections.";
    toast(line);
    announce(line);
    wasConnected = false;
  }
  refreshRoomUi();
}

function detailText() {
  const { id, phase, role, signalOk, peerCount } = state.room;
  if (!id) return state.signalLive ? t(state, "signalLive") : t(state, "signalLocal");
  switch (phase) {
    case "signaling":
      return "One moment.";
    case "waiting":
      if (role === "host") {
        return signalOk
          ? "Show the QR code or send the link. You can close this sheet while you wait."
          : "Signaling is unreachable, so only another tab in this browser can join.";
      }
      return "Waiting for the host tab in this browser.";
    case "connecting":
      return "Setting up a direct connection between the two devices.";
    case "live":
      return `Room ${id}. Pins sync while both devices stay here.`;
    case "local":
      return `Room ${id}. Paired with another tab in this browser.`;
    case "lost":
      return "The other device went away. Leave, then create or join a room to pair again.";
    case "failed":
      return "A direct connection could not be made. Being on the same Wi-Fi usually helps. There is no relay server.";
    default:
      return "";
  }
}

function drawQr(url) {
  const box = $("#roomQr");
  if (!box || qrFor === url) return;
  qrFor = url;
  box.textContent = "";
  if (!url) return;
  try {
    const path = qrPath(encodeQr(url), 2);
    box.innerHTML = `<svg viewBox="0 0 ${path.box} ${path.box}" shape-rendering="crispEdges" role="img" aria-label="QR code for the invite link"><path d="${path.d}" fill="#000"/></svg>`;
  } catch (_) {
    /* the link is too long for a small code; the text link still works */
  }
}

/** Bring the sheet, the chip, and the dock dot in line with the room state. */
export function refreshRoomUi() {
  const { id, phase, role } = state.room;
  const panel = $("#roomPanel");
  if (panel) panel.dataset.phase = id ? phase : "idle";
  const phaseEl = $("#roomPhase");
  if (phaseEl) phaseEl.textContent = id ? phaseLabel(phase, role) : "Not in a room";
  const detail = $("#roomStatus");
  if (detail) detail.textContent = detailText();

  const inviting = !!id && role === "host" && (phase === "waiting" || phase === "signaling" || phase === "connecting");
  const invite = $("#roomInvite");
  if (invite) invite.hidden = !inviting;
  if (inviting) {
    const url = roomInviteUrl();
    drawQr(url);
    const code = $("#roomCodeBig");
    if (code) code.textContent = id;
    const link = $("#inviteUrl");
    if (link) link.textContent = url.replace(/^https?:\/\//, "");
  }
  const join = $("#roomJoin");
  if (join) join.hidden = !!id;
  const leave = $("#roomLeaveRow");
  if (leave) leave.hidden = !id;
  for (const sel of ["#btnCreateRoom", "#btnJoinRoom"]) {
    const btn = $(sel);
    if (!btn) continue;
    btn.disabled = busy;
    btn.classList.toggle("is-busy", busy);
  }

  const chip = $("#roomChip");
  if (chip) {
    chip.hidden = !id;
    chip.dataset.phase = phase;
    chip.textContent = id ? `ROOM ${id}` : "";
    chip.setAttribute("aria-label", id ? `Room ${id}. ${phaseLabel(phase, role)}` : "");
  }
  const dot = $("#roomDot");
  if (dot) {
    dot.hidden = !id;
    dot.dataset.phase = phase;
  }
  hub.updatePulse();
}

async function refreshSignal() {
  try {
    state.signalLive = await probeSignal();
  } catch (_) {
    state.signalLive = false;
  }
  refreshRoomUi();
}

function fail(code) {
  const lines = {
    "bad-id": "That does not look like a room code. Codes are 6 letters and numbers.",
    "not-found": "No room with that code. It may have expired; rooms last 2 hours.",
    full: "That room already has two devices in it.",
    unsupported: "This browser cannot open rooms.",
    handshake: "Could not connect to that room.",
  };
  if (code === "cancelled") return;
  const line = lines[code] || t(state, "toastRoomFail");
  toast(line);
  announce(line);
}

async function startRoom() {
  if (busy) return;
  busy = true;
  wasConnected = false;
  refreshRoomUi();
  try {
    const result = await createRoom(onRoomMessage, onPhase);
    announce(`Room ${result.id} is open. ${phaseLabel("waiting", "host")}.`);
  } catch (err) {
    fail(err && err.message);
  } finally {
    busy = false;
    refreshRoomUi();
  }
}

export async function joinByCode(raw) {
  if (busy) return false;
  if (!roomIdFromInput(raw)) {
    fail("bad-id");
    return false;
  }
  busy = true;
  wasConnected = false;
  refreshRoomUi();
  try {
    await joinRoom(raw, onRoomMessage, onPhase);
    const input = $("#roomCodeInput");
    if (input) input.value = "";
    return true;
  } catch (err) {
    fail(err && err.message);
    return false;
  } finally {
    busy = false;
    refreshRoomUi();
  }
}

export async function exitRoom(opts = {}) {
  if (!state.room.id) return;
  sendSafe(buildBye(getPeerId()));
  await leaveRoom();
  wasConnected = false;
  qrFor = "";
  const had = (state.ghosts || []).length;
  state.ghosts = [];
  if (had) hub.rebuild();
  refreshRoomUi();
  if (!opts.silent) toast("Left the room.");
}

export function openRoomSheet() {
  refreshRoomUi();
  openSheet("vectorsSheet");
  if (!state.room.id) void refreshSignal();
}

function applyHandles() {
  const input = $("#handlesInput");
  state.settings.handles = (input?.value || "").trim();
  saveSettings();
  hub.rebuild();
  const list = handlesList();
  if (connected() && list.length) sendSafe({ ...buildPresence(getPeerId(), list), type: "handles" });
  toast(list.length ? "Handle labels applied." : "Handle labels cleared.");
}

export function bindRoom() {
  setRoomOpenHandler(() => refreshRoomUi());

  $("#btnVectors")?.addEventListener("click", openRoomSheet);
  $("#roomChip")?.addEventListener("click", openRoomSheet);
  $("#btnCreateRoom")?.addEventListener("click", () => void startRoom());
  $("#btnJoinRoom")?.addEventListener("click", () => void joinByCode($("#roomCodeInput")?.value || ""));
  $("#roomCodeInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void joinByCode(e.currentTarget.value);
    }
  });
  $("#btnLeaveRoom")?.addEventListener("click", () => void exitRoom());
  $("#btnCopyInvite")?.addEventListener("click", async () => {
    const ok = await copyText(roomInviteUrl());
    toast(ok ? "Invite link copied." : "Could not copy. Read the code out instead.");
  });
  const share = $("#btnShareInvite");
  if (share) {
    if (!navigator.share) share.hidden = true;
    share.addEventListener("click", async () => {
      try {
        await navigator.share({
          title: "X-Ray room",
          text: `Join my X-Ray room. Code ${state.room.id}.`,
          url: roomInviteUrl(),
        });
      } catch (_) {
        /* dismissed */
      }
    });
  }

  const handles = $("#handlesInput");
  if (handles) handles.value = state.settings.handles || "";
  $("#btnApplyHandles")?.addEventListener("click", applyHandles);

  // Say goodbye so the other device can clear our pins right away.
  window.addEventListener("pagehide", () => {
    if (state.room.id) sendSafe(buildBye(getPeerId()));
  });

  refreshRoomUi();
}
