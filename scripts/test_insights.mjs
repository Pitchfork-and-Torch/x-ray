#!/usr/bin/env node
/**
 * Optional Enrich: which xAI model is asked and how, the timeout, reading the
 * answer, and what the visitor is told when it fails. No network.
 */
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const insights = await import(pathToFileURL(path.join(root, "public/assets/app/insights.js")).href);
const { enrichWithXai, enrichProblem } = insights;

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const KEY = "xai-unit-test-key";
const realFetch = globalThis.fetch;
const asked = [];
function answer(fn) {
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), init, body: JSON.parse(init.body) });
    return fn(init);
  };
}
const reply = (body, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const failure = async (run) => {
  try {
    await run();
    return null;
  } catch (err) {
    return err;
  }
};
const failWith = (body, status) => {
  answer(() => reply(body, status));
  return failure(() => enrichWithXai("hello", KEY));
};

const completed = {
  id: "resp_1",
  object: "response",
  status: "completed",
  output: [
    { type: "reasoning", summary: [{ type: "summary_text", text: "Thinking about the post." }], content: [{ type: "reasoning_text", text: "hidden" }], encrypted_content: "abc" },
    { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "  A calm morning by the river. " }, { type: "output_text", text: "Worth a slow walk.  " }] },
  ],
};

/* ---------- the request ---------- */

answer(() => reply(completed));
const text = await enrichWithXai("Sunrise on the river path", `  ${KEY}\n`);
ok(text === "A calm morning by the river. Worth a slow walk.", `the answer is read past the reasoning (${text})`);
const { url, init, body } = asked[0];
ok(url === "https://api.x.ai/v1/responses" && init.method === "POST", "asks the Responses API on api.x.ai");
ok(init.headers.Authorization === `Bearer ${KEY}`, "sends the trimmed key");
ok(init.credentials === "omit", "sends no cookies");
ok(body.model === "grok-4.7", `uses the current generally available model (${body.model})`);
ok(!/beta|preview|grok-2/.test(body.model), "not a beta or a retired model");
ok(body.reasoning && body.reasoning.effort === "low", "asks for low reasoning effort");
ok(Number.isInteger(body.max_output_tokens) && body.max_output_tokens >= 200 && body.max_output_tokens <= 2000, `caps the answer with room to spare (${body.max_output_tokens})`);
ok(!("max_tokens" in body) && !("messages" in body) && !("stop" in body), "no Chat Completions fields");
ok(body.temperature === 0.7 && body.top_p === 0.95, "uses the sampling xAI recommends");
ok(body.store === false, "asks xAI not to keep the exchange");
ok(body.input[0].role === "system" && body.input[1].role === "user" && body.input[1].content.includes("Sunrise on the river path"), "sends the post text");
ok(init.signal instanceof AbortSignal && !init.signal.aborted, "the request can be stopped");

const headers = await readFile(path.join(root, "public/_headers"), "utf8");
ok(/connect-src[^;]*https:\/\/api\.x\.ai/.test(headers), "the Content Security Policy allows the host");

/* ---------- timeout ---------- */

ok(insights.XAI_TIMEOUT_MS >= 20000 && insights.XAI_TIMEOUT_MS <= 120000, `the timeout suits a short answer (${insights.XAI_TIMEOUT_MS}ms)`);
const hang = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));

answer((i) => hang(i.signal));
const slow = await failure(() => enrichWithXai("hello", KEY, { timeoutMs: 20 }));
ok(slow && slow.code === "timeout" && /took too long/.test(enrichProblem(slow)), "a request that hangs times out");

answer((i) => ({ ok: true, status: 200, json: () => hang(i.signal) }));
const stalled = await failure(() => enrichWithXai("hello", KEY, { timeoutMs: 20 }));
ok(stalled && stalled.code === "timeout", "an answer whose body stalls times out too");

