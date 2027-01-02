/**
 * The room renderer.
 *
 * Two kinds of card live in the room:
 *  - the stream: a scrolling column that hangs in the room at the anchor, and
 *  - pins: cards, notes, and a peer's pins, each fixed at its own direction.
 *
 * Every frame this reads state.view and writes transforms only. It never reads
 * layout while the view is moving, and it skips the frame when nothing changed.
 */
import { state } from "../state.js";
import { DEMO_POSTS } from "../demo-posts.js";
import { t } from "../i18n.js";
import { clamp } from "../sensors/filter.js";
import { wrap180 } from "../sensors/pose.js";
import { focalLength, planeDepth, project, pxPerDegree } from "./projection.js";
import { paintScene, scenePlacement } from "./scenes.js";
import { liveImage, shortAge, shortCount } from "../x-live.js";

const PEEK = 46;
const BEAD_INSET = 17;
const RAIL_GAP = 40;
const railLeft = [];
const railRight = [];
const FEED_LIFT = 0.26;
const TURN_GAIN = 0.34;
const TURN_LIMIT = 17;

/** Least height of a demo scene kept in view, in degrees. */
const DEMO_MIN_VFOV = 58;

const metrics = { w: 0, h: 0, f: 600, ppd: 10, colW: 0, parkX: 0, model: "arc", dpr: 1 };
const feed = { az: 0, el: 0, targetAz: 0, targetEl: 0 };
let pins = [];
let visible = new Set();
let observer = null;
let bandObserver = null;
let scene = null;
let dirty = true;
let lastKey = "";
let lastFrame = 0;
let lastBadge = "";
let lastHint = { left: "", right: "" };
let hintTargets = { left: null, right: null };
let parked = "";

const el = (id) => document.getElementById(id);

export function invalidate() {
  dirty = true;
}

/* ---------- layout data ---------- */

export function demoLayout() {
  return DEMO_POSTS.map((post, i) => ({
    ...post,
    id: "demo-" + i,
    source: "demo",
    pinned: !!post.pinned,
  }));
}

/** A live timeline can be empty (loading, signed out). It never falls back to the demo sample. */
function hasLayout() {
  return Array.isArray(state.layout) && (state.layout.length > 0 || state.feedSource === "x");
}

export function activeLayoutCards() {
  return hasLayout() ? state.layout : demoLayout();
}

export function ensureMutableLayout() {
  if (!hasLayout()) state.layout = demoLayout().map((card) => ({ ...card }));
  return state.layout;
}

/** Pins and notes hold a spot in the room. Everything else rides in the stream. */
export function isRoomCard(card) {
  return !!card && (card.pinned === true || card.source === "note");
}

export function matchesFilter(card, filter) {
  const q = String(filter || "").trim().toLowerCase();
  if (!q) return true;
  return [card.handle, card.name, card.body].some((part) => String(part || "").toLowerCase().includes(q));
}

export function streamCards() {
  return activeLayoutCards().filter((card) => !isRoomCard(card));
}

export function visibleStreamCards() {
  return streamCards().filter((card) => matchesFilter(card, state.feedFilter));
}

export function roomCards() {
  return activeLayoutCards().filter(isRoomCard);
}

/** A peer's pins, minus the ones that sit exactly where one of ours already does. */
export function peerPins() {
  const mine = roomCards();
  return (state.ghosts || []).filter((ghost) => {
    if (!ghost.pinned) return false;
    return !mine.some(
      (card) =>
        "ghost-" + ghost.peerId + "-" + card.id === ghost.id &&
        Math.abs(wrap180(card.az - ghost.az)) < 1 &&
        Math.abs(card.el - ghost.el) < 1,
    );
  });
}

