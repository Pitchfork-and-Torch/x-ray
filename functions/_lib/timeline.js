/**
 * Turns an X API v2 timeline response into the flat cards the room draws.
 * No network and no platform APIs here, so it runs the same in tests.
 */
import { API_BASE } from "./xauth.js";

export const PAGE_SIZE = 30;
const MAX_BODY = 2000;
const MAX_MEDIA = 4;
const IMAGE_HOSTS = new Set(["pbs.twimg.com", "abs.twimg.com"]);

/**
 * The fields asked for. "rich" adds what replies, quotes, reposts, and long
 * posts need. "basic" is the smallest set that still fills a card, used if X
 * turns the rich request down.
 */
export const FIELD_SETS = {
  rich: {
    "tweet.fields": "created_at,public_metrics,attachments,entities,referenced_tweets,in_reply_to_user_id,note_tweet",
    expansions:
      "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id,in_reply_to_user_id",
    "user.fields": "name,username,profile_image_url,verified",
    "media.fields": "url,preview_image_url,type,width,height,alt_text",
  },
  basic: {
    "tweet.fields": "created_at,public_metrics,attachments,entities",
    expansions: "author_id,attachments.media_keys",
    "user.fields": "name,username,profile_image_url,verified",
    "media.fields": "url,preview_image_url,type",
  },
};

const ID = /^\d{1,24}$/;
const PAGE_TOKEN = /^[A-Za-z0-9_-]{1,200}$/;

/** Keep only paging values that look like what X hands out. */
export function pagingFrom(searchParams) {
  const pick = (name, shape) => {
    const value = searchParams.get(name) || "";
    return shape.test(value) ? value : "";
  };
  return {
    token: pick("pagination_token", PAGE_TOKEN) || pick("cursor", PAGE_TOKEN),
    sinceId: pick("since_id", ID),
    untilId: pick("until_id", ID),
  };
}

/** The reverse-chronological home timeline request for one signed-in user. `limit` asks for a shorter page. */
export function timelineUrl(userId, paging = {}, fields = "rich", limit = PAGE_SIZE) {
  const url = new URL(`${API_BASE}/users/${encodeURIComponent(userId)}/timelines/reverse_chronological`);
  const size = Number.isInteger(limit) && limit >= 1 && limit < PAGE_SIZE ? limit : PAGE_SIZE;
  const params = new URLSearchParams({ max_results: String(size), ...FIELD_SETS[fields] });
  if (paging.token) params.set("pagination_token", paging.token);
  if (paging.sinceId) params.set("since_id", paging.sinceId);
  if (paging.untilId) params.set("until_id", paging.untilId);
  url.search = params.toString();
  return url.toString();
}

function count(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function decode(text) {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function tidy(text, max = MAX_BODY) {
  const clean = String(text || "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return clean.length > max ? clean.slice(0, max - 3).trimEnd() + "..." : clean;
}

/** An https image on X's own image hosts, or nothing. */
export function imageUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || !IMAGE_HOSTS.has(url.hostname)) return "";
    return url.toString().slice(0, 400);
  } catch (_) {
    return "";
  }
}

function avatarUrl(value) {
  const url = imageUrl(value);
  // The default picture is 48px. The next size up stays sharp on a phone screen.
  return url.replace(/_normal(\.\w+)$/, "_bigger$1");
}

function thumbUrl(media) {
  const type = media.type === "video" || media.type === "animated_gif" ? media.type : "photo";
  const raw = imageUrl(type === "photo" ? media.url : media.preview_image_url);
  if (!raw) return "";
  const match = raw.match(/^(https:\/\/pbs\.twimg\.com\/media\/[\w-]+)\.(jpg|jpeg|png|webp)$/i);
  // Ask for the small rendition of a photo: a card never shows it larger.
  return match ? `${match[1]}?format=${match[2].toLowerCase() === "png" ? "png" : "jpg"}&name=small` : raw;
}

function handleOf(user) {
  return user && /^\w{1,20}$/.test(String(user.username || "")) ? "@" + user.username : "";
}

