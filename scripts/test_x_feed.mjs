#!/usr/bin/env node
/**
 * The live feed: timeline requests, paging, token renewal mid-session, error
 * mapping, and turning X's response into the cards the room draws.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMockX } from "./mock_x.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const session = await load("functions/_lib/session.js");
const handlers = await load("functions/_lib/handlers.js");
const timeline = await load("functions/_lib/timeline.js");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const ORIGIN = "https://x-ray.example";
const SECRET = "unit-test-session-secret-0123456789abcdef";
// Roomy budgets: these checks read more than a default day allows. test_x_budget.mjs covers the budgets.
const ENV = { X_CLIENT_ID: "mock-client-id", X_SESSION_SECRET: SECRET, X_USER_DAILY_READS: "10000", X_GLOBAL_DAILY_READS: "10000" };

function req(pathname, cookie = "") {
  return new Request(ORIGIN + pathname, { headers: cookie ? { Cookie: `${session.SESSION_COOKIE}=${cookie}` } : {} });
}

function sessionFrom(res) {
  const line = res.headers.getSetCookie().find((l) => l.startsWith(session.SESSION_COOKIE + "="));
  return line ? line.split(";")[0].slice(session.SESSION_COOKIE.length + 1) : null;
}

async function signIn(mock) {
  const login = await handlers.handleLogin(req("/api/x/login"), ENV);
  const oauth = login.headers.getSetCookie()[0].split(";")[0];
  const back = new URL(mock.authorize(login.headers.get("Location")));
  const done = await handlers.handleCallback(
    new Request(ORIGIN + back.pathname + back.search, { headers: { Cookie: oauth } }),
    ENV,
    { fetch: mock.fetch },
  );
  return sessionFrom(done);
}

// --- request shape ------------------------------------------------------------
{
  const url = new URL(timeline.timelineUrl("2244994945", { token: "abc123" }));
  ok(url.origin + url.pathname === "https://api.x.com/2/users/2244994945/timelines/reverse_chronological", "home timeline endpoint");
  const q = url.searchParams;
  for (const field of ["created_at", "public_metrics", "attachments", "entities"]) {
    ok(q.get("tweet.fields").split(",").includes(field), `tweet.fields has ${field}`);
  }
  ok(["author_id", "attachments.media_keys"].every((e) => q.get("expansions").split(",").includes(e)), "expansions");
  ok(q.get("user.fields") === "name,username,profile_image_url,verified", "user.fields");
  ok(["url", "preview_image_url", "type"].every((f) => q.get("media.fields").split(",").includes(f)), "media.fields");
  ok(q.get("pagination_token") === "abc123" && q.get("max_results") === String(timeline.PAGE_SIZE), "paging params");

  const paging = timeline.pagingFrom(new URLSearchParams("pagination_token=7140dibdnow9c7btw4&since_id=190&until_id=12x"));
  ok(paging.token === "7140dibdnow9c7btw4" && paging.sinceId === "190" && paging.untilId === "", "paging values are checked");
  ok(timeline.pagingFrom(new URLSearchParams("pagination_token=a%26b%3Dc")).token === "", "odd paging tokens are dropped");
}

// --- normalizing --------------------------------------------------------------
{
  const mock = createMockX({ total: 16 });
  const page = timeline.normalizeTimeline({ data: mock.timeline.tweets, includes: mock.timeline.includes, meta: { next_token: "p16" } });
  const cards = page.cards;
  ok(cards.length === 16 && page.next === "p16", "every post becomes a card");
  ok(cards.every((c) => c.source === "x" && c.id.startsWith("x-") && /^https:\/\/x\.com\//.test(c.url)), "cards carry source and a link to X");
  ok(new Set(cards.map((c) => c.id)).size === cards.length, "unique ids");

  const plain = cards[0];
  ok(plain.kind === "post" && plain.name === "Ada Park" && plain.handle === "@adapark" && plain.verified === true, "author, handle, verified");
  ok(plain.avatar === "https://pbs.twimg.com/profile_images/101/ada_bigger.jpg", "avatar uses the sharper size");
  ok(plain.likes === 12 && plain.reposts === 0 && plain.createdAt === "2026-12-20T17:00:00.000Z", "counts and time");
  ok(plain.url === `https://x.com/adapark/status/${plain.postId}`, "open-on-X link");

  const photo = cards[1];
  ok(photo.media.length === 1 && photo.media[0].type === "photo" && photo.media[0].thumb === "https://pbs.twimg.com/media/photo15?format=jpg&name=small", "photo thumbnail, small rendition");
  ok(photo.media[0].alt === "River path at sunrise" && photo.media[0].w === 1200, "photo alt text and size");
  ok(!/t\.co|pic\.x\.com/.test(photo.body) && photo.body.endsWith("(15)"), "the media link is removed from the text");

  const quote = cards[2];
  ok(quote.kind === "quote" && quote.quote.handle === "@cityweather" && quote.quote.body.startsWith("Sunset tonight"), "quote card");
  ok(!/t\.co|status/.test(quote.body) && /^https:\/\/x\.com\/cityweather\/status\/\d+$/.test(quote.quote.url), "quote link is removed from the text");

  const reply = cards[3];
  ok(reply.kind === "reply" && reply.replyTo === "@transitdesk", "reply badge names who it answers");

  const repost = cards[4];
  ok(repost.kind === "repost" && repost.repostedBy === "@leomarsh" && repost.handle === "@noor_h", "repost shows the original author");
  ok(repost.body.startsWith("Found the quietest bench") && !repost.body.startsWith("RT @") && repost.likes > 4200, "repost shows the original text and counts");
  ok(repost.url.startsWith("https://x.com/noor_h/status/"), "repost links to the original");

  const video = cards[5];
  ok(video.media[0].type === "video" && video.media[0].thumb.startsWith("https://pbs.twimg.com/ext_tw_video_thumb/"), "video preview image");
  ok(cards[9].handle === "@leomarsh" && cards[9].avatar === "", "a missing avatar stays empty");

  const link = cards[6];
  ok(link.body === "Tom & Ana's stall <3 is back. Menu: example.com/menu/winter", "entities decoded and short links spelled out");
}

{
  const lookup = { users: new Map([["1", { id: "1", name: "<b>Eve</b>", username: "eve" }]]), media: new Map(), tweets: new Map() };
  const hostile = timeline.normalizeTweet(
    {
      id: "5",
      author_id: "1",
      text: "hi",
      attachments: { media_keys: ["m1", "m2"] },
      public_metrics: { like_count: -4, retweet_count: "9", reply_count: "x" },
    },
    { ...lookup, media: new Map([["m1", { media_key: "m1", type: "photo", url: "https://evil.example/a.jpg" }], ["m2", { media_key: "m2", type: "photo", url: "javascript:alert(1)" }]]) },
  );
  ok(hostile.media.length === 0, "images from other hosts are dropped");
  ok(hostile.likes === 0 && hostile.reposts === 9 && hostile.replies === 0, "counts are clamped to whole numbers");
  ok(hostile.name === "<b>Eve</b>", "names stay text: the page escapes them when it draws");
  ok(timeline.imageUrl("http://pbs.twimg.com/a.jpg") === "" && timeline.imageUrl("https://pbs.twimg.com.evil.example/a.jpg") === "", "image host check is exact and https");
  ok(timeline.normalizeTweet({ id: "abc", text: "x" }, lookup) === null && timeline.normalizeTweet({ id: "6", text: "" }, lookup) === null, "unusable posts are skipped");

  const long = timeline.normalizeTweet({ id: "7", author_id: "1", text: "short...", note_tweet: { text: "The whole long post. ".repeat(20) } }, lookup);
  ok(long.body.startsWith("The whole long post. The whole") && long.body.length > 280, "long posts use their full text");
  const orphan = timeline.normalizeTweet({ id: "8", author_id: "404", text: "who" }, lookup);
  ok(orphan.handle === "@x" && orphan.url === "https://x.com/i/web/status/8", "a missing author still links somewhere useful");
  ok(timeline.normalizeTimeline(null).cards.length === 0 && timeline.normalizeTimeline({ meta: { result_count: 0 } }).next === "", "empty responses");
}

// --- the endpoint -------------------------------------------------------------
{
  const mock = createMockX();
  const cookie = await signIn(mock);

  const anon = await handlers.handleFeed(req("/api/x/feed"), ENV, { fetch: mock.fetch });
  ok(anon.status === 401 && (await anon.json()).error === "signed_out", "feed: signed out is a 401");

  const first = await handlers.handleFeed(req("/api/x/feed", cookie), ENV, { fetch: mock.fetch });
  const page1 = await first.json();
  ok(first.status === 200 && page1.cards.length === 30 && page1.next === "p30", "feed: first page");
  ok(page1.user.username === "samrivera" && typeof page1.fetchedAt === "number", "feed: says whose timeline it is");
  ok(first.headers.get("Cache-Control") === "private, no-store" && first.headers.get("Vary") === "Cookie", "feed: never cached");
  ok(sessionFrom(first) === null, "feed: no new cookie while the token is still good");
  const body1 = JSON.stringify(page1);
  ok(!/at_|rt_|access_token|refresh_token/.test(body1), "feed never returns tokens");

  const second = await (await handlers.handleFeed(req("/api/x/feed?pagination_token=" + page1.next, cookie), ENV, { fetch: mock.fetch })).json();
  const third = await (await handlers.handleFeed(req("/api/x/feed?pagination_token=" + second.next, cookie), ENV, { fetch: mock.fetch })).json();
  ok(second.cards.length === 30 && third.cards.length === 12 && third.next === "", "feed: pages to the end");
  const ids = new Set([...page1.cards, ...second.cards, ...third.cards].map((c) => c.id));
  ok(ids.size === 72, "feed: pages do not overlap");

  const fresh = await (await handlers.handleFeed(req("/api/x/feed?since_id=" + page1.newestId, cookie), ENV, { fetch: mock.fetch })).json();
  ok(fresh.cards.length === 0 && fresh.next === "", "feed: nothing newer on refresh");
  const newer = await (await handlers.handleFeed(req("/api/x/feed?since_id=" + page1.cards[5].postId, cookie), ENV, { fetch: mock.fetch })).json();
  ok(newer.cards.length === 5, "feed: since_id returns only newer posts");

  // The access token runs out: the next request renews it and hands back a new cookie.
  mock.expireAccessTokens();
  const renewed = await handlers.handleFeed(req("/api/x/feed", cookie), ENV, { fetch: mock.fetch });
  const cookie2 = sessionFrom(renewed);
  ok(renewed.status === 200 && (await renewed.json()).cards.length === 30, "feed: renews an expired token and still answers");
  ok(cookie2 && cookie2 !== cookie, "feed: issues a new session cookie after renewing");
  const before = await session.unseal(SECRET, "session", cookie);
  const after = await session.unseal(SECRET, "session", cookie2);
  ok(after.at !== before.at && after.rt !== before.rt && after.u.id === before.u.id, "renewed session has new tokens, same user");

  // A session whose clock says "expired" renews before asking for the timeline.
  const old = await session.seal(SECRET, "session", { ...after, exp: Math.floor(Date.now() / 1000) - 5 }, 3600);
  const count = mock.calls.length;
  const early = await handlers.handleFeed(req("/api/x/feed", old), ENV, { fetch: mock.fetch });
  const made = mock.calls.slice(count).map((c) => new URL(c.url).pathname);
  ok(early.status === 200 && made[0] === "/2/oauth2/token" && made.length === 2, "feed: renews first when the token is known to be old");
  const cookie3 = sessionFrom(early);

  // The refresh token was used up by that renewal, so the older cookie is now dead.
  mock.expireAccessTokens();
  const dead = await handlers.handleFeed(req("/api/x/feed", cookie2), ENV, { fetch: mock.fetch });
  ok(dead.status === 401 && /Max-Age=0/.test(dead.headers.getSetCookie()[0]), "feed: a used refresh token signs out and clears the cookie");

  const alive = await handlers.handleFeed(req("/api/x/feed", cookie3), ENV, { fetch: mock.fetch });
  const cookie4 = sessionFrom(alive);
  ok(alive.status === 200 && cookie4, "feed: the newest cookie still works");

  mock.flags.rejectRichFields = true;
  const basic = await handlers.handleFeed(req("/api/x/feed", cookie4), ENV, { fetch: mock.fetch });
  ok(basic.status === 200 && (await basic.json()).cards.length === 30, "feed: falls back to the basic field set");
  mock.flags.rejectRichFields = false;

  mock.flags.rateLimited = true;
  const limited = await handlers.handleFeed(req("/api/x/feed", cookie4), ENV, { fetch: mock.fetch });
  const limitedBody = await limited.json();
  ok(limited.status === 429 && limitedBody.error === "rate_limited" && limitedBody.retryAt > Date.now(), "feed: rate limit says when to try again");
  mock.flags.rateLimited = false;

  mock.flags.failTimeline = 403;
  const denied = await handlers.handleFeed(req("/api/x/feed", cookie4), ENV, { fetch: mock.fetch });
  const deniedBody = await denied.json();
  ok(denied.status === 403 && deniedBody.error === "forbidden" && deniedBody.detail.includes("home timeline"), "feed: a refusal from X is passed on in plain words");
  mock.flags.failTimeline = 500;
  const broken = await handlers.handleFeed(req("/api/x/feed", cookie4), ENV, { fetch: mock.fetch });
  ok(broken.status === 502 && (await broken.json()).error === "unavailable", "feed: X being down is a 502");
  mock.flags.failTimeline = 0;

  const offline = await handlers.handleFeed(req("/api/x/feed", cookie4), ENV, {
    fetch: async () => {
      throw new Error("offline");
    },
  });
  ok(offline.status === 502 && sessionFrom(offline) === null, "feed: a network failure keeps the session");

  mock.revokeAll();
  const gone = await handlers.handleFeed(req("/api/x/feed", cookie4), ENV, { fetch: mock.fetch });
  ok(gone.status === 401, "feed: access removed at X signs out");
}

if (fails.length) {
  console.error("X FEED FAIL\n" + fails.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log("X FEED OK");
