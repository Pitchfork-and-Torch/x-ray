#!/usr/bin/env node
/**
 * Daily read budgets for the live feed: defaults and settings, the per-person
 * and whole-site limits, the midnight UTC reset, each place the counts can
 * live (memory, KV, D1), and how the browser reads a used-up budget.
 */
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MOCK_USER, createMockX } from "./mock_x.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const budget = await load("functions/_lib/budget.js");
const session = await load("functions/_lib/session.js");
const handlers = await load("functions/_lib/handlers.js");
const { PAGE_SIZE } = await load("functions/_lib/timeline.js");
const live = await load("public/assets/app/x-live.js");

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const ORIGIN = "https://x-ray.example";
const SECRET = "unit-test-session-secret-0123456789abcdef";
const BASE = { X_CLIENT_ID: "mock-client-id", X_SESSION_SECRET: SECRET };
const NOON = Date.parse("2027-01-02T12:00:00Z");
const MIDNIGHT = Date.parse("2027-01-03T00:00:00Z");
const limits = (user, global, more = {}) => ({ ...BASE, X_USER_DAILY_READS: String(user), X_GLOBAL_DAILY_READS: String(global), ...more });

/* ---------- stand-ins for storage ---------- */

function fakeKv() {
  const map = new Map();
  const kv = {
    map,
    writes: [],
    busy: 0, // how many of the next writes KV turns away for coming too fast
    broken: false,
    async get(key) {
      if (kv.broken) throw new Error("KV GET failed: 500");
      return map.has(key) ? map.get(key) : null;
    },
    async put(key, value, options) {
      if (kv.broken) throw new Error("KV PUT failed: 500");
      if (kv.busy > 0) {
        kv.busy -= 1;
        throw new Error("KV PUT failed: 429 Too Many Requests");
      }
      kv.writes.push({ key, options });
      map.set(key, value);
    },
  };
  return kv;
}

