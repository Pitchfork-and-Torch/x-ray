/**
 * X-Ray entry point. Wires the room, the controls, and the sheets together.
 * Everything here runs in this tab. Camera frames are drawn to the page and
 * never sent anywhere.
 */
import { DRAFT_KEY, VERSION, loadSettings, saveSettings, state } from "./state.js";
import { applyLocale, t } from "./i18n.js";
import { checkCamera, onCameraDrop, startCamera, stopCamera } from "./camera.js";
import { awake, holdAwake, letSleep, wakeSupported } from "./wake.js";
import {
  likelyHasMotionSensors,
  needsOrientationPermission,
  northOffset,
  orientationSupported,
  startOrientation,
  stopOrientation,
} from "./sensors/orientation.js";
import {
  anchorOnNextReading,
  gazeAngles,
  ingestLook,
  lookAt,
  lookBy,
  reanchor,
  resetLook,
  resetPose,
  setAnchor,
  stepView,
  worldActive,
} from "./sensors/fusion.js";
import { wrap180 } from "./sensors/pose.js";
import {
  activeLayoutCards,
  backdrop,
  buildPosts,
  cardNode,
  demoLayout,
  ensureMutableLayout,
  ensureScene,
  feedSpot,
  hintTarget,
  invalidate,
  isRoomCard,
  measureStage,
  recenterFeed,
  refreshDepth,
  renderFrame,
  resetFeedSpot,
  roomCards,
  setFocus,
  stageMetrics,
  summonFeed,
  updateLockBadge,
} from "./render/depth-stack.js";
import { nextSceneId, sceneName } from "./render/scenes.js";
import { sampleAmbient } from "./ambient.js";
import { bindGestures } from "./gestures.js";
import { disposeAudio, setSpatialAudioEnabled, updateSpatialAudio } from "./audio-spatial.js";
import { enrichProblem, enrichWithXai, localInsight } from "./insights.js";
import { clearSpot, pinCard, unpinCard } from "./pins.js";
import { createNote } from "./notes.js";
import { anchorForPlace, listPlaces, originForSave } from "./places.js";
import { composeLive } from "./x-live.js";
import { loadOwnedFeed, saveOwnedFeed } from "./owned-feed.js";
import { loadApiKey, migrateLegacyGallery, saveApiKey } from "./gallery-idb.js";
import { probeImmersiveAr, startHitTest } from "./xr-hit.js";
import { $, $$, announce, bindUi, closeSheets, openSheet, sheetOpen, syncInert, toast } from "./ui.js";
import { hub } from "./hub.js";
import { bindCoach, coachEvent, coachTick, startCoach, stopCoach } from "./coach.js";
import { bindPreview, startPreview, stopPreview } from "./landing-preview.js";
import { bindCaptures, refreshGalleryThumb, takeMoment, takeStill } from "./features/captures.js";
import {
  applyPlace,
  bindPlaces,
  cyclePlaces,
  openPlaces,
  persistActivePlace,
  refreshPlacesList,
} from "./features/places-ui.js";
import { bindGlass, closeGlassPanel, syncGlass, toggleGhost, toggleGlassPanel } from "./features/glass-ui.js";
import { bindFeedBay, importedCount, openFeedBay, refreshFeedBay, setFeedSource, setFilter } from "./features/feed-ui.js";
import { bindLive, connectX, finishSignIn, liveOnOpen, liveReady, rememberLivePin } from "./features/x-ui.js";
import {
  bindRoom,
  burst,
  joinByCode,
  openRoomSheet,
  publishAnchors,
  refreshRoomUi,
  sendNote,
  sendReaction,
} from "./features/room-ui.js";

const tr = (key) => t(state, key);

/* ---------- layout data ---------- */

function loadDraft() {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (_) {
    return {};
  }
}

