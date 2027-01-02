/**
 * Live X: the signed-in visitor's own home timeline.
 *
 * The browser only ever talks to this site (/api/x/...). The site's server
 * holds the sign-in, asks X for the timeline, and passes the posts back. No
 * token is ever readable here: the session is an HttpOnly cookie.
 *
 * Guests never reach this code path beyond one "is sign-in set up?" check.
 */
import { FEED_STORE } from "./state.js";
import { idbDelete, idbGet, idbPut } from "./gallery-idb.js";

const API = "/api/x";
export const LIVE_RECORD_ID = "x-live";
/** Cards kept in the room at once. Older ones fall off the end. */
export const MAX_LIVE_CARDS = 240;
const MAX_PINS = 40;

const ID = /^x-\d{1,24}$/;
const POST_ID = /^\d{1,24}$/;
const HANDLE = /^@\w{1,20}$/;
const KINDS = new Set(["post", "reply", "quote", "repost"]);
const IMAGE_HOSTS = new Set(["pbs.twimg.com", "abs.twimg.com"]);

/* ---------- cards ---------- */

function text(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);
}

function count(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function handle(value) {
  const h = String(value || "");
  return HANDLE.test(h) ? h : "";
}

/** Only images from X's own image hosts are ever put on the page. */
export function liveImage(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && IMAGE_HOSTS.has(url.hostname) ? url.toString() : "";
  } catch (_) {
    return "";
  }
}

function postLink(value, fallbackId) {
  const url = String(value || "");
  return /^https:\/\/x\.com\/[\w/]{1,80}$/.test(url) ? url : `https://x.com/i/web/status/${fallbackId}`;
}

/** Check one card from the server (or the local cache) field by field. Returns null if it cannot be shown. */
export function cleanLiveCard(raw) {
  if (!raw || typeof raw !== "object" || !ID.test(String(raw.id || ""))) return null;
  const postId = POST_ID.test(String(raw.postId || "")) ? String(raw.postId) : String(raw.id).slice(2);
  const who = handle(raw.handle) || "@x";
  const media = (Array.isArray(raw.media) ? raw.media : [])
    .map((m) => {
      const thumb = liveImage(m && m.thumb);
      if (!thumb) return null;
      const item = {
        type: m.type === "video" || m.type === "animated_gif" ? m.type : "photo",
        thumb,
        alt: text(m.alt, 300),
      };
      const w = count(m.w);
      const h = count(m.h);
      if (w && h) {
        item.w = w;
        item.h = h;
      }
      return item;
    })
    .filter(Boolean)
    .slice(0, 4);
  const body = text(raw.body, 2000);
  const quote =
    raw.quote && typeof raw.quote === "object"
      ? {
          name: text(raw.quote.name, 80) || "Post",
          handle: handle(raw.quote.handle) || "@x",
          body: text(raw.quote.body, 280),
          url: postLink(raw.quote.url, postId),
        }
      : null;
  if (!body && !media.length && !quote) return null;

  const stamp = Date.parse(raw.createdAt);
  const card = {
    id: String(raw.id),
    postId,
    source: "x",
    kind: KINDS.has(raw.kind) ? raw.kind : "post",
    name: text(raw.name, 80) || who.slice(1),
    handle: who,
    verified: raw.verified === true,
    avatar: liveImage(raw.avatar),
    body,
    createdAt: Number.isFinite(stamp) ? new Date(stamp).toISOString() : "",
    likes: count(raw.likes),
    reposts: count(raw.reposts),
    replies: count(raw.replies),
    url: postLink(raw.url, postId),
    media,
    moreMedia: count(raw.moreMedia),
  };
  if (handle(raw.repostedBy)) card.repostedBy = handle(raw.repostedBy);
  if (handle(raw.replyTo)) card.replyTo = handle(raw.replyTo);
  if (quote) card.quote = quote;
  if (raw.pinned === true) {
    card.pinned = true;
    card.az = Number(raw.az) || 0;
    card.el = Number(raw.el) || 0;
    if (raw.plane === "near" || raw.plane === "mid" || raw.plane === "far") card.plane = raw.plane;
  }
  return card;
}

