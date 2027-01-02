/* X-Ray v4 app state */
export const VERSION = "4.2.1";

export const STORAGE_KEY = "xray-v3-settings";
export const LOCALE_KEY = "xray-v3-locale";
export const GALLERY_LEGACY_KEY = "xray-v2-gallery";
export const IDB_NAME = "xray-v3";
export const IDB_VERSION = 2;
export const IDB_STORE = "gallery";
export const API_KEY_STORE = "secrets";
export const PLACES_STORE = "places";
export const FEED_STORE = "feed";
export const DRAFT_KEY = "xray-v4-draft";

export const state = {
  locale: "en",
  arOpen: false,
  mode: "demo", // demo | live
  stream: null,
  version: VERSION,
  settings: {
    walkSafe: true,
    showInsights: true,
    batterySaver: false,
    reducedMotion: false,
    highContrast: false,
    worldLock: true,
    spatialAudio: false,
    // Card glass, as a percent from 10 (clear) to 85 (frosted).
    glass: 40,
    textShadow: true,
    autoTint: false,
    ghost: false,
    keepAwake: true,
    handles: "",
    depthScale: 1,
    momentSeconds: 3,
    apiKey: "",
    seenWhatsNew: false,
    seenWhatsNew400: false,
    seenOnboarding: false,
    seenOnboarding400: false,
    seenCoach410: false,
    seenWhatsNew420: false,
    followFeed: true,
    scene: "studio",
    feedSource: "demo",
    activePlaceId: "",
  },
  lock: {
    status: "fallback", // off | requesting | active | fallback | calibrating
    available: false,
    absolute: false,
    // Filtered camera look direction from the sensors, in degrees.
    heading: 0,
    pitch: 0,
    roll: 0,
    // The anchor: the look direction that counts as straight ahead in the room.
    yaw0: 0,
    pitch0: 0,
  },
  // Where the view points relative to the anchor. mode: world | look | static
  view: { yaw: 0, pitch: 0, roll: 0, mode: "look" },
  returning: false,
  ambient: { r: 20, g: 24, b: 32, luma: 0.12, bright: 0.12 },
  room: {
    id: null,
    role: null,
    peers: [],
    connected: false,
    channel: "off",
    peerCount: 0,
    phase: "idle",
    signalOk: false,
  },
  rafId: 0,
  pointerParallax: { x: 0, y: 0 },
  feedSource: "demo", // demo | owned | x
  // The signed-in visitor's own X timeline. Filled in by features/x-ui.js.
  x: {
    status: "unknown", // unknown | offline | unconfigured | signed-out | signed-in
    user: null,
    cards: [],
    pins: [],
    next: "",
    ended: false,
    newestId: "",
    fetchedAt: 0,
    loading: false,
    error: "",
    limitNote: "", // shown at the end of the stream while today's read limit is used up
    missing: [],
    callbackUrl: "",
  },
  place: null,
  layout: null,
  ghosts: [],
  ownedCards: [],
  ownedCount: 0,
  feedFilter: "",
  focusId: "",
  placesCount: 0,
  galleryCount: 0,
  cameraPerm: "not requested",
  signalLive: false,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      Object.assign(state.settings, JSON.parse(raw));
      state.returning = true;
    }
  } catch (_) {}
  // migrate v2 settings
  try {
    const v2 = localStorage.getItem("xray-v2-settings");
    if (v2 && !localStorage.getItem(STORAGE_KEY)) {
      const old = JSON.parse(v2);
      Object.assign(state.settings, {
        walkSafe: old.walkSafe ?? true,
        showInsights: old.showInsights ?? true,
        batterySaver: old.batterySaver ?? false,
        reducedMotion: old.reducedMotion ?? false,
        highContrast: old.highContrast ?? false,
        handles: old.handles || "",
      });
      saveSettings();
    }
  } catch (_) {}
  try {
    const loc = localStorage.getItem(LOCALE_KEY) || localStorage.getItem("xray-v2-locale");
    if (loc) state.locale = loc;
  } catch (_) {}
  const source = state.settings.feedSource;
  state.feedSource = source === "owned" || source === "x" ? source : "demo";
}

export function saveSettings() {
  try {
    const copy = { ...state.settings };
    // never persist api key in the general settings blob
    // key is stored separately via gallery-idb secrets; strip from settings dump
    delete copy.apiKey;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
  } catch (_) {}
}

export function saveLocale(loc) {
  state.locale = loc;
  try {
    localStorage.setItem(LOCALE_KEY, loc);
  } catch (_) {}
}
