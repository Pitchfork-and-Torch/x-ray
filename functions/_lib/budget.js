/**
 * Daily read budgets for the live X timeline.
 *
 * X bills for every post its API returns, so /api/x/feed spends from two
 * budgets before it asks: one for the signed-in person and one for the whole
 * site. One read is one post. Both budgets start again at midnight UTC, the
 * same moment X starts a new billing day.
 *
 * A request sets aside a full page (or whatever is left) before calling X and
 * hands back what X did not return. Requests made at the same moment therefore
 * cannot spend the same reads twice.
 *
 * Where the counts live, best first:
 *   X_BUDGET_DB   a D1 database. Exact, however many requests arrive at once.
 *   X_BUDGET_KV   a Workers KV namespace. Close, but KV can lag between places.
 *   neither       this isolate's memory. Best effort: each isolate counts alone.
 *
 * Only counts are kept. A person is named by a keyed hash of their X id and
 * the day, so the counts hold no X id and cannot be followed from day to day.
 */
import { b64url } from "./session.js";

/** Reads per UTC day when the site owner has not chosen. */
export const DEFAULT_USER_READS = 150;
export const DEFAULT_GLOBAL_READS = 600;

const DAY_MS = 24 * 60 * 60 * 1000;
/** KV refuses a second write to one key within a second. */
const KV_RETRY_MS = 1100;
const KV_TRIES = 3;

function limitFrom(value, fallback) {
  const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^\d{1,9}$/.test(raw) ? Number(raw) : fallback;
}

/** The two budgets. Anything that is not a whole number falls back to the default. 0 allows nothing. */
export function readBudgets(env) {
  return {
    user: limitFrom(env && env.X_USER_DAILY_READS, DEFAULT_USER_READS),
    global: limitFrom(env && env.X_GLOBAL_DAILY_READS, DEFAULT_GLOBAL_READS),
  };
}

/** The UTC day `now` falls in, and when it ends. */
export function budgetDay(now = Date.now()) {
  const start = Math.floor(now / DAY_MS) * DAY_MS;
  return { day: new Date(start).toISOString().slice(0, 10), resetAt: start + DAY_MS };
}

/** How many reads may be set aside, or which budget has run out. */
function grant(want, used, limits) {
  const userLeft = limits.user - used.user;
  const globalLeft = limits.global - used.global;
  if (userLeft <= 0) return { granted: 0, over: "user" };
  if (globalLeft <= 0) return { granted: 0, over: "global" };
  return { granted: Math.min(want, userLeft, globalLeft), over: "" };
}

/* ---------- in memory ---------- */

/** Counts held in this isolate only. */
export function memoryStore() {
  let today = "";
  let total = 0;
  let users = new Map();
  return {
    kind: "memory",
    async take({ day, who, want, limits }) {
      if (day !== today) {
        today = day;
        total = 0;
        users = new Map();
      }
      const mine = users.get(who) || 0;
      const out = grant(want, { user: mine, global: total }, limits);
      if (out.granted) {
        users.set(who, mine + out.granted);
        total += out.granted;
      }
      return out;
    },
    async giveBack({ day, who, reads }) {
      if (day !== today) return;
      const back = Math.min(reads, users.get(who) || 0);
      users.set(who, (users.get(who) || 0) - back);
      total -= back;
    },
  };
}

const isolateStore = memoryStore();

/* ---------- D1 ---------- */

const D1_CREATE =
  "CREATE TABLE IF NOT EXISTS x_read_budget (day TEXT NOT NULL, who TEXT NOT NULL, used INTEGER NOT NULL, granted INTEGER NOT NULL, PRIMARY KEY (day, who)) WITHOUT ROWID";
const D1_FORGET = "DELETE FROM x_read_budget WHERE day < ?1";
// One statement checks both budgets and spends from them, so it cannot race.
const D1_TAKE = `INSERT INTO x_read_budget (day, who, used, granted)
SELECT ?1, ?2, n, n FROM (
  SELECT MIN(?3,
    ?4 - COALESCE((SELECT SUM(used) FROM x_read_budget WHERE day = ?1), 0),
    ?5 - COALESCE((SELECT used FROM x_read_budget WHERE day = ?1 AND who = ?2), 0)) AS n
) WHERE n > 0
ON CONFLICT (day, who) DO UPDATE SET used = used + excluded.granted, granted = excluded.granted
RETURNING granted`;
const D1_USED =
  "SELECT COALESCE(SUM(used), 0) AS total, COALESCE(SUM(CASE WHEN who = ?2 THEN used END), 0) AS mine FROM x_read_budget WHERE day = ?1";
const D1_BACK = "UPDATE x_read_budget SET used = MAX(0, used - ?3) WHERE day = ?1 AND who = ?2";

export function d1Store(db) {
  return {
    kind: "d1",
    async take({ day, who, want, limits }) {
      const [, , took, now] = await db.batch([
        db.prepare(D1_CREATE),
        db.prepare(D1_FORGET).bind(day),
        db.prepare(D1_TAKE).bind(day, who, want, limits.global, limits.user),
        db.prepare(D1_USED).bind(day, who),
      ]);
      const row = took.results && took.results[0];
      const granted = row ? Number(row.granted) : 0;
      if (granted > 0) return { granted, over: "" };
      const used = (now.results && now.results[0]) || {};
      const out = grant(want, { user: Number(used.mine) || 0, global: Number(used.total) || 0 }, limits);
      // Nothing was granted, so nothing may be spent, whatever the second look says.
      return { granted: 0, over: out.over || "global" };
    },
    async giveBack({ day, who, reads }) {
      await db.prepare(D1_BACK).bind(day, who, reads).run();
    },
  };
}

