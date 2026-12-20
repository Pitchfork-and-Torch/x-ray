/**
 * A stand-in for X, for tests and for `node scripts/serve.mjs --mock-x`.
 *
 * It answers the same four calls the real service does (authorize, token,
 * profile, home timeline) and enforces the rules that matter: the PKCE
 * challenge must match, codes and refresh tokens work once, and access tokens
 * expire. It never touches the network.
 */
import { createHash, randomBytes } from "node:crypto";

export const MOCK_USER = {
  id: "2244994945",
  name: "Sam Rivera",
  username: "samrivera",
  verified: true,
  profile_image_url: "https://pbs.twimg.com/profile_images/1/sam_normal.jpg",
};

const AUTHORS = [
  { id: "101", name: "Ada Park", username: "adapark", verified: true, profile_image_url: "https://pbs.twimg.com/profile_images/101/ada_normal.jpg" },
  { id: "102", name: "Transit Desk", username: "transitdesk", verified: false, profile_image_url: "https://pbs.twimg.com/profile_images/102/desk_normal.png" },
  { id: "103", name: "Noor Haddad", username: "noor_h", verified: false, profile_image_url: "https://pbs.twimg.com/profile_images/103/noor_normal.jpg" },
  { id: "104", name: "City Weather", username: "cityweather", verified: true, profile_image_url: "https://pbs.twimg.com/profile_images/104/wx_normal.jpg" },
  { id: "105", name: "Leo Marsh", username: "leomarsh", verified: false, profile_image_url: "" },
];

const LINES = [
  "Morning light on the river path. Worth the early alarm.",
  "Line 4 is running every six minutes again. Platform 2 for downtown.",
  "Small wins count. Shipped the thing, closed the laptop, went outside.",
  "Clear until 3 pm, then a band of showers from the west. Bring a layer.",
  "Coffee cart on 9th has the cardamom buns back.",
  "Reminder that the bridge footpath closes at 8 tonight for repairs.",
  "Trying a week of walking meetings. Day two: better ideas, sore calves.",
  "Street market is open late this Friday. Music starts at six.",
];

function tweetId(n) {
  return String(1900000000000000000n + BigInt(n));
}

