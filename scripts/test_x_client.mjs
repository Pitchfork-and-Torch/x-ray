#!/usr/bin/env node
/**
 * The browser side of Live X: what it accepts from the server, how a timeline
 * grows, and how it reads the site's answers. No browser and no network.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);

const live = await load("public/assets/app/x-live.js");
const { normalizeTimeline } = await load("functions/_lib/timeline.js");
const { ROUTES } = await load("functions/_lib/handlers.js");
const { createMockX } = await load("scripts/mock_x.mjs");
const places = await load("public/assets/app/places.js");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- the server's cards pass the browser's checks unchanged ---------- */

const mock = createMockX();
const served = normalizeTimeline({ data: mock.timeline.tweets.slice(0, 30), includes: mock.timeline.includes, meta: {} });
const shown = live.cleanLiveCards(served.cards);
ok(shown.length === served.cards.length && shown.length === 30, "every card the server sends is shown");
for (let i = 0; i < shown.length; i++) {
  const { quotes, ...sent } = served.cards[i];
  ok(same(shown[i], sent), `card ${i} (${sent.kind}) arrives intact`);
}
ok(new Set(shown.map((c) => c.kind)).size === 4, "posts, replies, quotes, and reposts all come through");
ok(shown.some((c) => c.media.length && c.media[0].type === "video"), "video posters come through");

/* ---------- a card is checked field by field ---------- */

const base = {
  id: "x-1900000000000000001",
  postId: "1900000000000000001",
  source: "x",
  kind: "post",
  name: "Ada Park",
  handle: "@adapark",
  verified: true,
  avatar: "https://pbs.twimg.com/profile_images/1/a_bigger.jpg",
  body: "Hello room",
  createdAt: "2026-12-20T10:00:00.000Z",
  likes: 12,
  reposts: 3,
  replies: 1,
  url: "https://x.com/adapark/status/1900000000000000001",
  media: [{ type: "photo", thumb: "https://pbs.twimg.com/media/abc?format=jpg&name=small", alt: "A river", w: 1200, h: 800 }],
  moreMedia: 0,
};
ok(same(live.cleanLiveCard(base), base), "a well-formed card is kept as it is");
ok(live.cleanLiveCard(null) === null && live.cleanLiveCard({}) === null, "an empty card is dropped");
ok(live.cleanLiveCard({ ...base, id: "demo-1" }) === null, "a card without a post id is dropped");
ok(live.cleanLiveCard({ ...base, id: 'x-1" onload="alert(1)' }) === null, "an id that is not a number is dropped");
ok(live.cleanLiveCard({ ...base, body: "", media: [] }) === null, "a card with nothing to show is dropped");

const hostile = live.cleanLiveCard({
  ...base,
  handle: '@ada"><img src=x onerror=alert(1)>',
  avatar: "https://evil.example/a.jpg",
  url: "javascript:alert(1)",
  likes: "12<script>",
  reposts: -4,
  kind: "advert",
  createdAt: "not a date",
  media: [
    { type: "photo", thumb: "http://pbs.twimg.com/media/plain-http.jpg" },
    { type: "photo", thumb: "https://pbs.twimg.com.evil.example/media/x.jpg" },
    { type: "photo", thumb: "data:image/svg+xml,<svg onload=alert(1)>" },
    { type: "script", thumb: "https://pbs.twimg.com/media/ok?format=jpg&name=small", alt: "fine" },
  ],
  quote: { name: "Q", handle: "not a handle", body: "quoted", url: "https://evil.example/" },
  repostedBy: "<b>",
  replyTo: "@leomarsh",
});
ok(hostile.handle === "@x", "a handle that is not a handle falls back");
ok(hostile.avatar === "", "a picture from another host is not loaded");
ok(hostile.url === "https://x.com/i/web/status/1900000000000000001", "a link that does not go to x.com is replaced");
ok(hostile.likes === 0 && hostile.reposts === 0, "counts are whole numbers or zero");
ok(hostile.kind === "post" && hostile.createdAt === "", "unknown kinds and dates fall back");
ok(hostile.media.length === 1 && hostile.media[0].type === "photo" && hostile.media[0].alt === "fine", "only https images on X's image hosts are kept");
ok(hostile.quote.handle === "@x" && hostile.quote.url === "https://x.com/i/web/status/1900000000000000001", "a quoted post is checked the same way");
ok(!("repostedBy" in hostile) && hostile.replyTo === "@leomarsh", "context lines need a real handle");
ok(!("pinned" in live.cleanLiveCard(base)), "a card is not pinned unless it says so");
const pinned = live.cleanLiveCard({ ...base, pinned: true, az: 30.5, el: "-4", plane: "near" });
ok(pinned.pinned === true && pinned.az === 30.5 && pinned.el === -4 && pinned.plane === "near", "a pinned card keeps its spot");

