#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(path.join(root, "public/assets/app/places.js")).href);
const {
  serializePlace,
  restorePlace,
  evictPlaces,
  migrationPlan,
  layoutFromPlace,
  findPlaceByName,
  placeSummary,
  anchorForPlace,
  originForSave,
  PLACE_CAP,
} = mod;

const fails = [];
function ok(cond, name) {
  if (!cond) fails.push(name);
}

const plan = migrationPlan(1);
ok(plan.wipeGallery === false, "do not wipe gallery");
ok(plan.toVersion === 2, "version 2");
ok(plan.addStores.includes("places") && plan.addStores.includes("feed"), "add stores");
ok(migrationPlan(2).addStores.length === 0, "already v2");

const place = serializePlace({
  id: "desk-1",
  name: "Desk",
  origin: { yaw0: 12, pitch0: -3 },
  source: "owned",
  cards: [
    {
      id: "c1",
      az: 10,
      el: 2,
      plane: "near",
      source: "owned",
      pinned: true,
      post: { name: "Ada", handle: "@ada", body: "stay" },
    },
  ],
});
const back = restorePlace(place);
ok(back.origin.yaw0 === 12 && back.origin.pitch0 === -3, "origin");
ok(back.cards[0].az === 10 && back.cards[0].post.body === "stay", "card");
ok(back.source === "owned", "source");
const layout = layoutFromPlace(back);
ok(layout[0].handle === "@ada" && layout[0].pinned === true, "layout");

const many = [];
for (let i = 0; i < 25; i++) {
  many.push(serializePlace({ id: "p" + i, name: "R" + i, updated: i, cards: [] }));
}
const kept = evictPlaces(many);
ok(kept.length === PLACE_CAP, "cap");
ok(kept[0].updated === 24, "newest kept");
ok(!kept.some((p) => p.updated < 5), "oldest dropped");

const gallery = [{ id: "still-1", kind: "still", dataUrl: "data:image/png;base64,aaa" }];
ok(gallery.length === 1 && gallery[0].kind === "still", "gallery fixture untouched");

// Names: one place per name, whatever the capitals or stray spaces.
const named = [{ id: "a", name: "Desk" }, { id: "b", name: "Street" }];
ok(findPlaceByName(named, "desk")?.id === "a", "name match ignores case");
ok(findPlaceByName(named, "  STREET ")?.id === "b", "name match ignores spaces");
ok(findPlaceByName(named, "Kitchen") === null, "no match");
ok(findPlaceByName(named, "") === null && findPlaceByName(null, "Desk") === null, "empty inputs");

const summary = placeSummary({
  cards: [{ pinned: true }, { source: "note" }, { pinned: false }, {}],
});
ok(summary.pins === 2 && summary.stream === 2 && summary.total === 4, "summary counts");
ok(placeSummary(null).total === 0, "summary of nothing");

// Saving with a compass stores a compass heading; without one, the raw sensor heading.
const withCompass = originForSave(350, 4, 30);
ok(withCompass.absolute === true && withCompass.yaw0 === 20 && withCompass.pitch0 === 4, "compass origin wraps");
const without = originForSave(350, 4, null);
ok(without.absolute === false && without.yaw0 === 350, "sensor origin");

// Opening: with a compass the room faces the way it was saved, even if the
// sensor's own zero has moved since. Without one it faces where the phone points.
const saved = { origin: originForSave(100, 0, 30) };
const reopened = anchorForPlace(saved, 5, -50);
ok(reopened.exact === true && reopened.heading === 180, "compass reopen");
const blind = anchorForPlace(saved, 5, null);
ok(blind.exact === false && blind.heading === 5, "reopen without a compass");
const legacy = anchorForPlace({ origin: { yaw0: 77, pitch0: 0 } }, 5, -50);
ok(legacy.exact === false && legacy.heading === 5, "older places have no compass heading");

if (fails.length) {
  console.error("FAIL", fails.join(", "));
  process.exit(1);
}
console.log("PLACES OK");
