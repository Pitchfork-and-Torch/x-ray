/**
 * Sealed cookies for Sign in with X.
 *
 * The server keeps no sign-ins. The sign-in state and the session both live
 * in the visitor's own browser, inside cookies that page scripts cannot read
 * (HttpOnly) and that only this site's server can open: each value is
 * encrypted and authenticated with AES-256-GCM under a key derived from
 * X_SESSION_SECRET. A cookie sealed for one purpose cannot be used for another.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const SESSION_COOKIE = "__Host-xray_session";
export const OAUTH_COOKIE = "__Host-xray_oauth";

/** How long a signed-in browser stays signed in without visiting, in seconds. */
export const SESSION_TTL = 60 * 24 * 60 * 60;
/** How long a sign-in may take from the first tap to the return from X. */
export const OAUTH_TTL = 10 * 60;

export function b64url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < view.length; i++) bin += String.fromCharCode(view[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(text) {
  const clean = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(clean + "=".repeat((4 - (clean.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A URL-safe random string. 32 bytes gives 43 characters. */
export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Compare two strings without stopping at the first difference. */
export function sameText(a, b) {
  const x = enc.encode(String(a ?? ""));
  const y = enc.encode(String(b ?? ""));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function keyFor(secret, purpose) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(secret)), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("xray-cookie-v1"), info: enc.encode(purpose) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypt `value` (anything JSON can hold) so it expires after `ttl` seconds. */
export async function seal(secret, purpose, value, ttl, now = Date.now()) {
  const key = await keyFor(secret, purpose);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = enc.encode(JSON.stringify({ d: value, e: Math.floor(now / 1000) + ttl }));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(purpose) }, key, body);
  return `v1.${b64url(iv)}.${b64url(sealed)}`;
}

/** The value inside a sealed token, or null if it is missing, altered, expired, or sealed for something else. */
export async function unseal(secret, purpose, token, now = Date.now()) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  try {
    const key = await keyFor(secret, purpose);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(parts[1]), additionalData: enc.encode(purpose) },
      key,
      fromB64url(parts[2]),
    );
    const box = JSON.parse(dec.decode(plain));
    if (!box || typeof box.e !== "number" || box.e * 1000 <= now) return null;
    return box.d ?? null;
  } catch (_) {
    return null;
  }
}

export function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return "";
}

/** A Set-Cookie line. Always HttpOnly, Secure, and SameSite=Lax, for this host only. */
export function cookieLine(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}`;
}

export function clearCookieLine(name) {
  return cookieLine(name, "", 0);
}