/** Remember which demo cards were pinned, and where, between visits. */
function saveDraft() {
  const stock = new Map(demoLayout().map((card) => [card.id, card]));
  const draft = {};
  for (const card of activeLayoutCards()) {
    const base = stock.get(card.id);
    if (!base) continue;
    const pinned = !!card.pinned;
    if (pinned !== !!base.pinned || (pinned && (card.az !== base.az || card.el !== base.el))) {
      draft[card.id] = { pinned, az: Number(card.az) || 0, el: Number(card.el) || 0 };
    }
  }
  try {
    if (Object.keys(draft).length) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch (_) {}
}

/** The cards to show when no saved place is open. */
function baseLayout() {
  const notes = state.ownedCards.filter((card) => card.source === "note").map((card) => ({ ...card }));
  if (state.feedSource === "x") return composeLive(state.x.cards, state.x.pins.concat(notes));
  if (state.feedSource === "owned") {
    if (importedCount()) return state.ownedCards.map((card) => ({ ...card }));
    state.feedSource = "demo";
    state.settings.feedSource = "demo";
  }
  const draft = loadDraft();
  return demoLayout()
    .map((card) => {
      const saved = draft[card.id];
      return saved ? { ...card, pinned: !!saved.pinned, az: Number(saved.az) || 0, el: Number(saved.el) || 0 } : card;
    })
    .concat(notes);
}

function feedLabel() {
  if (state.feedSource === "x") return state.x.user ? `LIVE X @${state.x.user.username.toUpperCase()}` : "LIVE X";
  return state.feedSource === "owned" ? `YOUR FEED ${importedCount()}` : "FEED DEMO";
}

function updateChips() {
  const place = $("#placeChip");
  if (place) {
    place.hidden = !state.place;
    place.textContent = state.place ? `PLACE ${state.place.name.toUpperCase()}` : "";
    if (state.place) place.setAttribute("aria-label", `Place: ${state.place.name}. Open Places.`);
  }
  const feed = $("#feedChip");
  if (feed) {
    const filter = state.feedFilter;
    feed.textContent = filter ? `FILTER ${filter.toUpperCase()}` : feedLabel();
    feed.classList.toggle("has-filter", !!filter);
    feed.classList.toggle("is-live", !filter && state.feedSource === "x");
    feed.setAttribute("aria-label", filter ? `Filtered by ${filter}. Open Feed Bay.` : `${feedLabel()}. Open Feed Bay.`);
  }
  const scene = $("#sceneLabel");
  if (scene) scene.textContent = sceneName(state.settings.scene);
}

function updatePulse() {
  const set = (sel, text) => $$(sel).forEach((el) => (el.textContent = text));
  set(".pulse-version", buildId() ? `v${VERSION} (${buildId().split("-").pop()})` : `v${VERSION}`);
  set(".pulse-cache", `xray-v${VERSION}`);
  set(".pulse-camera", state.cameraPerm);
  set(".pulse-awake", !wakeSupported() ? "not available here" : awake() ? "held while the room is open" : "not held");
  set(".pulse-lock", state.xrOn ? "WEBXR" : $("#lockBadge")?.textContent || tr("lockScroll"));
  set(".pulse-compass", !worldActive() ? "not in use" : Number.isFinite(northOffset()) ? "found" : "not found yet");
  set(".pulse-feed", feedLabel());
  const who = state.x.user && state.x.user.username ? `signed in as @${state.x.user.username}` : "signed in";
  set(".pulse-x", { "signed-in": who, unconfigured: "not switched on for this site", offline: "offline" }[state.x.status] || "not signed in");
  set(".pulse-places", state.place ? `${state.placesCount} (open: ${state.place.name})` : String(state.placesCount));
  set(".pulse-gallery", String(state.galleryCount || 0));
  set(".pulse-room", state.room.id ? `${state.room.id} (${state.room.phase})` : "none");
  set(".pulse-signal", state.signalLive ? "live" : "not checked or unreachable");
}

/** Rebuild the cards from state and bring the chips and card bar in line. */
function rebuild() {
  if (state.focusId && !findCard(state.focusId)) state.focusId = "";
  buildPosts();
  updateChips();
  updateCardBar();
  refreshFeedBay();
  if (state.settings.spatialAudio && state.arOpen) setSpatialAudioEnabled(true);
  updatePulse();
}

/**
 * A card was pinned, moved, added, or removed. Redraw, save, and tell a peer.
 * `card` is the changed card; `removedId` is the id of one that was deleted.
 */
function layoutChanged(change = {}) {
  rebuild();
  void persistLayout(change);
  publishAnchors();
}

async function persistLayout({ card, removedId }) {
  let ownedDirty = false;
  if (removedId != null) {
    const before = state.ownedCards.length;
    state.ownedCards = state.ownedCards.filter((c) => String(c.id) !== String(removedId));
    ownedDirty = state.ownedCards.length !== before;
  }
  if (card && card.source === "x") {
    // A live post is never copied into your own feed. Outside a saved place, its pin rides with the timeline.
    if (!state.place) rememberLivePin(card);
  } else if (card && card.source !== "demo") {
    const i = state.ownedCards.findIndex((c) => String(c.id) === String(card.id));
    if (i >= 0) {
      // A pin moved inside a saved place belongs to that place, not to the feed.
      if (card.source === "note" || !state.place) {
        state.ownedCards[i] = { ...card };
        ownedDirty = true;
      }
    } else {
      state.ownedCards.unshift({ ...card });
      ownedDirty = true;
    }
  }
  if (ownedDirty) {
    state.ownedCount = importedCount();
    try {
      await saveOwnedFeed(state.ownedCards);
    } catch (_) {
      toast("Could not save that change. Storage may be full.");
    }
  }
  if (state.place) await persistActivePlace();
  else if (state.feedSource === "demo") saveDraft();
}

/* ---------- preferences ---------- */

function applyPrefs() {
  const s = state.settings;
  const root = document.documentElement;
  root.classList.toggle("high-contrast", !!s.highContrast);
  root.classList.toggle("battery-saver", !!s.batterySaver);
  root.classList.toggle("reduced-motion", !!s.reducedMotion);
  const checks = {
    setWorldLock: s.worldLock,
    setFollow: s.followFeed !== false,
    setWalkSafe: s.walkSafe,
    setInsights: s.showInsights,
    setSpatialAudio: s.spatialAudio,
    setBattery: s.batterySaver,
    setReduced: s.reducedMotion,
    setContrast: s.highContrast,
    setKeepAwake: s.keepAwake !== false,
  };
  for (const [id, on] of Object.entries(checks)) {
    const el = document.getElementById(id);
    if (el) el.checked = !!on;
  }
  const secs = $("#momentSeconds");
  if (secs) secs.value = Number(s.momentSeconds) === 5 ? "5" : "3";
  const xr = $("#btnXr");
  if (xr && (s.reducedMotion || s.batterySaver)) xr.hidden = true;
  syncGlass();
  invalidate();
  updateLockBadge();
}

/* ---------- the frame loop ---------- */

let lastDraw = 0;
let lastViewMode = "";
let placeAlign = null;

/* Frosted glass is the costliest thing on screen to redraw. It steps aside while
   the room is turning or the feed is scrolling, and comes back once the view rests. */
const TURN_START = 6; // degrees per second
const TURN_KEEP = 2.5;
const REST_MS = 240;
const motion = { yaw: 0, pitch: 0, at: 0, until: 0, on: false };

function noteMovement(now = performance.now()) {
  motion.until = now + REST_MS;
}

function trackMovement(view, now) {
  const dt = now - motion.at;
  if (motion.at && dt > 0 && dt < 250) {
    const turned = Math.abs(wrap180(view.yaw - motion.yaw)) + Math.abs(view.pitch - motion.pitch);
    if ((turned * 1000) / dt > (motion.on ? TURN_KEEP : TURN_START)) noteMovement(now);
  }
  motion.yaw = view.yaw;
  motion.pitch = view.pitch;
  motion.at = now;
  const on = now < motion.until;
  if (on === motion.on) return;
  motion.on = on;
  $("#arStage")?.classList.toggle("is-moving", on);
}

function frame(now) {
  state.rafId = 0;
  if (!state.arOpen || document.hidden) return;
  state.rafId = requestAnimationFrame(frame);
  // Battery saver draws at about half rate.
  if (state.settings.batterySaver && now - lastDraw < 30) return;
  lastDraw = now;

  const view = stepView(now);
  if (view.mode !== lastViewMode) {
    lastViewMode = view.mode;
    const stage = $("#arStage");
    if (stage) stage.dataset.view = view.mode;
  }
  alignTick(now);
  trackMovement(view, now);
  renderFrame(view, now);
  sampleAmbient(now, backdrop());
  if (state.settings.spatialAudio) updateSpatialAudio();
  coachTick(view);
}

function startLoop() {
  if (!state.rafId && state.arOpen && !document.hidden) state.rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (state.rafId) cancelAnimationFrame(state.rafId);
  state.rafId = 0;
}

/* ---------- motion and the anchor ---------- */

let motionBusy = false;

function showMotionPill(on) {
  const pill = $("#btnEnableLock");
  if (pill) pill.hidden = !on;
}

function wantsMotion() {
  return !!state.settings.worldLock && !state.settings.reducedMotion;
}

/**
 * Line the room up with a saved place. With a compass the room faces the way it
 * did when it was saved. Without one it faces wherever the phone points now.
 */
function anchorToPlace(place) {
  resetFeedSpot();
  placeAlign = null;
  if (!worldActive()) {
    resetLook();
    return "look";
  }
  const lock = state.lock;
  const found = anchorForPlace(place, lock.heading, northOffset());
  const savedPitch = Number(place.origin && place.origin.pitch0) || 0;
  const pitch = found.exact && Math.abs(savedPitch - lock.pitch) < 25 ? savedPitch : lock.pitch;
  setAnchor(found.heading, pitch);
  if (found.exact) return "exact";
  if (place.origin && place.origin.absolute) {
    // The compass needs a moment after the sensors start. Keep trying briefly.
    placeAlign = { id: place.id, until: performance.now() + 4000 };
    return "pending";
  }
  return "manual";
}

function alignTick(now) {
  if (!placeAlign) return;
  if (now > placeAlign.until || !state.place || state.place.id !== placeAlign.id || !worldActive()) {
    placeAlign = null;
    return;
  }
  if (!Number.isFinite(northOffset())) return;
  const found = anchorForPlace(state.place, state.lock.heading, northOffset());
  placeAlign = null;
  if (found.exact) setAnchor(found.heading, state.lock.pitch0);
}

function currentOrigin() {
  return originForSave(state.lock.yaw0, state.lock.pitch0, worldActive() ? northOffset() : null);
}

async function startMotion({ fromGesture = false, quiet = false } = {}) {
  if (state.lock.available) return true;
  if (motionBusy || !wantsMotion()) return false;
  if (!orientationSupported()) {
    if (!quiet) toast(tr("toastLockSilent"));
    return false;
  }
  motionBusy = true;
  state.lock.status = "requesting";
  updateLockBadge();
  const result = await startOrientation(ingestLook);
  motionBusy = false;
  if (!state.arOpen || !wantsMotion()) {
    stopMotion();
    return false;
  }
  if (result.ok) {
    state.lock.available = true;
    state.lock.status = "active";
    showMotionPill(false);
    if (state.place) anchorToPlace(state.place);
    else {
      anchorOnNextReading();
      resetFeedSpot();
    }
    if (!quiet) {
      toast(tr("toastLockOn"));
      announce(tr("toastLockOn"));
    }
  } else {
    state.lock.available = false;
    state.lock.status = "fallback";
    resetPose();
    // Some browsers only ask for motion access from a tap. Offer one instead of giving up.
    const askByTap = result.reason === "denied" && !fromGesture && needsOrientationPermission();
    showMotionPill(askByTap);
    if (result.reason === "denied" && !askByTap) toast(tr("toastLockDenied"));
    else if (!quiet && result.reason === "silent") toast(tr("toastLockSilent"));
  }
  invalidate();
  updateLockBadge();
  updatePulse();
  return !!result.ok;
}

function stopMotion() {
  stopOrientation();
  state.lock.available = false;
  state.lock.status = "fallback";
  placeAlign = null;
  resetPose();
  resetLook();
  resetFeedSpot();
  invalidate();
  updateLockBadge();
}

function onLockBadge() {
  if (state.settings.reducedMotion) {
    toast("Reduced motion is on, so the room holds still. Drag or use the arrow keys to look.");
    return;
  }
  if (!state.settings.worldLock) {
    toast("World lock is off.", {
      action: "Turn on",
      onAction: () => {
        state.settings.worldLock = true;
        saveSettings();
        applyPrefs();
        void startMotion({ fromGesture: true });
      },
    });
    return;
  }
  if (worldActive()) {
    toast("World lock is on. Cards hold their place as you turn. Re-anchor if they drift.");
    return;
  }
  if (orientationSupported() && likelyHasMotionSensors()) {
    void startMotion({ fromGesture: true });
    return;
  }
  toast("No motion sensors here. Drag to look around, or use the arrow keys.");
}

function doReanchor() {
  if (!state.arOpen) return;
  if (!state.lock.available && wantsMotion() && needsOrientationPermission() && !$("#btnEnableLock")?.hidden) {
    void startMotion({ fromGesture: true });
    return;
  }
  const world = worldActive();
  placeAlign = null;
  if (world) recenterFeed(state.view.yaw, state.view.pitch);
  else recenterFeed(0, 0);
  reanchor();
  updateLockBadge();
  const line = world ? tr("toastReanchor") : "Back to the feed, straight ahead.";
  toast(line);
  announce(line);
  coachEvent("reanchor");
  if (world && state.place) void persistActivePlace();
}

/** Turn to, or call over, the stream when it is out of view. */
function bringFeed() {
  if (worldActive()) {
    summonFeed();
    toast("Feed brought to where you are looking.");
  } else {
    const spot = feedSpot();
    lookAt(spot.targetAz, spot.targetEl);
  }
}

function followHint(side) {
  const target = hintTarget(side);
  if (!target) return;
  if (target.feed) {
    bringFeed();
    return;
  }
  if (worldActive()) {
    const turn = Math.round(Math.abs(wrap180(target.az - state.view.yaw)) / 5) * 5;
    toast(`Turn ${side} about ${turn} degrees to find it.`);
  } else {
    lookAt(target.az, target.el);
  }
}

/* ---------- backdrop: demo scene or live camera ---------- */

let modeBusy = false;

async function setMode(mode, opts = {}) {
  if (modeBusy) return;
  const stage = $("#arStage");
  const pills = $$(".mode-pill");
  let next = mode === "live" ? "live" : "demo";
  if (next === "live") {
    modeBusy = true;
    pills.forEach((pill) => pill.classList.toggle("is-busy", pill.dataset.mode === "live"));
    const result = await startCamera();
    modeBusy = false;
    pills.forEach((pill) => pill.classList.remove("is-busy"));
    if (!state.arOpen) {
      stopCamera();
      return;
    }
    if (result.ok) {
      toast(tr("toastCam"));
    } else {
      next = "demo";
      const lines = { missing: "toastNoCamera", busy: "toastCamBusy", denied: "toastDenied" };
      const line = lines[result.reason]
        ? tr(lines[result.reason])
        : "This browser cannot open the camera. Showing a demo scene instead.";
      toast(line, { duration: 4200 });
      announce(line);
    }
  } else {
    stopCamera();
    if (!opts.quiet) toast(tr("toastDemo"));
  }
  state.mode = next;
  if (stage) stage.dataset.mode = next;
  pills.forEach((pill) => pill.setAttribute("aria-pressed", pill.dataset.mode === next ? "true" : "false"));
  const scene = $("#btnScene");
  if (scene) scene.hidden = next !== "demo";
  measureStage();
  ensureScene();
  sampleAmbient(performance.now(), backdrop(), true);
  invalidate();
  updatePulse();
}

/** The tab came back, or the camera dropped out: put the live picture back if it can be. */
async function reviveCamera() {
  if (!state.arOpen || state.mode !== "live" || document.hidden || modeBusy) return;
  const result = await checkCamera();
  if (!state.arOpen || state.mode !== "live") return;
  if (result === "lost") {
    await setMode("demo", { quiet: true });
    const line = "The camera stopped. Showing a demo scene. Tap Live to bring it back.";
    toast(line, { duration: 5200 });
    announce(line);
  } else if (result === "restarted") {
    measureStage();
    invalidate();
  }
}

function keepAwake() {
  if (state.arOpen && state.settings.keepAwake !== false) void holdAwake().then(updatePulse);
}

function cycleScene() {
  if (state.mode !== "demo") return;
  const stage = $("#arStage");
  const swap = () => {
    state.settings.scene = nextSceneId(state.settings.scene);
    saveSettings();
    ensureScene();
    sampleAmbient(performance.now(), backdrop(), true);
    updateChips();
    stage?.classList.remove("scene-swap");
    const name = sceneName(state.settings.scene);
    toast(`Scene: ${name}`);
    announce(`Scene: ${name}`);
  };
  if (state.settings.reducedMotion || !stage) {
    swap();
    return;
  }
  stage.classList.add("scene-swap");
  setTimeout(swap, 200);
}

/* ---------- opening and closing the room ---------- */

let pendingLive = false;

async function showStage(live, opts = {}) {
  closeSheets({ restore: false });
  const root = $("#arRoot");
  if (!root) return;
  const already = state.arOpen;
  state.arOpen = true;
  root.classList.add("is-open");
  root.setAttribute("aria-hidden", "false");
  document.documentElement.classList.add("ar-open");
  syncInert();
  stopPreview();
  if (!already) {
    resetLook();
    resetFeedSpot();
    lastViewMode = "";
  }
  if (!Array.isArray(state.layout) || !state.layout.length) state.layout = baseLayout();
  rebuild();
  measureStage();
  // Ask for motion while the tap that opened the room still counts as a gesture.
  const canMove = wantsMotion() && orientationSupported() && likelyHasMotionSensors();
  const early = canMove && opts.motionGesture ? startMotion({ fromGesture: true, quiet: true }) : null;
  await setMode(live ? "live" : "demo", { quiet: true });
  if (!state.arOpen) return;
  startLoop();
  if (!already) $("#feedScroll")?.focus({ preventScroll: true });

  if (early) await early;
  else if (canMove) await startMotion({ quiet: true });
  if (!state.arOpen) return;
  if (state.settings.spatialAudio) setSpatialAudioEnabled(true);
  keepAwake();
  liveOnOpen();
  if (!state.settings.seenCoach410) setTimeout(() => state.arOpen && !sheetOpen() && startCoach(), 700);
}

/** Enter the room. First-time phone visitors get one short screen that explains motion. */
function openRoom(live) {
  const firstTime = !state.settings.seenOnboarding400;
  if (firstTime && wantsMotion() && orientationSupported() && likelyHasMotionSensors()) {
    pendingLive = !!live;
    const go = $("#btnOnboardContinue");
    if (go) go.textContent = live ? tr("enter") : tr("continueDemo");
    openSheet("onboardingSheet", { focus: "#btnOnboardContinue" });
    return;
  }
  markOnboarded();
  void showStage(live, { motionGesture: true });
}

function markOnboarded() {
  if (state.settings.seenOnboarding400) return;
  state.settings.seenOnboarding400 = true;
  state.settings.seenOnboarding = true;
  saveSettings();
}

function closeRoom() {
  if (!state.arOpen) return;
  state.arOpen = false;
  stopLoop();
  stopCamera();
  stopMotion();
  showMotionPill(false);
  disposeAudio();
  letSleep();
  void endXr();
  stopCoach();
  closeGlassPanel();
  selectCard("");
  closeSheets({ restore: false });
  const root = $("#arRoot");
  root?.classList.remove("is-open");
  root?.setAttribute("aria-hidden", "true");
  document.documentElement.classList.remove("ar-open");
  state.mode = "demo";
  syncInert();
  startPreview();
  updatePulse();
  $("#btnDemo")?.focus({ preventScroll: true });
}

/* ---------- cards: select, pin, react, insight, delete ---------- */

function findCard(id) {
  const key = String(id);
  return (
    activeLayoutCards().find((card) => String(card.id) === key) ||
    (state.ghosts || []).find((card) => String(card.id) === key) ||
    null
  );
}

function updateCardBar() {
  const bar = $("#cardBar");
  if (!bar) return;
  const card = state.focusId ? findCard(state.focusId) : null;
  bar.hidden = !card;
  if (!card) return;
  const ghost = !!card.ghost;
  const note = card.source === "note";
  const pinned = isRoomCard(card);
  const label = $("#cardBarLabel");
  if (label) {
    label.textContent = ghost
      ? `Peer pin from ${card.handle || "@peer"}`
      : note
        ? "Your note"
        : `${card.handle || "@local"}${pinned ? " - pinned" : ""}`;
  }
  const pin = $("#btnPin");
  if (pin) {
    pin.hidden = ghost || note;
    pin.textContent = pinned ? "Unpin" : "Pin here";
    pin.setAttribute("aria-pressed", pinned ? "true" : "false");
  }
  const insight = $("#btnCardInsight");
  if (insight) insight.hidden = ghost || !state.settings.showInsights;
  const remove = $("#btnCardRemove");
  if (remove) remove.hidden = ghost || card.source === "demo" || card.source === "x";
  const open = $("#btnOpenOnX");
  if (open) {
    const link = !ghost && card.source === "x" && /^https:\/\/x\.com\//.test(card.url || "") ? card.url : "";
    open.hidden = !link;
    if (link) open.href = link;
    else open.removeAttribute("href");
  }
}

function selectCard(id) {
  const next = id && String(id) !== state.focusId ? String(id) : "";
  setFocus(next);
  updateCardBar();
  return next ? cardNode(next) : null;
}

/** A clear spot for a new pin: where the user is looking, but not on top of the stream when there is room beside it. */
function spotForNewPin() {
  const gaze = gazeAngles();
  const m = stageMetrics();
  const feed = feedSpot();
  const bearing = wrap180(gaze.az - feed.az);
  const ppd = m.ppd || 10;
  const clearance = m.colW / 2 + 150;
  let az = gaze.az;
  if (Math.abs(bearing) * ppd < clearance && m.w / 2 > clearance + 130) {
    const pins = roomCards();
    const count = (side) =>
      pins.filter((p) => Math.sign(wrap180(p.az - feed.az)) === side && Math.abs(wrap180(p.az - gaze.az)) < 60).length;
    const side = count(1) <= count(-1) ? 1 : -1;
    az = wrap180(feed.az + (side * clearance) / ppd);
  }
  // Leave a pin card's worth of room between neighbours, whatever the zoom.
  const gap = { az: 250 / ppd, el: 112 / ppd };
  return clearSpot({ az: Math.round(az * 10) / 10, el: gaze.el }, roomCards(), gap);
}

function focusedLayoutIndex() {
  if (!state.focusId) return -1;
  return ensureMutableLayout().findIndex((card) => String(card.id) === state.focusId);
}

function togglePin() {
  const idx = focusedLayoutIndex();
  if (idx < 0) {
    toast("Tap a card first, then Pin here.");
    return;
  }
  const layout = state.layout;
  const before = layout[idx];
  if (before.source === "note") return;
  const wasPinned = isRoomCard(before);
  const after = wasPinned ? unpinCard(before) : pinCard(before, spotForNewPin());
  if (!after) return;
  layout[idx] = after;
  layoutChanged({ card: after });
  const undo = () => {
    const i = state.layout ? state.layout.findIndex((card) => String(card.id) === String(before.id)) : -1;
    if (i < 0) return;
    state.layout[i] = before;
    layoutChanged({ card: before });
  };
  if (wasPinned) {
    toast("Back in the feed.", { action: "Undo", onAction: undo });
  } else {
    toast("Pinned. It stays at this spot in the room.", { action: "Undo", onAction: undo });
    try {
      if (navigator.vibrate) navigator.vibrate(12);
    } catch (_) {}
    coachEvent("pin");
  }
  announce(wasPinned ? "Card returned to the feed" : "Card pinned");
}

function removeFocused() {
  const idx = focusedLayoutIndex();
  if (idx < 0) return;
  const layout = state.layout;
  const card = layout[idx];
  if (card.source === "demo" || card.source === "x") return;
  layout.splice(idx, 1);
  state.focusId = "";
  layoutChanged({ removedId: card.id });
  toast(card.source === "note" ? "Note deleted." : "Card removed from your feed.", {
    action: "Undo",
    onAction: () => {
      const list = ensureMutableLayout();
      list.splice(Math.min(idx, list.length), 0, card);
      layoutChanged({ card });
    },
  });
}

function showInsight(node) {
  if (!node) {
    toast("Tap a card first.");
    return null;
  }
  const slot = node.querySelector("[data-insight-slot]");
  if (!slot) return null;
  if (!slot.hidden && slot.dataset.kind === "local") {
    slot.hidden = true;
    return slot;
  }
  slot.textContent = localInsight(node);
  slot.dataset.kind = "local";
  slot.hidden = false;
  invalidate();
  return slot;
}

const enriching = new WeakSet(); // insight bubbles still waiting on xAI

async function enrichFocused() {
  const node = cardNode(state.focusId);
  if (!node) {
    toast("Tap a card in the room first, then Enrich.");
    return;
  }
  let key = state.settings.apiKey;
  if (!key) {
    try {
      key = await loadApiKey();
    } catch (_) {
      key = "";
    }
  }
  if (!key) {
    toast("Save an xAI key first. It stays in this browser.");
    return;
  }
  const slot = node.querySelector("[data-insight-slot]");
  if (!slot) {
    toast("Turn on Insight bubbles first.");
    return;
  }
  closeSheets();
  if (enriching.has(slot)) return;
  enriching.add(slot);
  slot.textContent = "Asking api.x.ai about this card's text...";
  slot.dataset.kind = "remote";
  slot.hidden = false;
  try {
    slot.textContent = await enrichWithXai(node.dataset.body || "", key);
  } catch (err) {
    slot.textContent = localInsight(node);
    slot.dataset.kind = "local";
    const fixKey = () => {
      openSheet("settingsSheet", { focus: "#apiKeyInput" });
      $("#apiKeyInput")?.scrollIntoView({ block: "center" });
    };
    const fix = err?.code === "bad-key" ? { action: "Settings", onAction: fixKey } : {};
    toast(enrichProblem(err), { duration: 6000, ...fix });
  } finally {
    enriching.delete(slot);
  }
}

function reactFocused() {
  const node = cardNode(state.focusId);
  if (!node) {
    toast("Tap a card first, then React.");
    return;
  }
  burst(node, "✦");
  sendReaction(state.focusId);
}

function dropNote() {
  const input = $("#noteInput");
  const note = createNote(input?.value || "", spotForNewPin());
  if (!note) {
    toast("Write a note first.");
    input?.focus();
    return;
  }
  ensureMutableLayout().push(note);
  if (input) input.value = "";
  closeSheets();
  layoutChanged({ card: note });
  sendNote(note);
  coachEvent("pin");
  toast("Note dropped where you are looking.", {
    action: "Undo",
    onAction: () => {
      const i = state.layout ? state.layout.findIndex((card) => card.id === note.id) : -1;
      if (i < 0) return;
      state.layout.splice(i, 1);
      layoutChanged({ removedId: note.id });
    },
  });
}

/* ---------- WebXR plane pins (optional, off by default) ---------- */

async function startXr() {
  if (state.settings.reducedMotion || state.settings.batterySaver) {
    toast("Plane pins are off while reduced motion or battery saver is on.");
    return;
  }
  const started = await startHitTest({
    reducedMotion: state.settings.reducedMotion,
    batterySaver: state.settings.batterySaver,
    onSelect: (angles) => {
      const idx = focusedLayoutIndex();
      if (idx < 0) return;
      const card = state.layout[idx];
      if (card.source === "note") return;
      const next = pinCard(card, angles);
      state.layout[idx] = next;
      layoutChanged({ card: next });
      toast("Pinned on a detected surface.");
    },
  });
  state.xrOn = !!started.ok;
  state.xrSession = started.ok ? started.session : null;
  toast(
    started.ok
      ? "Plane pins on. Tap a card, then tap a surface."
      : "Plane detection is not available here. Pins stay as directions.",
  );
  updatePulse();
}

async function endXr() {
  state.xrOn = false;
  try {
    await state.xrSession?.end();
  } catch (_) {}
  state.xrSession = null;
}

/* ---------- binding ---------- */

function bindStage() {
  const stage = $("#arStage");
  const room = $("#arRoom");
  const scroll = $("#feedScroll");
  if (!stage || !room) return;

  let pressTimer = 0;
  let pressed = false;
  let pressAt = null;
  const cancelPress = () => {
    clearTimeout(pressTimer);
    pressTimer = 0;
  };
  room.addEventListener("pointerdown", (e) => {
    const node = e.target.closest(".post-card, .room-pin");
    pressed = false;
    cancelPress();
    if (!node || !state.settings.showInsights) return;
    pressAt = { x: e.clientX, y: e.clientY };
    pressTimer = setTimeout(() => {
      pressed = true;
      if (state.focusId !== node.dataset.id) selectCard(node.dataset.id);
      const slot = cardNode(state.focusId)?.querySelector("[data-insight-slot]");
      if (slot) slot.hidden = true;
      showInsight(cardNode(state.focusId));
    }, 520);
  });
  room.addEventListener("pointermove", (e) => {
    if (pressTimer && pressAt && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 8) cancelPress();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) room.addEventListener(type, cancelPress);
  room.addEventListener("contextmenu", (e) => {
    if (e.target.closest(".post-card, .room-pin")) e.preventDefault();
  });

  stage.addEventListener("click", (e) => {
    if (e.target.closest("[data-clear-filter]")) {
      setFilter("");
      return;
    }
    const node = e.target.closest(".post-card, .room-pin");
    if (node) {
      if (pressed) {
        pressed = false;
        return;
      }
      selectCard(node.dataset.id);
      return;
    }
    if (e.target.closest("button, a, .dock, .chrome, .coach")) return;
    if (state.focusId) selectCard("");
  });
  room.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const node = e.target.closest(".post-card, .room-pin");
    if (!node || e.target !== node) return;
    e.preventDefault();
    selectCard(node.dataset.id);
  });

  // Back to the top, once the reader is a few screens down.
  const top = $("#btnTop");
  top?.addEventListener("click", () => {
    scroll?.scrollTo({ top: 0, behavior: state.settings.reducedMotion ? "auto" : "smooth" });
    scroll?.focus({ preventScroll: true });
  });

  // Walk-safe: the controls step back while the feed is moving.
  let walkTimer = 0;
  scroll?.addEventListener(
    "scroll",
    () => {
      noteMovement();
      if (top) top.hidden = scroll.scrollTop < scroll.clientHeight * 1.5;
      if (!state.settings.walkSafe) return;
      stage.classList.add("is-walking");
      clearTimeout(walkTimer);
      walkTimer = setTimeout(() => stage.classList.remove("is-walking"), 900);
    },
    { passive: true },
  );

  bindGestures({
    root: stage,
    onDepthScale: refreshDepth,
    onScrollFeed: (delta) => {
      if (scroll) scroll.scrollTop += delta;
    },
  });

  // The camera picture changes shape when the phone turns. Lay the room out again when it does.
  const video = $("#arVideo");
  for (const type of ["loadedmetadata", "resize"]) {
    video?.addEventListener(type, () => {
      measureStage();
      invalidate();
    });
  }
  // A phone pauses the camera picture when the tab leaves the screen, and does not always start it again.
  video?.addEventListener("pause", () => {
    if (state.arOpen && state.mode === "live" && !document.hidden) setTimeout(() => void reviveCamera(), 250);
  });
  onCameraDrop(() => void reviveCamera());
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      void reviveCamera();
      keepAwake();
    }
  });

  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.arOpen) return;
      measureStage();
      invalidate();
    }, 60);
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopLoop();
      return;
    }
    startLoop();
    void reviveCamera();
    keepAwake();
  });

  $("#hintLeft")?.addEventListener("click", () => followHint("left"));
  $("#hintRight")?.addEventListener("click", () => followHint("right"));
  $("#feedTab")?.addEventListener("click", bringFeed);
}

