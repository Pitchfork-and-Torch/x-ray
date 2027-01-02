import { state } from "./state.js";

const MOODS = [
  { re: /neon|night|led|dark/i, label: "nocturnal" },
  { re: /ocean|water|horizon|gold/i, label: "golden hour" },
  { re: /market|pulse|rhythm|city/i, label: "urban energy" },
  { re: /fog|low|haze|desert/i, label: "soft atmosphere" },
  { re: /lock|anchor|spatial|room/i, label: "spatial coaching" },
];

export function localInsight(card) {
  const body = card?.dataset?.body || card?.querySelector?.(".post-body")?.textContent || "";
  const base = card?.dataset?.insight || "";
  const tips = [];

  let mood = "neutral";
  for (const m of MOODS) {
    if (m.re.test(body)) {
      mood = m.label;
      break;
    }
  }
  tips.push(`Mood: ${mood}.`);

  const luma = state.ambient.luma;
  if (state.mode === "live") {
    if (luma > 0.55) tips.push("Bright scene. The glass has darkened so text stays readable.");
    else if (luma < 0.18) tips.push("Low light. The glass is running clear.");
    else tips.push("Mid light. The glass tint is matching the room.");
  } else {
    tips.push("Demo scene. Switch to Live to match your own room.");
  }

  if (state.view.mode === "world") {
    tips.push("World lock is on. Re-anchor after you change rooms.");
  } else {
    tips.push("Drag to look around. Turn on motion on a phone to hold cards in the room.");
  }

  if (base) tips.push(base);
  return tips.join(" ");
}

/* ---------- optional Enrich, with the visitor's own xAI key ---------- */

export const XAI_URL = "https://api.x.ai/v1/responses";
/** The generally available model xAI recommends for text. */
export const XAI_MODEL = "grok-4.7";
/** Two sentences need little thought. The model's own default is "high", which is slower and costs more. */
export const XAI_EFFORT = "low";
/** Caps the visible answer on this model; thinking is not counted. Room to spare above two sentences. */
export const XAI_MAX_TOKENS = 400;
/** Long enough for a short answer at low effort, short enough that nobody waits on a stuck request. */
export const XAI_TIMEOUT_MS = 60000;

const FALLBACK = "Showing the on-device insight.";
const PROBLEMS = {
  "no-key": "Save an xAI key first. It stays in this browser.",
  "bad-key": `xAI rejected your API key. Check it or save a new one in Settings. ${FALLBACK}`,
  "no-access": `xAI refused this API key. Check its permissions and credits in the xAI console. ${FALLBACK}`,
  "no-credits": `Your xAI account is out of credits or at its spending limit. ${FALLBACK}`,
  "no-model": `This xAI key cannot use ${XAI_MODEL}. Check the key's model access in the xAI console. ${FALLBACK}`,
  busy: `xAI is busy or this key hit its rate limit. Try again in a minute. ${FALLBACK}`,
  timeout: `xAI took too long to answer. ${FALLBACK}`,
  offline: `Could not reach xAI. ${FALLBACK}`,
};

function problem(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

/** What to tell the visitor when Enrich fails. Never repeats what the API said, which can quote part of a key. */
export function enrichProblem(err) {
  const code = err && typeof err.code === "string" ? err.code : "";
  return Object.prototype.hasOwnProperty.call(PROBLEMS, code) ? PROBLEMS[code] : `Enrich did not work. ${FALLBACK}`;
}

async function problemFor(res) {
  let said = "";
  try {
    said = (await res.text()).slice(0, 2000);
  } catch (_) {}
  if (res.status === 401) return "bad-key";
  // xAI answers an incorrect key with 400, the same status as a malformed request.
  if (res.status === 400 && /api[ _-]?key|credential|unauthenticated/i.test(said)) return "bad-key";
  if ([400, 402, 403, 429].includes(res.status) && /credits|spending limit/i.test(said)) return "no-credits";
  if (res.status === 402) return "no-credits";
  if (res.status === 403) return "no-access";
  if (res.status === 404) return "no-model";
  if (res.status === 429) return "busy";
  return "api-" + res.status;
}

/** The answer's text. Reasoning items come first in `output` and are skipped. */
function answerText(data) {
  const parts = [];
  for (const item of Array.isArray(data?.output) ? data.output : []) {
    if (item?.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (part?.type === "output_text" && typeof part.text === "string") parts.push(part.text);
    }
  }
  return parts.join("").trim();
}

export async function enrichWithXai(text, apiKey, { timeoutMs = XAI_TIMEOUT_MS } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) throw problem("no-key");
  // A key with spaces or odd characters inside cannot be sent as a header.
  if (!/^[\x21-\x7e]+$/.test(key)) throw problem("bad-key");

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetch(XAI_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: stop.signal,
        body: JSON.stringify({
          model: XAI_MODEL,
          reasoning: { effort: XAI_EFFORT },
          max_output_tokens: XAI_MAX_TOKENS,
          temperature: 0.7,
          top_p: 0.95,
          store: false, // one question, one answer: nothing to keep for a later turn
          input: [
            {
              role: "system",
              content:
                "You write one short private on-device insight bubble for an AR social feed (max 2 sentences). No preamble.",
            },
            {
              role: "user",
              content: `Post: ${text}\nContext: X-Ray mixed reality feed, privacy-first.`,
            },
          ],
        }),
      });
    } catch (_) {
      throw problem(stop.signal.aborted ? "timeout" : "offline");
    }
    if (!res.ok) {
      const code = await problemFor(res);
      throw problem(stop.signal.aborted ? "timeout" : code);
    }
    let data;
    try {
      data = await res.json();
    } catch (_) {
      throw problem(stop.signal.aborted ? "timeout" : "empty");
    }
    if (data?.status === "incomplete") throw problem("cut-off");
    const out = answerText(data);
    if (!out) throw problem("empty");
    return out;
  } finally {
    clearTimeout(timer);
  }
}