/* ---------- card markup ---------- */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function initials(name) {
  const parts = String(name || "?")
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function hueFor(text) {
  let h = 0;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

function planeOf(card, index) {
  if (card.plane === "near" || card.plane === "mid" || card.plane === "far") return card.plane;
  return index % 3 === 0 ? "near" : index % 3 === 1 ? "mid" : "far";
}

const ICON = {
  reply: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.9-.9L3 21l1.9-5.6A8.5 8.5 0 1 1 21 11.5z"/></svg>`,
  repost: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`,
  like: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/></svg>`,
  verified: `<svg class="verified" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.8l2.6 2 3.3-.2 1 3.1 2.7 1.9L20.5 11.7l1.1 3.1-2.7 1.9-1 3.1-3.3-.2-2.6 2-2.6-2-3.3.2-1-3.1-2.7-1.9 1.1-3.1L2.4 8.6l2.7-1.9 1-3.1 3.3.2z"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m8.3 12.2 2.6 2.6 4.9-5.3"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13l11-6.5z"/></svg>`,
};

function avatarHtml(card, name, handle) {
  const src = card && card.source === "x" ? liveImage(card.avatar) : "";
  const img = src
    ? `<img src="${escapeHtml(src)}" alt="" width="36" height="36" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
    : "";
  return `<div class="avatar${img ? " has-photo" : ""}" aria-hidden="true" style="--hue:${hueFor(handle)}">${escapeHtml(initials(name))}${img}</div>`;
}

function headHtml(card, name, handle, tags) {
  const live = card && card.source === "x";
  const badge = live && card.verified ? ICON.verified : "";
  const age = live ? shortAge(card.createdAt) : "";
  const time = age ? `<span class="post-time">${escapeHtml(age)}</span>` : "";
  return `
      <div class="post-head">
        ${avatarHtml(card, name, handle)}
        <div class="post-meta">
          <div class="name"><span class="name-text">${escapeHtml(name)}</span>${badge}</div>
          <div class="post-sub"><div class="handle">${escapeHtml(handle)}</div>${time}</div>
        </div>
        ${tags}
      </div>`;
}

/** "Reposted by" or "Replying to", for a live post that is one. */
function contextHtml(card) {
  if (card.source !== "x") return "";
  if (card.repostedBy) return `<div class="post-context">${ICON.repost}<span>Reposted by ${escapeHtml(card.repostedBy)}</span></div>`;
  if (card.replyTo) return `<div class="post-context">${ICON.reply}<span>Replying to ${escapeHtml(card.replyTo)}</span></div>`;
  return "";
}

function mediaHtml(card) {
  if (card.source !== "x" || !Array.isArray(card.media)) return "";
  const items = card.media.map((m) => ({ ...m, thumb: liveImage(m.thumb) })).filter((m) => m.thumb);
  if (!items.length) return "";
  const single = items.length === 1;
  const tiles = items
    .map((m, i) => {
      const ratio = single ? (m.w && m.h ? clamp(m.w / m.h, 0.8, 2.1) : 1.6) : 1.3;
      const moving = m.type === "video" || m.type === "animated_gif";
      const label = m.alt || (m.type === "video" ? "Video" : m.type === "animated_gif" ? "GIF" : "Photo");
      const more = i === items.length - 1 && card.moreMedia ? `<span class="media-more">+${Number(card.moreMedia) || 0}</span>` : "";
      const mark = moving ? `<span class="media-play">${ICON.play}</span>${m.type === "animated_gif" ? `<span class="media-kind">GIF</span>` : ""}` : "";
      return `<div class="media-item${moving ? " is-motion" : ""}" style="--ratio:${ratio.toFixed(3)}"><img src="${escapeHtml(m.thumb)}" alt="${escapeHtml(label)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />${mark}${more}</div>`;
    })
    .join("");
  return `<div class="post-media" data-count="${items.length}">${tiles}</div>`;
}

function quoteHtml(card) {
  const q = card.source === "x" ? card.quote : null;
  if (!q) return "";
  return `<div class="post-quote"><div class="quote-head"><b>${escapeHtml(q.name || "Post")}</b><span>${escapeHtml(q.handle || "")}</span></div>${q.body ? `<p>${escapeHtml(q.body)}</p>` : ""}</div>`;
}

function statsHtml(card) {
  if (card.source !== "x") {
    return `<div class="post-stats">
        <span>${escapeHtml(card.reposts ?? 0)} reposts</span>
        <span>${escapeHtml(card.likes ?? 0)} likes</span>
      </div>`;
  }
  const stat = (icon, value, word) =>
    `<span class="stat">${icon}<span>${shortCount(value)}</span><span class="sr-only"> ${word}</span></span>`;
  return `<div class="post-stats is-icons">${stat(ICON.reply, card.replies, "replies")}${stat(ICON.repost, card.reposts, "reposts")}${stat(ICON.like, card.likes, "likes")}</div>`;
}