function bindControls() {
  $("#btnDemo")?.addEventListener("click", () => openRoom(false));
  $("#btnEnter")?.addEventListener("click", () => openRoom(true));
  $("#btnExit")?.addEventListener("click", closeRoom);
  $$(".mode-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      if (pill.dataset.mode !== state.mode) void setMode(pill.dataset.mode);
    });
  });

  $("#lockBadge")?.addEventListener("click", onLockBadge);
  $("#btnEnableLock")?.addEventListener("click", () => void startMotion({ fromGesture: true }));
  $("#btnReanchor")?.addEventListener("click", doReanchor);
  $("#placeChip")?.addEventListener("click", () => void openPlaces());
  $("#feedChip")?.addEventListener("click", () => void openFeedBay());

  $("#btnPin")?.addEventListener("click", togglePin);
  $("#btnCardInsight")?.addEventListener("click", () => showInsight(cardNode(state.focusId)));
  $("#btnReact")?.addEventListener("click", reactFocused);
  $("#btnCardRemove")?.addEventListener("click", removeFocused);
  $("#btnCardClose")?.addEventListener("click", () => selectCard(""));

  $("#btnFeed")?.addEventListener("click", () => void openFeedBay());
  $("#btnFeedLanding")?.addEventListener("click", () => void openFeedBay());
  $("#btnFeedSettings")?.addEventListener("click", () => void openFeedBay());
  $("#btnPlaces")?.addEventListener("click", () => void openPlaces());
  $("#btnPlacesLanding")?.addEventListener("click", () => void openPlaces());
  $("#btnPlacesSettings")?.addEventListener("click", () => void openPlaces());
  $("#btnNote")?.addEventListener("click", () => openSheet("noteSheet", { focus: "#noteInput" }));
  $("#btnDropNote")?.addEventListener("click", dropNote);
  $("#noteInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      dropNote();
    }
  });
  $("#btnScene")?.addEventListener("click", cycleScene);
  $("#btnPulse")?.addEventListener("click", () => {
    updatePulse();
    openSheet("privacySheet");
  });
  $("#btnXr")?.addEventListener("click", () => void startXr());
  $("#btnSettings")?.addEventListener("click", () => openSheet("settingsSheet"));

  $("#btnXSheetDemo")?.addEventListener("click", () => openRoom(false));
  $("#btnXSheetFeed")?.addEventListener("click", () => void openFeedBay());

  $("#btnWhatsNew")?.addEventListener("click", () => openSheet("whatsNewSheet"));
  $("#btnWhatsNewDemo")?.addEventListener("click", () => openRoom(false));
  $("#btnPrivacy")?.addEventListener("click", () => {
    updatePulse();
    openSheet("privacySheet");
  });
  $("#btnChangelog")?.addEventListener("click", () => openSheet("changelogSheet"));

  $("#btnOnboardContinue")?.addEventListener("click", () => {
    markOnboarded();
    void showStage(pendingLive, { motionGesture: true });
  });
  $("#btnOnboardSkip")?.addEventListener("click", () => {
    markOnboarded();
    state.settings.worldLock = false;
    saveSettings();
    applyPrefs();
    void showStage(pendingLive);
  });
  $("#btnReplayCoach")?.addEventListener("click", () => {
    closeSheets();
    if (state.arOpen) startCoach(true);
    else {
      state.settings.seenCoach410 = false;
      saveSettings();
      openRoom(false);
    }
  });
}

