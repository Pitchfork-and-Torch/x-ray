/**
 * The five Sign in with X endpoints, written as plain functions of
 * (request, env) so the same code runs on Cloudflare Pages, in the local
 * preview server, and in tests.
 *
 *   GET  /api/x/login     start sign-in, redirect to X
 *   GET  /api/x/callback  finish sign-in, set the session cookie
 *   GET  /api/x/me        is sign-in set up, and who is signed in
 *   GET  /api/x/feed      the signed-in user's home timeline as cards
 *   POST /api/x/logout    sign out
 *
 * Tokens live only in an encrypted cookie in the visitor's browser, and
 * timeline posts pass through without being kept. The one thing the server
 * may keep is a count of the day's reads (see budget.js).
 */
import {
  OAUTH_COOKIE,
  OAUTH_TTL,
  SESSION_COOKIE,
  SESSION_TTL,
  clearCookieLine,
  cookieLine,
  randomToken,
  readCookie,
  sameText,
  seal,
  unseal,
} from "./session.js";
import {
  authorizeUrl,
  exchangeCode,
  fetchProfile,
  pkceChallenge,
  readConfig,
  refreshTokens,
  revokeToken,
} from "./xauth.js";
import { PAGE_SIZE, normalizeTimeline, pagingFrom, timelineUrl } from "./timeline.js";
import { reserveReads, storeFor } from "./budget.js";

const SESSION_PURPOSE = "session";
const OAUTH_PURPOSE = "oauth";
/** Renew the access token this many seconds before X would refuse it. */
const REFRESH_MARGIN = 90;

const defaultFetch = (input, init) => fetch(input, init);

const PRIVATE = {
  "Cache-Control": "private, no-store",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function json(body, status = 200, cookies = [], extra = {}) {
  const headers = new Headers({ ...PRIVATE, ...extra, "Content-Type": "application/json; charset=utf-8" });
  for (const line of cookies) headers.append("Set-Cookie", line);
  return new Response(JSON.stringify(body), { status, headers });
}

function redirect(location, cookies = []) {
  const headers = new Headers({ ...PRIVATE, Location: location });
  for (const line of cookies) headers.append("Set-Cookie", line);
  return new Response(null, { status: 302, headers });
}

/** Back to the app with a short, fixed note about how sign-in went. */
function home(config, outcome, reason = "", cookies = []) {
  const url = new URL("/", config.origin);
  url.searchParams.set("x", outcome);
  if (reason) url.searchParams.set("reason", reason);
  return redirect(url.toString(), cookies);
}

function publicUser(user) {
  return user
    ? { id: user.id, name: user.name, username: user.username, avatar: user.avatar, verified: !!user.verified }
    : null;
}

async function readSession(request, config) {
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) return { session: null, stale: false };
  const session = await unseal(config.sessionSecret, SESSION_PURPOSE, raw);
  const valid = !!(session && typeof session.at === "string" && session.u && session.u.id);
  return { session: valid ? session : null, stale: !valid };
}

async function sessionCookie(config, session) {
  const value = await seal(config.sessionSecret, SESSION_PURPOSE, session, SESSION_TTL);
  return cookieLine(SESSION_COOKIE, value, SESSION_TTL);
}

export async function handleLogin(request, env) {
  const config = readConfig(env, request);
  if (!config.configured) return home(config, "setup");
  const state = randomToken(24);
  const verifier = randomToken(48);
  const sealed = await seal(config.sessionSecret, OAUTH_PURPOSE, { s: state, v: verifier }, OAUTH_TTL);
  const challenge = await pkceChallenge(verifier);
  return redirect(authorizeUrl(config, state, challenge), [cookieLine(OAUTH_COOKIE, sealed, OAUTH_TTL)]);
}

export async function handleCallback(request, env, deps = {}) {
  const fetcher = deps.fetch || defaultFetch;
  const config = readConfig(env, request);
  if (!config.configured) return home(config, "setup");

  const params = new URL(request.url).searchParams;
  const done = [clearCookieLine(OAUTH_COOKIE)];
  const pending = await unseal(config.sessionSecret, OAUTH_PURPOSE, readCookie(request, OAUTH_COOKIE));
  if (!pending || !pending.s || !pending.v) return home(config, "error", "expired", done);
  if (!sameText(pending.s, params.get("state") || "")) return home(config, "error", "state", done);
  if (params.get("error")) {
    return params.get("error") === "access_denied" ? home(config, "denied", "", done) : home(config, "error", "x", done);
  }
  const code = params.get("code") || "";
  if (!code || code.length > 2000) return home(config, "error", "code", done);

  const granted = await exchangeCode(config, code, pending.v, fetcher);
  if (!granted.ok) return home(config, "error", granted.status === 0 ? "network" : "token", done);
  const user = await fetchProfile(granted.tokens.at, fetcher);
  if (!user) return home(config, "error", "profile", done);

  done.push(await sessionCookie(config, { ...granted.tokens, u: user }));
  return home(config, "connected", "", done);
}

export async function handleMe(request, env) {
  const config = readConfig(env, request);
  if (!config.configured) {
    return json({ configured: false, signedIn: false, user: null, missing: config.missing, callbackUrl: config.redirectUri });
  }
  const { session, stale } = await readSession(request, config);
  return json(
    { configured: true, signedIn: !!session, user: publicUser(session && session.u) },
    200,
    stale ? [clearCookieLine(SESSION_COOKIE)] : [],
  );
}

function timelineCall(session, paging, fields, fetcher, limit) {
  return fetcher(timelineUrl(session.u.id, paging, fields, limit), {
    headers: { Authorization: `Bearer ${session.at}`, Accept: "application/json" },
  });
}

