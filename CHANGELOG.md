# Changelog

## 4.2.1 - Steady limits (2027-01-02)

Two fixes. Codename stays Grounded Reality.

### Live X

- The feed endpoint now keeps daily read budgets: 150 posts per person and 600 for the whole site by default, set with `X_USER_DAILY_READS` and `X_GLOBAL_DAILY_READS`. Before, every request from a signed-in visitor went straight to X's paid API.
- Budgets reset at midnight UTC. When one is used up, the endpoint answers `429` without calling X, and the room says when new posts can load. Posts already loaded stay.
- Counts are shared through an optional D1 binding (`X_BUDGET_DB`, recommended) or KV binding (`X_BUDGET_KV`). With neither, each running copy counts in memory. Only counts under a daily keyed hash are kept. See `docs/X_OAUTH_SETUP.md`.
- Fixed the time shown when X asks for a pause. The room read milliseconds as seconds, so it named the wrong time and stopped refreshing by itself until the page was reloaded.

### Insights

- Enrich insight asks `grok-4.7` through the Responses API. The model it used, `grok-2-latest`, is retired. Requests use low reasoning effort, cap the answer at 400 tokens, give up after 60 seconds, and ask xAI not to store them.
- A rejected xAI key now says so and offers a way back to Settings. Timeouts, rate limits, and missing credits have their own messages too.

### Under the hood

- New checks: `test_x_budget.mjs` and `test_insights.mjs`. The browser walk-through also covers a used-up budget and a rejected xAI key.

## 4.2.0 - Daylight (2026-12-20)

See the world through your feed, and put your real feed in it. Codename stays Grounded Reality.

### See-through glass

- The Glass blend slider now does what it says. It runs from ultra-clear (10%) to rich frost (85%) and starts at 40%. In 4.1.0 cards started at 72% and bright scenes pushed them darker whatever the slider said.
- Text shadow: a crisp dark edge behind words, handles, counts, and icons. Posts stay sharp over bright concrete on clear glass, without the card turning into a dark box. The edge strengthens as the scene brightens and the glass thins. On by default.
- Bright-scene auto-tint is now a setting, off by default. With Text shadow on it only nudges the glass; with Text shadow off it darkens until the glass alone carries the text, as 4.1.0 did.
- Ghost mode: no glass at all, posts float as text. One tap on the GHOST chip, or G.
- A Glass button in the room's tools opens the slider and the three toggles without leaving the room. Settings has the same controls, and the two stay in step.
- Clear glass drops its blur, so the world behind a card is sharp, not smeared. Stills and Moments are drawn the same way as the screen.
- High contrast still gives nearly solid cards for harsh light. Turning Ghost mode on turns it off.

### Live X

- Sign in with X and your own home timeline hangs in the room, newest first. Connect X is on the landing page; Live X is a third source in Feed Bay.
- Posts show profile pictures, verified marks, photos and video posters, quoted posts, "Replying to" and "reposted" lines, and reply, repost, and like counts. Tap a post for Open on X.
- Pull down at the top for new posts. Older posts load as you scroll, up to 240. A Top button appears a few screens down.
- Live posts can be pinned like any card, and a pinned live post can be saved in a place.
- Read-only. X-Ray asks X for `tweet.read`, `users.read`, and `offline.access`. It cannot post, like, follow, or read messages.
- The sign-in never reaches page scripts. It lives in an encrypted, `HttpOnly; Secure; SameSite=Lax` cookie. The browser talks only to this site's own `/api/x/` endpoints, which ask X and pass the timeline through without storing it. Pictures load from X's image servers, the only outside image hosts the Content Security Policy allows.
- The last timeline is kept on the device so the room opens at once, and is removed on sign-out. Sign-out also asks X to revoke the session.
- When X asks for a pause, the room says when to try again. When the sign-in has ended, it says so and offers to sign in again.
- Off until the site owner sets it up. Until then Connect X explains what is needed, and Demo Reality, Feed Bay, Places, and Shared Reality work as before. Guests never contact X.
- Setup is `X_CLIENT_ID`, `X_SESSION_SECRET`, and optionally `X_CLIENT_SECRET` in Cloudflare Pages, and the callback URL `https://x-ray.jonbailey.xyz/api/x/callback` in the X Developer Portal. See `docs/X_OAUTH_SETUP.md`.

### Walking

- The live camera comes back by itself after the tab was away, a call came in, or another app took the lens. If it cannot, the room drops to a demo scene and says so, instead of showing a frozen picture.
- Cameras that refuse the preferred size are asked again more loosely.
- The room lays itself out again when the camera picture changes shape, as when the phone turns.
- The screen stays awake while the room is open. Settings: Keep the screen awake. Local Pulse shows whether it is held.

### Releases and caching

- Fixed for good: a cache between the server and the phone could hand a new page an old module, and the app stopped at the first import that no longer matched. 4.1.0 needed a manual cache purge to start.
- The site is now built before it ships (`scripts/build.mjs`, no dependencies, no bundling). The stylesheet and every module go in a folder named after the release and a fingerprint of their contents, such as `/assets/r/4.2.0-1a2b3c4d5e/`. The page names that folder and the modules find each other inside it, so a page can only load the code it was built with.
- Release files are served `immutable` for a year. The page, `/sw.js`, and `/VERSION` are always asked for again.
- The service worker is registered per build. It answers release files from its saved copy, fetches the page fresh, drops older builds, and never intercepts or saves `/api/`.
- A page left open offers Reload when a newer release ships.
- A saved page that outlives its release reloads itself once. Pages saved by 4.1.0 and earlier get the same treatment.
- A missing file is now answered with a real 404 page, never with the app page.
- Deploy Pages runs the checks, builds, and deploys `dist/` together with `functions/`. `deploy.ps1` does the same.

### Under the hood

- `functions/api/x/`: `login` (also `auth`), `callback`, `me` (also `status`), `feed`, and `logout`, as Cloudflare Pages Functions. OAuth 2.0 authorization code with PKCE (S256). Cookies are sealed with AES-256-GCM under a key derived from `X_SESSION_SECRET`. Access tokens renew by themselves.
- The preview server runs the same endpoints. `--mock-x` switches them on against a stand-in for X, and `--dist` serves the built site with its real caching headers.
- New checks: sign-in and token handling, timeline to room cards, the browser side of Live X, the glass model, the built site and its service worker, and a walk through the built site in headless Chrome at 390 x 844 with a stand-in camera. `node scripts/test_all.mjs` runs everything, and a Test workflow runs it on every pull request.
- Removed the unused `public/assets/app.js`.

### Known gaps

- The share image (`og.jpg`) still shows the 4.0.1 artwork and its old line about X.
- Live X shows the first picture or poster of a video; video does not play in the room. Open on X plays it.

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
