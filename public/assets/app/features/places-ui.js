/**
 * Place Memory: save a room, list rooms, reopen one, rename, delete.
 * Places live in this browser only.
 */
import { state, saveSettings } from "../state.js";
import {
  PLACE_DEFAULTS,
  deletePlaceRecord,
  findPlaceByName,
  layoutFromPlace,
  listPlaces,
  placeFromLayout,
  placeSummary,
  restorePlace,
  savePlaceRecord,
} from "../places.js";
import { ensureMutableLayout, isRoomCard } from "../render/depth-stack.js";
import { composeLive } from "../x-live.js";
import { $, closeSheets, escapeHtml, openSheet, timeAgo, toast } from "../ui.js";
import { hub } from "../hub.js";

const ICON = {
  rename: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  remove: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
};

let cache = [];
let renaming = "";

/** The cards a place keeps. Over a live timeline that is the pins and notes only: the stream moves on. */
function placeCards() {
  const cards = ensureMutableLayout();
  return state.feedSource === "x" ? cards.filter(isRoomCard) : cards;
}

function summaryText(place) {
  const s = placeSummary(place);
  const pins = s.pins === 1 ? "1 pin" : `${s.pins} pins`;
  if (place.source === "x") return `${pins}, live X timeline`;
  const stream = s.stream === 1 ? "1 in the feed" : `${s.stream} in the feed`;
  return `${pins}, ${stream}`;
}

function rowHtml(place) {
  const id = escapeHtml(place.id);
  const name = escapeHtml(place.name);
  const active = state.place && state.place.id === place.id;
  if (renaming === place.id) {
    return `<div class="place-row" data-place="${id}">
      <form class="place-rename" data-rename-form>
        <label class="sr-only" for="placeRenameInput">New name for ${name}</label>
        <input class="text-input" id="placeRenameInput" type="text" maxlength="48" value="${name}" autocomplete="off" />
        <button type="submit" class="btn btn-primary btn-sm">Save</button>
        <button type="button" class="btn btn-ghost btn-sm" data-rename-cancel>Cancel</button>
      </form>
    </div>`;
  }
  const meta = `${active ? "Open now - " : ""}${summaryText(place)} - saved ${timeAgo(place.updated)}`;
  return `<div class="place-row${active ? " is-active" : ""}" data-place="${id}">
    <button type="button" class="place-open" data-open-place aria-label="${active ? "Reopen" : "Open"} ${name}">
      <span class="place-name">${name}</span>
      <span class="place-meta">${escapeHtml(meta)}</span>
    </button>
    <div class="place-tools">
      ${active ? `<button type="button" class="place-tool" data-leave-place aria-label="Close ${name}" title="Close this place">${ICON.close}</button>` : ""}
      <button type="button" class="place-tool" data-rename-place aria-label="Rename ${name}" title="Rename">${ICON.rename}</button>
      <button type="button" class="place-tool is-danger" data-delete-place aria-label="Delete ${name}" title="Delete">${ICON.remove}</button>
    </div>
  </div>`;
}

function renderHint() {
  const hint = $("#placeSaveHint");
  if (!hint) return;
  hint.textContent = state.place
    ? `"${state.place.name}" is open. Pins you move here are saved to it as you go.`
    : cache.length
      ? "Saving under a name you already used updates that place."
      : "";
}

export async function refreshPlacesList() {
  try {
    cache = await listPlaces();
  } catch (_) {
    cache = [];
  }
  state.placesCount = cache.length;
  const root = $("#placesList");
  if (root) {
    root.innerHTML = cache.length
      ? cache.map(rowHtml).join("")
      : `<p class="empty-state">No places yet. Pin a few cards, then save the room to find them here next time.</p>`;
    if (renaming) {
      const input = $("#placeRenameInput");
      input?.focus();
      input?.select();
    }
  }
  renderHint();
  hub.updatePulse();
  return cache;
}

/** Open a saved place: its cards replace the room and the anchor lines up with it. */
export function applyPlace(place, opts = {}) {
  const restored = restorePlace(place);
  if (!restored) {
    toast("Could not open that place.");
    return false;
  }
  state.place = restored;
  state.feedSource = restored.source === "owned" || restored.source === "x" ? restored.source : "demo";
  // A place saved over a live timeline keeps its pins. The stream is whatever is live now.
  state.layout =
    restored.source === "x"
      ? composeLive(state.x.cards, layoutFromPlace(restored).filter(isRoomCard))
      : layoutFromPlace(restored);
  state.feedFilter = "";
  state.focusId = "";
  state.settings.activePlaceId = restored.id;
  state.settings.feedSource = state.feedSource;
  saveSettings();
  const how = hub.anchorToPlace(restored);
  hub.rebuild();
  if (!opts.silent) {
    const s = placeSummary(restored);
    const pins = s.pins === 1 ? "1 pin" : `${s.pins} pins`;
    toast(
      how === "manual"
        ? `${restored.name}: ${pins}. Face the way you did when you saved it, then tap Re-anchor.`
        : `${restored.name}: ${pins} back where you left them.`,
      { duration: how === "manual" ? 5200 : 2800 },
    );
  }
  return true;
}

/** Close the open place and go back to the plain feed. */
export function leavePlace(opts = {}) {
  if (!state.place) return;
  const name = state.place.name;
  state.place = null;
  state.settings.activePlaceId = "";
  saveSettings();
  state.focusId = "";
  state.layout = hub.baseLayout();
  hub.rebuild();
  if (!opts.silent) toast(`Closed ${name}. It is still saved.`);
}