/** D1's binding over the SQLite built into Node 22.13 and later. */
async function sqlite() {
  const emit = process.emitWarning;
  process.emitWarning = (warning, ...rest) => (/SQLite/.test(String(warning)) ? undefined : emit.call(process, warning, ...rest));
  try {
    return (await import("node:sqlite")).DatabaseSync;
  } catch (_) {
    return null;
  } finally {
    process.emitWarning = emit;
  }
}
const DatabaseSync = await sqlite();

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const exec = ({ sql, args }) => {
    const stmt = db.prepare(sql);
    return { success: true, results: /RETURNING|^SELECT/i.test(sql) ? stmt.all(...args).map((r) => ({ ...r })) : (stmt.run(...args), []) };
  };
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind: (...more) => prepare(sql, more),
    run: async () => exec({ sql, args }),
  });
  return {
    prepare,
    async batch(list) {
      db.exec("BEGIN");
      try {
        const out = list.map(exec);
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    rows: () => db.prepare("SELECT * FROM x_read_budget ORDER BY day, who").all().map((r) => ({ ...r })),
  };
}

/* ---------- settings ---------- */

const defaults = { user: budget.DEFAULT_USER_READS, global: budget.DEFAULT_GLOBAL_READS };
ok(same(budget.readBudgets({}), defaults) && same(budget.readBudgets(undefined), defaults), "defaults apply when nothing is set");
ok(defaults.user >= PAGE_SIZE && defaults.user <= 300, "the default for one person allows a page and stays modest");
ok(defaults.global > defaults.user && defaults.global <= 2000, "the default for the site is larger and stays modest");
ok(same(budget.readBudgets({ X_USER_DAILY_READS: " 90 ", X_GLOBAL_DAILY_READS: 400 }), { user: 90, global: 400 }), "env vars set both budgets");
ok(same(budget.readBudgets({ X_USER_DAILY_READS: "0", X_GLOBAL_DAILY_READS: "0" }), { user: 0, global: 0 }), "0 is a real budget");
for (const bad of ["", "lots", "-5", "1.5", "1e9", "Infinity", "unlimited", "99999999999999"]) {
  ok(same(budget.readBudgets({ X_USER_DAILY_READS: bad, X_GLOBAL_DAILY_READS: bad }), defaults), `"${bad}" falls back to the defaults`);
}
ok(same(budget.budgetDay(NOON), { day: "2027-01-02", resetAt: MIDNIGHT }), "a budget day ends at midnight UTC");
ok(budget.budgetDay(MIDNIGHT).day === "2027-01-03" && budget.budgetDay(MIDNIGHT - 1).day === "2027-01-02", "the next day starts at midnight UTC");

const nameA = await budget.budgetName(SECRET, "2027-01-02", "2244994945");
ok(nameA === (await budget.budgetName(SECRET, "2027-01-02", "2244994945")) && !nameA.includes("2244994945"), "a person's count has a stable name that hides their id");
ok(nameA !== (await budget.budgetName(SECRET, "2027-01-03", "2244994945")), "that name changes every day");

ok(budget.storeFor({}).kind === "memory" && budget.storeFor(undefined).kind === "memory", "no binding means memory");
ok(budget.storeFor({ X_BUDGET_KV: "oops", X_BUDGET_DB: "oops" }).kind === "memory", "a plain variable in place of a binding is ignored");
ok(budget.storeFor({ X_BUDGET_KV: fakeKv() }).kind === "kv", "a KV binding is used");
ok(budget.storeFor({ X_BUDGET_KV: fakeKv(), X_BUDGET_DB: { prepare() {}, batch() {} } }).kind === "d1", "D1 is preferred over KV");

/* ---------- the same rules in every store ---------- */

const stores = [
  ["memory", () => budget.memoryStore()],
  ["kv", () => budget.kvStore(fakeKv())],
];
if (DatabaseSync) stores.push(["d1", () => budget.d1Store(fakeD1())]);
else console.log("note: D1 checks skipped (this Node has no node:sqlite)");

for (const [kind, make] of stores) {
  const store = make();
  const env = limits(50, 80);
  const take = (userId, now = NOON) => budget.reserveReads(env, { secret: SECRET, userId, want: 30, now, store });

  const a1 = await take("1");
  ok(a1.ok && a1.granted === 30 && a1.resetAt === MIDNIGHT, `${kind}: a full page is set aside`);
  await a1.settle(25);
  await a1.settle(0); // settling twice changes nothing
  const a2 = await take("1");
  ok(a2.ok && a2.granted === 25, `${kind}: unused reads come back, and the last page is cut to fit (${a2.granted})`);
  await a2.settle(25);
  const a3 = await take("1");
  ok(!a3.ok && a3.over === "user" && a3.resetAt === MIDNIGHT, `${kind}: one person's budget runs out`);

  const b1 = await take("2");
  ok(b1.ok && b1.granted === 30, `${kind}: someone else still has their own budget`);
  const c1 = await take("3");
  ok(!c1.ok && c1.over === "global", `${kind}: the whole site's budget runs out`);
  await b1.settle(10);
  const c2 = await take("3");
  ok(c2.ok && c2.granted === 20, `${kind}: the last page is cut to what the site has left (${c2.granted})`);

  const next = await take("1", MIDNIGHT);
  ok(next.ok && next.granted === 30, `${kind}: budgets start again at midnight UTC`);
  await c2.settle(0); // a late answer from yesterday
  const after = await take("1", MIDNIGHT + 1000);
  ok(after.ok && after.granted === 20, `${kind}: yesterday's leftovers do not spill into today`);
}

for (const [kind, make] of stores.filter(([k]) => k !== "kv")) {
  const store = make();
  const env = limits(100, 100);
  const all = await Promise.all(
    Array.from({ length: 12 }, (_, i) => budget.reserveReads(env, { secret: SECRET, userId: String(i % 3), want: 30, now: NOON, store })),
  );
  const total = all.reduce((n, r) => n + (r.ok ? r.granted : 0), 0);
  ok(total === 100, `${kind}: requests made together never pass the budget (${total})`);
}

/* ---------- what storage holds ---------- */
{
  const kv = fakeKv();
  const waits = [];
  const store = budget.kvStore(kv, { wait: async (ms) => void waits.push(ms) });
  const take = () => budget.reserveReads(limits(60, 100), { secret: SECRET, userId: "2244994945", want: 30, now: Date.now(), store });
  kv.busy = 1;
  const first = await take();
  ok(first.ok && waits.length === 1 && waits[0] >= 1000, "kv: a write refused for coming too fast is tried again a second later");
  const [write] = kv.writes;
  ok(write && /^x-read-budget:\d{4}-\d\d-\d\d$/.test(write.key), "kv: one key per day");
  ok(write && write.options.expirationTtl >= 3600 && write.options.expirationTtl <= 90000, "kv: counts expire soon after the day ends");
  ok(![...kv.map.values()].join().includes("2244994945"), "kv: no X id is stored");
  await take();
  const before = kv.writes.length;
  ok(!(await take()).ok && kv.writes.length === before, "kv: a refused request writes nothing");
}
if (DatabaseSync) {
  const db = fakeD1();
  const store = budget.d1Store(db);
  const take = (now) => budget.reserveReads(limits(60, 100), { secret: SECRET, userId: "2244994945", want: 30, now, store });
  await take(NOON);
  ok(db.rows().length === 1 && !JSON.stringify(db.rows()).includes("2244994945"), "d1: one row per person, no X id");
  await take(MIDNIGHT);
  ok(db.rows().length === 1 && db.rows()[0].day === "2027-01-03", "d1: earlier days are forgotten");
}

/* ---------- through the feed endpoint ---------- */

const mock = createMockX({ total: 200 });
async function signIn() {
  const login = await handlers.handleLogin(new Request(ORIGIN + "/api/x/login"), BASE);
  const oauth = login.headers.getSetCookie()[0].split(";")[0];
  const back = new URL(mock.authorize(login.headers.get("Location")));
  const done = await handlers.handleCallback(new Request(ORIGIN + back.pathname + back.search, { headers: { Cookie: oauth } }), BASE, { fetch: mock.fetch });
  const line = done.headers.getSetCookie().find((l) => l.startsWith(session.SESSION_COOKIE + "="));
  return session.unseal(SECRET, "session", line.split(";")[0].slice(session.SESSION_COOKIE.length + 1));
}
const me = await signIn();
const cookieFor = async (id = MOCK_USER.id, more = {}) =>
  `${session.SESSION_COOKIE}=${await session.seal(SECRET, "session", { ...me, ...more, u: { ...me.u, id } }, 3600)}`;
const mine = await cookieFor();
const theirs = await cookieFor("777");

// The stand-in for X knows one account. Serve everyone that same timeline.
const anyUser = (url, init) => mock.fetch(String(url).replace(/\/users\/\d+\//, `/users/${MOCK_USER.id}/`), init);
const feed = (env, deps, { cookie = mine, query = "" } = {}) =>
  handlers.handleFeed(new Request(ORIGIN + "/api/x/feed" + query, { headers: cookie ? { Cookie: cookie } : {} }), env, {
    fetch: anyUser,
    now: () => NOON,
    ...deps,
  });
const asked = () => Number(new URL(mock.calls[mock.calls.length - 1].url).searchParams.get("max_results"));

const bindings = [
  ["memory", () => ({ extra: {}, deps: { budgetStore: budget.memoryStore() } })],
  ["kv", () => ({ extra: { X_BUDGET_KV: fakeKv() }, deps: {} })],
];
if (DatabaseSync) bindings.push(["d1", () => ({ extra: { X_BUDGET_DB: fakeD1() }, deps: {} })]);

for (const [kind, make] of bindings) {
  const { extra, deps } = make();
  const env = limits(45, 70, extra);

  const anon = await feed(env, deps, { cookie: "" });
  ok(anon.status === 401, `${kind} feed: signed out is still a 401`);

  const first = await feed(env, deps);
  const page = await first.json();
  ok(first.status === 200 && page.cards.length === 30 && asked() === 30, `${kind} feed: within budget, a full page`);

  const quiet = await feed(env, deps, { query: "?since_id=" + page.newestId });
  ok(quiet.status === 200 && (await quiet.json()).cards.length === 0 && asked() === 15, `${kind} feed: a refresh asks only for what is left`);

  const second = await feed(env, deps, { query: "?pagination_token=" + page.next });
  ok(second.status === 200 && (await second.json()).cards.length === 14, `${kind} feed: an empty refresh cost one read`);

  const calls = mock.calls.length;
  const over = await feed(env, deps);
  const body = await over.json();
  ok(over.status === 429 && same(body, { error: "rate_limited", budget: "user", retryAt: MIDNIGHT }), `${kind} feed: a used-up budget is a 429 (${JSON.stringify(body)})`);
  ok(over.headers.get("Retry-After") === String(12 * 3600), `${kind} feed: Retry-After counts down to midnight UTC`);
  ok(over.headers.get("Cache-Control") === "private, no-store" && over.headers.getSetCookie().length === 0, `${kind} feed: the refusal is not cached and keeps the sign-in`);

  const stale = await cookieFor(MOCK_USER.id, { exp: Math.floor(Date.now() / 1000) - 5 });
  ok((await feed(env, deps, { cookie: stale })).status === 429, `${kind} feed: an old token is refused the same way`);
  ok(mock.calls.length === calls, `${kind} feed: nothing is asked of X once the budget is used up`);

  const other = await feed(env, deps, { cookie: theirs });
  ok(other.status === 200 && (await other.json()).cards.length === 25, `${kind} feed: another person gets what the site has left`);
  const all = await (await feed(env, deps, { cookie: await cookieFor("888") })).json();
  ok(all.error === "rate_limited" && all.budget === "global", `${kind} feed: the whole site's budget runs out`);

  const tomorrow = await feed(env, { ...deps, now: () => MIDNIGHT + 1 });
  ok(tomorrow.status === 200 && (await tomorrow.json()).cards.length === 30, `${kind} feed: the next day works again`);
}

// With nothing bound and nothing injected, the isolate's own memory enforces the defaults.
{
  let served = 0;
  let last;
  for (let i = 0; i < 20; i++) {
    last = await feed(BASE, {});
    if (last.status !== 200) break;
    served += (await last.json()).cards.length;
  }
  ok(served === budget.DEFAULT_USER_READS && last.status === 429, `feed: the default budget holds with no storage bound (${served})`);
}

// What failed requests cost.
{
  const deps = { budgetStore: budget.memoryStore() };
  const env = limits(100, 100);
  const left = async () => {
    const probe = await budget.reserveReads(env, { secret: SECRET, userId: MOCK_USER.id, want: 1000, now: NOON, store: deps.budgetStore });
    await probe.settle(0);
    return probe.granted;
  };
  mock.flags.failTimeline = 403;
  ok((await feed(env, deps)).status === 403 && (await left()) === 99, "a refusal from X costs one read");
  mock.flags.failTimeline = 0;
  mock.flags.rateLimited = true;
  const paused = await (await feed(env, deps)).json();
  ok(paused.error === "rate_limited" && paused.budget === undefined && (await left()) === 98, "a pause from X costs one read and is not called a budget");
  mock.flags.rateLimited = false;
  const lost = await feed(env, { ...deps, fetch: async () => { throw new Error("offline"); } });
  ok(lost.status === 502 && (await left()) === 68, "a lost answer keeps the whole page counted");
  const garbled = await feed(env, { ...deps, fetch: async () => new Response("<html>", { status: 200 }) });
  ok(garbled.status === 502 && (await left()) === 38, "an unreadable answer keeps the whole page counted");
  const dead = await cookieFor(MOCK_USER.id, { exp: 1, rt: "" });
  ok((await feed(env, deps, { cookie: dead })).status === 401 && (await left()) === 38, "a sign-in that ended before X was asked costs nothing");
  mock.flags.rejectRichFields = true;
  ok((await feed(env, deps)).status === 200 && (await left()) === 8, "the fallback to basic fields is counted once");
  mock.flags.rejectRichFields = false;
}

// 0 switches reading off.
{
  const calls = mock.calls.length;
  const off = await feed(limits(0, 100), { budgetStore: budget.memoryStore() });
  const offAll = await feed(limits(100, 0), { budgetStore: budget.memoryStore() });
  ok(off.status === 429 && (await off.json()).budget === "user", "a budget of 0 for each person refuses");
  ok(offAll.status === 429 && (await offAll.json()).budget === "global", "a budget of 0 for the site refuses");
  ok(mock.calls.length === calls, "a budget of 0 never reaches X");
}

// Bound storage that fails stops reads instead of letting them through uncounted.
{
  const quietLog = console.error;
  const logged = [];
  console.error = (line) => logged.push(String(line));
  const kv = fakeKv();
  kv.broken = true;
  const garbledKv = fakeKv();
  garbledKv.map.set("x-read-budget:2027-01-02", "{not json");
  const db = { prepare: () => ({ bind() { return this; } }), batch: async () => { throw new Error("D1_ERROR: down"); } };
  const calls = mock.calls.length;
  for (const extra of [{ X_BUDGET_KV: kv }, { X_BUDGET_KV: garbledKv }, { X_BUDGET_DB: db }]) {
    const res = await feed({ ...BASE, ...extra }, {});
    ok(res.status === 503 && (await res.json()).error === "unavailable", "storage that fails is a 503");
  }
  const busy = fakeKv();
  busy.busy = 99;
  const stuck = await budget.reserveReads(BASE, { secret: SECRET, userId: "1", want: 30, now: NOON, store: budget.kvStore(busy, { wait: async () => {} }) });
  ok(!stuck.ok && stuck.over === "unavailable" && busy.busy > 90, "kv: gives up after a few refused writes");
  ok(mock.calls.length === calls, "nothing is asked of X while storage is failing");
  ok(logged.length === 4 && !logged.join().includes(MOCK_USER.id), "storage failures are logged without naming anyone");
  console.error = quietLog;

  const flaky = fakeKv();
  const store = budget.kvStore(flaky);
  const held = await budget.reserveReads(limits(30, 30), { secret: SECRET, userId: "1", want: 30, now: NOON, store });
  flaky.broken = true;
  await held.settle(1);
  flaky.broken = false;
  const again = await budget.reserveReads(limits(30, 30), { secret: SECRET, userId: "1", want: 30, now: NOON, store });
  ok(!again.ok, "reads that could not be handed back stay counted");
}

/* ---------- in the browser ---------- */
{
  const realFetch = globalThis.fetch;
  const env = limits(30, 30);
  const deps = { budgetStore: budget.memoryStore(), now: () => Date.now() };
  globalThis.fetch = async () => feed(env, deps);
  ok((await live.livePage()).ok, "client: a page within budget arrives");
  const spent = await live.livePage();
  ok(!spent.ok && spent.error === "rate_limited" && spent.budget === "user", "client: a used-up budget is recognised");
  const pause = live.livePause(spent);
  ok(pause.until === spent.retryAt && spent.retryAt % 86400000 === 0, "client: the room stops asking until the budget resets");
  ok(/^You have reached today's Live X limit\. New posts can load after .+\.$/.test(pause.line), `client: says the limit is reached (${pause.line})`);

  globalThis.fetch = async () => feed(env, deps, { cookie: theirs });
  const site = await live.livePage();
  ok(site.budget === "global" && /limit for this site/.test(live.livePause(site).line), "client: says when the whole site's limit is reached");

  globalThis.fetch = async () => new Response(JSON.stringify({ error: "rate_limited", budget: "<b>", retryAt: "soon" }), { status: 429, headers: { "Content-Type": "application/json" } });
  const odd = await live.livePage();
  ok(odd.budget === "" && odd.retryAt === 0, "client: odd budget values are dropped");
  ok(/tomorrow/.test(live.livePause({ budget: "user", retryAt: 0 }).line), "client: a limit with no end time still reads well");
  globalThis.fetch = realFetch;
}

/* ---------- the setup guide ---------- */
{
  const guide = await readFile(path.join(root, "docs/X_OAUTH_SETUP.md"), "utf8");
  for (const name of ["X_USER_DAILY_READS", "X_GLOBAL_DAILY_READS", "X_BUDGET_DB", "X_BUDGET_KV"]) ok(guide.includes(name), `the setup guide covers ${name}`);
  ok(new RegExp(`X_USER_DAILY_READS\` \\| ${budget.DEFAULT_USER_READS} `).test(guide), "the setup guide gives the default for one person");
  ok(new RegExp(`X_GLOBAL_DAILY_READS\` \\| ${budget.DEFAULT_GLOBAL_READS} `).test(guide), "the setup guide gives the default for the site");
}

if (fails.length) {
  console.error("X BUDGET FAIL\n" + fails.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log("X BUDGET OK");
