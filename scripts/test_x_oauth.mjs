#!/usr/bin/env node
/**
 * Sign in with X, end to end against a stand-in for X: PKCE, the sealed
 * cookies, the code exchange, token renewal, sign-out, and what happens when
 * the site owner has not set sign-in up.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMockX, MOCK_USER } from "./mock_x.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const session = await load("functions/_lib/session.js");
const xauth = await load("functions/_lib/xauth.js");
const handlers = await load("functions/_lib/handlers.js");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const ORIGIN = "https://x-ray.example";
const SECRET = "unit-test-session-secret-0123456789abcdef";
const ENV = { X_CLIENT_ID: "mock-client-id", X_SESSION_SECRET: SECRET };

function cookiesOf(res) {
  const jar = {};
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    jar[pair.slice(0, at)] = { value: pair.slice(at + 1), line };
  }
  return jar;
}

function req(pathname, { cookies = {}, method = "GET", headers = {} } = {}) {
  const cookie = Object.entries(cookies)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new Request(ORIGIN + pathname, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } });
}

// --- sealed cookies -----------------------------------------------------------
{
  const token = await session.seal(SECRET, "session", { hello: "room" }, 60);
  ok(/^v1\.[\w-]+\.[\w-]+$/.test(token), "sealed token shape");
  ok(!token.includes("hello") && !Buffer.from(token.split(".")[2], "base64url").toString("latin1").includes("room"), "sealed token hides its content");
  ok((await session.unseal(SECRET, "session", token)).hello === "room", "unseal round trip");
  ok((await session.unseal(SECRET, "oauth", token)) === null, "a cookie sealed for one purpose fails for another");
  ok((await session.unseal(SECRET + "x", "session", token)) === null, "wrong secret fails");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const at = token.length - 2;
  const next = alphabet[(alphabet.indexOf(token[at]) + 1) % alphabet.length];
  const flipped = token.slice(0, at) + next + token.slice(at + 1);
  ok(flipped !== token && (await session.unseal(SECRET, "session", flipped)) === null, "altered token fails");
  ok((await session.unseal(SECRET, "session", token, Date.now() + 61000)) === null, "expired token fails");
  ok((await session.unseal(SECRET, "session", "")) === null && (await session.unseal(SECRET, "session", "v1.a.b")) === null, "garbage fails");
  const again = await session.seal(SECRET, "session", { hello: "room" }, 60);
  ok(again !== token, "each seal uses a fresh nonce");
  ok(session.sameText("abc", "abc") && !session.sameText("abc", "abd") && !session.sameText("abc", "abcd"), "sameText");
  const line = session.cookieLine(session.SESSION_COOKIE, "v", 10);
  ok(/^__Host-xray_session=v; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=10$/.test(line), "cookie flags");
  ok(session.readCookie(req("/", { cookies: { a: "1", [session.SESSION_COOKIE]: "v1.x.y" } }), session.SESSION_COOKIE) === "v1.x.y", "readCookie");
}

// --- PKCE ---------------------------------------------------------------------
{
  // RFC 7636 appendix B.
  const challenge = await xauth.pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
  ok(challenge === "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "PKCE S256 matches the RFC example");
  ok(session.randomToken(48).length === 64 && session.randomToken(48) !== session.randomToken(48), "verifier is long and random");
}

// --- not set up ---------------------------------------------------------------
{
  const me = await handlers.handleMe(req("/api/x/me"), {});
  const body = await me.json();
  ok(me.status === 200 && body.configured === false && body.signedIn === false, "me: not configured is a clean 200");
  ok(body.missing.join() === "X_CLIENT_ID,X_SESSION_SECRET", "me: names what is missing");
  ok(body.callbackUrl === ORIGIN + "/api/x/callback", "me: shows the callback URL to register");
  ok(me.headers.get("Cache-Control") === "private, no-store" && me.headers.get("CDN-Cache-Control") === "no-store", "me: never cached");

  const weak = await (await handlers.handleMe(req("/api/x/me"), { X_CLIENT_ID: "abc", X_SESSION_SECRET: "short" })).json();
  ok(weak.configured === false && weak.missing.join() === "X_SESSION_SECRET", "a short session secret does not count");

  const login = await handlers.handleLogin(req("/api/x/login"), {});
  ok(login.status === 302 && login.headers.get("Location") === ORIGIN + "/?x=setup", "login: not configured goes home with a note");
  ok(login.headers.getSetCookie().length === 0, "login: not configured sets no cookie");
  const feed = await handlers.handleFeed(req("/api/x/feed"), {});
  ok(feed.status === 503 && (await feed.json()).configured === false, "feed: not configured");
  const out = await handlers.handleLogout(req("/api/x/logout", { method: "POST", headers: { Origin: ORIGIN } }), {});
  ok(out.status === 200 && (await out.json()).signedIn === false, "logout: fine when not configured");
}

// --- the whole sign-in --------------------------------------------------------
async function signIn(mock, env = ENV) {
  const login = await handlers.handleLogin(req("/api/x/login"), env);
  const jar = cookiesOf(login);
  const back = new URL(mock.authorize(login.headers.get("Location")));
  const callback = await handlers.handleCallback(
    req(back.pathname + back.search, { cookies: { [session.OAUTH_COOKIE]: jar[session.OAUTH_COOKIE].value } }),
    env,
    { fetch: mock.fetch },
  );
  return { login, callback, jar: cookiesOf(callback) };
}

{
  const mock = createMockX();
  const login = await handlers.handleLogin(req("/api/x/login"), ENV);
  const to = new URL(login.headers.get("Location"));
  ok(login.status === 302 && to.origin + to.pathname === "https://x.com/i/oauth2/authorize", "login redirects to X");
  ok(to.searchParams.get("response_type") === "code" && to.searchParams.get("client_id") === "mock-client-id", "authorize: code flow for this client");
  ok(to.searchParams.get("scope") === "tweet.read users.read offline.access", "authorize: the three scopes");
  ok(to.searchParams.get("redirect_uri") === ORIGIN + "/api/x/callback", "authorize: callback on this origin");
  ok(to.searchParams.get("code_challenge_method") === "S256" && to.searchParams.get("code_challenge").length === 43, "authorize: S256 challenge");
  const oauthCookie = cookiesOf(login)[session.OAUTH_COOKIE];
  ok(oauthCookie && /HttpOnly; Secure; SameSite=Lax; Max-Age=600$/.test(oauthCookie.line), "login: short-lived HttpOnly state cookie");
  const pending = await session.unseal(SECRET, "oauth", oauthCookie.value);
  ok(pending.s === to.searchParams.get("state"), "state in the cookie matches the redirect");
  ok(createHash("sha256").update(pending.v).digest("base64url") === to.searchParams.get("code_challenge"), "challenge is the hash of the sealed verifier");
  ok(!login.headers.get("Location").includes(pending.v), "verifier never leaves in the redirect");

  const alias = await handlers.ROUTES["/api/x/auth"](req("/api/x/auth"), ENV);
  ok(alias.status === 302 && alias.headers.get("Location").startsWith("https://x.com/i/oauth2/authorize?"), "/api/x/auth works the same");

  const override = await handlers.handleLogin(req("/api/x/login"), { ...ENV, X_REDIRECT_URI: "https://other.example/api/x/callback" });
  ok(new URL(override.headers.get("Location")).searchParams.get("redirect_uri") === "https://other.example/api/x/callback", "X_REDIRECT_URI overrides the callback");

  // Finish it.
  const { callback, jar } = await signIn(mock);
  ok(callback.status === 302 && callback.headers.get("Location") === ORIGIN + "/?x=connected", "callback lands home, signed in");
  ok(jar[session.OAUTH_COOKIE].value === "" && /Max-Age=0$/.test(jar[session.OAUTH_COOKIE].line), "callback clears the state cookie");
  const sess = jar[session.SESSION_COOKIE];
  ok(sess && /^__Host-xray_session=v1\./.test(sess.line) && /HttpOnly; Secure; SameSite=Lax; Max-Age=5184000$/.test(sess.line), "callback sets the HttpOnly session cookie");
  const inside = await session.unseal(SECRET, "session", sess.value);
  ok(inside.at.startsWith("at_") && inside.rt.startsWith("rt_") && inside.u.username === MOCK_USER.username, "session holds tokens and the profile");
  ok(!sess.value.includes(inside.at) && !callback.headers.get("Location").includes(inside.at), "tokens are not readable from outside");
  const tokenCall = mock.calls.find((c) => c.url.endsWith("/2/oauth2/token"));
  ok(tokenCall && tokenCall.method === "POST", "code exchanged at the token endpoint");

  const me = await (await handlers.handleMe(req("/api/x/me", { cookies: { [session.SESSION_COOKIE]: sess.value } }), ENV)).json();
  ok(me.configured && me.signedIn && me.user.username === "samrivera" && me.user.verified === true, "me: signed in");
  ok(!JSON.stringify(me).includes(inside.at) && !JSON.stringify(me).includes(inside.rt), "me never returns tokens");

  const stale = await handlers.handleMe(req("/api/x/me", { cookies: { [session.SESSION_COOKIE]: "v1.bad.cookie" } }), ENV);
  ok((await stale.json()).signedIn === false && /Max-Age=0/.test(stale.headers.getSetCookie()[0] || ""), "me: a bad cookie is cleared");

  // Sign out.
  const crossSite = await handlers.handleLogout(
    req("/api/x/logout", { method: "POST", cookies: { [session.SESSION_COOKIE]: sess.value }, headers: { Origin: "https://evil.example" } }),
    ENV,
    { fetch: mock.fetch },
  );
  ok(crossSite.status === 403 && crossSite.headers.getSetCookie().length === 0, "logout: other sites cannot sign the visitor out");
  const viaGet = await handlers.handleLogout(req("/api/x/logout", { headers: { Origin: ORIGIN } }), ENV, { fetch: mock.fetch });
  ok(viaGet.status === 405, "logout: POST only");
  ok(mock.liveTokens().refresh === 1, "tokens still live before sign-out");
  const out = await handlers.handleLogout(
    req("/api/x/logout", { method: "POST", cookies: { [session.SESSION_COOKIE]: sess.value }, headers: { Origin: ORIGIN } }),
    ENV,
    { fetch: mock.fetch },
  );
  const cleared = cookiesOf(out);
  ok(out.status === 200 && cleared[session.SESSION_COOKIE].value === "" && /Max-Age=0$/.test(cleared[session.SESSION_COOKIE].line), "logout clears the session cookie");
  ok(mock.liveTokens().refresh === 0 && mock.liveTokens().access === 0, "logout revokes the tokens at X");
}

// --- sign-ins that must not succeed ------------------------------------------
{
  const mock = createMockX();
  const start = async () => {
    const login = await handlers.handleLogin(req("/api/x/login"), ENV);
    return { cookie: cookiesOf(login)[session.OAUTH_COOKIE].value, back: new URL(mock.authorize(login.headers.get("Location"))) };
  };
  const finish = (back, cookie) =>
    handlers.handleCallback(req(back.pathname + back.search, { cookies: { [session.OAUTH_COOKIE]: cookie } }), ENV, { fetch: mock.fetch });

  const a = await start();
  const noCookie = await finish(a.back, "");
  ok(noCookie.headers.get("Location") === ORIGIN + "/?x=error&reason=expired" && !cookiesOf(noCookie)[session.SESSION_COOKIE], "callback without the state cookie is refused");

  const b = await start();
  b.back.searchParams.set("state", "forged");
  const forged = await finish(b.back, b.cookie);
  ok(forged.headers.get("Location") === ORIGIN + "/?x=error&reason=state" && !cookiesOf(forged)[session.SESSION_COOKIE], "a forged state is refused");

  const c = await start();
  const other = await start();
  const swapped = await finish(c.back, other.cookie);
  ok(swapped.headers.get("Location") === ORIGIN + "/?x=error&reason=state", "a code cannot be finished with another sign-in's cookie");

  const login = await handlers.handleLogin(req("/api/x/login"), ENV);
  const denied = new URL(mock.authorize(login.headers.get("Location"), { deny: true }));
  const deniedRes = await finish(denied, cookiesOf(login)[session.OAUTH_COOKIE].value);
  ok(deniedRes.headers.get("Location") === ORIGIN + "/?x=denied" && !cookiesOf(deniedRes)[session.SESSION_COOKIE], "declining on X comes back cleanly");

  const d = await start();
  const first = await finish(d.back, d.cookie);
  const replay = await finish(d.back, d.cookie);
  ok(first.headers.get("Location").endsWith("x=connected") && replay.headers.get("Location") === ORIGIN + "/?x=error&reason=token", "a code works once");

  const e = await start();
  const down = await handlers.handleCallback(
    req(e.back.pathname + e.back.search, { cookies: { [session.OAUTH_COOKIE]: e.cookie } }),
    ENV,
    {
      fetch: async () => {
        throw new Error("offline");
      },
    },
  );
  ok(down.headers.get("Location") === ORIGIN + "/?x=error&reason=network", "X being unreachable is reported, not thrown");
}

// --- confidential client ------------------------------------------------------
{
  const mock = createMockX({ clientSecret: "s3cret-value" });
  const env = { ...ENV, X_CLIENT_SECRET: "s3cret-value" };
  const { callback } = await signIn(mock, env);
  ok(callback.headers.get("Location").endsWith("x=connected"), "a client secret signs in with HTTP Basic");
  const shape = xauth.tokenRequest(xauth.readConfig(env, req("/")), { grant_type: "refresh_token", refresh_token: "r" });
  ok(shape.headers.Authorization === "Basic " + Buffer.from("mock-client-id:s3cret-value").toString("base64") && !shape.body.includes("client_id"), "Basic auth, no client_id in the body");
  const open = xauth.tokenRequest(xauth.readConfig(ENV, req("/")), { grant_type: "refresh_token", refresh_token: "r" });
  ok(!open.headers.Authorization && open.body.includes("client_id=mock-client-id"), "public client sends client_id in the body");
  const wrong = await signIn(createMockX({ clientSecret: "s3cret-value" }), ENV);
  ok(wrong.callback.headers.get("Location").endsWith("reason=token"), "a missing client secret fails cleanly");
}

if (fails.length) {
  console.error("X SIGN-IN FAIL\n" + fails.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log("X SIGN-IN OK");