ok(live.liveImage("https://abs.twimg.com/sticky/default_profile_images/default_profile_bigger.png") !== "", "the default profile picture host is allowed");
ok(live.liveImage("https://pbs.twimg.com:8443/media/a.jpg") === "" || new URL(live.liveImage("https://pbs.twimg.com:8443/media/a.jpg")).hostname === "pbs.twimg.com", "the host is what is checked");
ok(live.liveImage("//pbs.twimg.com/a.jpg") === "" && live.liveImage("") === "", "a relative or empty address is not an image");
ok(live.cleanLiveCards([base, base, { ...base, id: "x-2" }]).length === 2, "the same post is listed once");

/* ---------- how a timeline grows ---------- */

const card = (n) => ({ ...base, id: "x-" + n, postId: String(n) });
const have = [card(5), card(4), card(3)];
const newer = live.mergeNewer(have, [card(7), card(6), card(5)]);
ok(newer.added === 2 && same(newer.cards.map((c) => c.id), ["x-7", "x-6", "x-5", "x-4", "x-3"]), "newer posts go on top, once each");
const older = live.mergeOlder(have, [card(3), card(2), card(1)]);
ok(older.added === 2 && !older.full && same(older.cards.map((c) => c.id), ["x-5", "x-4", "x-3", "x-2", "x-1"]), "older posts go underneath, once each");
const many = Array.from({ length: live.MAX_LIVE_CARDS }, (_, i) => card(1000 - i));
const capped = live.mergeOlder(many, [card(1), card(2)]);
ok(capped.cards.length === live.MAX_LIVE_CARDS && capped.full, "the room holds a fixed number of posts");
ok(live.mergeNewer(many, [card(2000)]).cards.length === live.MAX_LIVE_CARDS, "new posts push the oldest out");

const note = { id: "note-1", source: "note", body: "here" };
const pin = { ...card(4), pinned: true, az: 20, el: 0 };
const room = live.composeLive(have, [pin, note]);
ok(same(room.map((c) => c.id), ["x-5", "x-3", "x-4", "note-1"]), "a pinned post shows once, at its pin");
ok(room[0] !== have[0] && room[2] !== pin, "the room gets its own copies");
ok(same(live.composeLive([], [note]).map((c) => c.id), ["note-1"]), "notes stay when the timeline is empty");

/* ---------- small print ---------- */

const now = Date.parse("2026-12-20T12:00:00Z");
const ago = (ms) => live.shortAge(new Date(now - ms).toISOString(), now);
ok(ago(20e3) === "now" && ago(5 * 60e3) === "5m" && ago(3 * 3600e3) === "3h" && ago(2 * 86400e3) === "2d", "recent posts show a short age");
ok(ago(20 * 86400e3) === "Nov 30" && live.shortAge("2025-03-09T12:00:00Z", now) === "Mar 9, 2025", "older posts show a date");
ok(live.shortAge("", now) === "" && live.shortAge("nonsense", now) === "", "a missing date shows nothing");
ok(
  same([0, 999, 1000, 1250, 9999, 10000, 123456, 1000000, 2540000].map(live.shortCount), ["0", "999", "1K", "1.2K", "9.9K", "10K", "123K", "1M", "2.5M"]),
  "counts are shortened",
);
ok(live.shortCount(-5) === "0" && live.shortCount("abc") === "0", "a bad count is zero");

/* ---------- reading the site's answers ---------- */

const realFetch = globalThis.fetch;
const asked = [];
function answer(fn) {
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), init });
    return fn(String(url), init);
  };
}
const jsonReply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