export function cleanLiveCards(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const card = cleanLiveCard(raw);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    out.push(card);
  }
  return out;
}

/** Put newer posts on top of what is already showing. Returns the list and how many were new. */
export function mergeNewer(existing, incoming) {
  const have = new Set(existing.map((c) => c.id));
  const fresh = incoming.filter((c) => !have.has(c.id));
  return { cards: fresh.concat(existing).slice(0, MAX_LIVE_CARDS), added: fresh.length };
}

/** Add older posts below what is already showing. */
export function mergeOlder(existing, incoming) {
  const have = new Set(existing.map((c) => c.id));
  const fresh = incoming.filter((c) => !have.has(c.id));
  const cards = existing.concat(fresh);
  return { cards: cards.slice(0, MAX_LIVE_CARDS), added: fresh.length, full: cards.length >= MAX_LIVE_CARDS };
}

/**
 * The room's cards when Live X is the source: the timeline as the stream, then
 * whatever holds a spot in the room (pinned posts and notes). A pinned post is
 * shown once, at its pin.
 */
export function composeLive(cards, roomCards) {
  const held = new Set(roomCards.map((c) => String(c.id)));
  return cards.filter((c) => !held.has(String(c.id))).map((c) => ({ ...c })).concat(roomCards.map((c) => ({ ...c })));
}

/** "2m", "3h", "5d", then a short date. */
export function shortAge(iso, now = Date.now()) {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  const d = new Date(then);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return d.getFullYear() === new Date(now).getFullYear() ? `${month} ${d.getDate()}` : `${month} ${d.getDate()}, ${d.getFullYear()}`;
}

/** 1234 -> "1.2K". */
export function shortCount(value) {
  const n = count(value);
  if (n < 1000) return String(n);
  if (n < 10000) return (Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, "") + "K";
  if (n < 1e6) return Math.floor(n / 1000) + "K";
  return (Math.floor(n / 1e5) / 10).toFixed(1).replace(/\.0$/, "") + "M";
}

/* ---------- the site's own endpoints ---------- */

async function call(path, init = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: { Accept: "application/json", ...(init.headers || {}) },
    });
  } catch (_) {
    return { ok: false, status: 0, data: null };
  }
  // A plain static host answers unknown paths with a page, not JSON. That means "not set up".
  const isJson = (res.headers.get("Content-Type") || "").includes("application/json");
  let data = null;
  if (isJson) {
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
  }
  return { ok: res.ok && !!data, status: res.status, data };
}

function cleanUser(user) {
  if (!user || !/^\w{1,20}$/.test(String(user.username || ""))) return null;
  return {
    id: text(user.id, 24),
    name: text(user.name, 80) || String(user.username),
    username: String(user.username),
    avatar: liveImage(user.avatar),
    verified: user.verified === true,
  };
}

/**
 * Is sign-in set up on this site, and is this browser signed in?
 * state: "offline" | "unconfigured" | "signed-out" | "signed-in"
 */
export async function liveStatus() {
  const { ok, status, data } = await call("/me");
  if (status === 0) return { state: "offline" };
  if (!ok || data.configured !== true) {
    const list = data && Array.isArray(data.missing) ? data.missing.filter((m) => /^X_[A-Z_]{1,30}$/.test(m)) : [];
    const callbackUrl = data && /^https?:\/\/[\w.:-]+\/api\/x\/callback$/.test(String(data.callbackUrl || "")) ? data.callbackUrl : "";
    return { state: "unconfigured", missing: list, callbackUrl };
  }
  const user = data.signedIn ? cleanUser(data.user) : null;
  return user ? { state: "signed-in", user } : { state: "signed-out" };
}

// Timeline requests run one at a time. The server may renew the session while
// answering one, and two renewals at once would sign the visitor out.
let queue = Promise.resolve();

/**
 * One page of the home timeline. Pass { sinceId } for posts newer than one
 * already showing, and { token } or { untilId } for older ones.
 * Returns { ok: true, cards, next, newestId } or { ok: false, error, ... }.
 */
