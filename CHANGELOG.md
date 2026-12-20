# Changelog

## 4.1.0 - Steady Horizon (2026-12-20)

The room holds still, reads clearly, and is easier to use with one thumb. Codename stays Grounded Reality.

### The room

- Cards and pins hold their place as you turn. Sensor readings are smoothed without lag, the view settles exactly on the last reading, and the horizon stays level.
- Pins are drawn exactly where they were placed. A pin that overlaps the feed folds onto a rail beside it instead of covering text.
- Card glass samples the backdrop on the device and darkens just enough to keep body text at 9:1 contrast and secondary text at 4.5:1, over a bright window or a busy street.
- Four demo scenes (Studio, Neon, Dusk, Day) are painted from code as full 360 degree rooms. They work offline and ship no images.
- With "Keep the feed in reach" on, the feed waits at the screen edge when you turn away. Edge tabs and the ring on the Re-anchor button show where pins are.
- Frosted glass steps aside while the view is turning or the feed is scrolling, and returns when it rests. The page behind the room no longer paints or animates.

### Controls

- Walk-safe dock: every control has at least a 44px touch target, including the status chips. Controls tuck away while you scroll.
- A three-step tour on first entry, finished by doing each step. Replay it from Settings. Phones get one short screen explaining motion first.
- Motion access is requested when it is needed. The "Turn on motion" prompt appears only on devices that ask for a tap.
- Desktop: drag to look, drag the feed to scroll, arrow keys to turn. Keys: R re-anchor, P pin, N note, F Feed Bay, L places, S scene, M Moment, Space still, Esc back.
- Toasts offer Undo after removing a pin, a place, a capture, or a feed.
- The landing page shows a small live room, drawn by the same code as the real one.

### Feed Bay

- A preview says how many cards an import will add, how many are already there, and how many entries were skipped, before anything changes.
- The parser skips unreadable NDJSON lines instead of rejecting the file, reads more note formats (`- @ada: text`, `1. @ada - text`, `## @ada` with text below, plain bullets), decodes `&amp;` style text from archives, and accepts files with Windows line endings.
- Filter cards by word or handle. Drop a file on the sheet. Replace, export, or remove the feed, with undo.
- Still local only. This host does not fetch X.

### Place Memory

- With a place open, new pins save into it as you make them.
- Rename a place. Delete one and undo.
- Reopening a place restores its pins. When the device reports a compass heading, the room lines up with the direction it was saved in. Otherwise it opens in front of you.

### Shared Reality

- The room sheet shows each step: waiting for the other device, connecting, connected, lost. A failed connection says why and what usually helps.
- Invite by link, share sheet, or a QR code drawn on the device.
- A shared card may now carry `pinned` (true or false). The allow-list is otherwise unchanged: `parseShare` still drops every key a message type does not use, and still refuses messages that carry camera keys.
- The sheet now says plainly what a pin sends: its position, its handle, and up to 180 characters of its text.
- The signaling worker is unchanged and still stores SDP and ICE only.

### Stills and Moments

- Captures are drawn on the device from the same view as the screen, including the camera image in live mode.
- The gallery has a viewer for stills and Moments, with download, share, and delete with undo.
- Captures stay in this browser's gallery.

### Accessibility and install

- Sheets trap focus, return it to the control that opened them, and close on Esc. The page behind an open room or sheet is inert.
- Reduced motion turns off easing, drift, and scene transitions. High contrast makes cards opaque.
- The service worker caches every module, so an installed copy opens and runs with no network. App shortcuts open the demo, live camera, Places, and Feed Bay.

### For contributors

- `node scripts/serve.mjs` serves `public/` with the production headers. Add `--signal` to run the signaling worker in memory for two-tab pairing.
- New checks: `test_app_shell.mjs` (imports resolve, element ids exist, offline cache is complete, no network calls beyond signaling and the optional xAI request), `test_room_view.mjs`, `test_pose.mjs`, `test_legibility.mjs`, `test_qr.mjs`.
- Removed two unused legacy entry files.

## 4.0.3 - Readable chrome (2026-12-10)

- Muted text and the primary button are easier to read on the dark background.
- Feed Bay and Note fields have labels. The file picker can load the same file again.
- The on-page changelog lists 4.0.2 and 4.0.3. The static Shared Reality answer matches the rest of the page.
- Room-field rules are unchanged. The features card stamp is 4.0.3.

## 4.0.2 - Card refresh (2026-10-11)