function fillCommon(node, card, plane) {
  node.dataset.id = String(card.id);
  node.dataset.plane = plane;
  node.dataset.az = String(card.az ?? 0);
  node.dataset.el = String(card.el ?? 0);
  node.dataset.theme = card.theme || "default";
  node.dataset.insight = card.insight || "";
  node.dataset.body = card.body || "";
  node.dataset.source = card.source || "demo";
  node.tabIndex = 0;
}

function streamCardNode(card, index, handles) {
  // Stamped handle labels dress up sample cards. A live post keeps its real author.
  const stamped = handles.length && card.source !== "x" ? handles[index % handles.length] : "";
  const handle = stamped || card.handle || "@local";
  const name = stamped ? handle.replace(/^@/, "") : card.name || handle.replace(/^@/, "");
  const plane = planeOf(card, index);
  const node = document.createElement("article");
  node.className = `post-card ${plane}`;
  fillCommon(node, card, plane);
  node.dataset.handle = handle;
  const insight = state.settings.showInsights ? `<div class="insight-bubble" hidden data-insight-slot></div>` : "";
  node.innerHTML = `${contextHtml(card)}${headHtml(card, name, handle, "")}
      <p class="post-body"${card.body ? "" : " hidden"}>${escapeHtml(card.body || "")}</p>
      ${mediaHtml(card)}${quoteHtml(card)}
      ${statsHtml(card)}
      <span class="react-burst" hidden></span>
      ${insight}`;
  return node;
}

function pinNode(card, index) {
  const ghost = !!card.ghost;
  const note = card.source === "note";
  const handle = card.handle || (ghost ? "@peer" : "@local");
  const name = ghost ? "Peer pin" : card.name || handle.replace(/^@/, "");
  const plane = planeOf(card, index);
  const node = document.createElement("article");
  node.className = `room-pin ${plane}${ghost ? " is-ghost" : ""}${note ? " is-note" : ""}`;
  fillCommon(node, card, plane);
  node.dataset.handle = handle;
  node.setAttribute("aria-label", `${ghost ? "Peer pin" : note ? "Note" : "Pinned card"} from ${handle}`);
  const tag = ghost
    ? `<span class="peer-tag">PEER</span>`
    : note
      ? `<span class="pin-tag is-note">NOTE</span>`
      : `<span class="pin-tag">PINNED</span>`;
  const insight =
    state.settings.showInsights && !ghost ? `<div class="insight-bubble" hidden data-insight-slot></div>` : "";
  const body = card.body || (card.source === "x" && card.quote ? card.quote.body : "") || (card.source === "x" && card.media && card.media.length ? "Media post" : "");
  node.innerHTML = `<div class="pin-card">${headHtml(card, name, handle, tag)}
      <p class="post-body">${escapeHtml(body)}</p>
      <span class="react-burst" hidden></span>
      ${insight}</div>`;
  return node;
}

function stampHandles() {
  return (state.settings.handles || "")
    .split(/[,;\s]+/)
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.startsWith("@") ? h : `@${h}`));
}

function watchMore(nodes) {
  nodes.forEach((node) => {
    if (observer && bandObserver) {
      observer.observe(node);
      bandObserver.observe(node);
    } else {
      visible.add(node);
      node.classList.add("is-visible", "in-band");
    }
  });
}

function watchStream(nodes) {
  observer?.disconnect();
  bandObserver?.disconnect();
  observer = null;
  bandObserver = null;
  visible = new Set();
  const root = el("feedScroll");
  if (!root || typeof IntersectionObserver === "undefined") {
    watchMore(nodes);
    return;
  }
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        entry.target.classList.toggle("is-visible", entry.isIntersecting);
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      dirty = true;
    },
    { root, rootMargin: "15% 0px 15% 0px" },
  );
  bandObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) entry.target.classList.toggle("in-band", entry.isIntersecting);
    },
    { root, rootMargin: "-24% 0px -30% 0px" },
  );
  watchMore(nodes);
}

