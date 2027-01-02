#!/usr/bin/env node
/**
 * Walks through the built site in headless Chrome the way a phone would:
 * a 390 x 844 touch screen, with a stand-in camera showing bright concrete.
 *
 *   node scripts/test_browser.mjs
 *   node scripts/test_browser.mjs --shots DIR   also save screenshots
 *   node scripts/test_browser.mjs --source      walk public/ as it is, without building
 *
 * It checks that nothing is logged to the console, that card glass really is
 * see-through and text still stands out on it, that Connect X explains itself
 * when sign-in is not switched on, that a full sign-in against a stand-in for X
 * brings a live timeline into the room, that a used-up read budget and a
 * rejected xAI key are explained, and that a release can never be left
 * running another release's code.
 *
 * Needs Chrome or Chromium. Set CHROME_BIN if it is somewhere unusual.
 */
import os from "node:os";
import path from "node:path";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { findChrome, launch, writeDaylightClip } from "./browser_driver.mjs";
import { build } from "./build.mjs";
import { createServer } from "./serve.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const shotsAt = args.indexOf("--shots");
const shots = shotsAt >= 0 ? path.resolve(args[shotsAt + 1]) : "";
const fromSource = args.includes("--source");

if (!findChrome()) {
  console.log("BROWSER SKIPPED (Chrome was not found; set CHROME_BIN to its path)");
  process.exit(0);
}

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
  return !!cond;
}

const tmp = await mkdtemp(path.join(os.tmpdir(), "xray-browser-"));
if (shots) await mkdir(shots, { recursive: true });
const version = (await readFile(path.join(root, "VERSION"), "utf8")).trim();

const made = fromSource ? null : await build({ out: path.join(tmp, "dist") });
const site = made ? made.out : "";