/** Write the open place back to storage after a pin moved. */
export async function persistActivePlace() {
  if (!state.place) return;
  const record = placeFromLayout({
    id: state.place.id,
    name: state.place.name,
    created: state.place.created,
    origin: hub.currentOrigin(),
    source: state.feedSource,
    cards: placeCards(),
  });
  state.place = record;
  try {
    await savePlaceRecord(record);
  } catch (_) {
    toast("Could not save this place. Storage may be full.");
  }
}

export async function saveCurrentPlace() {
  const input = $("#placeNameInput");
  const name = (input?.value || "").trim() || (state.place ? state.place.name : "Room");
  let list = cache;
  try {
    list = await listPlaces();
  } catch (_) {}
  const existing = findPlaceByName(list, name);
  const wasOpen = !!(existing && state.place && state.place.id === existing.id);
  const record = placeFromLayout({
    id: existing ? existing.id : undefined,
    name: existing ? existing.name : name,
    created: existing ? existing.created : Date.now(),
    origin: hub.currentOrigin(),
    source: state.feedSource,
    cards: placeCards(),
  });
  let saved;
  try {
    saved = await savePlaceRecord(record);
  } catch (_) {
    saved = null;
  }
  if (!saved || !saved.record) {
    toast("Could not save this place. Storage may be full.");
    return;
  }
  state.place = saved.record;
  state.settings.activePlaceId = saved.record.id;
  saveSettings();
  if (input) input.value = "";
  await refreshPlacesList();
  hub.rebuild();
  const s = placeSummary(saved.record);
  const pins = s.pins === 1 ? "1 pin" : `${s.pins} pins`;
  if (existing && !wasOpen) {
    const before = existing;
    toast(`Updated ${saved.record.name} with ${pins}.`, {
      action: "Undo",
      onAction: async () => {
        try {
          await savePlaceRecord({ ...before, updated: Date.now() });
        } catch (_) {}
        // Keep what is on screen, but stop treating it as that place.
        if (state.place && state.place.id === before.id) {
          state.place = null;
          state.settings.activePlaceId = "";
          saveSettings();
          hub.rebuild();
        }
        await refreshPlacesList();
        toast(`Put ${before.name} back the way it was.`);
      },
    });
  } else {
    toast(
      saved.evicted > 0
        ? `Saved ${saved.record.name} with ${pins}. The oldest place was removed to make room.`
        : `Saved ${saved.record.name} with ${pins}.`,
    );
  }
}

async function renamePlace(id, rawName) {
  const name = String(rawName || "").trim().slice(0, 48);
  const place = cache.find((p) => p.id === id);
  renaming = "";
  if (!place || !name || name === place.name) {
    await refreshPlacesList();
    return;
  }
  const clash = findPlaceByName(cache, name);
  if (clash && clash.id !== id) {
    await refreshPlacesList();
    toast(`Another place is already called ${clash.name}.`);
    return;
  }
  const next = { ...place, name, updated: Date.now() };
  try {
    await savePlaceRecord(next);
  } catch (_) {
    toast("Could not rename that place.");
  }
  if (state.place && state.place.id === id) {
    state.place = { ...state.place, name };
    hub.rebuild();
  }
  await refreshPlacesList();
}

async function removePlace(id) {
  const place = cache.find((p) => p.id === id);
  if (!place) return;
  try {
    await deletePlaceRecord(id);
  } catch (_) {
    toast("Could not delete that place.");
    return;
  }
  if (state.place && state.place.id === id) leavePlace({ silent: true });
  await refreshPlacesList();
  toast(`Deleted ${place.name}.`, {
    action: "Undo",
    onAction: async () => {
      try {
        await savePlaceRecord(place);
      } catch (_) {}
      await refreshPlacesList();
    },
  });
}

export async function openPlaces() {
  renaming = "";
  const input = $("#placeNameInput");
  if (input) input.value = state.place ? state.place.name : "";
  await refreshPlacesList();
  openSheet("placesSheet");
}

/** Step to the next saved place. */
export async function cyclePlaces() {
  const list = await refreshPlacesList();
  if (!list.length) {
    toast("No places yet. Save this room first.");
    void openPlaces();
    return;
  }
  const idx = list.findIndex((place) => place.id === state.place?.id);
  applyPlace(list[(idx + 1) % list.length]);
}

export function bindPlaces() {
  const defaults = $("#placeDefaults");
  if (defaults) defaults.innerHTML = PLACE_DEFAULTS.map((name) => `<option value="${name}"></option>`).join("");

  $("#btnSavePlace")?.addEventListener("click", () => void saveCurrentPlace());
  $("#placeNameInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void saveCurrentPlace();
    }
  });

  const root = $("#placesList");
  if (!root) return;
  root.addEventListener("click", (e) => {
    const row = e.target.closest("[data-place]");
    if (!row) return;
    const id = row.dataset.place;
    const place = cache.find((p) => p.id === id);
    if (e.target.closest("[data-rename-cancel]")) {
      renaming = "";
      void refreshPlacesList();
    } else if (e.target.closest("[data-rename-place]")) {
      renaming = id;
      void refreshPlacesList();
    } else if (e.target.closest("[data-delete-place]")) {
      void removePlace(id);
    } else if (e.target.closest("[data-leave-place]")) {
      leavePlace();
      void refreshPlacesList();
    } else if (e.target.closest("[data-open-place]") && place) {
      if (applyPlace(place)) {
        if (state.arOpen) {
          closeSheets();
        } else {
          hub.openRoom(false);
        }
      }
    }
  });
  root.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-rename-form]");
    if (!form) return;
    e.preventDefault();
    const row = form.closest("[data-place]");
    void renamePlace(row.dataset.place, form.querySelector("input").value);
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && renaming) {
      e.stopPropagation();
      renaming = "";
      void refreshPlacesList();
    }
  });
}