/* A picture that fails to load steps aside: the avatar falls back to initials
   and a media tile folds away. Load errors do not bubble, so listen on the way down. */
let imageWatch = false;
function watchImages() {
  if (imageWatch) return;
  const room = el("arRoom");
  if (!room) return;
  imageWatch = true;
  room.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG") return;
      const tile = img.closest(".media-item");
      if (tile) {
        const grid = tile.parentElement;
        tile.remove();
        if (grid && !grid.children.length) grid.remove();
        else if (grid) grid.dataset.count = String(grid.children.length);
      } else {
        img.closest(".avatar")?.classList.remove("has-photo");
        img.remove();
      }
      dirty = true;
    },
    true,
  );
}

/** What to say when the stream has nothing to show. */
function emptyStreamHtml() {
  if (state.feedFilter) {
    return `<p>No cards match that filter.</p><button type="button" class="btn btn-secondary" data-clear-filter>Clear filter</button>`;
  }
  if (state.feedSource === "x" && !state.x.cards.length) {
    const x = state.x;
    if (x.loading) return `<p class="is-loading">Loading your timeline...</p>`;
    if (x.status === "offline") return `<p>You are offline. Live X needs a connection.</p>`;
    if (x.status !== "signed-in") {
      return `<p>Sign in with X to see your timeline here.</p><button type="button" class="btn btn-primary" data-x-action="signin">Sign in with X</button>`;
    }
    if (x.error) {
      return `<p>${escapeHtml(x.error)}</p><button type="button" class="btn btn-secondary" data-x-action="refresh">Try again</button>`;
    }
    return `<p>No posts in your timeline right now.</p><button type="button" class="btn btn-secondary" data-x-action="refresh">Refresh</button>`;
  }
  return `<p>Every card is pinned in the room. Look around to find them.</p>`;
}

/** The end of a live timeline: a way to reach older posts, or word that there are none. */
function streamFootNode() {
  if (state.feedSource !== "x" || state.feedFilter || !state.x.cards.length) return null;
  const foot = document.createElement("div");
  foot.className = "stream-foot";
  foot.id = "streamFoot";
  const x = state.x;
  const note = x.limitNote && !x.loading ? `<p>${escapeHtml(x.limitNote)}</p>` : "";
  foot.innerHTML = x.ended
    ? note || `<p>That is everything for now. Pull down at the top for new posts.</p>`
    : `${note}<button type="button" class="btn btn-secondary btn-sm" data-x-action="older"${x.loading ? " disabled" : ""}>${x.loading ? "Loading..." : note ? "Try again" : "Load older posts"}</button>`;
  return foot;
}

let streamCount = 0;

/**
 * Add cards to the end of the stream without rebuilding it, so the reader keeps
 * their place. Returns false when a full rebuild is needed instead.
 */
export function appendPosts(cards) {
  const inner = el("feedInner");
  if (!inner || state.feedFilter || !streamCount || inner.querySelector(".stream-empty")) return false;
  const spread = state.settings.depthScale || 1;
  el("streamFoot")?.remove();
  const nodes = cards.map((card, i) => {
    const node = streamCardNode(card, streamCount + i, []);
    node._depth = planeDepth(node.dataset.plane, spread);
    inner.appendChild(node);
    return node;
  });
  streamCount += nodes.length;
  watchMore(nodes);
  const foot = streamFootNode();
  if (foot) inner.appendChild(foot);
  dirty = true;
  return true;
}

/** Redraw only the end of the stream (the "Load older posts" row). */
export function refreshStreamFoot() {
  const inner = el("feedInner");
  if (!inner) return;
  el("streamFoot")?.remove();
  const foot = streamFootNode();
  if (foot) inner.appendChild(foot);
}