The features infographic and the service-worker cache stamp print 4.0.2.
Room-field rules are unchanged from 4.0.1.

## 4.0.1 - Room fields only (2026-10-01)

- Shared Reality `parseShare` keeps only the fields that type uses. Extra keys on a v3 or v4 room message are dropped before the app applies them.
- Anchor, place, ghost, and note cards still pass through `slimCard`. Presence and handles still carry a short handle list. Reactions still carry a card id and a short mark.
- Camera frames still never leave this device. The signaling worker is unchanged and still stores SDP and ICE only.

## 4.0.0 - Grounded Reality (2026-09-24)

- Place Memory: named rooms in IndexedDB (`xray-v3` version 2, store `places`). Gallery stills and Moments are not wiped.
- Feed Bay: local import of JSON, NDJSON, markdown, or an X archive file. This host does not fetch X.
- Shared Reality 3.0: v4 anchors, ghost cards, and reactions on the data channel. v3 presence still accepted. Same-tab BroadcastChannel fallback unchanged.
- Signaling worker still stores SDP and ICE only. Anchors sync only while the data channel is up. No TURN daemon.
- Surface pins, creator notes, and Local Pulse fields for feed, places, room, and signal.
- WebXR plane hit-test is optional and never required. CSS 3D world lock stays the default.

## 3.2.0 - Local Pulse (2026-09-12)

- On-device Local Pulse panel: app version, PWA cache name, camera permission state
- Camera frames still never leave the browser
- Version lockstep test (`scripts/test_version_lockstep.js`)
- Shared Reality join fail-closed: a live Worker 404 is a missing room, not a silent local join
- Signal worker: POST /signal 404s on unknown rooms, monotonic ICE stamps, first answer wins. No X API.
- KV reads omit illegal cacheTtl 0 (Workers KV minimum is 30s) so live GET/POST no longer 500
- Each ICE/answer is its own storage key so a cached list cannot drop the second candidate
- Room signaling uses a Durable Object (RoomHub) so append and poll are strongly consistent. No X API.

## 3.1.1 - Honesty pass (2026-09-01)

- Versions, README, PWA, and AEO/privacy copy match the shipped on-device app
- Copy no longer claims a live X feed, Shared Reality anchor/reaction sync, or "no telemetry"
- Privacy text lists what is not uploaded (camera, photos, motion) and the optional paths that can leave the browser
- Restored missing `applyLocale` export so the ES module graph boots
- Removed dead ES/PT/JA switcher (EN-only while i18n is paused)
- Footer version rot (`v3.0.1`) fixed; PWA cache bumped to 3.1.1
- Root `VERSION` file locked to 3.1.1 with this changelog
- README signal deploy path is repo-relative (no home-directory path)

## 3.1.0 - Across Devices (2026-08-28)

- Live Cloudflare Worker signaling at https://xray-signal.jonbailey.xyz/
- Shared Reality rooms work across phones (SDP + ICE only, 2 hour TTL)
- Same-tab BroadcastChannel fallback unchanged
- Camera and captures still never leave the device

## 3.0.0 - Anchored Reality (2026-07-31)

### Core

- **World lock** using DeviceOrientation / AbsoluteOrientationSensor with iOS permission gesture
- **Re-anchor** control resets spatial origin
- Lock badge: WORLD LOCK / SCROLL DEPTH / CALIBRATING
- Graceful **scroll + pointer parallax** when sensors missing or denied
- **Ambient tint** from live camera average color

### Capture & storage

- Gallery moved to **IndexedDB** (migrates v2 localStorage stills)
- **Moments**: short on-device AR clips via MediaRecorder (2-6s, default 3s)
- Watermark: `X-Ray v3 · on-device`

### Shared Reality 2.0

- Optional WebRTC **data-channel** rooms (handles, presence, reactions)
- Ephemeral invite codes / `?room=CODE`
- Optional `xray-signal` Cloudflare Worker for cross-device SDP; BroadcastChannel local fallback
- No camera/video sharing

### Insights & polish

- Local heuristic insight bubbles (long-press / double-tap)
- Optional **client-only** xAI API key for richer insights
- Pinch to scale depth separation
- Spatial audio cues (off by default)
- Onboarding, What's new, Privacy, Changelog sheets
- ES modules under `public/assets/app/`
- PWA cache bump to v3.0.0

## 2.0.0

- Responsive network host, EN/ES/PT/JA, walk-safe chrome, Demo Reality, local still gallery, PWA shell