function bindSettings() {
  const toggles = {
    setWorldLock: "worldLock",
    setFollow: "followFeed",
    setWalkSafe: "walkSafe",
    setInsights: "showInsights",
    setSpatialAudio: "spatialAudio",
    setBattery: "batterySaver",
    setReduced: "reducedMotion",
    setContrast: "highContrast",
    setKeepAwake: "keepAwake",
  };
  for (const [id, key] of Object.entries(toggles)) {
    document.getElementById(id)?.addEventListener("change", (e) => {
      const on = !!e.target.checked;
      state.settings[key] = on;
      // Solid cards and no cards cannot both hold.
      if (key === "highContrast" && on) state.settings.ghost = false;
      saveSettings();
      applyPrefs();
      if (key === "worldLock" || key === "reducedMotion") {
        if (wantsMotion()) {
          if (state.arOpen) void startMotion({ fromGesture: true });
        } else {
          stopMotion();
          showMotionPill(false);
          if (key === "worldLock") toast(tr("toastLockOff"));
        }
      }
      if (key === "spatialAudio") setSpatialAudioEnabled(on && state.arOpen);
      if (key === "showInsights") rebuild();
      if (key === "batterySaver" || key === "reducedMotion") {
        if (on) void endXr();
        if (state.arOpen) ensureScene();
      }
      if (key === "followFeed" && on) resetFeedSpot();
      if (key === "walkSafe" && !on) $("#arStage")?.classList.remove("is-walking");
      if (key === "keepAwake") {
        if (on) keepAwake();
        else letSleep();
        updatePulse();
      }
    });
  }
  $("#momentSeconds")?.addEventListener("change", (e) => {
    state.settings.momentSeconds = Number(e.target.value) === 5 ? 5 : 3;
    saveSettings();
  });

  $("#btnSaveKey")?.addEventListener("click", async () => {
    const input = $("#apiKeyInput");
    const value = (input?.value || "").trim();
    if (!value) {
      toast("Paste a key first.");
      return;
    }
    try {
      await saveApiKey(value);
      state.settings.apiKey = value;
      if (input) input.value = "";
      toast("Key saved in this browser only.");
    } catch (_) {
      toast("Could not save the key.");
    }
  });
  $("#btnClearKey")?.addEventListener("click", async () => {
    try {
      await saveApiKey("");
    } catch (_) {}
    state.settings.apiKey = "";
    const input = $("#apiKeyInput");
    if (input) input.value = "";
    toast("Key removed from this browser.");
  });
  $("#btnEnrichInsight")?.addEventListener("click", () => void enrichFocused());
}