/** Rebuild every card from state. Call after the layout, filter, or a setting changes. */
export function buildPosts() {
  const inner = el("feedInner");
  const layer = el("roomLayer");
  if (!inner || !layer) return;
  const handles = stampHandles();
  const spread = state.settings.depthScale || 1;

  inner.textContent = "";
  const stream = visibleStreamCards();
  const nodes = stream.map((card, i) => {
    const node = streamCardNode(card, i, handles);
    const depth = planeDepth(node.dataset.plane, spread);
    node._depth = depth;
    if (String(card.id) === state.focusId) node.classList.add("is-focused");
    inner.appendChild(node);
    return node;
  });
  streamCount = nodes.length;
  if (!nodes.length) {
    const empty = document.createElement("div");
    empty.className = "stream-empty";
    empty.innerHTML = emptyStreamHtml();
    inner.appendChild(empty);
  }
  const foot = streamFootNode();
  if (foot) inner.appendChild(foot);
  watchStream(nodes);
  watchImages();

  layer.textContent = "";
  const order = { far: 0, mid: 1, near: 2 };
  const all = roomCards().concat(peerPins());
  pins = all
    .map((card, i) => {
      const node = pinNode(card, i);
      const depth = planeDepth(node.dataset.plane, spread);
      if (String(card.id) === state.focusId) node.classList.add("is-focused", "is-open");
      return {
        node,
        id: String(card.id),
        az: Number(card.az) || 0,
        el: Number(card.el) || 0,
        depth,
        ghost: !!card.ghost,
        note: card.source === "note",
        shown: true,
        chip: false,
      };
    })
    .sort((a, b) => order[a.node.dataset.plane] - order[b.node.dataset.plane]);
  pins.forEach((pin) => layer.appendChild(pin.node));
  dirty = true;
}

export function cardNode(id) {
  if (id == null || id === "") return null;
  const safe = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, "");
  return document.querySelector(`#arRoom [data-id="${safe}"]`);
}

export function setFocus(id) {
  state.focusId = id ? String(id) : "";
  document.querySelectorAll("#arRoom .is-focused").forEach((node) => {
    node.classList.remove("is-focused", "is-open");
  });
  const node = cardNode(state.focusId);
  if (node) {
    node.classList.add("is-focused");
    if (node.classList.contains("room-pin")) node.classList.add("is-open");
  }
  dirty = true;
  return node;
}

/* ---------- stage metrics and scene ---------- */

export function measureStage() {
  const stage = el("arStage");
  const column = el("feedColumn");
  if (!stage) return metrics;
  const video = el("arVideo");
  const live = state.mode === "live" && video && video.videoWidth > 0;
  metrics.w = stage.clientWidth;
  metrics.h = stage.clientHeight;
  metrics.dpr = Math.min(window.devicePixelRatio || 1, 3);
  metrics.model = state.mode === "live" ? "lens" : "arc";
  const lens = live
    ? focalLength(metrics.w, metrics.h, video.videoWidth, video.videoHeight)
    : focalLength(metrics.w, metrics.h);
  // A painted scene is a whole room. On a wide window, pull back until a good
  // slice of wall and floor is in view instead of a close-up of one picture.
  const roomy = ((metrics.h / DEMO_MIN_VFOV) * 180) / Math.PI;
  metrics.f = state.mode === "live" ? lens : Math.min(lens, roomy);
  metrics.ppd = pxPerDegree(metrics.f);
  metrics.colW = column ? column.offsetWidth : Math.min(448, metrics.w - 24);
  metrics.parkX = metrics.w / 2 + metrics.colW / 2 - PEEK;
  dirty = true;
  return metrics;
}

export function stageMetrics() {
  return metrics;
}

function sceneDetail() {
  const lowMemory = typeof navigator !== "undefined" && navigator.deviceMemory && navigator.deviceMemory <= 4;
  return state.settings.batterySaver || lowMemory ? 6 : 8;
}

/** Paint the demo scene if the one on screen is not the one asked for. */
export function ensureScene() {
  const canvas = el("arScene");
  const stage = el("arStage");
  if (!canvas || !stage) return;
  if (state.mode !== "demo") return;
  const id = state.settings.scene || "studio";
  const P = sceneDetail();
  if (scene && scene.id === id && scene.g.P === P) return;
  scene = paintScene(canvas, id, P);
  stage.style.setProperty("--scene-top", scene.top);
  stage.style.setProperty("--scene-bottom", scene.bottom);
  dirty = true;
}

