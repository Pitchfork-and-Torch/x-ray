/**
 * Feed Bay. Parses files the user already has. Never fetches a social API.
 */
import { FEED_STORE } from "./state.js";
import { idbGet, idbPut } from "./gallery-idb.js";

export const MAX_FEED_BYTES = 400 * 1024;
export const MAX_FEED_CARDS = 80;
export const FEED_RECORD_ID = "active";

const URL_RE = /^\s*https?:\/\//i;

export function sanitizeText(value, max = 2000) {
  return String(value ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/javascript:/gi, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Archive text writes "&" as "&amp;". Put the plain characters back. */
function decodeEntities(text) {
  const plain = text
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
  const angled = plain.replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  // Leave angle brackets spelled out if putting them back would form a tag.
  return /<[^>]+>/.test(angled) ? plain : angled;
}

/** A like or repost count: a whole number, zero or more. */
function tally(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function looksLikeHtmlDoc(text) {
  const head = text.slice(0, 200).trim().toLowerCase();
  return (
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<script") ||
    head.startsWith("<head") ||
    head.startsWith("<body")
  );
}

function unwrapTweet(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  if (obj.tweet && typeof obj.tweet === "object") return obj.tweet;
  return obj;
}

export function normalizeCard(raw, index = 0) {
  const obj = unwrapTweet(raw);
  if (!obj) return null;
  const stripped = sanitizeText(obj.full_text || obj.text || obj.body || "");
  if (!stripped) return null;
  if (/<script/i.test(stripped) || /<[^>]+>/.test(stripped)) return null;
  const body = decodeEntities(stripped);
  const screen = obj.user && obj.user.screen_name ? "@" + obj.user.screen_name : "";
  let handle = sanitizeText(obj.handle || screen || "@import", 40);
  if (handle && !handle.startsWith("@")) handle = "@" + handle.replace(/^@+/, "");
  const name = decodeEntities(
    sanitizeText(obj.name || (obj.user && obj.user.name) || handle.replace(/^@/, "") || "Import", 80),
  );
  const plane = obj.plane === "near" || obj.plane === "far" || obj.plane === "mid" ? obj.plane : "mid";
  return {
    id: sanitizeText(obj.id_str || obj.id || "card-" + index, 64) || "card-" + index,
    source: obj.source === "note" ? "note" : "owned",
    name: name || "Import",
    handle: handle || "@import",
    body,
    likes: tally(obj.favorite_count ?? obj.likes),
    reposts: tally(obj.retweet_count ?? obj.reposts),
    insight: sanitizeText(obj.insight || "", 500),
    az: Number.isFinite(Number(obj.az)) ? Number(obj.az) : (index % 7) * 8 - 24,
    el: Number.isFinite(Number(obj.el)) ? Number(obj.el) : (index % 3) * 3 - 3,
    plane,
    theme: sanitizeText(obj.theme || "default", 24) || "default",
    pinned: !!obj.pinned,
  };
}

function cardsFromParsed(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value.cards)) return value.cards;
  if (Array.isArray(value.posts)) return value.posts;
  if (Array.isArray(value.feed)) return value.feed;
  if (Array.isArray(value.tweets)) return value.tweets;
  if (value.tweet || value.full_text || value.text || value.body || value.handle) return [value];
  return null;
}

function parseJsonCards(text) {
  try {
    const value = JSON.parse(text);
    const list = cardsFromParsed(value);
    if (!list) return null;
    return list;
  } catch (_) {
    return null;
  }
}

function extractAssignedArray(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  return text.slice(start, end + 1);
}

const MD_HANDLE = /^[*_`]*(@[\w.]{1,40})[*_`]*\s*(?::|-|\u2013|\u2014)?\s*/;

/**
 * Notes people already keep: "- @ada: hello", "1. @ada - hello", "@ada: hello",
 * a "## @ada" heading with the text under it, or plain bullets with no handle.
 */
function parseMarkdownList(text) {
  const cards = [];
  let open = null; // a heading card still collecting its text
  const close = () => {
    if (open && open.body.trim()) cards.push(open);
    open = null;
  };
  for (const rawLine of text.split(/\n/)) {
    const line = rawLine.trim();
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      close();
      const who = heading[1].match(MD_HANDLE);
      if (who) open = { handle: who[1], name: who[1].slice(1), body: heading[1].slice(who[0].length), source: "owned" };
      continue;
    }
    const bullet = line.match(/^(?:[-*+]|\d{1,3}[.)])\s+(.+)$/);
    const item = bullet ? bullet[1] : line;
    const who = item.match(MD_HANDLE);
    if (who && (bullet || /^[*_`]*@[\w.]{1,40}[*_`]*\s*(?::|\s-\s)/.test(item))) {
      close();
      const body = item.slice(who[0].length);
      if (body) cards.push({ handle: who[1], name: who[1].slice(1), body, source: "owned" });
      continue;
    }
    if (open) {
      if (line) open.body += (open.body ? " " : "") + line;
      continue;
    }
    if (bullet && item.length > 1) cards.push({ body: item, source: "owned" });
  }
  close();
  return cards;
}