function bindKeys() {
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (sheetOpen()) closeSheets();
      else if (closeGlassPanel()) $("#btnGlass")?.focus({ preventScroll: true });
      else if (state.focusId) selectCard("");
      else if (state.arOpen) closeRoom();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = e.target && e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    if (typing || sheetOpen() || !state.arOpen) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const run = (fn) => {
      e.preventDefault();
      fn();
    };
    if (key === "ArrowLeft") run(() => !worldActive() && lookBy(-15, 0));
    else if (key === "ArrowRight") run(() => !worldActive() && lookBy(15, 0));
    else if (key === "r") run(doReanchor);
    else if (key === "p") run(togglePin);
    else if (key === "l") run(() => void cyclePlaces());
    else if (key === "n") run(() => openSheet("noteSheet", { focus: "#noteInput" }));
    else if (key === "f") run(() => void openFeedBay());
    else if (key === "i") run(() => showInsight(cardNode(state.focusId)));
    else if (key === "o") run(() => $("#btnOpenOnX")?.hidden === false && $("#btnOpenOnX").click());
    else if (key === "s") run(cycleScene);
    else if (key === "g") run(toggleGhost);
    else if (key === "b") run(toggleGlassPanel);
    else if (key === "m") run(() => void takeMoment());
    else if (key === " " && !e.target.closest("button, a, .post-card, .room-pin")) run(() => void takeStill());
  });
}