/** What is behind the cards right now, as a drawable region. */
export function backdrop() {
  if (!metrics.w) return null;
  const video = el("arVideo");
  if (state.mode === "live") {
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    const cover = Math.max(metrics.w / video.videoWidth, metrics.h / video.videoHeight);
    const sw = metrics.w / cover;
    const sh = metrics.h / cover;
    return { source: video, sx: (video.videoWidth - sw) / 2, sy: (video.videoHeight - sh) / 2, sw, sh, roll: 0 };
  }
  if (!scene) return null;
  const canvas = el("arScene");
  const place = scenePlacement(scene.g, state.view, metrics.ppd);
  const sw = metrics.w / place.scale;
  const sh = metrics.h / place.scale;
  return {
    source: canvas,
    sx: place.cx - sw / 2,
    sy: place.cy - sh / 2,
    sw,
    sh,
    roll: state.view.roll || 0,
    top: scene.top,
    bottom: scene.bottom,
  };
}

/* ---------- per-frame layout ---------- */

function snap(v) {
  return Math.round(v * metrics.dpr) / metrics.dpr;
}

/** Bring the stream to where the user is looking, without moving the anchor. */
export function summonFeed() {
  feed.targetAz = state.view.yaw;
  feed.targetEl = clamp(state.view.pitch, -20, 20);
  if (state.settings.reducedMotion) {
    feed.az = feed.targetAz;
    feed.el = feed.targetEl;
  }
  dirty = true;
}

export function resetFeedSpot() {
  feed.az = feed.el = feed.targetAz = feed.targetEl = 0;
  dirty = true;
}

export function feedSpot() {
  return feed;
}

/**
 * The anchor just moved by this much. Keep the stream where it was in the room,
 * then let it settle straight ahead of the new anchor.
 */
export function recenterFeed(dYaw = 0, dPitch = 0) {
  feed.az = wrap180(feed.az - dYaw);
  feed.el -= dPitch;
  feed.targetAz = 0;
  feed.targetEl = 0;
  if (state.settings.reducedMotion) {
    feed.az = 0;
    feed.el = 0;
  }
  dirty = true;
}

/** The depth spread changed: update every card without rebuilding the room. */
export function refreshDepth() {
  const spread = state.settings.depthScale || 1;
  document.querySelectorAll("#feedInner .post-card").forEach((node) => {
    node._depth = planeDepth(node.dataset.plane, spread);
  });
  for (const pin of pins) pin.depth = planeDepth(pin.node.dataset.plane, spread);
  dirty = true;
}

function stepFeed(dt) {
  const dAz = wrap180(feed.targetAz - feed.az);
  const dEl = feed.targetEl - feed.el;
  if (Math.abs(dAz) < 0.02 && Math.abs(dEl) < 0.02) {
    feed.az = feed.targetAz;
    feed.el = feed.targetEl;
    return false;
  }
  const k = 1 - Math.exp(-dt * 9);
  feed.az = wrap180(feed.az + dAz * k);
  feed.el += dEl * k;
  return true;
}

function setHint(side, text, target, short = "") {
  if (lastHint[side] === text) {
    hintTargets[side] = target;
    return;
  }
  lastHint[side] = text;
  hintTargets[side] = target;
  const node = el(side === "left" ? "hintLeft" : "hintRight");
  if (!node) return;
  node.hidden = !text;
  const label = node.querySelector(".edge-hint-label");
  if (label) label.textContent = text;
  node.dataset.short = short;
  node.setAttribute("aria-label", text ? `${text}, to your ${side}` : "");
}

export function hintTarget(side) {
  return hintTargets[side];
}

function hintText(feedThere, count) {
  const parts = [];
  if (feedThere) parts.push("Feed");
  if (count) parts.push(count === 1 ? "1 pin" : `${count} pins`);
  return parts.join(" + ");
}

/** What fits in the narrow edge tab on a phone. */
function hintShort(feedThere, count) {
  if (feedThere) return count ? `Feed +${count}` : "Feed";
  return count ? String(count) : "";
}