// A plain static host answers unknown paths with a page.
answer(() => new Response("<!doctype html><title>X-Ray</title>", { status: 200, headers: { "Content-Type": "text/html" } }));
ok((await live.liveStatus()).state === "unconfigured", "a page instead of an answer means sign-in is not set up");
ok(asked[0].url === "/api/x/me" && asked[0].init.credentials === "same-origin" && asked[0].init.cache === "no-store", "the status check asks this site, with its own cookie, uncached");
answer(() => new Response("Not found", { status: 404 }));
ok((await live.liveStatus()).state === "unconfigured", "a missing endpoint means sign-in is not set up");
answer(() => {
  throw new TypeError("offline");
});
ok((await live.liveStatus()).state === "offline", "no network is reported as offline");
ok((await live.livePage()).error === "offline", "a timeline request with no network says so");

answer(() => jsonReply({ configured: false, missing: ["X_CLIENT_ID", "X_SESSION_SECRET", "<script>"], callbackUrl: "https://x-ray.jonbailey.xyz/api/x/callback" }));
const setup = await live.liveStatus();
ok(setup.state === "unconfigured" && same(setup.missing, ["X_CLIENT_ID", "X_SESSION_SECRET"]), "the setup answer lists what is missing");
ok(setup.callbackUrl === "https://x-ray.jonbailey.xyz/api/x/callback", "the setup answer carries the callback address");
answer(() => jsonReply({ configured: false, callbackUrl: "javascript:alert(1)" }));
ok((await live.liveStatus()).callbackUrl === "", "a callback address that is not one is dropped");

answer(() => jsonReply({ configured: true, signedIn: false, user: null }));
ok((await live.liveStatus()).state === "signed-out", "configured and signed out");
answer(() => jsonReply({ configured: true, signedIn: true, user: { id: "7", name: "Sam Rivera", username: "samrivera", avatar: "https://evil.example/a.png", verified: true } }));
const me = await live.liveStatus();
ok(me.state === "signed-in" && me.user.username === "samrivera" && me.user.avatar === "" && me.user.verified === true, "signed in, with the profile checked");
answer(() => jsonReply({ configured: true, signedIn: true, user: { username: "not a name" } }));
ok((await live.liveStatus()).state === "signed-out", "a profile without a real username does not count as signed in");

// The real endpoints, with the stand-in for X behind them, end to end through the client.
const env = { X_CLIENT_ID: mock.clientId, X_SESSION_SECRET: "k".repeat(48), X_USER_DAILY_READS: "10000", X_GLOBAL_DAILY_READS: "10000" };
let jar = "";
const site = async (pathname, init = {}) => {
  const url = new URL(pathname, "https://x-ray.test");
  const headers = new Headers(init.headers || {});
  if (jar) headers.set("Cookie", jar);
  if (init.method === "POST") headers.set("Origin", url.origin);
  const res = await ROUTES[url.pathname](new Request(url, { method: init.method || "GET", headers }), env, { fetch: mock.fetch });
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const name = pair.slice(0, pair.indexOf("="));
    const rest = jar.split("; ").filter((c) => c && !c.startsWith(name + "="));
    if (!/Max-Age=0/.test(line)) rest.push(pair);
    jar = rest.join("; ");
  }
  return res;
};
answer((url, init) => site(url, init));

ok((await live.liveStatus()).state === "signed-out", "before sign-in the site says signed out");
const login = await site("/api/x/login");
const back = new URL(mock.authorize(login.headers.get("Location")));
const done = await site(back.pathname + back.search);
ok(done.status === 302 && /[?&]x=connected/.test(done.headers.get("Location")), "sign-in completes");
ok((await live.liveStatus()).state === "signed-in", "after sign-in the site says signed in");

const first = await live.livePage();
ok(first.ok && first.cards.length === 30 && !!first.next && /^\d+$/.test(first.newestId), "the first page arrives with a way to get more");
ok(first.user && first.user.username === "samrivera", "the page says whose timeline it is");
const second = await live.livePage({ token: first.next });
ok(second.ok && second.cards.length === 30 && !second.cards.some((c) => first.cards.some((f) => f.id === c.id)), "the next page holds older posts");
const byId = await live.livePage({ untilId: first.cards[first.cards.length - 1].id.slice(2) });
ok(byId.ok && same(byId.cards.map((c) => c.id), second.cards.map((c) => c.id)), "older posts can also be asked for by the last post showing");
const none = await live.livePage({ sinceId: first.newestId });
ok(none.ok && none.cards.length === 0, "nothing newer means an empty page, not an error");
const lastPage = await live.livePage({ token: second.next });
ok(lastPage.ok && lastPage.cards.length === 12 && lastPage.next === "", "the last page has no way to get more");