/* ---------- KV ---------- */

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const kvBusy = (err) => /\b429\b|too many requests/i.test(String((err && err.message) || err));

/**
 * One key per day holds every count, so each change is a single write.
 * KV has no atomic update. Two requests in different places at the same moment
 * can each miss the other's write.
 */
export function kvStore(kv, { wait = pause } = {}) {
  const keyOf = (day) => `x-read-budget:${day}`;

  async function load(day) {
    const raw = await kv.get(keyOf(day));
    const counts = new Map();
    if (raw == null || raw === "") return counts;
    const saved = JSON.parse(raw); // Unreadable counts throw, and the request is refused.
    for (const [who, n] of Object.entries((saved && saved.used) || {})) {
      if (Number.isFinite(n) && n > 0) counts.set(who, n);
    }
    return counts;
  }

  const sum = (counts) => {
    let total = 0;
    for (const n of counts.values()) total += n;
    return total;
  };

  /** Read, change, write. On a refused write, wait and start over from what is there now. */
  async function change(day, resetAt, edit) {
    for (let tries = 1; ; tries++) {
      const counts = await load(day);
      const out = edit(counts);
      if (!out.write) return out.value;
      const ttl = Math.max(120, Math.ceil((resetAt - Date.now()) / 1000) + 3600);
      try {
        await kv.put(keyOf(day), JSON.stringify({ used: Object.fromEntries(counts) }), { expirationTtl: ttl });
        return out.value;
      } catch (err) {
        if (!kvBusy(err) || tries >= KV_TRIES) throw err;
        await wait(KV_RETRY_MS);
      }
    }
  }

  return {
    kind: "kv",
    take({ day, resetAt, who, want, limits }) {
      return change(day, resetAt, (counts) => {
        const mine = counts.get(who) || 0;
        const out = grant(want, { user: mine, global: sum(counts) }, limits);
        if (out.granted) counts.set(who, mine + out.granted);
        return { write: out.granted > 0, value: out };
      });
    },
    giveBack({ day, resetAt, who, reads }) {
      return change(day, resetAt, (counts) => {
        const mine = counts.get(who) || 0;
        if (!mine) return { write: false };
        counts.set(who, Math.max(0, mine - reads));
        return { write: true };
      });
    },
  };
}

/* ---------- choosing and spending ---------- */

const isD1 = (b) => !!b && typeof b === "object" && typeof b.prepare === "function" && typeof b.batch === "function";
const isKv = (b) => !!b && typeof b === "object" && typeof b.get === "function" && typeof b.put === "function";

/** The store this deployment has: D1, then KV, then memory. */
export function storeFor(env, fallback = isolateStore) {
  if (env && isD1(env.X_BUDGET_DB)) return d1Store(env.X_BUDGET_DB);
  if (env && isKv(env.X_BUDGET_KV)) return kvStore(env.X_BUDGET_KV);
  return fallback;
}

/** A stand-in for one person's X id that holds for one day only. */
export async function budgetName(secret, day, userId) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`xray-read-budget:${day}:${userId}`));
  return b64url(new Uint8Array(mac).slice(0, 16));
}

/**
 * Set aside up to `want` reads for one request.
 *
 * Resolves to
 *   { ok: true, granted, settle(spent) }   go ahead and ask X for `granted` posts
 *   { ok: false, over, resetAt }           `over` is "user" or "global"
 *   { ok: false, over: "unavailable" }     bound storage failed; nothing is spent
 *
 * `settle(spent)` hands back the reads that were not used. If that fails the
 * reads stay counted, which errs on the side of spending less.
 */
export async function reserveReads(env, { secret, userId, want, now = Date.now(), store = null }) {
  const limits = readBudgets(env);
  const { day, resetAt } = budgetDay(now);
  const none = grant(want, { user: 0, global: 0 }, limits);
  if (!none.granted) return { ok: false, over: none.over, resetAt };

  const where = store || storeFor(env);
  let who;
  let out;
  try {
    who = await budgetName(secret, day, userId);
    out = await where.take({ day, resetAt, who, want, limits });
  } catch (err) {
    console.error(`x read budget: ${where.kind} storage failed: ${String((err && err.message) || err).slice(0, 200)}`);
    return { ok: false, over: "unavailable", resetAt };
  }
  if (!(out.granted > 0)) return { ok: false, over: out.over === "user" ? "user" : "global", resetAt };

  let settled = false;
  return {
    ok: true,
    granted: out.granted,
    resetAt,
    async settle(spent) {
      if (settled) return;
      settled = true;
      const back = out.granted - Math.max(0, Math.floor(Number(spent) || 0));
      if (back <= 0) return;
      try {
        await where.giveBack({ day, resetAt, who, reads: back });
      } catch (_) {}
    },
  };
}
