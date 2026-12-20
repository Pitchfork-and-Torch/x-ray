/**
 * Feed Bay: choose what the room shows, bring in a file you already have,
 * filter it, compose a card. Imports are parsed in this tab and stored in this
 * browser. The optional live timeline is handled in x-ui.js.
 */
import { state, saveSettings } from "../state.js";
import {
  MAX_FEED_BYTES,
  MAX_FEED_CARDS,
  exportFeedJson,
  mergeFeed,
  normalizeCard,
  parseFeedText,
  saveOwnedFeed,
  withUniqueIds,
} from "../owned-feed.js";
import { activeLayoutCards, streamCards, visibleStreamCards } from "../render/depth-stack.js";
import { $, $$, downloadBlob, openSheet, toast } from "../ui.js";
import { hub } from "../hub.js";
import { connectX, liveOnOpen, liveUsable, renderLive } from "./x-ui.js";

const ERRORS = {
  "network-url": "That is a link. Feed Bay does not fetch links. Paste the file's contents instead.",
  "too-large": "That is over 400 KB. Trim the file and try again.",
  html: "That looks like a web page. Paste JSON, NDJSON, or a markdown list.",
  parse: "Could not read that. Use JSON, NDJSON, a markdown list, or an X archive file.",
  "no-cards": "No cards in that. Each one needs some text.",
  empty: "",
};

let pending = null; // { text, label } from a chosen or dropped file
let parseTimer = 0;

const notes = () => state.ownedCards.filter((card) => card.source === "note");
const imported = () => state.ownedCards.filter((card) => card.source !== "note");

export function importedCount() {
  return imported().length;
}

async function storeOwned(feedCards) {
  state.ownedCards = withUniqueIds(notes().concat(feedCards)).slice(0, MAX_FEED_CARDS);
  state.ownedCount = importedCount();
  try {
    await saveOwnedFeed(state.ownedCards);
    return true;
  } catch (_) {
    toast("Could not save the feed. Storage may be full.");
    return false;
  }
}

function setStatus(text, kind = "") {
  const el = $("#feedStatus");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("is-ok", kind === "ok");
  el.classList.toggle("is-error", kind === "error");
}

function sourceText() {
  const paste = $("#feedPaste");
  const typed = paste ? paste.value : "";
  if (typed.trim()) return typed;
  return pending ? pending.text : "";
}

/** Read what is waiting to be imported and say what it would do. */
function preview() {
  const text = sourceText();
  if (!text.trim()) {
    setStatus("");
    return null;
  }
  const parsed = parseFeedText(text);
  if (!parsed.ok) {
    setStatus(ERRORS[parsed.error] || ERRORS.parse, "error");
    return null;
  }
  const have = new Set(imported().map((c) => c.handle + "\n" + c.body));
  const fresh = parsed.cards.filter((c) => !have.has(c.handle + "\n" + c.body)).length;
  const n = parsed.cards.length;
  let line = n === 1 ? "1 card ready." : `${n} cards ready.`;
  if (fresh < n) line += fresh === 0 ? " All of them are already in your feed." : ` ${n - fresh} already in your feed.`;
  if (parsed.skipped) line += parsed.skipped === 1 ? " Skipped 1 entry that could not be read." : ` Skipped ${parsed.skipped} entries that could not be read.`;
  if (parsed.truncated) line += ` Only the first ${MAX_FEED_CARDS} are kept.`;
  setStatus(line, "ok");
  return parsed;
}

function schedulePreview() {
  clearTimeout(parseTimer);
  parseTimer = setTimeout(preview, 180);
}

function clearPending() {
  pending = null;
  const paste = $("#feedPaste");
  if (paste) paste.value = "";
  const file = $("#feedFile");
  if (file) file.value = "";
  const name = $("#feedFileName");
  if (name) name.textContent = "JSON, NDJSON, markdown, or an X archive file. Up to 400 KB.";
}

