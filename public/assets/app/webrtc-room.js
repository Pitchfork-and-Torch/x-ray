/**
 * Shared Reality transport. Data only: pins, handles, reactions.
 *
 * Two browsers pair over a WebRTC data channel. The signaling service only
 * relays the connection handshake (SDP and ICE). Tabs in the same browser can
 * also pair over BroadcastChannel when signaling is unreachable.
 * No camera or microphone track is ever added to the connection.
 */
import { state } from "./state.js";

// Override via window.__XRAY_SIGNAL__ or the xray-signal meta tag.
export function signalBase() {
  if (typeof window !== "undefined" && window.__XRAY_SIGNAL__) return String(window.__XRAY_SIGNAL__).replace(/\/$/, "");
  const meta = typeof document !== "undefined" ? document.querySelector('meta[name="xray-signal"]') : null;
  if (meta?.content) return meta.content.replace(/\/$/, "");
  return "https://xray-signal.jonbailey.xyz";
}

const ICE = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];

export const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_RE = /^[A-HJ-NP-Z2-9]{4,8}$/;

const POLL_FAST = 1200;
const POLL_SLOW = 3000;
const SLOW_AFTER = 60_000;
const ROOM_TTL = 2 * 60 * 60 * 1000;
const CONNECT_TIMEOUT = 25_000;
const DEDUPE_WINDOW = 4000;

let pc = null;
let dc = null;
let bc = null;
let peerId = randomPeerId();
let session = 0;
let pollTimer = 0;
let pollBusy = false;
let pollSince = 0;
let startedAt = 0;
let connectTimer = 0;
let answered = false;
let pendingIce = [];
let signalLive = false;
let onDcOpen = null;
let handlers = { onMessage: null, onStatus: null };
let seen = new Map();

export function getPeerId() {
  return peerId;
}

export function setRoomOpenHandler(fn) {
  onDcOpen = typeof fn === "function" ? fn : null;
}

function blankRoom() {
  return {
    id: null,
    role: null,
    peers: [],
    connected: false,
    channel: "off",
    peerCount: 0,
    phase: "idle",
    signalOk: false,
  };
}

export function parseRoomId(raw) {
  const id = String(raw || "").trim().toUpperCase();
  return ROOM_RE.test(id) ? id : null;
}

/** Accept a bare code, a code typed with spaces or dashes, or a pasted invite link. */
export function roomIdFromInput(raw) {
  let text = String(raw || "").trim();
  const link = text.match(/[?&]room=([^&#\s]+)/i);
  if (link) {
    try {
      text = decodeURIComponent(link[1]);
    } catch (_) {
      text = link[1];
    }
  }
  return parseRoomId(text.replace(/[\s-]+/g, ""));
}

/** A short line for each connection phase, for the room sheet and the chip. */
export function phaseLabel(phase, role) {
  switch (phase) {
    case "signaling":
      return role === "guest" ? "Finding the room..." : "Opening a room...";
    case "waiting":
      return "Waiting for the other device";
    case "connecting":
      return "Connecting...";
    case "live":
      return "Connected";
    case "local":
      return "Connected in this browser";
    case "lost":
      return "Connection dropped";
    case "failed":
      return "Could not connect";
    default:
      return "";
  }
}

function randomPeerId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "0");
  return s;
}

function code6() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < 6; i++) s += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  return s;
}

/** Worker up + offer -> webrtc. 404 -> fail. Network/offline -> same-browser BroadcastChannel. */
export function joinSignalPath(result) {
  if (!result) return "local";
  if (result.ok && result.data && result.data.offer) return "offer";
  if (result.status === 404) return "missing";
  return "local";
}