async function problemText(res) {
  try {
    const data = await res.json();
    const text = (data && (data.detail || data.title || (data.errors && data.errors[0] && data.errors[0].message))) || "";
    return String(text).slice(0, 240);
  } catch (_) {
    return "";
  }
}

/**
 * `deps` is for the preview server and tests: `fetch`, `now` (a clock for the
 * budgets), and `budgetStore` (counts to use when no storage is bound).
 */
export async function handleFeed(request, env, deps = {}) {
  const fetcher = deps.fetch || defaultFetch;
  const config = readConfig(env, request);
  if (!config.configured) return json({ error: "not_configured", configured: false }, 503);

  const { session } = await readSession(request, config);
  if (!session) return signedOut();

  // Spend from today's budgets before anything is asked of X.
  const now = deps.now ? deps.now() : Date.now();
  const budget = await reserveReads(env, {
    secret: config.sessionSecret,
    userId: session.u.id,
    want: PAGE_SIZE,
    now,
    store: storeFor(env, deps.budgetStore || undefined),
  });
  if (!budget.ok) {
    if (budget.over === "unavailable") return json({ error: "unavailable" }, 503, [], { "Retry-After": "60" });
    // The same shape as a pause asked for by X, so pages from earlier releases wait too.
    const wait = Math.max(1, Math.ceil((budget.resetAt - now) / 1000));
    return json({ error: "rate_limited", budget: budget.over, retryAt: budget.resetAt }, 429, [], { "Retry-After": String(wait) });
  }

  // Until X has answered, assume the whole page was read.
  const spend = { reads: 0 };
  try {
    return await readFeed(request, config, session, fetcher, budget.granted, spend);
  } finally {
    await budget.settle(spend.reads);
  }
}

function signedOut() {
  return json({ error: "signed_out", configured: true }, 401, [clearCookieLine(SESSION_COOKIE)]);
}

async function readFeed(request, config, session, fetcher, limit, spend) {
  const cookies = [];
  const renew = async () => {
    if (!session.rt) return false;
    const renewed = await refreshTokens(config, session.rt, fetcher);
    if (!renewed.ok) return renewed.status === 0 || renewed.status >= 500 ? "later" : false;
    session = { ...session, ...renewed.tokens };
    cookies.length = 0;
    cookies.push(await sessionCookie(config, session));
    return true;
  };
  const unavailable = () => json({ error: "unavailable" }, 502, cookies);
  const ask = (paging, fields) => {
    // If the answer is lost on the way, X may still have served the page.
    spend.reads = limit;
    return timelineCall(session, paging, fields, fetcher, limit).then((res) => {
      // Every request that reaches X costs at least one read, so empty and refused ones are bounded too.
      if (!res.ok) spend.reads = 1;
      return res;
    });
  };

  let renewedOnce = false;
  if (session.exp - REFRESH_MARGIN <= Date.now() / 1000) {
    const result = await renew();
    if (result === "later") return unavailable();
    if (!result) return signedOut();
    renewedOnce = true;
  }

  const paging = pagingFrom(new URL(request.url).searchParams);
  let fields = "rich";
  let res;
  try {
    res = await ask(paging, fields);
    if (res.status === 401 && !renewedOnce) {
      const result = await renew();
      if (result === "later") return unavailable();
      if (!result) return signedOut();
      res = await ask(paging, fields);
    }
    if (res.status === 400) {
      fields = "basic";
      res = await ask(paging, fields);
    }
  } catch (_) {
    return unavailable();
  }

  if (res.status === 401) return signedOut();
  if (res.status === 429) {
    const reset = Number(res.headers.get("x-rate-limit-reset"));
    const wait = Number(res.headers.get("retry-after"));
    const retryAt = Number.isFinite(reset) && reset > 0 ? reset * 1000 : Date.now() + (wait > 0 ? wait : 60) * 1000;
    return json({ error: "rate_limited", retryAt }, 429, cookies);
  }
  if (res.status === 403) return json({ error: "forbidden", detail: await problemText(res) }, 403, cookies);
  if (!res.ok) return json({ error: "unavailable", status: res.status }, 502, cookies);

  let payload;
  try {
    payload = await res.json();
  } catch (_) {
    return unavailable();
  }
  spend.reads = Math.max(1, payload && Array.isArray(payload.data) ? payload.data.length : 0);
  const page = normalizeTimeline(payload);
  return json({ ...page, user: publicUser(session.u), fetchedAt: Date.now() }, 200, cookies);
}

export async function handleLogout(request, env, deps = {}) {
  const fetcher = deps.fetch || defaultFetch;
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "method" }), {
      status: 405,
      headers: { ...PRIVATE, Allow: "POST", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const config = readConfig(env, request);
  // Only this site's own pages may sign the visitor out.
  if (request.headers.get("Origin") !== config.origin) return json({ error: "origin" }, 403);
  const cleared = [clearCookieLine(SESSION_COOKIE), clearCookieLine(OAUTH_COOKIE)];
  if (config.configured) {
    const { session } = await readSession(request, config);
    if (session) {
      await Promise.all([
        revokeToken(config, session.rt, "refresh_token", fetcher),
        revokeToken(config, session.at, "access_token", fetcher),
      ]);
    }
  }
  return json({ ok: true, configured: config.configured, signedIn: false, user: null }, 200, cleared);
}

/** Path to handler, for the local preview server. Pages itself routes by file name. */
export const ROUTES = {
  "/api/x/login": handleLogin,
  "/api/x/auth": handleLogin,
  "/api/x/callback": handleCallback,
  "/api/x/me": handleMe,
  "/api/x/status": handleMe,
  "/api/x/feed": handleFeed,
  "/api/x/logout": handleLogout,
};