/* ---------- links into the app ---------- */

const LINK_KEYS = ["demo", "xray", "connect", "room", "lock", "whatsnew", "place", "places", "feed", "import", "xr", "scene", "x", "reason", "fresh"];

async function applyDeepLinks() {
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch (_) {
    return false;
  }
  let acted = false;
  const scene = params.get("scene");
  if (scene) {
    state.settings.scene = ["studio", "neon", "dusk", "day"].includes(scene) ? scene : state.settings.scene;
    saveSettings();
  }
  if (params.get("lock") === "0") {
    state.settings.worldLock = false;
    saveSettings();
    applyPrefs();
  }
  if (params.get("feed") === "owned") setFeedSource("owned", { silent: true });

  // Back from signing in with X.
  let afterSignIn = "";
  const outcome = params.get("x");
  if (outcome) {
    afterSignIn = await finishSignIn(outcome, params.get("reason") || "");
    acted = true;
  }

  const placeId = params.get("place");
  if (placeId) {
    const list = await listPlaces().catch(() => []);
    const place = list.find((item) => item.id === placeId);
    if (place) applyPlace(place, { silent: true });
    else toast("That place is not saved on this device.");
  }

  const room = params.get("room");
  const handlesLink = room && (room.includes("@") || room.includes(","));
  if (handlesLink) {
    state.settings.handles = room.replace(/[+|]/g, ",");
    saveSettings();
    const input = $("#handlesInput");
    if (input) input.value = state.settings.handles;
  }

  if (params.get("xray") === "1" || params.get("connect") === "1") {
    markOnboarded();
    await showStage(true);
    acted = true;
  } else if (params.get("demo") === "1" || placeId || room) {
    markOnboarded();
    await showStage(false);
    acted = true;
  } else if (afterSignIn) {
    markOnboarded();
    await showStage(afterSignIn === "live");
  }
  if (room && !handlesLink) {
    openRoomSheet();
    void joinByCode(room);
  }

  if (params.get("connect") === "x") {
    // Signed in: the live timeline opens in the room. Otherwise the sheet explains sign-in.
    void connectX();
    acted = true;
  }
  if (params.get("whatsnew") === "1") {
    openSheet("whatsNewSheet");
    acted = true;
  }
  if (params.get("places") === "1") {
    await openPlaces();
    acted = true;
  }
  if (params.get("import") === "1") {
    await openFeedBay();
    acted = true;
  }
  if (params.get("xr") === "1") {
    const ok = await probeImmersiveAr();
    const btn = $("#btnXr");
    if (btn) btn.hidden = !ok || state.settings.reducedMotion || state.settings.batterySaver;
    if (!ok) toast("Plane detection is not available in this browser.");
  }

  if ([...params.keys()].some((key) => LINK_KEYS.includes(key))) {
    LINK_KEYS.forEach((key) => params.delete(key));
    const rest = params.toString();
    try {
      history.replaceState({}, "", location.pathname + (rest ? `?${rest}` : "") + location.hash);
    } catch (_) {}
  }
  return acted;
}