/** A fixed timeline, newest first, that exercises every kind of card. */
export function buildTimeline(total = 72) {
  const tweets = [];
  const includes = { users: [...AUTHORS], media: [], tweets: [] };
  const start = Date.parse("2026-12-20T17:00:00.000Z");
  for (let i = 0; i < total; i++) {
    const n = total - i;
    const author = AUTHORS[i % AUTHORS.length];
    const tweet = {
      id: tweetId(n),
      author_id: author.id,
      text: `${LINES[i % LINES.length]} (${n})`,
      created_at: new Date(start - i * 7 * 60 * 1000).toISOString(),
      public_metrics: { like_count: 12 + ((i * 37) % 900), retweet_count: (i * 11) % 140, reply_count: (i * 5) % 40, quote_count: i % 7 },
    };
    const kind = i % 8;
    if (kind === 1) {
      const key = `3_${n}`;
      tweet.attachments = { media_keys: [key] };
      tweet.text += ` https://t.co/p${n}`;
      tweet.entities = { urls: [{ url: `https://t.co/p${n}`, expanded_url: `https://x.com/${author.username}/status/${tweet.id}/photo/1`, display_url: "pic.x.com/abc", media_key: key }] };
      includes.media.push({ media_key: key, type: "photo", url: `https://pbs.twimg.com/media/photo${n}.jpg`, width: 1200, height: 800, alt_text: "River path at sunrise" });
    } else if (kind === 2) {
      const quotedId = tweetId(100000 + n);
      tweet.referenced_tweets = [{ type: "quoted", id: quotedId }];
      tweet.text += ` https://t.co/q${n}`;
      tweet.entities = { urls: [{ url: `https://t.co/q${n}`, expanded_url: `https://x.com/cityweather/status/${quotedId}`, display_url: "x.com/cityweather/status" }] };
      includes.tweets.push({ id: quotedId, author_id: "104", text: "Sunset tonight is at 4:52 pm. Golden hour starts around 4:10." });
    } else if (kind === 3) {
      tweet.referenced_tweets = [{ type: "replied_to", id: tweetId(200000 + n) }];
      tweet.in_reply_to_user_id = "102";
      tweet.text = `@transitdesk Thanks, that saved my commute. (${n})`;
    } else if (kind === 4) {
      const originalId = tweetId(300000 + n);
      tweet.referenced_tweets = [{ type: "retweeted", id: originalId }];
      tweet.text = `RT @noor_h: Found the quietest bench in the whole park...`;
      includes.tweets.push({
        id: originalId,
        author_id: "103",
        text: `Found the quietest bench in the whole park. Not telling. (${n})`,
        created_at: new Date(start - i * 7 * 60 * 1000 - 3600000).toISOString(),
        public_metrics: { like_count: 4200 + n, retweet_count: 310, reply_count: 52, quote_count: 9 },
      });
    } else if (kind === 5) {
      const key = `7_${n}`;
      tweet.attachments = { media_keys: [key] };
      includes.media.push({ media_key: key, type: "video", preview_image_url: `https://pbs.twimg.com/ext_tw_video_thumb/${n}/pu/img/frame.jpg`, width: 720, height: 1280 });
    } else if (kind === 6) {
      tweet.text = `Tom &amp; Ana's stall &lt;3 is back. Menu: https://t.co/m${n}`;
      tweet.entities = { urls: [{ url: `https://t.co/m${n}`, expanded_url: "https://example.com/menu/winter", display_url: "example.com/menu/winter" }] };
    }
    tweets.push(tweet);
  }
  return { tweets, includes };
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

export function createMockX(options = {}) {
  const clientId = options.clientId || "mock-client-id";
  const clientSecret = options.clientSecret || "";
  const pageSize = options.pageSize || 30;
  const timeline = buildTimeline(options.total || 72);
  const codes = new Map();
  const access = new Map();
  const refresh = new Set();
  const calls = [];
  const flags = { accessLife: 7200, failTimeline: 0, rejectRichFields: false, rateLimited: false };

  function issue() {
    const at = "at_" + randomBytes(18).toString("base64url");
    const rt = "rt_" + randomBytes(18).toString("base64url");
    access.set(at, Date.now() + flags.accessLife * 1000);
    refresh.add(rt);
    return { token_type: "bearer", expires_in: flags.accessLife, access_token: at, refresh_token: rt, scope: "tweet.read users.read offline.access" };
  }

  /** What X does when the visitor taps Authorize: hand back a one-time code. */
  function authorize(authorizeUrl, { deny = false } = {}) {
    const q = new URL(authorizeUrl).searchParams;
    const back = new URL(q.get("redirect_uri"));
    back.searchParams.set("state", q.get("state") || "");
    const valid =
      q.get("response_type") === "code" &&
      q.get("client_id") === clientId &&
      q.get("code_challenge_method") === "S256" &&
      (q.get("code_challenge") || "").length >= 43;
    if (!valid) {
      back.searchParams.set("error", "invalid_request");
    } else if (deny) {
      back.searchParams.set("error", "access_denied");
    } else {
      const code = "code_" + randomBytes(12).toString("base64url");
      codes.set(code, { challenge: q.get("code_challenge"), redirectUri: q.get("redirect_uri"), scope: q.get("scope") });
      back.searchParams.set("code", code);
    }
    return back.toString();
  }

  function clientOk(init, form) {
    const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || "";
    if (clientSecret) return auth === "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    return !auth && form.get("client_id") === clientId;
  }

  function bearer(init) {
    const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const until = access.get(token);
    return until && until > Date.now() ? token : "";
  }

  async function mockFetch(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : input.url);
    calls.push({ method: init.method || "GET", url: url.toString() });

    if (url.pathname === "/2/oauth2/token") {
      const form = new URLSearchParams(String(init.body || ""));
      if (!clientOk(init, form)) return jsonResponse({ error: "invalid_client" }, 401);
      if (form.get("grant_type") === "authorization_code") {
        const pending = codes.get(form.get("code"));
        codes.delete(form.get("code"));
        const digest = createHash("sha256").update(form.get("code_verifier") || "").digest("base64url");
        if (!pending || pending.redirectUri !== form.get("redirect_uri") || pending.challenge !== digest) {
          return jsonResponse({ error: "invalid_grant" }, 400);
        }
        return jsonResponse(issue());
      }
      if (form.get("grant_type") === "refresh_token") {
        if (!refresh.delete(form.get("refresh_token"))) return jsonResponse({ error: "invalid_grant" }, 400);
        return jsonResponse(issue());
      }
      return jsonResponse({ error: "unsupported_grant_type" }, 400);
    }

    if (url.pathname === "/2/oauth2/revoke") {
      const form = new URLSearchParams(String(init.body || ""));
      access.delete(form.get("token"));
      refresh.delete(form.get("token"));
      return jsonResponse({ revoked: true });
    }

    if (url.pathname === "/2/users/me") {
      if (!bearer(init)) return jsonResponse({ title: "Unauthorized", status: 401 }, 401);
      return jsonResponse({ data: MOCK_USER });
    }

    const match = url.pathname.match(/^\/2\/users\/(\d+)\/timelines\/reverse_chronological$/);
    if (match) {
      if (!bearer(init)) return jsonResponse({ title: "Unauthorized", status: 401 }, 401);
      if (match[1] !== MOCK_USER.id) return jsonResponse({ title: "Forbidden", detail: "Not your timeline." }, 403);
      if (flags.rateLimited) {
        return jsonResponse({ title: "Too Many Requests" }, 429, { "x-rate-limit-reset": String(Math.floor(Date.now() / 1000) + 900) });
      }
      if (flags.failTimeline) return jsonResponse({ title: "Forbidden", detail: "This app cannot read the home timeline." }, flags.failTimeline);
      const q = url.searchParams;
      if (flags.rejectRichFields && (q.get("tweet.fields") || "").includes("note_tweet")) {
        return jsonResponse({ errors: [{ message: "The `tweet.fields` query parameter value [note_tweet] is not one of the allowed values" }] }, 400);
      }
      let list = timeline.tweets;
      const since = q.get("since_id");
      const until = q.get("until_id");
      if (since) list = list.filter((t) => BigInt(t.id) > BigInt(since));
      if (until) list = list.filter((t) => BigInt(t.id) < BigInt(until));
      const from = Number((q.get("pagination_token") || "p0").slice(1)) || 0;
      const size = Math.min(pageSize, Number(q.get("max_results")) || pageSize);
      const page = list.slice(from, from + size);
      const meta = { result_count: page.length };
      if (page.length) {
        meta.newest_id = page[0].id;
        meta.oldest_id = page[page.length - 1].id;
      }
      if (from + size < list.length) meta.next_token = "p" + (from + size);
      if (!page.length) return jsonResponse({ meta });
      return jsonResponse({ data: page, includes: timeline.includes, meta });
    }

    return jsonResponse({ title: "Not Found" }, 404);
  }

  return {
    fetch: mockFetch,
    authorize,
    calls,
    flags,
    timeline,
    clientId,
    /** Make every access token handed out so far stop working, as if two hours had passed. */
    expireAccessTokens() {
      for (const key of access.keys()) access.set(key, 0);
    },
    /** Forget every refresh token, as if the user removed the app in their X settings. */
    revokeAll() {
      access.clear();
      refresh.clear();
    },
    liveTokens: () => ({ access: access.size, refresh: refresh.size }),
  };
}