async function signalFetch(path, opts = {}) {
  const url = `${signalBase()}${path}`;
  try {
    const res = await fetch(url, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        ...(opts.headers || {}),
      },
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (_) {
    return { ok: false, status: 0, data: null };
  }
}

export async function probeSignal() {
  const res = await signalFetch("/");
  signalLive = !!(res.ok && res.data && res.data.ok && res.data.service === "xray-signal");
  return signalLive;
}

export function isSignalLive() {
  return signalLive;
}

function setPhase(phase) {
  if (!state.room.id || state.room.phase === phase) return;
  state.room.phase = phase;
  state.room.connected = phase === "live" || phase === "local";
  if (phase === "live") state.room.channel = "dc";
  else if (phase === "local") state.room.channel = "bc";
  else if (phase === "waiting" || phase === "connecting" || phase === "signaling") state.room.channel = "waiting";
  else state.room.channel = "off";
  if (phase === "live" || phase === "local" || phase === "failed") clearTimeout(connectTimer);
  if (phase === "live") stopPolling();
  try {
    handlers.onStatus?.(phase);
  } catch (_) {}
}

function armConnectTimeout(mine) {
  clearTimeout(connectTimer);
  connectTimer = setTimeout(() => {
    if (mine !== session) return;
    if (state.room.phase === "connecting") setPhase("failed");
  }, CONNECT_TIMEOUT);
}

function setupPc(mine) {
  pc = new RTCPeerConnection({ iceServers: ICE });
  pc.onicecandidate = (ev) => {
    if (!ev.candidate || mine !== session || !state.room.id) return;
    const payload = { type: "ice", from: peerId, candidate: ev.candidate.toJSON() };
    void signalFetch(`/rooms/${state.room.id}/signal`, { method: "POST", body: JSON.stringify(payload) });
    try {
      bc?.postMessage(payload);
    } catch (_) {}
  };
  pc.onconnectionstatechange = () => {
    if (mine !== session || !pc) return;
    const s = pc.connectionState;
    if (s === "failed" && state.room.phase !== "local") setPhase("failed");
    else if (s === "disconnected" && state.room.phase === "live") setPhase("lost");
    else if (s === "connected" && dc && dc.readyState === "open") setPhase("live");
  };
  return pc;
}

function wireDc(channel, mine) {
  dc = channel;
  dc.onopen = () => {
    if (mine !== session) return;
    setPhase("live");
    try {
      onDcOpen?.();
    } catch (_) {}
  };
  dc.onclose = () => {
    if (mine !== session) return;
    if (state.room.phase === "live") setPhase("lost");
  };
  dc.onmessage = (ev) => {
    if (mine !== session) return;
    deliver(ev.data);
  };
}

/** Hand a message to the app once, even if it arrived over both transports. */
function deliver(raw) {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  const now = Date.now();
  for (const [key, at] of seen) if (now - at > DEDUPE_WINDOW) seen.delete(key);
  if (seen.has(text)) return;
  seen.set(text, now);
  let msg;
  try {
    msg = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (_) {
    return;
  }
  try {
    handlers.onMessage?.(msg);
  } catch (_) {}
}

/** Send an app message to the peer. Returns true when a transport took it. */
export function send(obj) {
  if (dc && dc.readyState === "open") {
    try {
      dc.send(JSON.stringify(obj));
      return true;
    } catch (_) {}
  }
  if (bc) {
    try {
      bc.postMessage({ type: "dc", from: peerId, payload: obj });
      return true;
    } catch (_) {}
  }
  return false;
}

async function addIce(candidate) {
  if (!pc) return;
  if (!pc.remoteDescription) {
    pendingIce.push(candidate);
    return;
  }
  try {
    await pc.addIceCandidate(candidate);
  } catch (_) {}
}

async function flushIce() {
  const list = pendingIce;
  pendingIce = [];
  for (const candidate of list) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (_) {}
  }
}

async function acceptAnswer(sdp, mine) {
  if (answered || !pc || mine !== session) return;
  answered = true;
  try {
    await pc.setRemoteDescription(sdp);
  } catch (_) {
    answered = false;
    return;
  }
  if (mine !== session) return;
  setPhase("connecting");
  armConnectTimeout(mine);
  await flushIce();
}

async function answerOffer(sdp, mine) {
  if (answered || !pc || mine !== session) return null;
  answered = true;
  try {
    await pc.setRemoteDescription(sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
  } catch (_) {
    answered = false;
    return null;
  }
  if (mine !== session) return null;
  setPhase("connecting");
  armConnectTimeout(mine);
  await flushIce();
  return pc.localDescription;
}

async function handleSignal(msg, mine) {
  if (!msg || !pc || mine !== session) return;
  if (msg.from && msg.from === peerId) return;
  const isHost = state.room.role === "host";

  if (msg.type === "dc" && msg.payload) {
    if (state.room.phase !== "live") setPhase("local");
    deliver(msg.payload);
    return;
  }
  if (msg.type === "answer" && msg.sdp && isHost) {
    await acceptAnswer(msg.sdp, mine);
    return;
  }
  if (msg.type === "offer" && msg.sdp && !isHost) {
    const answer = await answerOffer(msg.sdp, mine);
    if (answer) {
      const payload = { type: "answer", from: peerId, sdp: answer };
      void signalFetch(`/rooms/${state.room.id}/signal`, { method: "POST", body: JSON.stringify(payload) });
      try {
        bc?.postMessage(payload);
      } catch (_) {}
    }
    return;
  }
  if (msg.type === "ice" && msg.candidate) {
    await addIce(msg.candidate);
    return;
  }
  if (msg.type === "join" && isHost && pc.localDescription && !answered) {
    try {
      bc?.postMessage({ type: "offer", from: peerId, sdp: pc.localDescription });
    } catch (_) {}
  }
}

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = 0;
}

function schedulePoll(mine) {
  stopPolling();
  if (mine !== session || !state.room.id) return;
  const age = Date.now() - startedAt;
  if (age > ROOM_TTL) {
    if (state.room.phase !== "live" && state.room.phase !== "local") setPhase("failed");
    return;
  }
  if (state.room.phase === "live" || state.room.phase === "failed") return;
  pollTimer = setTimeout(() => void pollOnce(mine), age > SLOW_AFTER ? POLL_SLOW : POLL_FAST);
}

async function pollOnce(mine) {
  if (mine !== session || !state.room.id || pollBusy) return;
  if (typeof document !== "undefined" && document.hidden) {
    schedulePoll(mine);
    return;
  }
  pollBusy = true;
  try {
    const id = state.room.id;
    if (state.room.role === "host" && !answered) {
      const room = await signalFetch(`/rooms/${id}`);
      if (mine !== session) return;
      if (room.ok && room.data?.answer) await acceptAnswer(room.data.answer, mine);
    }
    const polled = await signalFetch(`/rooms/${id}/poll?peer=${encodeURIComponent(peerId)}&since=${pollSince}`);
    if (mine !== session) return;
    const data = polled.ok ? polled.data : null;
    if (data?.messages) {
      if (typeof data.cursor === "number" && data.cursor > pollSince) pollSince = data.cursor;
      for (const msg of data.messages) {
        const t = Number(msg.t || 0);
        if (t > pollSince) pollSince = t;
        await handleSignal(msg, mine);
      }
    }
  } finally {
    pollBusy = false;
    schedulePoll(mine);
  }
}

function begin(id, role, onMessage, onStatus) {
  session += 1;
  const mine = session;
  handlers = { onMessage, onStatus };
  peerId = randomPeerId();
  pollSince = 0;
  answered = false;
  pendingIce = [];
  seen = new Map();
  startedAt = Date.now();
  state.room = { ...blankRoom(), id, role, phase: "signaling", channel: "waiting" };
  try {
    bc = new BroadcastChannel("xray-room-" + id);
    bc.onmessage = (ev) => void handleSignal(ev.data, mine);
  } catch (_) {
    bc = null;
  }
  setupPc(mine);
  return mine;
}

export async function createRoom(onMessage, onStatus) {
  await leaveRoom();
  if (typeof RTCPeerConnection === "undefined") throw new Error("unsupported");
  const id = code6();
  const mine = begin(id, "host", onMessage, onStatus);
  wireDc(pc.createDataChannel("xray", { ordered: true }), mine);

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const created = await signalFetch(`/rooms/${id}`, {
    method: "PUT",
    body: JSON.stringify({ offer: pc.localDescription, host: peerId }),
  });
  if (mine !== session) throw new Error("cancelled");
  const signalOk = !!(created.ok && created.data && created.data.ok);
  state.room.signalOk = signalOk;
  signalLive = signalOk || signalLive;
  setPhase("waiting");
  schedulePoll(mine);
  return { id, inviteUrl: roomInviteUrl(), signalOk };
}

export async function joinRoom(rawId, onMessage, onStatus) {
  await leaveRoom();
  const id = roomIdFromInput(rawId);
  if (!id) throw new Error("bad-id");
  if (typeof RTCPeerConnection === "undefined") throw new Error("unsupported");
  const mine = begin(id, "guest", onMessage, onStatus);
  pc.ondatachannel = (ev) => wireDc(ev.channel, mine);

  const room = await signalFetch(`/rooms/${id}`);
  if (mine !== session) throw new Error("cancelled");
  const path = joinSignalPath(room);
  if (path === "missing") {
    await leaveRoom();
    throw new Error("not-found");
  }
  if (path === "offer" && room.data.answer) {
    await leaveRoom();
    throw new Error("full");
  }
  if (path === "offer") {
    state.room.signalOk = true;
    const answer = await answerOffer(room.data.offer, mine);
    if (mine !== session) throw new Error("cancelled");
    if (!answer) {
      await leaveRoom();
      throw new Error("handshake");
    }
    await signalFetch(`/rooms/${id}/signal`, {
      method: "POST",
      body: JSON.stringify({ type: "answer", from: peerId, sdp: answer }),
    });
  } else {
    // Signaling is unreachable. A host tab in this same browser can still answer.
    setPhase("waiting");
    try {
      bc?.postMessage({ type: "join", from: peerId });
    } catch (_) {}
  }
  if (mine !== session) throw new Error("cancelled");
  schedulePoll(mine);
  return { id, signalOk: path === "offer" };
}

export async function leaveRoom() {
  session += 1;
  stopPolling();
  clearTimeout(connectTimer);
  try {
    if (dc) dc.onclose = null;
    dc?.close();
  } catch (_) {}
  try {
    pc?.close();
  } catch (_) {}
  try {
    bc?.close();
  } catch (_) {}
  dc = null;
  pc = null;
  bc = null;
  pollSince = 0;
  pendingIce = [];
  answered = false;
  handlers = { onMessage: null, onStatus: null };
  state.room = blankRoom();
}

export function roomInviteUrl() {
  if (!state.room.id || typeof location === "undefined") return "";
  return `${location.origin}/?room=${state.room.id}`;
}