/* ---------- offline shell and new releases ---------- */

const RELEASE_CHECK_MS = 15 * 60 * 1000;

/** The release this page was built as, or "" when the files are served straight from public/. */
function buildId() {
  const id = document.querySelector('meta[name="xray-build"]')?.content || "";
  return /^[\w.-]+$/.test(id) && id !== "dev" ? id : "";
}

function startOfflineShell() {
  if (!("serviceWorker" in navigator)) return;
  const id = buildId();
  let registration = null;
  let asked = Date.now();
  navigator.serviceWorker
    .register(id ? `/sw.js?v=${id}` : "/sw.js")
    .then((reg) => {
      registration = reg;
    })
    .catch(() => {});
  // A page left open for days would otherwise never hear about a release. Look when it comes back into view.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !registration || Date.now() - asked < RELEASE_CHECK_MS) return;
    asked = Date.now();
    registration.update().catch(() => {});
  });
  // When a new worker takes over, ask which release it belongs to. If it is not
  // this page's, a newer X-Ray has shipped while this one was open.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    navigator.serviceWorker.controller?.postMessage("xray-build");
  });
  navigator.serviceWorker.addEventListener("message", (event) => {
    const theirs = event.data && event.data.xrayBuild;
    if (!id || typeof theirs !== "string" || theirs === id || theirs === "dev") return;
    toast("A newer X-Ray is ready.", { action: "Reload", duration: 12000, onAction: () => location.reload() });
  });
}