export function livePage({ token = "", sinceId = "", untilId = "" } = {}) {
  const run = async () => {
    const params = new URLSearchParams();
    if (token) params.set("pagination_token", token);
    if (sinceId) params.set("since_id", sinceId);
    if (untilId) params.set("until_id", untilId);
    const query = params.toString();
    const { ok, status, data } = await call("/feed" + (query ? "?" + query : ""));
    if (ok) {
      return {
        ok: true,
        cards: cleanLiveCards(data.cards),
        next: /^[\w-]{1,200}$/.test(String(data.next || "")) ? String(data.next) : "",
        newestId: POST_ID.test(String(data.newestId || "")) ? String(data.newestId) : "",
        user: cleanUser(data.user),
      };
    }
    if (status === 0) return { ok: false, error: "offline" };
    const error = data && typeof data.error === "string" ? data.error : status === 401 ? "signed_out" : "not_configured";
    const retryAt = data ? Number(data.retryAt) : 0;
    return {
      ok: false,
      error,
      // Milliseconds since 1970, as the server sends it.
      retryAt: Number.isFinite(retryAt) && retryAt > 0 ? retryAt : 0,
      budget: data && (data.budget === "user" || data.budget === "global") ? data.budget : "",
      detail: data && typeof data.detail === "string" ? text(data.detail, 240) : "",
    };
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function clock(ms) {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch (_) {
    return "";
  }
}

/**
 * What to tell the reader, and until when (ms) to stop asking by itself, after
 * a "rate_limited" answer: X asked for a pause, or today's read budget on this
 * site is used up.
 */
export function livePause(result, now = Date.now()) {
  const known = result.retryAt > now && result.retryAt - now <= 2 * 86400000;
  const at = known ? clock(result.retryAt) : "";
  const until = known ? result.retryAt : now + 5 * 60 * 1000;
  if (result.budget === "user" || result.budget === "global") {
    const why = result.budget === "user" ? "You have reached today's Live X limit." : "Live X has reached today's limit for this site.";
    return { until, line: `${why} New posts can load ${at ? `after ${at}` : "tomorrow"}.` };
  }
  return { until, line: at ? `X asked for a pause. Try again after ${at}.` : "X asked for a pause. Try again in a few minutes." };
}

export async function liveSignOut() {
  const { ok } = await call("/logout", { method: "POST" });
  return ok;
}

export const LIVE_SIGN_IN_PATH = API + "/login";

/* ---------- what this browser remembers ---------- */

/** The last timeline shown and the posts pinned from it, kept on this device only. */
export async function loadLiveCache() {
  try {
    const row = await idbGet(FEED_STORE, LIVE_RECORD_ID);
    if (!row) return null;
    return {
      user: cleanUser(row.user),
      cards: cleanLiveCards(row.cards).map((c) => {
        const { pinned, az, el, plane, ...rest } = c;
        return rest;
      }),
      pins: cleanLiveCards(row.pins).filter((c) => c.pinned).slice(0, MAX_PINS),
      next: /^[\w-]{1,200}$/.test(String(row.next || "")) ? String(row.next) : "",
      ended: row.ended === true,
      newestId: POST_ID.test(String(row.newestId || "")) ? String(row.newestId) : "",
      fetchedAt: Number(row.fetchedAt) || 0,
    };
  } catch (_) {
    return null;
  }
}

export async function saveLiveCache(x) {
  try {
    await idbPut(FEED_STORE, {
      id: LIVE_RECORD_ID,
      user: x.user,
      cards: x.cards.slice(0, MAX_LIVE_CARDS),
      pins: x.pins.slice(0, MAX_PINS),
      next: x.next,
      ended: x.ended,
      newestId: x.newestId,
      fetchedAt: x.fetchedAt,
    });
    return true;
  } catch (_) {
    return false;
  }
}

export async function clearLiveCache() {
  try {
    await idbDelete(FEED_STORE, LIVE_RECORD_ID);
  } catch (_) {}
}