async function listen(options) {
  const server = await createServer({ site, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

const picture = (url) => ({
  type: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="hsl(${(url.length * 7) % 360} 55% 45%)"/></svg>`,
});
/** Nothing here leaves this machine: the hit counter and X's image hosts are answered locally. */
const outside = {
  "https://hits.jonbailey.xyz/": () => ({ type: "text/javascript", body: "" }),
  "https://pbs.twimg.com/": picture,
  "https://abs.twimg.com/": picture,
};

const guest = await listen({});
const signedIn = await listen({ mockX: true });
const capped = await listen({ mockX: true, env: { X_USER_DAILY_READS: "40" } });
const closed = await listen({ mockX: true, env: { X_GLOBAL_DAILY_READS: "0" } });
const browser = await launch({ cameraClip: await writeDaylightClip(path.join(tmp, "daylight.y4m")) });

const shot = async (page, name) => {
  if (shots) await page.screenshot(path.join(shots, name + ".png"));
};
const quiet = (page, label, allow = null) => {
  const bad = allow ? page.problems.filter((line) => !allow.test(line)) : page.problems;
  ok(bad.length === 0, `${label}: nothing is logged to the console (${bad.slice(0, 3).join(" | ")})`);
};
const inRoom = "document.documentElement.classList.contains('ar-open')";
const cameraOn = "document.querySelector('#arStage')?.dataset.mode === 'live' && document.querySelector('#arVideo').videoWidth > 0";
const cardCount = "document.querySelectorAll('#feedInner .post-card').length";

/** How see-through the cards are, and how the words on them are drawn. */
const look = (page) =>
  page.evaluate(`(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const card = document.querySelector('#feedInner .post-card.is-visible') || document.querySelector('#feedInner .post-card');
    const body = card.querySelector('.post-body');
    const cardStyle = getComputedStyle(card);
    return {
      alpha: Number(rootStyle.getPropertyValue('--glass-alpha')),
      classes: document.documentElement.className,
      shadow: getComputedStyle(body).textShadow,
      handleShadow: getComputedStyle(card.querySelector('.handle')).textShadow,
      background: cardStyle.backgroundColor,
      frost: cardStyle.backdropFilter || cardStyle.webkitBackdropFilter || 'none',
    };
  })()`);
const cardAlpha = (background) => {
  const m = /rgba?\(([^)]+)\)/.exec(background);
  const parts = m ? m[1].split(",").map(Number) : [];
  return parts.length === 4 ? parts[3] : 1;
};
/** What is actually on screen where a post's words are: how bright the scene behind is, and how much bright and dark ink. */
const ink = async (page) => {
  await page.evaluate(`(() => {
    document.querySelectorAll('[data-ink]').forEach((el) => el.removeAttribute('data-ink'));
    const cards = [...document.querySelectorAll('#feedInner .post-card')];
    const best = cards.find((c) => { const r = c.getBoundingClientRect(); return r.top > 120 && r.bottom < innerHeight - 200; }) || cards[0];
    best.querySelector('.post-body').setAttribute('data-ink', '1');
  })()`);
  const { luma } = await page.lumaOf("[data-ink]");
  const sorted = Array.from(luma).sort((a, b) => a - b);
  const share = (test) => sorted.filter(test).length / sorted.length;
  return { scene: sorted[Math.floor(sorted.length / 2)], bright: share((v) => v >= 225), dark: share((v) => v <= 95) };
};
const setBlend = async (page, value) => {
  await page.evaluate(`(() => { const s = document.querySelector('#glassQuick'); s.value = ${value}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.sleep(450);
};

try {
  /* ---------- a guest, on a site where sign-in is not switched on ---------- */
  {
    const page = await browser.newPage({ intercept: outside });
    await page.goto(guest.origin + "/");
    await page.waitFor("document.documentElement.dataset.xLive === 'unconfigured'", { label: "Connect X knows sign-in is not set up" });
    ok((await page.evaluate("document.documentElement.dataset.appVersion")) === version, `the page runs ${version}`);
    ok(await page.evaluate("(() => { const b = document.querySelector('#btnConnectX'); const r = b.getBoundingClientRect(); return !b.hidden && r.width > 120 && r.height >= 44; })()"), "Connect X is on the landing page and big enough to tap");
    ok(/connect x/i.test(await page.evaluate("document.querySelector('#connectXLabel').textContent")), "the button says Connect X");
    await shot(page, "01-landing");

    await page.click("#btnConnectX");
    await page.waitFor("document.querySelector('#xSheet').classList.contains('is-open')", { label: "setup sheet" });
    const setup = await page.evaluate(`(() => {
      const part = document.querySelector('#xSheet [data-x-when="unconfigured"]');
      const others = [...document.querySelectorAll('#xSheet [data-x-when]')].filter((el) => el !== part);
      return { shown: !part.hidden, othersHidden: others.every((el) => el.hidden), text: part.textContent, callback: document.querySelector('#xCallback').textContent };
    })()`);
    ok(setup.shown && setup.othersHidden, "the sheet shows the setup steps and nothing else");
    ok(setup.callback === guest.origin + "/api/x/callback", `the sheet gives this site's callback URL (${setup.callback})`);
    for (const name of ["X_CLIENT_ID", "X_SESSION_SECRET", "X_CLIENT_SECRET"]) ok(setup.text.includes(name), `the sheet names ${name}`);
    await page.sleep(350);
    await shot(page, "02-connect-x-setup");

    // The other two doors still open.
    await page.click("#btnXSheetDemo");
    // A first visit on a phone is asked about motion sensors before the room opens.
    await page.waitFor(`${inRoom} || document.querySelector('#onboardingSheet').classList.contains('is-open')`, { label: "Demo Reality opens from the sheet" });
    if (!(await page.evaluate(inRoom))) await page.click("#btnOnboardSkip");
    await page.waitFor(inRoom, { label: "the room opens" });
    await page.waitFor(`${cardCount} >= 5`, { label: "demo cards" });
    ok((await page.evaluate("document.querySelector('#feedChip').textContent")).includes("DEMO"), "the room shows the demo feed");
    await page.click("#btnFeed");
    await page.waitFor("document.querySelector('#feedSheet').classList.contains('is-open')", { label: "Feed Bay" });
    ok(await page.evaluate("!!document.querySelector('[data-feed-mode=\"x\"]')"), "Feed Bay offers Live X next to the sample and your own feed");
    quiet(page, "guest");
    await page.close();
  }

  /* ---------- see-through glass over a bright camera ---------- */
  {
    const page = await browser.newPage({ intercept: outside });
    await page.goto(guest.origin + "/?xray=1&lock=0");
    await page.waitFor(cameraOn, { timeout: 12000, label: "camera" });
    await page.evaluate("document.querySelector('#coachSkip')?.click()");
    await page.waitFor("document.documentElement.classList.contains('bright-scene')", { timeout: 6000, label: "bright scene noticed" });
    await page.sleep(700);

    const start = await look(page);
    ok(start.alpha >= 0.3 && start.alpha <= 0.45, `the default blend is airy (${start.alpha})`);
    ok(Math.abs(cardAlpha(start.background) - start.alpha) < 0.03, `cards are drawn at that blend (${start.background})`);
    ok(start.classes.includes("text-shadow") && start.shadow !== "none" && start.handleShadow !== "none", "words and handles carry a dark edge");
    const startInk = await ink(page);
    ok(startInk.bright > 0.02 && startInk.dark > 0.02, `words stand out at the default blend (bright ${startInk.bright.toFixed(3)}, dark ${startInk.dark.toFixed(3)})`);
    await shot(page, "03-glass-default");

    await page.click("#btnGlass");
    await page.waitFor("!document.querySelector('#glassPanel').hidden", { label: "glass panel" });
    await shot(page, "04-glass-panel");
    await setBlend(page, 10);
    const clear = await look(page);
    ok(clear.alpha <= 0.15, `the slider reaches ultra-clear (${clear.alpha})`);
    ok(cardAlpha(clear.background) <= 0.15 && clear.frost === "none", `clear cards are neither tinted nor frosted (${clear.background}, ${clear.frost})`);
    ok(clear.classes.includes("bright-scene"), "the scene is still bright");
    await page.click("#btnGlassClose");
    await page.sleep(300);
    const clearInk = await ink(page);
    ok(clearInk.scene >= 150, `the bright scene shows through the card (${clearInk.scene} of 255)`);
    ok(clearInk.bright > 0.02 && clearInk.dark > 0.02, `words keep a bright face and a dark edge on clear glass (bright ${clearInk.bright.toFixed(3)}, dark ${clearInk.dark.toFixed(3)})`);
    await shot(page, "05-glass-clear");

    // Take the edge away and the same words wash out. That is what the toggle is for.
    await page.evaluate("(() => { const t = document.querySelector('#setTextShadow'); t.checked = false; t.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await page.sleep(450);
    const bare = await look(page);
    const bareInk = await ink(page);
    ok(bare.shadow === "none" && !bare.classes.includes("text-shadow"), "Text shadow can be switched off");
    ok(bare.alpha <= 0.15, `switching it off leaves the blend alone (${bare.alpha})`);
    ok(bareInk.dark < clearInk.dark / 4, `the dark edge comes from Text shadow (${bareInk.dark.toFixed(3)} without, ${clearInk.dark.toFixed(3)} with)`);
    await page.evaluate("(() => { const t = document.querySelector('#setTextShadow'); t.checked = true; t.dispatchEvent(new Event('change', { bubbles: true })); })()");

    // Auto-tint is a choice, and a gentle one.
    await page.evaluate("(() => { const t = document.querySelector('#setAutoTint'); t.checked = true; t.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await page.sleep(450);
    const tinted = await look(page);
    ok(tinted.alpha > clear.alpha && tinted.alpha <= clear.alpha + 0.25, `auto-tint darkens a little when asked (${clear.alpha} to ${tinted.alpha})`);
    await page.evaluate("(() => { const t = document.querySelector('#setAutoTint'); t.checked = false; t.dispatchEvent(new Event('change', { bubbles: true })); })()");

    await page.click("#btnGlass");
    await setBlend(page, 85);
    const frosted = await look(page);
    ok(frosted.alpha >= 0.8 && frosted.alpha <= 0.9 && frosted.frost !== "none", `the slider reaches rich frosted glass (${frosted.alpha}, ${frosted.frost})`);
    await page.click("#btnGlassClose");
    await page.sleep(300);
    const frostedInk = await ink(page);
    ok(frostedInk.scene < clearInk.scene - 60, `frosted cards hold the scene back (${frostedInk.scene} against ${clearInk.scene})`);
    await shot(page, "06-glass-frosted");

    await page.click("#ghostChip");
    await page.sleep(600);
    const ghost = await look(page);
    ok(ghost.alpha === 0 && cardAlpha(ghost.background) === 0 && ghost.classes.includes("ghost-mode"), `Ghost mode drops the glass in one tap (${ghost.background})`);
    const ghostInk = await ink(page);
    ok(ghostInk.scene >= 170 && ghostInk.bright > 0.02 && ghostInk.dark > 0.02, `words float and stay sharp (scene ${ghostInk.scene}, dark ${ghostInk.dark.toFixed(3)})`);
    await shot(page, "07-ghost-mode");

    // The camera picture comes back by itself when something takes it away.
    const camera = await page.evaluate(`(async () => {
      const video = document.querySelector('#arVideo');
      const before = video.srcObject.getVideoTracks()[0];
      before.stop();
      before.dispatchEvent(new Event('ended'));
      await new Promise((r) => setTimeout(r, 1500));
      const after = video.srcObject && video.srcObject.getVideoTracks()[0];
      return { mode: document.querySelector('#arStage').dataset.mode, fresh: !!after && after.id !== before.id && after.readyState === 'live', playing: !video.paused };
    })()`);
    ok(camera.mode === "live" && camera.fresh && camera.playing, "the camera restarts after being interrupted");
    quiet(page, "glass");
    await page.close();
  }

  /* ---------- a full sign-in, against a stand-in for X ---------- */
  {
    const page = await browser.newPage({ intercept: outside });
    await page.goto(signedIn.origin + "/");
    await page.waitFor("document.documentElement.dataset.xLive === 'signed-out'", { label: "sign-in is available" });
    await page.click("#btnConnectX");
    await page.waitFor("document.querySelector('#xSheet').classList.contains('is-open')", { label: "sign-in sheet" });
    ok(await page.evaluate("!document.querySelector('#xSheet [data-x-when=\"signed-out\"]').hidden && document.querySelector('#xSheet [data-x-when=\"unconfigured\"]').hidden"), "the sheet offers Sign in with X");
    await page.sleep(350);
    await shot(page, "08-sign-in-sheet");

    await page.click('#xSheet [data-x-action="signin"]');
    await page.waitFor(`location.pathname === '/' && ${inRoom} && ${cardCount} >= 20`, { timeout: 12000, label: "back in the room with a timeline" });
    await page.evaluate("document.querySelector('#coachSkip')?.click()");
    const room = await page.evaluate(`({
      search: location.search,
      state: document.documentElement.dataset.xLive,
      chip: document.querySelector('#feedChip').textContent,
      cookie: document.cookie,
      stored: JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)),
      avatars: document.querySelectorAll('#feedInner .post-avatar img, #feedInner .avatar img').length,
      media: document.querySelectorAll('#feedInner .post-media').length,
      quotes: document.querySelectorAll('#feedInner .post-quote').length,
      context: document.querySelectorAll('#feedInner .post-context').length,
      stats: document.querySelectorAll('#feedInner .post-stats.is-icons .stat').length,
      verified: document.querySelectorAll('#feedInner .verified').length,
    })`);
    ok(room.state === "signed-in" && /LIVE X @\w+/.test(room.chip), `the room shows whose timeline it is (${room.chip})`);
    ok(room.search === "", "the address bar is clean after sign-in");
    ok(room.cookie === "", "scripts on the page cannot read the sign-in");
    ok(!/access_token|refresh_token|code_verifier|Bearer/i.test(room.stored), "no sign-in is kept in script-readable storage");
    ok(room.media > 0 && room.quotes > 0 && room.context > 0 && room.stats > 0 && room.verified > 0, `posts show pictures, quotes, reply and repost lines, counts, and verified marks (${JSON.stringify(room)})`);

    await page.click('.mode-pill[data-mode="live"]');
    await page.waitFor(cameraOn, { timeout: 12000, label: "camera" });
    await page.sleep(900);
    const live = await look(page);
    ok(live.alpha <= 0.45 && live.shadow !== "none", `live posts sit on the same see-through glass (${live.alpha})`);
    await shot(page, "09-live-x-room");

    await page.evaluate("document.querySelectorAll('#feedInner .post-card')[2].click()");
    await page.waitFor("!document.querySelector('#btnOpenOnX').hidden", { label: "Open on X" });
    ok(/^https:\/\/x\.com\/\w+\/status\/\d+$/.test(await page.evaluate("document.querySelector('#btnOpenOnX').href")), "a post links to itself on X");
    await page.click("#btnPin");
    await page.waitFor("document.querySelectorAll('#roomLayer .room-pin').length === 1", { label: "pin" });
    await page.click("#btnCardClose");

    const before = await page.evaluate(cardCount);
    await page.evaluate("(() => { const s = document.querySelector('#feedScroll'); s.scrollTop = s.scrollHeight; })()");
    await page.waitFor(`${cardCount} > ${before}`, { label: "older posts load on scroll" });
    await page.waitFor("!document.querySelector('#btnTop').hidden", { label: "back to top" });
    await page.click("#btnTop");
    await page.waitFor("document.querySelector('#feedScroll').scrollTop < 40", { label: "top" });

    const loaded = await page.evaluate(cardCount);
    await page.goto(signedIn.origin + "/?xray=1&lock=0");
    await page.waitFor(`${inRoom} && ${cardCount} >= ${loaded}`, { timeout: 12000, label: "timeline is there after a reload" });
    ok((await page.evaluate("document.querySelectorAll('#roomLayer .room-pin').length")) === 1, "the pinned post is still pinned after a reload");

    await page.click("#btnFeed");
    await page.waitFor("document.querySelector('#feedSheet').classList.contains('is-open')", { label: "Feed Bay" });
    await page.sleep(350);
    await shot(page, "10-feed-bay-live-x");
    await page.click('#xPanel [data-x-action="signout"]');
    await page.waitFor("document.documentElement.dataset.xLive === 'signed-out'", { label: "signed out" });
    await page.waitFor("document.querySelector('#feedChip').textContent.includes('DEMO')", { label: "demo feed is back" });
    ok((await page.evaluate("fetch('/api/x/me', { cache: 'no-store' }).then((r) => r.json()).then((j) => j.signedIn)")) === false, "sign-out ends the session on the server side of the cookie");

    const hosts = new Set(page.requests.map((url) => new URL(url).host));
    for (const host of hosts) {
      ok([new URL(signedIn.origin).host, "hits.jonbailey.xyz", "pbs.twimg.com", "abs.twimg.com"].includes(host), `the page contacted ${host}`);
    }
    ok(!page.requests.some((url) => /api\.x\.com|api\.twitter\.com/.test(url)), "the browser never calls X's API itself");
    quiet(page, "signed in");
    await page.close();
  }

  /* ---------- a used-up daily read budget ---------- */
  {
    const page = await browser.newPage({ intercept: outside });
    await page.goto(capped.origin + "/api/x/login");
    await page.waitFor(`${inRoom} && ${cardCount} >= 20`, { timeout: 12000, label: "room with a small budget" });
    await page.evaluate("document.querySelector('#coachSkip')?.click()");
    const toEnd = "(() => { const s = document.querySelector('#feedScroll'); s.scrollTop = s.scrollHeight; })()";
    await page.evaluate(toEnd);
    await page.waitFor(`${cardCount} === 40`, { label: "the second page is cut to what is left of the budget" });
    await page.evaluate(toEnd);
    await page.waitFor("/today's Live X limit/.test(document.querySelector('#streamFoot')?.textContent || '')", { label: "the end of the stream explains the limit" });
    const note = await page.evaluate("document.querySelector('#streamFoot p').textContent");
    const expected = await page.evaluate("new Date(Math.ceil((Date.now() + 1) / 86400000) * 86400000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })");
    ok(note.includes(`after ${expected}`), `the limit names the local reset time (${note})`);
    await page.evaluate(toEnd);
    await page.sleep(400);
    await shot(page, "10a-read-limit");

    const feedCalls = () => page.requests.filter((url) => url.includes("/api/x/feed")).length;
    const calls = feedCalls();
    await page.evaluate("document.querySelector('#feedScroll').scrollTop -= 50");
    await page.sleep(150);
    await page.evaluate(toEnd);
    await page.sleep(400);
    ok(feedCalls() === calls, "scrolling does not keep asking once the limit is reached");

    await page.click('#streamFoot [data-x-action="older"]');
    await page.waitFor("document.querySelector('#toast').classList.contains('is-on') && /today's Live X limit/.test(document.querySelector('#toastText').textContent)", { label: "trying again explains the limit" });
    ok((await page.evaluate(cardCount)) === 40 && (await page.evaluate("document.documentElement.dataset.xLive")) === "signed-in", "loaded posts stay and the visitor stays signed in");
    quiet(page, "read limit", /429.*\/api\/x\/feed/);
    await page.close();

    const empty = await browser.newPage({ intercept: outside });
    await empty.goto(closed.origin + "/api/x/login");
    await empty.waitFor("/limit for this site/.test(document.querySelector('.stream-empty')?.textContent || '')", { timeout: 12000, label: "an empty room explains the site's limit" });
    await empty.evaluate("document.querySelector('#coachSkip')?.click()");
    await empty.sleep(400);
    await shot(empty, "10b-site-limit");
    quiet(empty, "site limit", /429.*\/api\/x\/feed/);
    await empty.close();
  }

  /* ---------- Enrich insight, against a stand-in for xAI ---------- */
  {
    const sent = [];
    let accept = false;
    const cors = { "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "POST" };
    const page = await browser.newPage({
      intercept: {
        ...outside,
        "https://api.x.ai/": (url, request) => {
          if (request.method === "OPTIONS") return { status: 204, headers: cors };
          sent.push({ url, body: JSON.parse(request.postData || "{}") });
          return accept
            ? { type: "application/json", headers: cors, body: JSON.stringify({ status: "completed", output: [{ type: "reasoning", summary: [] }, { type: "message", role: "assistant", content: [{ type: "output_text", text: "A stand-in insight." }] }] }) }
            : { status: 400, type: "application/json", headers: cors, body: JSON.stringify({ code: "invalid-argument", error: "Incorrect API key provided. You can obtain an API key from https://console.x.ai." }) };
        },
      },
    });
    await page.goto(guest.origin + "/?demo=1&lock=0");
    await page.waitFor(`${inRoom} || document.querySelector('#onboardingSheet').classList.contains('is-open')`, { label: "demo for insights" });
    if (!(await page.evaluate(inRoom))) await page.click("#btnOnboardSkip");
    await page.waitFor(`${inRoom} && ${cardCount} >= 5`, { label: "demo cards for insights" });
    await page.evaluate("document.querySelector('#coachSkip')?.click()");
    await page.evaluate("document.querySelectorAll('#feedInner .post-card')[1].click()");
    await page.click("#btnSettings");
    await page.waitFor("document.querySelector('#settingsSheet').classList.contains('is-open')", { label: "settings" });
    await page.evaluate("document.querySelector('#apiKeyInput').value = 'xai-stand-in'");
    await page.click("#btnSaveKey");
    await page.waitFor("/Key saved/.test(document.querySelector('#toastText').textContent)", { label: "key saved" });
    await page.click("#btnEnrichInsight");
    await page.waitFor("/xAI rejected your API key/.test(document.querySelector('#toastText').textContent)", { label: "a rejected key is explained" });
    ok(sent.length === 1 && sent[0].url === "https://api.x.ai/v1/responses" && sent[0].body.model === "grok-4.7", "Enrich asks the current model");
    ok(await page.evaluate("/^Mood:/.test(document.querySelector('[data-insight-slot]:not([hidden])')?.textContent || '')"), "the on-device insight takes its place");
    await page.sleep(400);
    await shot(page, "10c-rejected-key");
    await page.click("#toastAction");
    await page.waitFor("document.querySelector('#settingsSheet').classList.contains('is-open') && document.activeElement.id === 'apiKeyInput'", { label: "the toast leads back to the key field" });

    accept = true;
    await page.click("#btnEnrichInsight");
    await page.waitFor("document.querySelector('[data-insight-slot]:not([hidden])')?.textContent === 'A stand-in insight.'", { label: "an enriched insight is shown" });
    quiet(page, "insights", /400.*api\.x\.ai/);
    await page.close();
  }

  /* ---------- one release can never run another release's code ---------- */
  if (made) {
    const page = await browser.newPage({ intercept: outside });
    await page.goto(guest.origin + "/");
    const shell = await page.evaluate(`(async () => {
      const reg = await navigator.serviceWorker.ready;
      for (let i = 0; i < 60 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
      const names = await caches.keys();
      const cache = await caches.open(names[0] || 'none');
      const saved = (await cache.keys()).map((req) => new URL(req.url).pathname);
      const modules = performance.getEntriesByType('resource').map((e) => new URL(e.name)).filter((u) => u.origin === location.origin).map((u) => u.pathname).filter((p) => p.endsWith('.js') || p.endsWith('.css'));
      return { script: reg.active.scriptURL, controlled: !!navigator.serviceWorker.controller, names, saved, modules };
    })()`);
    ok(shell.script.endsWith(`/sw.js?v=${made.id}`), `the service worker is registered for this build (${shell.script})`);
    ok(shell.names.join() === `xray-v${version}`, `one cache, named after the release (${shell.names.join()})`);
    const strays = shell.modules.filter((p) => !p.startsWith(made.base + "/"));
    ok(shell.modules.length > 30 && strays.length === 0, `every stylesheet and module the page loaded came from this build's folder (${shell.modules.length} loaded, strays: ${strays.join(", ")})`);
    for (const file of made.files) ok(shell.saved.includes(`${made.base}/${file}`), `${file} is saved for offline use`);
    ok(!shell.saved.some((p) => p.startsWith("/api/")), "nothing from /api/ is saved");
    const cached = await page.evaluate(`fetch(${JSON.stringify(made.base + "/app/state.js")}).then((r) => r.headers.get('cache-control'))`);
    ok(cached === "public, max-age=31536000, immutable", `release files may be kept forever (${cached})`);

    // A new release ships while the page is open. The page hears about it, and one tap moves it over whole.
    const first = made;
    const edited = path.join(tmp, "src");
    await cp(path.join(root, "public"), edited, { recursive: true });
    await appendFile(path.join(edited, "assets/app/wake.js"), "\n// a later release\n");
    const next = await build({ src: edited, out: site });
    ok(next.id !== first.id, "the later release has an address of its own");
    await page.evaluate("navigator.serviceWorker.getRegistration().then((reg) => reg.update()).then(() => true)");
    await page.waitFor("document.querySelector('#toast').classList.contains('is-on') && /newer x-ray/i.test(document.querySelector('#toastText').textContent) && !document.querySelector('#toastAction').hidden", { timeout: 10000, label: "the open page hears about the new release" });
    await shot(page, "11-new-release");
    await page.click("#toastAction");
    await page.waitFor(`document.querySelector('meta[name="xray-build"]').content === ${JSON.stringify(next.id)} && document.documentElement.dataset.appVersion === ${JSON.stringify(version)}`, { timeout: 10000, label: "Reload lands on the new release" });
    const moved = await page.evaluate(`(async () => {
      const modules = performance.getEntriesByType('resource').map((e) => new URL(e.name)).filter((u) => u.origin === location.origin).map((u) => u.pathname).filter((p) => p.endsWith('.js') || p.endsWith('.css'));
      for (let i = 0; i < 40; i++) {
        const saved = (await (await caches.open((await caches.keys())[0])).keys()).map((req) => new URL(req.url).pathname);
        if (!saved.some((p) => p.startsWith(${JSON.stringify(first.base + "/")}))) return { modules, saved };
        await new Promise((r) => setTimeout(r, 100));
      }
      return { modules, saved: ['still holding the earlier release'] };
    })()`);
    ok(moved.modules.length > 30 && moved.modules.every((p) => p.startsWith(next.base + "/")), "after the reload, every module comes from the new release");
    ok(moved.saved.includes(`${next.base}/app/main-v400.js`) && !moved.saved.some((p) => p.startsWith(first.base + "/")), `the earlier release's files are dropped (${moved.saved.filter((p) => !p.startsWith(next.base)).slice(0, 4).join(", ")})`);
    ok(!(await page.evaluate("document.querySelector('#toast').classList.contains('is-on')")), "a page on the current release is not told to reload");
    quiet(page, "built site");
    await page.close();
    Object.assign(made, next);

    // A saved page that names a release the server no longer has: it must fetch itself again, once.
    const pageText = await readFile(path.join(site, "index.html"), "utf8");
    const gone = pageText.split(made.id).join("0.0.0-0000000000");
    const old = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>X-Ray 4.1.0</title></head><body><script type="module" src="/assets/app/main-v400.js?v=4.1.0"></script></body></html>';
    const serve = { html: "", always: false, visits: 0 };
    const stale = await browser.newPage({
      intercept: {
        ...outside,
        [guest.origin + "/"]: (url) => {
          const at = new URL(url);
          if (at.pathname !== "/") return null;
          serve.visits += 1;
          return serve.html && (serve.always || !at.search) ? { type: "text/html; charset=utf-8", body: serve.html } : null;
        },
      },
    });
    await stale.cmd("Network.setBypassServiceWorker", { bypass: true });
    const booted = "document.documentElement.dataset.appVersion === " + JSON.stringify(version) + " && location.search === ''";

    serve.html = gone;
    serve.visits = 0;
    await stale.cmd("Page.navigate", { url: guest.origin + "/" });
    await stale.waitFor(booted, { timeout: 12000, label: "a page naming a missing release reloads into the current one" });
    ok(serve.visits === 2, `it reloaded exactly once (${serve.visits} visits)`);
    ok((await stale.evaluate("sessionStorage.getItem('xray-recovered')")) === null, "a good start clears the way for a later recovery");

    serve.html = old;
    serve.visits = 0;
    await stale.cmd("Page.navigate", { url: guest.origin + "/" });
    await stale.waitFor(booted, { timeout: 12000, label: "a page saved before 4.2 reloads into the current release" });
    ok(serve.visits === 2, `it reloaded exactly once (${serve.visits} visits)`);

    serve.html = gone;
    serve.always = true;
    serve.visits = 0;
    await stale.cmd("Page.navigate", { url: guest.origin + "/" });
    await stale.sleep(2500);
    ok(serve.visits === 2, `a page that stays stale is retried once, not forever (${serve.visits} visits)`);
    await stale.close();

    // With the server gone, the saved copy opens and runs.
    const offline = await browser.newPage({ intercept: outside });
    await offline.goto(guest.origin + "/");
    await offline.evaluate(`(async () => {
      await navigator.serviceWorker.ready;
      for (let i = 0; i < 80; i++) {
        const names = await caches.keys();
        const saved = names.length ? (await (await caches.open(names[0])).keys()).length : 0;
        if (navigator.serviceWorker.controller && saved >= ${made.files.length + 3}) return;
        await new Promise((r) => setTimeout(r, 100));
      }
    })()`);
    await guest.stop();
    offline.problems.length = 0;
    await offline.cmd("Page.navigate", { url: guest.origin + "/?demo=1" });
    await offline.waitFor(`${inRoom} && ${cardCount} >= 5 && document.documentElement.dataset.appVersion === ${JSON.stringify(version)}`, { timeout: 12000, label: "the room opens with the server gone" });
    ok((await offline.evaluate("document.documentElement.dataset.xLive")) === "offline", "Live X says it needs a connection");
    await shot(offline, "12-offline");
    // Chrome logs every failed request. The only ones allowed are the page asking whether sign-in is available.
    quiet(offline, "offline", /\/api\/x\/|\/sw\.js/);
    await offline.close();
  }
} catch (err) {
  fails.push(`stopped early: ${err.message}`);
} finally {
  await browser.close();
  await guest.stop().catch(() => {});
  await signedIn.stop().catch(() => {});
  await capped.stop().catch(() => {});
  await closed.stop().catch(() => {});
  await rm(tmp, { recursive: true, force: true });
}

if (fails.length) {
  console.error("FAIL\n - " + fails.join("\n - "));
  process.exit(1);
}
console.log(`BROWSER OK (${fromSource ? "public/" : "built site"}, 390 x 844, stand-in camera)`);
