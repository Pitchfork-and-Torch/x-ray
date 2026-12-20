#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(path.join(root, "public/assets/app/share-protocol.js")).href);
const {
  parseShare,
  buildAnchors,
  buildPresence,
  buildReaction,
  buildBye,
  buildNoteShare,
  slimCard,
  safeShare,
  ghostsFromMessage,
  MAX_SHARE_BYTES,
} = mod;

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const anchors = buildAnchors({
  peerId: "host1",
  origin: { yaw0: 5, pitch0: 1 },
  placeName: "Desk",
  includeBody: true,
  cards: [{ id: "demo-0", az: 8, el: -2, plane: "near", handle: "@ada", body: "hello" }],
});
const round = parseShare(JSON.stringify(anchors));
ok(round.ok && round.compat === 4, "v4 round trip");
ok(round.msg.cards[0].handle === "@ada" && round.msg.cards[0].az === 8, "v4 card");
ok(round.msg.origin.yaw0 === 5, "v4 origin");

const ghosts = ghostsFromMessage(round.msg);
ok(ghosts.length === 1 && ghosts[0].ghost && ghosts[0].body === "hello", "ghost");

const v3 = parseShare({ v: 3, type: "presence", peerId: "old", handles: ["@a"], t: 1 });
ok(v3.ok && v3.compat === 3, "v3 presence");
ok(parseShare({ v: 3, type: "handles", peerId: "old", handles: ["@a"] }).ok, "v3 handles");
ok(!parseShare({ v: 3, type: "anchor", peerId: "old", cards: [] }).ok, "v3 anchor rejected");

const huge = { v: 4, type: "note", peerId: "p", body: "z".repeat(MAX_SHARE_BYTES + 20) };
ok(parseShare(huge).error === "oversize", "oversize");
ok(parseShare({ v: 4, type: "explode", peerId: "p" }).error === "unknown", "unknown type");
ok(parseShare({ v: 4, type: "anchor", peerId: "p", video: "frame" }).error === "camera", "camera key");
ok(
  parseShare({ v: 4, type: "note", peerId: "p", cards: [{ body: "data:image/png;base64,aaaa" }] }).error ===
    "camera",
  "camera data url",
);

const reaction = parseShare(buildReaction("p2", "demo-0", "✦"));
ok(reaction.ok && reaction.msg.reaction === "✦", "reaction");
ok(parseShare(buildPresence("p2", ["@a"])).ok, "presence build");

const dirty = parseShare({
  v: 4,
  type: "anchor",
  peerId: "p",
  origin: { yaw0: 1, pitch0: 2, token: "nope" },
  cards: [{ id: "c", az: 1, el: 2, plane: "near", handle: "@a", body: "hi", fetch: "https://evil.example" }],
  placeName: "Desk",
  token: "secret",
  url: "https://x.com/example",
  t: 9,
});
ok(dirty.ok, "dirty anchor still parses");
ok(!Object.prototype.hasOwnProperty.call(dirty.msg, "token"), "token dropped");
ok(!Object.prototype.hasOwnProperty.call(dirty.msg, "url"), "url dropped");
ok(!Object.prototype.hasOwnProperty.call(dirty.msg.origin, "token"), "origin extra dropped");
ok(!Object.prototype.hasOwnProperty.call(dirty.msg.cards[0], "fetch"), "card extra dropped");
ok(dirty.msg.cards[0].body === "hi" && dirty.msg.origin.yaw0 === 1, "allowlisted fields kept");
ok(dirty.msg.placeName === "Desk" && dirty.msg.peerId === "p" && dirty.msg.t === 9, "anchor identity kept");

const dirtyV3 = parseShare({ v: 3, type: "presence", peerId: "old", handles: ["@a"], token: "x", t: 1 });
ok(dirtyV3.ok && dirtyV3.compat === 3, "v3 dirty presence");
ok(!Object.prototype.hasOwnProperty.call(dirtyV3.msg, "token"), "v3 extra dropped");
ok(dirtyV3.msg.handles[0] === "@a" && dirtyV3.msg.t === 1, "v3 handles kept");

// A card says whether it holds a spot in the room, and nothing else about itself.
ok(slimCard({ id: "a", pinned: true }).pinned === true, "pinned kept");
ok(slimCard({ id: "a", pinned: "yes" }).pinned === false, "pinned must be a real boolean");
ok(slimCard({ id: "a", source: "note" }).pinned === true, "a note always holds a spot");
ok(
  Object.keys(slimCard({ id: "a", name: "Ada", likes: 9, source: "owned", theme: "rio", insight: "x" })).sort().join() ===
    "az,body,el,handle,id,pinned,plane",
  "a card carries only its allow-listed fields",
);
ok(slimCard({ id: "a", body: "y".repeat(500) }).body.length === 180, "body clipped to 180");

const pinnedRound = parseShare(
  buildAnchors({ peerId: "h", origin: {}, cards: [{ id: "a", az: 1, el: 2, handle: "@a", body: "hi", pinned: true }] }),
);
ok(pinnedRound.ok && pinnedRound.msg.cards[0].pinned === true, "pinned survives the wire");
ok(ghostsFromMessage(pinnedRound.msg)[0].pinned === true, "ghost keeps pinned");

const bye = parseShare(buildBye("p9"));
ok(bye.ok && bye.msg.type === "bye" && bye.msg.peerId === "p9", "bye");
ok(Object.keys(bye.msg).sort().join() === "peerId,t,type,v", "bye carries nothing else");
ok(
  Object.keys(parseShare({ v: 4, type: "bye", peerId: "p", cards: [{ id: "x" }], note: "hi" }).msg).sort().join() ===
    "peerId,t,type,v",
  "bye drops extras",
);

const noteShare = parseShare(buildNoteShare("p3", { id: "n1", az: 3, el: 4, handle: "@local", body: "milk", source: "note" }));
ok(noteShare.ok && noteShare.msg.type === "note" && noteShare.msg.cards[0].body === "milk", "note share");
ok(noteShare.msg.cards[0].pinned === true, "shared note holds a spot");

if (typeof safeShare === "function") {
  ok(safeShare({ v: 4, type: "anchor", peerId: "p", video: "frame" }) == null, "safeShare refuses camera data");
}

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("SHARE PROTOCOL OK");
