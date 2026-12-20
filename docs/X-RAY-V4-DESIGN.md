# X-Ray 4.0 Grounded Reality

Addendum to v3. v3 shipped CSS 3D world lock. v4 does not revisit Three.js.

## What shipped

- Place Memory in IndexedDB database `xray-v3` version 2, store `places`. Gallery store is not wiped.
- Feed Bay store `feed`. Import is local. No social API.
- Shared Reality application messages `v: 4` (anchors, reactions, notes, ghosts) over the existing data channel and same-tab BroadcastChannel. `v: 3` presence, handles, and reactions are still accepted.
- `parseShare` returns only the fields that type uses (peer id, time, handles, origin, slim cards, place name, card id, reaction). Extra keys are dropped. Camera keys still fail the message.
- Surface pins, creator notes, Local Pulse fields, optional WebXR hit-test when the browser has `immersive-ar`.

## Invariants

- No accounts. No TURN daemon. No camera upload.
- This host does not fetch X.
- Signaling worker still stores SDP and ICE only (2 hour TTL). It rejects application anchor posts.
- Anchors sync only while the data channel is up. NAT may block rooms.
- WebXR is optional. CSS 3D remains the default. This is not SLAM and not a 3D scan.
- Places store orientation-relative `az` / `el` / `plane` plus an origin yaw and pitch.

## Place

```
Place { id, name, created, updated, origin: { yaw0, pitch0 }, cards, source }
card { id, az, el, plane, source, pinned, post }
```

Cap 20 places. Oldest updated record is dropped. Deep links: `/?place=ID`, `/?places=1`.

## Deep links kept

`/?demo=1` `/?xray=1` `/?room=CODE` `/?room=@a,@b` `/?lock=0` `/?whatsnew=1`

Added: `/?feed=owned` `/?import=1`. `/?xr=1` only reveals plane hit-test when the browser supports it.

## 4.1.0 addendum: Steady Horizon

No change to the invariants above.

- View: `sensors/fusion.js` turns orientation events into one view (`yaw`, `pitch`, `roll`, and a mode of `world`, `look`, or `static`). Readings pass a One Euro filter. When events stop, the view keeps easing to the last raw reading so it settles exactly. Everything drawn reads that one view.
- Projection: demo scenes use a linear angle-to-pixel map; live camera uses a rectilinear lens map that assumes a typical phone camera (66 degrees across the long side), so pins sit still against the video. Pins are drawn at their stored direction with no parallax gain. Stream cards keep depth parallax by plane.
- Legibility: `ambient.js` samples the backdrop a few times a second on the device and `render/legibility.js` picks the glass opacity that keeps body text at 9:1 and secondary text at 4.5:1 (WCAG 2 contrast). Samples are not kept.
- Demo scenes are painted from code into a 360 degree canvas. No image files.
- Shared Reality: `slimCard` may carry `pinned` (boolean, strictly typed). Allowed card keys are `az`, `body` (180 characters), `el`, `handle`, `id`, `pinned`, `plane`. Nothing else changed in the allow-list. The worker is untouched.
- Place Memory: while a place is open, the working layout autosaves into it. Schema unchanged.
- Feed Bay: parsing is more tolerant (bad NDJSON lines are skipped and counted, more markdown shapes, entity decoding). Still local. Schema unchanged.
- Offline: the service worker precaches every module. Page and module requests are network-first with a cache fallback, so a new release is picked up on the next online visit.
- Deep link added: `/?scene=studio|neon|dusk|day`.

## Out of scope

Live X fetch, accounts, TURN, a bundler, React, a Three.js port, visual SLAM, locale fan-out, and deploying from this change unless asked.