// Two requests at once must not both renew the sign-in: the renewal can be used only once.
mock.expireAccessTokens();
const before = mock.calls.length;
const pair = await Promise.all([live.livePage(), live.livePage({ token: first.next })]);
const renewals = mock.calls.slice(before).filter((c) => c.url.endsWith("/2/oauth2/token")).length;
ok(pair.every((p) => p.ok) && renewals === 1, `requests made together renew the sign-in once (${renewals})`);

mock.flags.rateLimited = true;
const limited = await live.livePage();
ok(!limited.ok && limited.error === "rate_limited" && limited.retryAt > 0, "a pause asked for by X is passed on with its end time");
mock.flags.rateLimited = false;
{
  const pause = live.livePause(limited);
  const left = pause.until - Date.now();
  ok(left > 14 * 60e3 && left <= 15 * 60e3, `the room waits as long as X asked, 15 minutes here (${Math.round(left / 1000)}s)`);
  const shownAt = new Date(limited.retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  ok(pause.line === `X asked for a pause. Try again after ${shownAt}.`, `the pause names the right time (${pause.line})`);
  const vague = live.livePause({ error: "rate_limited", retryAt: 0 }, now);
  ok(vague.until === now + 5 * 60e3 && /few minutes/.test(vague.line), "a pause with no end time lasts five minutes");
}

ok((await live.liveSignOut()) === true, "sign-out succeeds");
ok(asked[asked.length - 1].init.method === "POST", "sign-out is a POST");
ok((await live.liveStatus()).state === "signed-out", "after sign-out the site says signed out");
const after = await live.livePage();
ok(!after.ok && after.error === "signed_out", "a timeline request after sign-out says signed out");
ok(mock.liveTokens().refresh === 0, "sign-out leaves nothing behind that could renew the sign-in");

globalThis.fetch = realFetch;

/* ---------- a pinned live post survives being saved in a place ---------- */

const livePin = { ...shown.find((c) => c.media.length && c.verified !== undefined), pinned: true, az: 42, el: -6, plane: "mid" };
const place = places.placeFromLayout({
  name: "Bench",
  origin: { yaw0: 10, pitch0: 0 },
  source: "x",
  cards: [livePin, { id: "note-9", source: "note", name: "Note", handle: "@me", body: "left here", az: 0, el: 0 }],
});
ok(place.source === "x", "a place remembers it was saved over a live timeline");
const reopened = places.layoutFromPlace(JSON.parse(JSON.stringify(place)));
const again = reopened.find((c) => c.id === livePin.id);
ok(again && again.source === "x" && again.pinned === true && again.az === 42 && again.el === -6, "the pin comes back where it was");
ok(again && again.avatar === livePin.avatar && same(again.media, livePin.media) && again.url === livePin.url && again.createdAt === livePin.createdAt, "the pin keeps its picture, media, link, and date");
ok(reopened.find((c) => c.id === "note-9")?.source === "note", "notes in the same place are untouched");
const forged = places.layoutFromPlace({ ...place, cards: [{ id: "x-1", source: "x", az: 0, el: 0, pinned: true, post: { name: "n", handle: "@h", body: "b", x: { id: "x-1", handle: "@h", body: "b", avatar: "https://evil.example/x.png", url: "https://evil.example" } } }] });
ok(forged[0].avatar === "" && forged[0].url === "https://x.com/i/web/status/1", "a saved place is checked again when it is opened");
const plain = places.layoutFromPlace(places.placeFromLayout({ name: "Desk", source: "demo", cards: [{ id: "demo-1", source: "demo", name: "A", handle: "@a", body: "b", az: 1, el: 2 }] }));
ok(plain[0].source === "demo" && !("avatar" in plain[0]), "places without live posts are unchanged");

if (fails.length) {
  console.error("FAIL\n - " + fails.join("\n - "));
  process.exit(1);
}
console.log("X CLIENT OK");
