/**
 * Live X in the room: sign-in state, the timeline, refresh, and older posts.
 *
 * Sign-in is optional. A guest's browser asks this site one question ("is
 * sign-in switched on, and am I signed in?") and nothing else.
 */
import { state, saveSettings } from "../state.js";
import {
  LIVE_SIGN_IN_PATH,
  clearLiveCache,
  composeLive,
  livePage,
  livePause,
  liveSignOut,
  liveStatus,
  loadLiveCache,
  mergeNewer,
  mergeOlder,
  saveLiveCache,
} from "../x-live.js";
import { appendPosts, isRoomCard, refreshStreamFoot } from "../render/depth-stack.js";
import { $, $$, announce, closeSheets, escapeHtml, openSheet, timeAgo, toast } from "../ui.js";
import { hub } from "../hub.js";

const RETURN_KEY = "xray-x-return";
const STALE_MS = 3 * 60 * 1000;
const NEAR_END = 900; // px from the last card at which older posts load by themselves
const PULL_START = 10;
const PULL_GO = 72;
const x = state.x;

let ready = null;
let pauseUntil = 0;

const signedIn = () => x.status === "signed-in";
/** Live X can be shown: signed in, or offline with a timeline already on this device. */
export const liveUsable = () => signedIn() || (x.status === "offline" && x.cards.length > 0);
const idOf = (card) => String(card.id).slice(2);

/* ---------- state ---------- */

function resetTimeline() {
  x.cards = [];
  x.pins = [];
  x.next = "";
  x.ended = false;
  x.newestId = "";
  x.fetchedAt = 0;
  x.error = "";
  x.limitNote = "";
  pauseUntil = 0;
}

/** Put the timeline and the room's pins together and redraw. */
function relayout({ keepScroll = false } = {}) {
  if (state.feedSource !== "x") return;
  const scroll = $("#feedScroll");
  const at = scroll ? scroll.scrollTop : 0;
  const held = state.place && Array.isArray(state.layout) ? state.layout.filter(isRoomCard) : null;
  state.layout = held ? composeLive(x.cards, held) : hub.baseLayout();
  hub.rebuild();
  if (scroll) scroll.scrollTop = keepScroll ? at : 0;
}

async function start() {
  const [cache, status] = await Promise.all([loadLiveCache(), liveStatus()]);
  x.status = status.state;
  x.user = status.user || null;
  x.missing = status.missing || [];
  x.callbackUrl = status.callbackUrl || "";

  if (cache) {
    const sameUser = signedIn() && cache.user && cache.user.id === x.user.id;
    if (sameUser || x.status === "offline") {
      Object.assign(x, {
        cards: cache.cards,
        pins: cache.pins,
        next: cache.next,
        ended: cache.ended,
        newestId: cache.newestId,
        fetchedAt: cache.fetchedAt,
      });
      if (!x.user) x.user = cache.user;
    } else if (signedIn()) {
      // Someone else signed in on this browser. The last person's timeline goes.
      await clearLiveCache();
    }
  }
  if (state.feedSource === "x" && !liveUsable()) {
    state.feedSource = "demo";
    state.settings.feedSource = "demo";
    saveSettings();
  }
  renderLive();
  return x.status;
}

/** Resolves once this browser knows whether Live X is switched on and signed in. */
export function liveReady() {
  if (!ready) ready = start().catch(() => x.status);
  return ready;
}

/* ---------- messages ---------- */

function explain(result) {
  switch (result.error) {
    case "signed_out":
      return "Your X sign-in ended. Sign in again to refresh.";
    case "rate_limited":
      return livePause(result).line;
    case "forbidden":
      return "X did not allow this timeline to be read. The X app behind this site may need a higher access level.";
    case "offline":
      return x.cards.length ? "You are offline. Showing the posts already loaded." : "You are offline. Live X needs a connection.";
    case "not_configured":
      return "Live X is not switched on for this site.";
    default:
      return "X did not answer. Try again in a moment.";
  }
}

function fail(result, quiet) {
  const line = explain(result);
  x.error = line;
  if (result.error === "signed_out") {
    x.status = "signed-out";
    x.user = null;
    toast(line, { action: "Sign in", onAction: () => signIn() });
  } else {
    if (result.error === "rate_limited") pauseUntil = livePause(result).until;
    // A used-up daily limit lasts for hours, so the end of the stream keeps saying so.
    x.limitNote = result.error === "rate_limited" && result.budget ? line : "";
    if (result.error === "not_configured") x.status = "unconfigured";
    if (!quiet) toast(line, { duration: 4200 });
  }
  renderLive();
}