function drawRadar(view, feedBearing) {
  const canvas = el("radar");
  if (!canvas) return;
  const size = 44;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== size * dpr) {
    canvas.width = size * dpr;
    canvas.height = size * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const c = size / 2;
  const r = 15;
  const half = (Math.atan(metrics.w / 2 / metrics.f) * 180) / Math.PI;
  const rad = (deg) => ((deg - 90) * Math.PI) / 180;

  ctx.fillStyle = "rgba(29,155,240,0.28)";
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.arc(c, c, r + 3, rad(-half), rad(half));
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.stroke();

  const dot = (bearing, radius, color, size2) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(c + Math.cos(rad(bearing)) * radius, c + Math.sin(rad(bearing)) * radius, size2, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const pin of pins) {
    const bearing = wrap180(pin.az - view.yaw);
    dot(bearing, r, pin.ghost ? "rgba(255,255,255,0.75)" : pin.note ? "#f5a524" : "#00ba7c", 2.2);
  }
  dot(feedBearing, r, "#4cb4ff", 3.2);
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(c, c, 1.8, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Lay the room out for this view. Returns true when something was written.
 */
export function renderFrame(view, now = performance.now()) {
  if (!metrics.w) measureStage();
  if (!metrics.w) return false;
  const dt = lastFrame ? clamp((now - lastFrame) / 1000, 0, 0.1) : 0.016;
  lastFrame = now;
  const moving = stepFeed(dt);
  const key = `${view.yaw.toFixed(2)}|${view.pitch.toFixed(2)}|${view.roll.toFixed(2)}|${view.mode}`;
  if (!dirty && !moving && key === lastKey) return false;
  lastKey = key;
  dirty = false;

  const stage = el("arStage");
  const room = el("arRoom");
  const world = el("arWorld");
  const column = el("feedColumn");
  const { w, h, f, model, colW, parkX } = metrics;

  // Horizon: the room stays level while the phone tilts.
  const tilt = Math.abs(view.roll) > 0.05 ? `rotate(${(-view.roll).toFixed(2)}deg)` : "";
  if (room && room._tilt !== tilt) {
    room._tilt = tilt;
    room.style.transform = tilt;
    if (world) world.style.transform = tilt;
  }

  if (state.mode === "demo" && scene) {
    const canvas = el("arScene");
    const place = scenePlacement(scene.g, view, metrics.ppd);
    canvas.style.transform = `translate3d(${snap(-place.cx * place.scale)}px,${snap(-place.cy * place.scale)}px,0) scale(${place.scale.toFixed(4)})`;
  }

  // The stream.
  const at = project(feed.az, feed.el, view, f, model);
  const side = at.bearing < 0 ? -1 : 1;
  const rawX = at.front ? at.x : side * (parkX + colW);
  const follow = state.settings.followFeed !== false;
  const isParked = Math.abs(rawX) >= parkX;
  const x = follow ? clamp(rawX, -parkX, parkX) : clamp(rawX, -(parkX + PEEK + 40), parkX + PEEK + 40);
  const y = clamp(at.y, -h * FEED_LIFT, h * FEED_LIFT);
  const turn = state.settings.reducedMotion ? 0 : clamp(at.bearing * TURN_GAIN, -TURN_LIMIT, TURN_LIMIT);
  if (column) {
    column.style.transform = `translate3d(calc(-50% + ${snap(x)}px),${snap(y)}px,0) rotateY(${(-turn).toFixed(2)}deg)`;
    const nextParked = isParked ? (side < 0 ? "left" : "right") : "";
    if (nextParked !== parked) {
      parked = nextParked;
      column.classList.toggle("is-parked", !!parked);
      column.dataset.side = parked;
      const tab = el("feedTab");
      if (tab) tab.hidden = !(parked && follow);
      stage?.classList.toggle("feed-away", !!parked);
    }
  }

  for (const node of visible) {
    const depth = node._depth;
    if (!depth) continue;
    const shift = (depth.gain - 1) * 0.7;
    const next = `translate3d(${snap(x * shift)}px,${snap(y * shift)}px,0) scale(${depth.scale.toFixed(3)})`;
    if (node._tf !== next) {
      node._tf = next;
      node.style.transform = next;
    }
  }

  // Pins.
  let left = 0;
  let right = 0;
  let nearestLeft = null;
  let nearestRight = null;
  const feedShown = !isParked;
  for (const pin of pins) {
    const p = project(pin.az, pin.el, view, f, model);
    // A pin is a direction in the room, so it sits exactly there: no parallax,
    // or it would slide against the wall behind it as the view turns.
    const px = p.x;
    const py = p.y;
    const inView = p.front && Math.abs(px) <= w / 2 + 70 && Math.abs(py) <= h / 2 + 40;
    const drawn = p.front && Math.abs(px) <= w / 2 + 180 && Math.abs(py) <= h / 2 + 150;
    if (!inView) {
      const away = Math.abs(p.bearing);
      if (p.bearing < 0) {
        left++;
        if (!nearestLeft || away < nearestLeft.away) nearestLeft = { away, az: pin.az, el: pin.el };
      } else {
        right++;
        if (!nearestRight || away < nearestRight.away) nearestRight = { away, az: pin.az, el: pin.el };
      }
    }
    if (drawn !== pin.shown) {
      pin.shown = drawn;
      pin.node.classList.toggle("is-off", !drawn);
    }
    if (!drawn) continue;
    const open = pin.node.classList.contains("is-open");
    const chip = feedShown && !open && Math.abs(px - x) < colW / 2 + 90;
    if (chip !== pin.chip) {
      pin.chip = chip;
      pin.node.classList.toggle("is-chip", chip);
    }
    if (chip) {
      const dir = px >= x ? 1 : -1;
      (dir > 0 ? railRight : railLeft).push({ pin, y: py });
      continue;
    }
    if (pin.bead) {
      pin.bead = false;
      pin.node.classList.remove("is-bead");
    }
    pin.node.style.transform = `translate3d(${snap(px)}px,${snap(py)}px,0) translate(-50%,-50%) scale(${pin.depth.scale.toFixed(3)})`;
  }

  // A pin that sits behind the stream folds onto a rail beside it, at its own
  // height, so it never covers the post being read. With room to spare it keeps
  // its handle; on a phone it shrinks to a bead on the screen edge.
  for (const [dir, rail] of [[-1, railLeft], [1, railRight]]) {
    if (!rail.length) continue;
    const edge = x + dir * (colW / 2);
    const spare = w / 2 - dir * edge;
    const bead = spare < 150;
    const at = bead ? dir * (w / 2 - BEAD_INSET) : edge + dir * 12;
    const anchor = bead ? "-50%" : dir > 0 ? "0%" : "-100%";
    rail.sort((a, b) => a.y - b.y);
    let floor = -Infinity;
    for (const item of rail) {
      const y = Math.max(item.y, floor);
      floor = y + RAIL_GAP;
      if (item.pin.bead !== bead) {
        item.pin.bead = bead;
        item.pin.node.classList.toggle("is-bead", bead);
      }
      item.pin.node.style.transform = `translate3d(${snap(at)}px,${snap(y)}px,0) translate(${anchor},-50%)`;
    }
    rail.length = 0;
  }

  const feedLeft = isParked && side < 0 && !follow;
  const feedRight = isParked && side > 0 && !follow;
  setHint("left", hintText(feedLeft, left), feedLeft ? { feed: true } : nearestLeft, hintShort(feedLeft, left));
  setHint("right", hintText(feedRight, right), feedRight ? { feed: true } : nearestRight, hintShort(feedRight, right));

  drawRadar(view, at.bearing);
  updateLockBadge();
  return true;
}

export function updateLockBadge() {
  const badge = el("lockBadge");
  if (!badge) return;
  let key = "lockScroll";
  let cls = "is-scroll";
  if (!state.settings.worldLock || state.settings.reducedMotion) {
    key = "lockOff";
    cls = "is-off";
  } else if (state.lock.status === "requesting") {
    key = "lockAsk";
    cls = "is-calib";
  } else if (state.lock.status === "calibrating" && state.lock.available) {
    key = "lockCalib";
    cls = "is-calib";
  } else if (state.lock.status === "active" && state.lock.available) {
    key = "lockWorld";
    cls = "is-world";
  }
  if (key === lastBadge) return;
  lastBadge = key;
  badge.className = `lock-badge ${cls}`;
  badge.textContent = t(state, key);
}
