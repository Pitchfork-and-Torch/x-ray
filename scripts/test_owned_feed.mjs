#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(path.join(root, "public/assets/app/owned-feed.js")).href);
const { parseFeedText, mergeFeed, sanitizeText, withUniqueIds, MAX_FEED_CARDS } = mod;

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const sample = parseFeedText(
  JSON.stringify([{ name: "Ada", handle: "@ada", body: "hello room", az: 4, el: 1, plane: "near" }]),
);
ok(sample.ok && sample.cards[0].body === "hello room", "json card");
ok(sample.cards[0].handle === "@ada", "handle");
ok(sample.cards[0].plane === "near", "plane");

const tweets = parseFeedText(
  'window.YTD.tweets.part0 = [{ "tweet": { "full_text": "hello room", "favorite_count": "3", "retweet_count": "1" } }];',
);
ok(tweets.ok && tweets.cards[0].body === "hello room", "tweets.js");
ok(String(tweets.cards[0].likes) === "3", "likes");

const html = parseFeedText("<html><script>alert(1)</script><body>nope</body></html>");
ok(!html.ok && html.error === "html", "reject html");

const scriptOnly = parseFeedText(JSON.stringify([{ handle: "@a", body: "<script>alert(1)</script>" }]));
ok(!scriptOnly.ok, "reject script-only card");

const stripped = sanitizeText("keep <script>alert(1)</script> this");
ok(stripped === "keep this" && !stripped.includes("<script"), "strip script");

const url = parseFeedText("https://x.com/suddenlyjon");
ok(!url.ok && url.error === "network-url", "reject network url");

const many = Array.from({ length: 100 }, (_, i) => ({ handle: "@h" + i, body: "card " + i }));
const capped = parseFeedText(JSON.stringify(many));
ok(capped.ok && capped.truncated && capped.cards.length === MAX_FEED_CARDS, "cap 80");

const big = parseFeedText("x".repeat(400 * 1024 + 1));
ok(!big.ok && big.error === "too-large", "reject 400kb");

const merged = mergeFeed(
  [{ handle: "@a", body: "one" }],
  [
    { handle: "@a", body: "one" },
    { handle: "@b", body: "two" },
  ],
  "merge",
);
ok(merged.length === 2, "merge dedupe");
ok(mergeFeed([{ handle: "@a", body: "one" }], [{ handle: "@b", body: "two" }], "replace").length === 1, "replace");

// Two imports can both number their cards from zero. Every card still needs its own id.
const twice = mergeFeed(
  [{ id: "card-0", handle: "@a", body: "one" }],
  [{ id: "card-0", handle: "@b", body: "two" }, { id: "card-0", handle: "@c", body: "three" }],
  "merge",
);
ok(new Set(twice.map((c) => c.id)).size === 3, "ids unique after merge");
ok(twice[0].id === "card-0", "first card keeps its id");
const idless = withUniqueIds([{ body: "x" }, { body: "y" }]);
ok(idless[0].id !== idless[1].id && idless.every((c) => c.id), "cards without ids get one");
ok(withUniqueIds(null).length === 0, "unique ids of nothing");
const full = Array.from({ length: MAX_FEED_CARDS }, (_, i) => ({ id: "k" + i, handle: "@h" + i, body: "b" + i }));
ok(mergeFeed(full, [{ id: "new", handle: "@new", body: "late" }], "merge").length === MAX_FEED_CARDS, "merge respects the cap");

// One bad line does not cost the rest of the file.
const lines = parseFeedText(
  ['{"name":"A One","handle":"a1","body":"alpha"}', '{"handle":"@b2","text":"beta"},', "not json", '{"handle":"c","body":"gamma"}'].join("\r\n"),
);
ok(lines.ok && lines.cards.length === 3 && lines.skipped === 1, "ndjson skips a bad line");
ok(lines.cards[0].handle === "@a1" && lines.cards[1].body === "beta", "ndjson fields");
ok(!parseFeedText("just some words\nand more words\n{\"body\":\"x\"}").ok, "mostly prose is not ndjson");
const noText = parseFeedText(JSON.stringify([{ handle: "@a", body: "kept" }, { handle: "@b" }, 7]));
ok(noText.ok && noText.cards.length === 1 && noText.skipped === 2, "entries without text are counted");
ok(parseFeedText("\uFEFF" + JSON.stringify([{ body: "bom" }])).ok, "byte-order mark is ignored");

// Markdown the way people keep notes.
const md = parseFeedText(
  ["- @ada: first", "* **@lin** - second", "1. @kit: third", "@sol: fourth", "+ no handle here", "", "## @dee", "Heading text", "on two lines", "", "## Not a handle", "ignored"].join("\n"),
);
ok(md.ok && md.cards.length === 6, "markdown shapes: " + (md.cards || []).length);
ok(md.cards[0].handle === "@ada" && md.cards[0].body === "first", "bullet with handle");
ok(md.cards[1].handle === "@lin" && md.cards[1].body === "second", "bold handle with dash");
ok(md.cards[2].handle === "@kit" && md.cards[3].handle === "@sol", "numbered and bare lines");
ok(md.cards[4].handle === "@import" && md.cards[4].body === "no handle here", "bullet without handle");
ok(md.cards[5].handle === "@dee" && md.cards[5].body === "Heading text on two lines", "heading with text below");
ok(!parseFeedText("Just a sentence with an @mention in it.").ok, "prose is not a feed");

// Archive text spells out "&"; counts are whole numbers.
const ent = parseFeedText(JSON.stringify([{ handle: "@a", full_text: "R&amp;D &lt;3 &quot;quotes&quot; it&#39;s", favorite_count: "12", retweet_count: "abc" }]));
ok(ent.cards[0].body === 'R&D <3 "quotes" it\'s', "entities decoded: " + ent.cards[0].body);
ok(ent.cards[0].likes === 12 && ent.cards[0].reposts === 0, "counts are numbers");
const sly = parseFeedText(JSON.stringify([{ handle: "@a", body: "&lt;img src=x onerror=alert(1)&gt; hi" }]));
ok(sly.ok && !/<[^>]+>/.test(sly.cards[0].body), "spelled-out tags stay spelled out");
ok(parseFeedText(JSON.stringify([{ body: "x", likes: -4, reposts: { a: 1 } }])).cards[0].likes === 0, "odd counts become zero");

const src = await readFile(path.join(root, "public/assets/app/owned-feed.js"), "utf8");
ok(!src.includes("fetch("), "no fetch");
ok(!src.includes("api.x.com"), "no x api");

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("OWNED FEED OK");