function endPause() {
  pauseUntil = 0;
  if (!x.limitNote) return;
  x.limitNote = "";
  x.error = "";
  refreshStreamFoot();
}

/* ---------- the timeline ---------- */

/** Fetch posts newer than the ones showing. The first call fetches the newest page. */
export async function refreshLive({ quiet = false } = {}) {
  if (x.loading) return false;
  if (!signedIn()) {
    if (!quiet) void connectX();
    return false;
  }
  if (quiet && Date.now() < pauseUntil) return false;
  const first = !x.cards.length;
  x.loading = true;
  x.error = "";
  setBusy(true);
  if (first && state.feedSource === "x") hub.rebuild();
  const page = await livePage(first ? {} : { sinceId: x.newestId || idOf(x.cards[0]) });
  x.loading = false;
  setBusy(false);
  if (!page.ok) {
    fail(page, quiet);
    if (state.feedSource === "x") {
      if (x.cards.length) refreshStreamFoot();
      else hub.rebuild();
    }
    return false;
  }
  if (page.user) x.user = page.user;
  endPause();
  let added = page.cards.length;
  if (first) {
    x.cards = page.cards;
    x.next = page.next;
    x.ended = !page.next;
  } else if (page.next) {
    // More arrived than one page holds. Start again from the newest rather than leave a gap.
    x.cards = page.cards;
    x.next = "";
    x.ended = false;
  } else {
    const merged = mergeNewer(x.cards, page.cards);
    x.cards = merged.cards;
    added = merged.added;
  }
  if (page.newestId) x.newestId = page.newestId;
  x.fetchedAt = Date.now();
  void saveLiveCache(x);
  renderLive();
  if (state.feedSource === "x" && (added || first)) relayout();
  if (added) {
    const line = added === 1 ? "1 new post." : `${added} new posts.`;
    if (!quiet || state.arOpen) toast(line);
    announce(line);
  } else if (!quiet) {
    toast("You are up to date.");
  }
  return true;
}

/** Fetch the next page of older posts and add it to the end of the stream. */
export async function loadOlder({ quiet = false } = {}) {
  if (x.loading || x.ended || !x.cards.length || !signedIn()) return false;
  if (quiet && Date.now() < pauseUntil) return false;
  x.loading = true;
  refreshStreamFoot();
  const page = await livePage(x.next ? { token: x.next } : { untilId: idOf(x.cards[x.cards.length - 1]) });
  x.loading = false;
  if (!page.ok) {
    fail(page, quiet);
    refreshStreamFoot();
    return false;
  }
  endPause();
  const have = new Set(x.cards.map((c) => c.id));
  const fresh = page.cards.filter((c) => !have.has(c.id));
  const merged = mergeOlder(x.cards, page.cards);
  x.cards = merged.cards;
  x.next = page.next;
  x.ended = !page.next || merged.full;
  void saveLiveCache(x);
  renderLive();
  if (state.feedSource === "x") {
    const room = Array.isArray(state.layout) ? state.layout.filter(isRoomCard) : [];
    const held = new Set(room.map((c) => String(c.id)));
    const kept = new Set(x.cards.map((c) => c.id));
    state.layout = composeLive(x.cards, room);
    if (!appendPosts(fresh.filter((c) => kept.has(c.id) && !held.has(c.id)))) relayout({ keepScroll: true });
    hub.updatePulse();
  }
  return true;
}

/** Called when the room opens: bring in what is new if the timeline has sat for a while. */
export function liveOnOpen() {
  if (state.feedSource !== "x" || !signedIn()) return;
  if (!x.cards.length || Date.now() - x.fetchedAt > STALE_MS) void refreshLive({ quiet: true });
}

/** A post was pinned or unpinned while no saved place is open. Remember it with the timeline. */
export function rememberLivePin(card) {
  x.pins = x.pins.filter((c) => String(c.id) !== String(card.id));
  if (card.pinned) x.pins.unshift({ ...card });
  void saveLiveCache(x);
}

/* ---------- sign in and out ---------- */

function signIn() {
  try {
    sessionStorage.setItem(RETURN_KEY, state.arOpen ? (state.mode === "live" ? "live" : "demo") : "landing");
  } catch (_) {}
  location.assign(LIVE_SIGN_IN_PATH);
}