async function takeFile(file) {
  if (!file) return;
  const name = $("#feedFileName");
  if (file.size > MAX_FEED_BYTES) {
    pending = null;
    if (name) name.textContent = `${file.name} is ${Math.round(file.size / 1024)} KB.`;
    setStatus(ERRORS["too-large"], "error");
    return;
  }
  let text = "";
  try {
    text = await file.text();
  } catch (_) {
    setStatus("Could not read that file.", "error");
    return;
  }
  const paste = $("#feedPaste");
  if (paste) paste.value = "";
  pending = { text, label: file.name };
  if (name) name.textContent = `${file.name} - ${Math.max(1, Math.round(file.size / 1024))} KB`;
  preview();
}

/** Switch between the demo sample, the imported feed, and the live X timeline. */
export function setFeedSource(source, opts = {}) {
  if (source === "x" && !liveUsable()) {
    if (!opts.silent) void connectX();
    return false;
  }
  if (source === "owned" && !importedCount()) {
    if (!opts.silent) {
      toast("Nothing imported yet. Add a file you already have.");
      void openFeedBay();
    }
    return false;
  }
  const next = source === "owned" || source === "x" ? source : "demo";
  const leftPlace = state.place ? state.place.name : "";
  state.place = null;
  state.settings.activePlaceId = "";
  state.feedSource = next;
  state.settings.feedSource = next;
  saveSettings();
  state.focusId = "";
  state.layout = hub.baseLayout();
  hub.rebuild();
  refreshFeedBay();
  const scroll = $("#feedScroll");
  if (scroll) scroll.scrollTop = 0;
  if (next === "x" && state.arOpen) liveOnOpen();
  if (!opts.silent) {
    const what =
      next === "x" ? "Showing your live X timeline." : next === "owned" ? "Showing your feed." : "Showing the demo sample.";
    toast(leftPlace ? `Closed ${leftPlace}. ${what}` : what);
  }
  return true;
}

export async function importFeedText(text, mode) {
  const parsed = parseFeedText(text);
  if (!parsed.ok) {
    const msg = ERRORS[parsed.error] || "Nothing to import yet. Paste a feed or choose a file.";
    setStatus(msg, "error");
    toast(msg);
    return false;
  }
  const before = state.ownedCards.slice();
  const beforeSource = state.feedSource;
  const had = importedCount();
  const next = mergeFeed(imported(), parsed.cards, mode === "replace" ? "replace" : "merge");
  if (!(await storeOwned(next))) return false;
  const added = mode === "replace" ? next.length : next.length - had;
  clearPending();
  setFeedSource("owned", { silent: true });
  const line =
    mode === "replace"
      ? `Your feed now has ${next.length} ${next.length === 1 ? "card" : "cards"}.`
      : added > 0
        ? `Added ${added} ${added === 1 ? "card" : "cards"}. Your feed has ${next.length}.`
        : "Those cards were already in your feed.";
  setStatus(line, "ok");
  toast(line, {
    action: "Undo",
    onAction: async () => {
      state.ownedCards = before;
      state.ownedCount = importedCount();
      try {
        await saveOwnedFeed(state.ownedCards);
      } catch (_) {}
      setFeedSource(beforeSource === "owned" && importedCount() ? "owned" : "demo", { silent: true });
      setStatus("Import undone.");
    },
  });
  return true;
}

async function removeFeed() {
  const before = state.ownedCards.slice();
  if (!importedCount()) return;
  if (!(await storeOwned([]))) return;
  setFeedSource("demo", { silent: true });
  setStatus("");
  toast("Removed your imported feed from this device.", {
    action: "Undo",
    onAction: async () => {
      state.ownedCards = before;
      state.ownedCount = importedCount();
      try {
        await saveOwnedFeed(state.ownedCards);
      } catch (_) {}
      setFeedSource("owned", { silent: true });
    },
  });
}

function exportFeed() {
  // Export is for your own cards and the sample. A live timeline is not written to a file.
  const cards = importedCount() ? state.ownedCards : activeLayoutCards().filter((card) => card.source !== "x");
  downloadBlob(new Blob([exportFeedJson(cards)], { type: "application/json" }), "xray-feed.json");
  toast("Feed file saved to this device.");
}