{
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => {
    const t = { ms, cleared: false };
    timers.push(t);
    return t;
  };
  globalThis.clearTimeout = (t) => {
    if (t) t.cleared = true;
  };
  answer(() => reply(completed));
  await enrichWithXai("hello", KEY);
  await failWith({}, 500);
  globalThis.setTimeout = set;
  globalThis.clearTimeout = clear;
  ok(timers.length === 2 && timers.every((t) => t.ms === insights.XAI_TIMEOUT_MS && t.cleared), "every request gets the timeout and clears it afterwards");
}

/* ---------- a rejected key ---------- */

const rejected = [
  ["400 incorrect key", { code: "invalid-argument", error: "Incorrect API key provided. You can obtain an API key from https://console.x.ai." }, 400],
  ["400 older wording", { code: "Client specified an invalid argument", error: "Incorrect API key provided: xa***ey. You can obtain an API key from https://console.x.ai." }, 400],
  ["401", { code: "unauthenticated:bad-credentials", error: "Bad credentials." }, 401],
  ["401 without a body", "", 401],
];
for (const [name, payload, status] of rejected) {
  const err = await failWith(payload, status);
  const line = enrichProblem(err);
  ok(err && err.code === "bad-key", `${name} is a rejected key`);
  ok(/xAI rejected your API key/.test(line) && /Settings/.test(line) && /on-device insight/.test(line), `${name} says what happened and what to do (${line})`);
  ok(!line.includes("***") && !line.includes(KEY), `${name} does not repeat the key`);
}

const before = asked.length;
const missing = await failure(() => enrichWithXai("hello", "  "));
ok(missing && missing.code === "no-key", "no key, no request");
const mangled = await failure(() => enrichWithXai("hello", "xai-abc def\u201c"));
ok(mangled && mangled.code === "bad-key", "a key that cannot be sent is a rejected key");
ok(asked.length === before, "neither reaches the network");

/* ---------- other failures ---------- */

const generic = "Enrich did not work. Showing the on-device insight.";
const cases = [
  [{ code: "invalid-argument", error: "Argument not supported on this model" }, 400, "api-400"],
  [{ code: "permission-denied", error: "Your API key is blocked." }, 403, "no-access"],
  [{ code: "permission-denied", error: "Your team does not have any credits or licenses yet." }, 403, "no-credits"],
  [{ code: "resource-exhausted", error: "Your team has either used all available credits or reached its monthly spending limit." }, 429, "no-credits"],
  [{ code: "not-found", error: "The model grok-4.7 does not exist or your team does not have access to it." }, 404, "no-model"],
  [{ code: "slow_down", error: "Too many requests" }, 429, "busy"],
  ["<html>bad gateway</html>", 502, "api-502"],
  ["not json", 200, "empty"],
  [{ status: "completed", output: [{ type: "reasoning", summary: [] }] }, 200, "empty"],
  [{ ...completed, status: "incomplete" }, 200, "cut-off"],
];
for (const [payload, status, code] of cases) {
  const err = await failWith(payload, status);
  ok(err && err.code === code, `${status} ${JSON.stringify(payload).slice(0, 50)} is ${code} (${err && err.code})`);
}
answer(() => {
  throw new TypeError("Failed to fetch");
});
const offline = await failure(() => enrichWithXai("hello", KEY));
ok(offline && offline.code === "offline" && /Could not reach xAI/.test(enrichProblem(offline)), "no network says xAI could not be reached");

ok(enrichProblem(new Error("boom")) === generic && enrichProblem(null) === generic && enrichProblem({ code: "toString" }) === generic, "anything else gets the general message");
for (const code of ["bad-key", "no-access", "no-credits", "no-model", "busy", "timeout", "offline"]) {
  const line = enrichProblem({ code });
  ok(line !== generic && /^[\x20-\x7e]+$/.test(line), `${code} has its own plain message`);
}

globalThis.fetch = realFetch;

const main = await readFile(path.join(root, "public/assets/app/main-v400.js"), "utf8");
ok(/toast\(enrichProblem\(err\)/.test(main), "the app shows that message");
ok(/Mood: golden hour/.test(insights.localInsight({ dataset: { body: "over the ocean" } })), "on-device insights still work");

if (fails.length) {
  console.error("INSIGHTS FAIL\n" + fails.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log("INSIGHTS OK");