/** The one entry point for "Connect X": does the right thing for the current state. */
export async function connectX() {
  await liveReady();
  if (x.status === "offline") {
    const status = await liveStatus();
    if (status.state === "offline") {
      toast("You are offline. Live X needs a connection.");
      return;
    }
    ready = null;
    await liveReady();
  }
  if (signedIn()) {
    closeSheets({ restore: false });
    hub.setFeedSource("x", { silent: true });
    if (!state.arOpen) hub.openRoom(true);
    else toast(`Showing your X timeline, @${x.user.username}.`);
    return;
  }
  renderLive();
  openSheet("xSheet");
}

/**
 * The browser just came back from X. Returns "live" or "demo" when the room
 * should open, or "" to stay on the page.
 */
export async function finishSignIn(outcome, reason) {
  let from = "";
  try {
    from = sessionStorage.getItem(RETURN_KEY) || "";
    sessionStorage.removeItem(RETURN_KEY);
  } catch (_) {}
  await liveReady();
  if (outcome === "connected") {
    if (!signedIn()) {
      toast("The sign-in did not stick. This browser may be blocking cookies for this site.", { duration: 5200 });
      return "";
    }
    hub.setFeedSource("x", { silent: true });
    toast(`Signed in as @${x.user.username}. Your timeline is in the room.`, { duration: 4200 });
    return from === "live" ? "live" : "demo";
  }
  if (outcome === "setup") {
    renderLive();
    openSheet("xSheet");
  } else if (outcome === "denied") {
    toast("Sign-in cancelled. Nothing was connected.");
  } else if (outcome === "error") {
    const lines = {
      expired: "That sign-in took too long. Try again.",
      state: "That sign-in could not be verified. Try again.",
    };
    toast(lines[reason] || "X did not complete the sign-in. Try again in a moment.", { duration: 4200 });
  }
  return "";
}

async function signOut() {
  const ok = await liveSignOut();
  if (!ok) {
    toast("Could not reach the site to sign out. Try again.");
    return;
  }
  x.status = "signed-out";
  x.user = null;
  resetTimeline();
  await clearLiveCache();
  if (state.feedSource === "x") hub.setFeedSource("demo", { silent: true });
  renderLive();
  toast("Signed out of X. Your timeline was removed from this device.");
}

/* ---------- what the page shows ---------- */

function setBusy(on) {
  $("#arStage")?.classList.toggle("is-fetching", on);
  $$('[data-x-action="refresh"]').forEach((btn) => (btn.disabled = on));
}

function personHtml() {
  const u = x.user;
  if (!u) return "";
  const photo = u.avatar
    ? `<img src="${escapeHtml(u.avatar)}" alt="" width="40" height="40" decoding="async" referrerpolicy="no-referrer" />`
    : "";
  const updated = x.fetchedAt ? `Updated ${timeAgo(x.fetchedAt)}` : "Not loaded yet";
  return `<span class="x-person"><span class="avatar" aria-hidden="true">${escapeHtml(u.name.slice(0, 1).toUpperCase())}${photo}</span><span class="x-who"><b>${escapeHtml(u.name)}</b><span>@${escapeHtml(u.username)} - ${escapeHtml(updated)}</span></span></span>`;
}

