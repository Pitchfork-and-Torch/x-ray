/**
 * Sign in with X: OAuth 2.0 authorization code flow with PKCE.
 *
 * Everything that needs a credential happens here, on the server. The browser
 * only ever sees a redirect to x.com and, afterwards, a cookie it cannot read.
 */
import { b64url } from "./session.js";

export const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
export const TOKEN_URL = "https://api.x.com/2/oauth2/token";
export const REVOKE_URL = "https://api.x.com/2/oauth2/revoke";
export const API_BASE = "https://api.x.com/2";
export const CALLBACK_PATH = "/api/x/callback";

/** Read the home timeline and the profile. offline.access lets the session renew itself. */
export const SCOPES = ["tweet.read", "users.read", "offline.access"];

const MIN_SECRET_LENGTH = 32;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * What the site owner has set up. Sign-in is on only when a client id and a
 * long enough session secret are both present.
 */
export function readConfig(env, request) {
  const clientId = text(env && env.X_CLIENT_ID);
  const clientSecret = text(env && env.X_CLIENT_SECRET);
  const sessionSecret = text(env && env.X_SESSION_SECRET);
  const missing = [];
  if (!clientId) missing.push("X_CLIENT_ID");
  if (sessionSecret.length < MIN_SECRET_LENGTH) missing.push("X_SESSION_SECRET");
  const origin = new URL(request.url).origin;
  return {
    configured: missing.length === 0,
    missing,
    clientId,
    clientSecret,
    sessionSecret,
    origin,
    redirectUri: text(env && env.X_REDIRECT_URI) || origin + CALLBACK_PATH,
  };
}

/** The S256 challenge for a PKCE verifier. */
export async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(digest);
}

export function authorizeUrl(config, state, challenge) {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

/**
 * Headers and body for the token endpoint. An app registered with a secret
 * proves itself with HTTP Basic; one without sends its client id in the body.
 */
export function tokenRequest(config, fields) {
  const headers = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  const body = new URLSearchParams(fields);
  if (config.clientSecret) {
    headers.Authorization = "Basic " + btoa(`${config.clientId}:${config.clientSecret}`);
  } else {
    body.set("client_id", config.clientId);
  }
  return { method: "POST", headers, body: body.toString() };
}

async function readJson(res) {
  try {
    return await res.json();
  } catch (_) {
    return null;
  }
}

/** Turn a token response into the fields the session keeps. */
export function tokensFrom(data, now = Date.now(), previousRefresh = "") {
  if (!data || typeof data.access_token !== "string" || !data.access_token) return null;
  const life = Number(data.expires_in);
  return {
    at: data.access_token,
    rt: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : previousRefresh,
    exp: Math.floor(now / 1000) + (Number.isFinite(life) && life > 0 ? life : 7200),
  };
}

async function tokenCall(config, fields, fetcher, previousRefresh) {
  let res;
  try {
    res = await fetcher(TOKEN_URL, tokenRequest(config, fields));
  } catch (_) {
    return { ok: false, status: 0, reason: "network" };
  }
  const data = await readJson(res);
  if (!res.ok) {
    return { ok: false, status: res.status, reason: text(data && (data.error || data.title)) || "rejected" };
  }
  const tokens = tokensFrom(data, Date.now(), previousRefresh);
  if (!tokens) return { ok: false, status: res.status, reason: "no-token" };
  return { ok: true, tokens };
}

export function exchangeCode(config, code, verifier, fetcher = fetch) {
  return tokenCall(
    config,
    { grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier },
    fetcher,
    "",
  );
}

export function refreshTokens(config, refreshToken, fetcher = fetch) {
  return tokenCall(config, { grant_type: "refresh_token", refresh_token: refreshToken }, fetcher, refreshToken);
}

/** Ask X to end a token. Failure is fine: the cookie is cleared either way. */
export async function revokeToken(config, token, hint, fetcher = fetch) {
  if (!token) return false;
  try {
    const res = await fetcher(REVOKE_URL, tokenRequest(config, { token, token_type_hint: hint }));
    return res.ok;
  } catch (_) {
    return false;
  }
}

/** The signed-in account: id, name, handle, picture. */
export async function fetchProfile(accessToken, fetcher = fetch) {
  let res;
  try {
    res = await fetcher(`${API_BASE}/users/me?user.fields=name,username,profile_image_url,verified`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
  } catch (_) {
    return null;
  }
  if (!res.ok) return null;
  const data = await readJson(res);
  const user = data && data.data;
  if (!user || !/^\d{1,24}$/.test(String(user.id || "")) || !/^\w{1,20}$/.test(String(user.username || ""))) return null;
  return {
    id: String(user.id),
    name: String(user.name || user.username).slice(0, 80),
    username: String(user.username),
    avatar: typeof user.profile_image_url === "string" ? user.profile_image_url.slice(0, 300) : "",
    verified: user.verified === true,
  };
}