/** One JSON value per line. Lines that do not parse are skipped and counted. */
function parseJsonLines(text) {
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim().replace(/,$/, ""))
    .filter(Boolean);
  if (lines.length < 2) return null;
  const cards = [];
  let good = 0;
  for (const line of lines) {
    const part = line.startsWith("{") || line.startsWith("[") ? parseJsonCards(line) : null;
    if (part === null) continue;
    good++;
    cards.push(...part);
  }
  // Mostly something else: let the next reader try instead.
  if (!good || good * 2 < lines.length) return null;
  return { cards, skipped: lines.length - good };
}

export function parseFeedText(text) {
  // Files saved on Windows, or with a byte-order mark, read the same as any other.
  const raw = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (URL_RE.test(raw.trim())) return { ok: false, error: "network-url", cards: [] };
  if (raw.length > MAX_FEED_BYTES) return { ok: false, error: "too-large", cards: [] };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "empty", cards: [] };
  if (looksLikeHtmlDoc(trimmed)) return { ok: false, error: "html", cards: [] };

  let list = null;
  let skipped = 0;
  const head = trimmed.slice(0, 120);
  if (/tweets|YTD|window\./i.test(head) && trimmed.includes("[")) {
    list = parseJsonCards(extractAssignedArray(trimmed) || "");
  }
  if (list === null && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
    list = parseJsonCards(trimmed);
  }
  if (list === null && trimmed.includes("\n")) {
    const lines = parseJsonLines(trimmed);
    if (lines) {
      list = lines.cards;
      skipped = lines.skipped;
    }
  }
  if (list === null) {
    const md = parseMarkdownList(trimmed);
    if (!md.length) return { ok: false, error: "parse", cards: [] };
    list = md;
  }

  const clean = [];
  list.forEach((item, i) => {
    const card = normalizeCard(item, i);
    if (card) clean.push(card);
    else skipped++;
  });
  if (!clean.length) return { ok: false, error: "no-cards", cards: [] };
  return {
    ok: true,
    error: null,
    skipped,
    truncated: clean.length > MAX_FEED_CARDS,
    cards: clean.slice(0, MAX_FEED_CARDS),
  };
}

/** Two imports can both contain "card-0". Give later ones a suffix so every card can be told apart. */
export function withUniqueIds(cards) {
  const seen = new Set();
  return (Array.isArray(cards) ? cards : []).map((card, i) => {
    const base = String((card && card.id) || "card-" + i);
    let id = base;
    for (let n = 2; seen.has(id); n++) id = base + "-" + n;
    seen.add(id);
    return id === card.id ? card : { ...card, id };
  });
}

export function mergeFeed(existing, incoming, mode) {
  const next = Array.isArray(incoming) ? incoming : [];
  if (mode === "replace") return withUniqueIds(next.slice(0, MAX_FEED_CARDS));
  const base = Array.isArray(existing) ? existing.slice() : [];
  const seen = new Set(base.map((c) => c.handle + "\n" + c.body));
  for (const card of next) {
    if (base.length >= MAX_FEED_CARDS) break;
    const key = card.handle + "\n" + card.body;
    if (seen.has(key)) continue;
    seen.add(key);
    base.push(card);
  }
  return withUniqueIds(base.slice(0, MAX_FEED_CARDS));
}

export function exportFeedJson(cards) {
  return JSON.stringify(Array.isArray(cards) ? cards : [], null, 2);
}

export async function loadOwnedFeed() {
  const row = await idbGet(FEED_STORE, FEED_RECORD_ID);
  return row && Array.isArray(row.cards) ? row.cards : [];
}

export async function saveOwnedFeed(cards) {
  const clean = (Array.isArray(cards) ? cards : []).slice(0, MAX_FEED_CARDS);
  await idbPut(FEED_STORE, { id: FEED_RECORD_ID, cards: clean, updated: Date.now() });
  return clean;
}