/** Bring the landing button, Feed Bay panel, and Live X sheet in line with state. */
export function renderLive() {
  const s = x.status;
  const root = document.documentElement;
  root.dataset.xLive = s;

  const cta = $("#btnConnectX");
  const label = $("#connectXLabel");
  const note = $("#connectXNote");
  if (cta && label) {
    label.textContent = signedIn() ? `Enter with @${x.user.username}'s live feed` : s === "signed-out" ? "Sign in with X" : "Connect X";
    cta.classList.toggle("is-live", signedIn());
  }
  if (note) {
    note.textContent = signedIn()
      ? "Your home timeline, newest first, floating in the room."
      : s === "unconfigured"
        ? "Live sign-in is not switched on for this site yet. Tap to see how to enable it."
        : s === "offline"
          ? "Live X needs a connection. The demo and your own files work offline."
          : "Optional and read-only. Float your real home timeline in the room.";
  }

  const seg = $('.seg-btn[data-feed-mode="x"]');
  if (seg) seg.textContent = x.cards.length && liveUsable() ? `Live X (${x.cards.length})` : "Live X";

  const panel = $("#xPanel");
  if (panel) {
    let html;
    if (signedIn()) {
      html = `${personHtml()}<span class="x-panel-actions"><button type="button" class="btn btn-secondary btn-sm" data-x-action="refresh">Refresh</button><button type="button" class="btn btn-ghost btn-sm" data-x-action="signout">Sign out</button></span>`;
    } else if (s === "signed-out") {
      html = `<span class="x-panel-text">Sign in with X to float your home timeline in the room. Read-only.</span><span class="x-panel-actions"><button type="button" class="btn btn-primary btn-sm" data-x-action="signin">Sign in with X</button><button type="button" class="btn btn-ghost btn-sm" data-x-action="about">How it works</button></span>`;
    } else if (s === "offline") {
      html = `<span class="x-panel-text">You are offline. Live X needs a connection.</span>`;
    } else {
      html = `<span class="x-panel-text">Live X sign-in is not switched on for this site yet.</span><span class="x-panel-actions"><button type="button" class="btn btn-secondary btn-sm" data-x-action="about">How to enable</button></span>`;
    }
    panel.innerHTML = html;
  }

  $$("[data-x-when]").forEach((el) => {
    const want = el.dataset.xWhen.split(" ");
    el.hidden = !want.includes(s === "unknown" ? "unconfigured" : s);
  });
  const who = $("#xSheetPerson");
  if (who) who.innerHTML = signedIn() ? personHtml() : "";
  const missing = $("#xMissing");
  if (missing) {
    missing.hidden = !x.missing.length;
    missing.textContent = x.missing.length ? `Not set here yet: ${x.missing.join(", ")}.` : "";
  }
  const callback = $("#xCallback");
  if (callback) callback.textContent = x.callbackUrl || `${location.origin}/api/x/callback`;
}

/* ---------- binding ---------- */

function bindPull(scroll) {
  const hint = $("#pullHint");
  const inner = $("#feedInner");
  let startY = 0;
  let pulling = false;
  let dist = 0;
  const canPull = () => state.feedSource === "x" && signedIn() && !x.loading && scroll.scrollTop <= 0;
  const show = (d) => {
    dist = d;
    if (hint) {
      hint.hidden = d <= 0;
      hint.classList.toggle("is-ready", d >= PULL_GO);
      hint.textContent = d >= PULL_GO ? "Release for new posts" : "Pull for new posts";
      hint.style.opacity = String(Math.min(1, d / 40));
    }
    if (inner) inner.style.translate = d > 0 ? `0 ${Math.round(Math.min(d, 110) * 0.5)}px` : "";
  };
  scroll.addEventListener(
    "touchstart",
    (e) => {
      pulling = e.touches.length === 1 && canPull();
      startY = pulling ? e.touches[0].clientY : 0;
    },
    { passive: true },
  );
  scroll.addEventListener(
    "touchmove",
    (e) => {
      if (!pulling) return;
      const d = e.touches[0].clientY - startY - PULL_START;
      if (scroll.scrollTop > 0) {
        pulling = false;
        show(0);
        return;
      }
      show(Math.max(0, d));
    },
    { passive: true },
  );
  const end = () => {
    const go = pulling && dist >= PULL_GO;
    pulling = false;
    show(0);
    if (go) void refreshLive();
  };
  scroll.addEventListener("touchend", end, { passive: true });
  scroll.addEventListener("touchcancel", end, { passive: true });
}

export function bindLive() {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-x-action]");
    if (!btn) return;
    const action = btn.dataset.xAction;
    if (action === "connect") void connectX();
    else if (action === "signin") signIn();
    else if (action === "refresh") void refreshLive();
    else if (action === "older") void loadOlder();
    else if (action === "signout") void signOut();
    else if (action === "about") {
      renderLive();
      openSheet("xSheet");
    } else if (action === "show") {
      closeSheets({ restore: false });
      hub.setFeedSource("x");
    } else if (action === "copy-callback") {
      const text = $("#xCallback")?.textContent || "";
      navigator.clipboard?.writeText(text).then(
        () => toast("Callback URL copied."),
        () => toast("Could not copy. Select the address and copy it by hand."),
      );
    }
  });

  const scroll = $("#feedScroll");
  if (scroll) {
    bindPull(scroll);
    let queued = false;
    scroll.addEventListener(
      "scroll",
      () => {
        if (queued || state.feedSource !== "x" || x.loading || x.ended || state.feedFilter) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < NEAR_END) void loadOlder({ quiet: true });
        });
      },
      { passive: true },
    );
  }

  // Coming back to the tab after a while: pick up what is new.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.arOpen) liveOnOpen();
  });
  renderLive();
}