/* ---------- start ---------- */

async function init() {
  loadSettings();
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    state.settings.reducedMotion = true;
  }
  document.documentElement.dataset.appVersion = VERSION;
  $$("[data-xray-version]").forEach((el) => (el.textContent = `v${VERSION}`));

  Object.assign(hub, {
    rebuild,
    layoutChanged,
    updatePulse,
    openRoom,
    setFeedSource,
    currentOrigin,
    anchorToPlace,
    baseLayout,
    applyPrefs,
  });

  applyLocale(state);
  bindUi();
  applyPrefs();
  bindStage();
  bindControls();
  bindSettings();
  bindKeys();
  bindCoach();
  bindCaptures();
  bindGlass();
  bindPlaces();
  bindFeedBay();
  bindLive();
  bindRoom();
  bindPreview(() => openRoom(false));
  updateChips();
  updatePulse();

  try {
    await migrateLegacyGallery();
  } catch (_) {}
  try {
    state.settings.apiKey = await loadApiKey();
  } catch (_) {}
  try {
    state.ownedCards = await loadOwnedFeed();
  } catch (_) {
    state.ownedCards = [];
  }
  state.ownedCount = importedCount();
  // Only wait to hear about Live X when the page needs the answer to draw the room.
  const live = liveReady();
  let wantsLive = state.feedSource === "x";
  try {
    wantsLive = wantsLive || new URLSearchParams(location.search).has("x");
  } catch (_) {}
  if (wantsLive) await live;
  state.layout = baseLayout();
  try {
    const places = await listPlaces();
    state.placesCount = places.length;
    const active = state.settings.activePlaceId && places.find((place) => place.id === state.settings.activePlaceId);
    if (active) applyPlace(active, { silent: true });
  } catch (_) {}
  void refreshGalleryThumb();
  refreshFeedBay();
  refreshRoomUi();
  updateChips();

  const acted = await applyDeepLinks();
  updatePulse();

  probeImmersiveAr()
    .then((ok) => {
      const btn = $("#btnXr");
      if (btn && ok && !state.settings.reducedMotion && !state.settings.batterySaver) btn.hidden = false;
    })
    .catch(() => {});

  // This page loaded its own code, so a later release is free to ask for one reload again.
  try {
    sessionStorage.removeItem("xray-recovered");
  } catch (_) {}
  startOfflineShell();

  // Tell returning visitors what changed, once. New visitors go straight to the room.
  if (!state.settings.seenWhatsNew420) {
    const show = state.returning && !acted;
    state.settings.seenWhatsNew420 = true;
    saveSettings();
    if (show) {
      setTimeout(() => {
        if (!state.arOpen && !sheetOpen()) openSheet("whatsNewSheet");
      }, 700);
    }
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