async function composeCard() {
  const body = $("#composeBody");
  const name = $("#composeName");
  const handle = $("#composeHandle");
  const card = normalizeCard(
    {
      id: "card-" + Date.now().toString(36),
      name: name?.value || "",
      handle: handle?.value || "@me",
      body: body?.value || "",
    },
    importedCount(),
  );
  if (!card) {
    toast("Write some text for the card first.");
    body?.focus();
    return;
  }
  if (importedCount() >= MAX_FEED_CARDS - notes().length) {
    toast(`Your feed is full at ${MAX_FEED_CARDS} cards.`);
    return;
  }
  if (!(await storeOwned([card].concat(imported())))) return;
  if (body) body.value = "";
  setFeedSource("owned", { silent: true });
  toast("Card added to the top of your feed.");
}

export function setFilter(value) {
  state.feedFilter = String(value || "").trim();
  const input = $("#feedFilter");
  if (input && input.value.trim() !== state.feedFilter) input.value = state.feedFilter;
  state.focusId = "";
  hub.rebuild();
  refreshFeedBay();
}

/** Bring the sheet in line with state. */
export function refreshFeedBay() {
  $$(".seg-btn[data-feed-mode]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.feedMode === state.feedSource ? "true" : "false");
  });
  const owned = $('.seg-btn[data-feed-mode="owned"]');
  if (owned) owned.textContent = importedCount() ? `Your feed (${importedCount()})` : "Your feed";
  const clear = $("#btnClearFeed");
  if (clear) clear.hidden = !importedCount();
  const count = $("#feedFilterCount");
  if (count) {
    const total = streamCards().length;
    count.textContent = state.feedFilter ? `${visibleStreamCards().length} of ${total}` : `${total} cards`;
  }
  const input = $("#feedFilter");
  if (input && document.activeElement !== input) input.value = state.feedFilter;
}

export async function openFeedBay() {
  refreshFeedBay();
  renderLive();
  openSheet("feedSheet");
  if (sourceText().trim()) preview();
}

export function bindFeedBay() {
  $$(".seg-btn[data-feed-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setFeedSource(btn.dataset.feedMode));
  });

  const filter = $("#feedFilter");
  if (filter) {
    let timer = 0;
    filter.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => setFilter(filter.value), 140);
    });
  }

  const paste = $("#feedPaste");
  paste?.addEventListener("input", () => {
    if (paste.value.trim() && pending) {
      pending = null;
      const name = $("#feedFileName");
      if (name) name.textContent = "Using the pasted text.";
    }
    schedulePreview();
  });

  const file = $("#feedFile");
  file?.addEventListener("change", () => {
    void takeFile(file.files && file.files[0]);
    // Let the same file be chosen again later.
    file.value = "";
  });

  const drop = $("#feedDrop");
  if (drop) {
    let depth = 0;
    const over = (on) => drop.classList.toggle("is-over", on);
    drop.addEventListener("dragenter", (e) => {
      e.preventDefault();
      depth++;
      over(true);
    });
    drop.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    });
    drop.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (!depth) over(false);
    });
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      depth = 0;
      over(false);
      const dt = e.dataTransfer;
      if (!dt) return;
      if (dt.files && dt.files.length) {
        void takeFile(dt.files[0]);
        return;
      }
      const text = dt.getData("text/plain");
      if (text && paste) {
        pending = null;
        paste.value = text;
        preview();
      }
    });
  }

  const run = (mode) => {
    const text = sourceText();
    if (!text.trim()) {
      const msg = "Paste a feed or choose a file first.";
      setStatus(msg, "error");
      toast(msg);
      paste?.focus();
      return;
    }
    void importFeedText(text, mode);
  };
  $("#btnImportFeed")?.addEventListener("click", () => run("merge"));
  $("#btnReplaceFeed")?.addEventListener("click", () => run("replace"));
  $("#btnExportFeed")?.addEventListener("click", exportFeed);
  $("#btnClearFeed")?.addEventListener("click", () => void removeFeed());
  $("#btnComposeCard")?.addEventListener("click", () => void composeCard());
}