/** The post's words, with short links spelled out and links to its own media removed. */
function bodyOf(tweet, { quotedId = "", hasMedia = false } = {}) {
  const note = tweet.note_tweet && typeof tweet.note_tweet.text === "string" ? tweet.note_tweet : null;
  let text = String(note ? note.text : tweet.text || "");
  const urls = (note && note.entities && note.entities.urls) || (tweet.entities && tweet.entities.urls) || [];
  for (const entry of Array.isArray(urls) ? urls : []) {
    if (!entry || typeof entry.url !== "string" || !entry.url) continue;
    const expanded = String(entry.expanded_url || "");
    const ownMedia = !!entry.media_key || /\/status\/\d+\/(photo|video)\/\d+$/.test(expanded);
    const quoteLink = !!quotedId && new RegExp(`/status/${quotedId}(?:$|[/?])`).test(expanded);
    const shown = ownMedia || quoteLink ? "" : String(entry.display_url || expanded.replace(/^https?:\/\//, "") || entry.url);
    text = text.split(entry.url).join(shown);
  }
  // A post with media ends in a short link to that media. It adds nothing on a card.
  if (hasMedia) text = text.replace(/\s*https:\/\/t\.co\/\w+\s*$/, "");
  return tidy(decode(text));
}

function mediaOf(tweet, mediaByKey) {
  const keys = (tweet.attachments && tweet.attachments.media_keys) || [];
  const out = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    const media = mediaByKey.get(key);
    if (!media) continue;
    const thumb = thumbUrl(media);
    if (!thumb) continue;
    const item = {
      type: media.type === "video" || media.type === "animated_gif" ? media.type : "photo",
      thumb,
      alt: tidy(media.alt_text || "", 300),
    };
    const w = count(media.width);
    const h = count(media.height);
    if (w && h) {
      item.w = w;
      item.h = h;
    }
    out.push(item);
  }
  return { list: out.slice(0, MAX_MEDIA), total: Array.isArray(keys) ? keys.length : 0 };
}

function refOf(tweet, type) {
  const refs = Array.isArray(tweet.referenced_tweets) ? tweet.referenced_tweets : [];
  const ref = refs.find((r) => r && r.type === type && ID.test(String(r.id || "")));
  return ref ? String(ref.id) : "";
}

function postUrl(handle, id) {
  return handle ? `https://x.com/${handle.slice(1)}/status/${id}` : `https://x.com/i/web/status/${id}`;
}

/** One timeline entry as a card, or null if it cannot be shown. */
export function normalizeTweet(tweet, lookup) {
  if (!tweet || !ID.test(String(tweet.id || ""))) return null;
  const { users, media, tweets } = lookup;

  // A repost shows the original post, with a line saying who passed it on.
  const repostId = refOf(tweet, "retweeted");
  const original = repostId ? tweets.get(repostId) : null;
  const shown = original || tweet;
  const author = users.get(String(shown.author_id || ""));
  const handle = handleOf(author) || "@x";
  const reposter = original ? handleOf(users.get(String(tweet.author_id || ""))) : "";

  const quotedId = refOf(shown, "quoted");
  const quoted = quotedId ? tweets.get(quotedId) : null;
  const pics = mediaOf(shown, media);
  const body = bodyOf(shown, { quotedId: quoted ? quotedId : "", hasMedia: pics.total > 0 });
  if (!body && !pics.list.length && !quoted) return null;

  const metrics = shown.public_metrics || {};
  const card = {
    id: "x-" + tweet.id,
    postId: String(shown.id),
    source: "x",
    kind: original ? "repost" : quoted ? "quote" : refOf(shown, "replied_to") ? "reply" : "post",
    name: tidy((author && author.name) || handle.slice(1), 80),
    handle,
    verified: !!(author && author.verified === true),
    avatar: avatarUrl(author && author.profile_image_url),
    body,
    createdAt: Number.isFinite(Date.parse(shown.created_at)) ? new Date(shown.created_at).toISOString() : "",
    likes: count(metrics.like_count),
    reposts: count(metrics.retweet_count),
    replies: count(metrics.reply_count),
    quotes: count(metrics.quote_count),
    url: postUrl(handleOf(author), String(shown.id)),
    media: pics.list,
    moreMedia: Math.max(0, pics.total - pics.list.length),
  };
  if (reposter) card.repostedBy = reposter;

  if (refOf(shown, "replied_to")) {
    const target = users.get(String(shown.in_reply_to_user_id || ""));
    const lead = body.match(/^@(\w{1,20})\b/);
    card.replyTo = handleOf(target) || (lead ? "@" + lead[1] : "");
  }

  if (quoted) {
    const quotedAuthor = users.get(String(quoted.author_id || ""));
    const quotedHandle = handleOf(quotedAuthor);
    card.quote = {
      name: tidy((quotedAuthor && quotedAuthor.name) || quotedHandle.slice(1) || "Post", 80),
      handle: quotedHandle || "@x",
      body: bodyOf(quoted, { hasMedia: !!(quoted.attachments && quoted.attachments.media_keys) }).slice(0, 280),
      url: postUrl(quotedHandle, quotedId),
    };
  }
  return card;
}

/** A whole timeline response as cards plus what is needed to ask for more. */
export function normalizeTimeline(payload) {
  const data = payload && Array.isArray(payload.data) ? payload.data : [];
  const inc = (payload && payload.includes) || {};
  const byKey = (list, key) => {
    const map = new Map();
    for (const item of Array.isArray(list) ? list : []) if (item && item[key] != null) map.set(String(item[key]), item);
    return map;
  };
  const lookup = {
    users: byKey(inc.users, "id"),
    media: byKey(inc.media, "media_key"),
    tweets: byKey(inc.tweets, "id"),
  };
  const cards = [];
  const seen = new Set();
  for (const tweet of data) {
    const card = normalizeTweet(tweet, lookup);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  const meta = (payload && payload.meta) || {};
  const ids = data.map((t) => String((t && t.id) || "")).filter((id) => ID.test(id));
  return {
    cards,
    next: PAGE_TOKEN.test(String(meta.next_token || "")) ? String(meta.next_token) : "",
    newestId: ID.test(String(meta.newest_id || "")) ? String(meta.newest_id) : ids[0] || "",
    oldestId: ID.test(String(meta.oldest_id || "")) ? String(meta.oldest_id) : ids[ids.length - 1] || "",
  };
}
