#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(
  pathToFileURL(path.join(root, "public/assets/app/webrtc-room.js")).href
);

const { parseRoomId, roomIdFromInput, phaseLabel, joinSignalPath, ROOM_ALPHABET, ROOM_RE } = mod;
const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

ok(parseRoomId("ab23cd") === "AB23CD", "parse lower");
ok(parseRoomId("  ab23cd  ") === "AB23CD", "trim");
ok(parseRoomId("") === null, "empty");
ok(parseRoomId("IIIIII") === null, "I invalid");
ok(parseRoomId("ROOM00") === null, "0 invalid");
ok(parseRoomId("@a,@b") === null, "vector deep link is not a room");
ok(parseRoomId("AB") === null, "too short");
ok(ROOM_RE.test("ABCDEF"), "regex 6");
ok([...ROOM_ALPHABET].every((ch) => ROOM_RE.test(ch.repeat(6))), "alphabet members");

ok(joinSignalPath({ ok: true, status: 200, data: { offer: { type: "offer" } } }) === "offer", "offer path");
ok(joinSignalPath({ ok: false, status: 404, data: { error: "not_found" } }) === "missing", "404 missing");
ok(joinSignalPath({ ok: false, status: 0, data: null }) === "local", "network local");
ok(joinSignalPath({ ok: true, status: 200, data: { offer: null, offline: true } }) === "local", "kv offline local");
ok(joinSignalPath(null) === "local", "null local");
ok(joinSignalPath({ ok: false, status: 500, data: { error: "corrupt" } }) === "local", "500 local");

// People paste whatever they were sent: a code, a spaced code, or the whole link.
ok(roomIdFromInput("ab23cd") === "AB23CD", "bare code");
ok(roomIdFromInput("AB2 3CD") === "AB23CD", "code with a space");
ok(roomIdFromInput("ab2-3cd") === "AB23CD", "code with a dash");
ok(roomIdFromInput("https://x-ray.jonbailey.xyz/?room=AB23CD") === "AB23CD", "invite link");
ok(roomIdFromInput("x-ray.jonbailey.xyz/?demo=1&room=ab23cd#top") === "AB23CD", "link with other parts");
ok(roomIdFromInput("https://x-ray.jonbailey.xyz/") === null, "link without a code");
ok(roomIdFromInput("?room=%3Cscript%3E") === null, "junk in a link");
ok(roomIdFromInput("") === null, "empty input");

for (const phase of ["signaling", "waiting", "connecting", "live", "local", "lost", "failed"]) {
  ok(phaseLabel(phase, "host").length > 0, `label for ${phase}`);
}
ok(phaseLabel("idle") === "", "no label when idle");
ok(phaseLabel("signaling", "guest") !== phaseLabel("signaling", "host"), "guest and host read differently");
// "Connected" is only ever said once the channel is really open.
ok(!/connected/i.test(phaseLabel("waiting")) && !/connected/i.test(phaseLabel("connecting")), "no early connected");

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("WEBRTC ROOM OK");
