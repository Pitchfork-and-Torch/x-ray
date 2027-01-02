# X-Ray 4.2.1 - Grounded Reality

![The X-Ray demo room: a feed of glass cards hanging in a painted studio, with two pinned cards on the walls.](docs/room.jpg)

**Your posts. Your room. On this device.**

Spatial posts over live camera, on this device. Float your own live X home timeline or a feed file you already have, save the layout as a Place, and share anchors with another phone. Camera frames and captures are not uploaded. Signing in to X is optional and read-only; guests never contact X.

- **Live:** https://x-ray.jonbailey.xyz/
- **Signaling:** https://xray-signal.jonbailey.xyz/
- **Original experimental app:** https://x-ray.grok.me/
- **Concept:** [@suddenlyjon](https://x.com/suddenlyjon)
- **License:** MIT
- **Version:** 4.2.1 (`VERSION` + [CHANGELOG.md](./CHANGELOG.md))

## What's new in 4.2.1

Live X keeps to daily read budgets, one per person and one for the whole site, and says when new posts can load. Enrich insight uses a current Grok model and explains a rejected xAI key. Full notes in [CHANGELOG.md](./CHANGELOG.md).

## What's new in 4.2.0

Daylight. See the world through your feed, and put your real feed in it.

- **See-through glass.** The Glass blend slider now truly runs from ultra-clear (10%) to rich frost (85%), and starts at an airy 40%. Nothing overrides it.
- **Text shadow.** A crisp dark edge behind words, handles, and icons keeps posts sharp over bright concrete, without turning cards into dark boxes. On by default; switch it off in Settings or the Glass panel.
- **Bright-scene auto-tint** is now a choice, and off to begin with. Turn it on and the glass darkens a little in bright light.
- **Ghost mode.** One tap on the GHOST chip (or G) drops the glass entirely: posts float over the world as text.
- **Live X.** Sign in with X and your own home timeline floats in the room, newest first: profile pictures, photos and video posters, quoted posts, reply and repost lines, counts, and Open on X. Pull down for new posts; older ones load as you scroll. Read-only. See [Live X](#live-x).
- **Steadier walks.** The camera picture comes back by itself after a call or a trip to another app, the screen stays awake while the room is open, and a Top button appears a few screens down.
- **No more stale releases.** Every release's code now ships in a folder of its own, so no cache can hand a new page an old module. See [Releases and caching](#releases-and-caching).

Camera frames and captures still never leave the device. Full notes in [CHANGELOG.md](./CHANGELOG.md).

## What's new in 4.1.0

Steady Horizon. The room holds still, reads clearly, and is easier to use with one thumb.

- Cards and pins hold their place as you turn, and the view settles exactly where you stop.
- Card glass adapts to what is behind it, so text stays readable over a bright window or a busy street.
- Four painted demo scenes work offline. The landing page shows a small live room.
- Walk-safe dock with full-size touch targets, a three-step first-run tour, and Undo on every delete.
- Feed Bay previews an import before it happens and reads more file shapes.
- Place Memory saves new pins as you make them. Places can be renamed.
- Shared Reality shows each pairing step and offers a QR invite. The field allow-list is unchanged apart from one `pinned` flag.
- Installed copies run fully offline.

Camera frames and captures still never leave the device. Full notes in [CHANGELOG.md](./CHANGELOG.md).

## What's new in 4.0.3

Muted text and the primary button are easier to read. Feed Bay and Note fields have labels. The on-page changelog includes this version. Room-field rules are unchanged.

## What's new in 4.0.2

The features card and cache stamp print 4.0.2. Room-field rules are unchanged from 4.0.1.

## What's new in 4.0.1

Room messages keep only the fields that type uses. A peer cannot attach an extra key and have this app keep it. Cards still go through the short card shape. Camera frames still never leave this device. The signaling worker is unchanged.

## What's new in 4.0.0

Grounded Reality.

- Place Memory keeps orientation-relative pins on this device. Not a 3D scan.
- Feed Bay imports JSON, NDJSON, markdown, or an X archive file you already have.
- Shared Reality sends anchors, ghost cards, and reactions while the data channel is up. The signaling worker still stores SDP and ICE only.
- Pins, notes, and a wider Local Pulse. WebXR hit-test is optional.

## What's new in 3.2.0

Local Pulse: an on-device diagnostics strip (version, cache, camera permission). Camera frames still never leave this browser.

## What's new in 3.1.1

Honesty pass only. No new product features.

- Versions, README, PWA, and AEO/privacy copy match the shipped app
- This host does not fetch X
- Shared Reality copy lists what the data channel actually sends (SDP/ICE, presence, handle labels)
- Privacy copy states what is not uploaded, and the optional paths that can leave the browser
- Missing `applyLocale` export restored so the module graph boots (EN only; locale fan-out still paused)
- Stale footer `v3.0.1` and dead ES/PT/JA switcher removed

## What's new in v3.1

- **Across Devices** - Shared Reality rooms signal through `xray-signal.jonbailey.xyz`
- Poll cursor so ICE candidates are not replayed
- Guest-first, no accounts, no TURN daemon

## What's new in v3

- **Anchored Reality** - device orientation locks the depth stack into the room
- **Re-anchor** - reset origin when you change locations
- **Moments** - short local AR video clips (plus stills)
- **IndexedDB gallery** - larger local library; migrates v2 captures
- **Shared Reality** - ephemeral data-channel rooms (no camera share)
- **Ambient tint** - cards pick up room lighting from the camera
- **Optional client-side xAI key** for richer private insights

See [CHANGELOG.md](./CHANGELOG.md) and design notes in [docs/X-RAY-V3-DESIGN.md](./docs/X-RAY-V3-DESIGN.md).

## Privacy

This site does **not** upload:

- Camera frames (`getUserMedia` stays in the tab)
- Motion / orientation
- Gallery stills or Moments
- Imported posts and place memory

Guests never contact X. The page asks this site whether sign-in is switched on, and that is all.

What can leave the browser:

- Sign in with X, only if you choose it. The sign-in is kept in an encrypted cookie that page scripts cannot read. This site asks X for your home timeline and passes it to your browser without storing it. The server keeps only a count of that day's reads, under a keyed hash that changes daily, to enforce the read budgets. Pictures in the timeline load from X's image servers. The last timeline is kept on the device so the room opens quickly, and is removed on sign-out. X-Ray asks for read access only: it cannot post, like, follow, or read messages.

- Shared Reality: SDP and ICE to set up the connection. While a room is connected, pin positions, handle labels, up to 180 characters of each pin's text, and reactions go to the other device (never video). Anchors sync only while the data channel is up. NAT may block rooms. No TURN server.
- Optional Enrich: post text to `api.x.ai` only if you paste a key and tap Enrich
- Visit counts on `hits.jonbailey.xyz` (page loads, not camera)

No account is needed. No TURN daemon. Signaling stores SDP and ICE only (2 hour TTL).

Every Shared Reality message passes an allow-list that keeps only the fields its type uses. The [room fields card](docs/infographic.png) lists them; since 4.1.0 a shared card may also carry a `pinned` flag.

## Live X

Connect X on the landing page, or Live X in Feed Bay, signs a visitor in with X and hangs their home timeline in the room.

It is off until the site owner sets it up. Until then Connect X explains what is needed, and everything else works as before. Setup is three values in Cloudflare Pages and one callback URL in the X Developer Portal:

| Where | Name | Value |
|-------|------|-------|
| X Developer Portal | Callback URI | `https://x-ray.jonbailey.xyz/api/x/callback` |
| Cloudflare Pages | `X_CLIENT_ID` | The X app's OAuth 2.0 Client ID |
| Cloudflare Pages | `X_CLIENT_SECRET` | The X app's OAuth 2.0 Client Secret. Only for a confidential client ("Web App, Automated App or Bot") |
| Cloudflare Pages | `X_SESSION_SECRET` | A random string of your own, 32 characters or more |

Step by step, with how it works and how to try it locally: [docs/X_OAUTH_SETUP.md](./docs/X_OAUTH_SETUP.md).

Sign-in is OAuth 2.0 with PKCE, handled by Cloudflare Pages Functions in `functions/api/x/`. The browser only ever talks to this site's own `/api/x/` endpoints, never to X's API, and no credential is ever in page scripts.

X charges per post, so the feed is capped at 150 posts a day per person and 600 for the whole site unless `X_USER_DAILY_READS` and `X_GLOBAL_DAILY_READS` say otherwise. Bind a D1 database as `X_BUDGET_DB` so the cap holds across Cloudflare. See [Daily read budgets](./docs/X_OAUTH_SETUP.md#daily-read-budgets).

## Quick start

Nothing to install. With Node 20 or later (22 for the headless browser check):

```powershell
node .\scripts\serve.mjs
```

Then open http://127.0.0.1:8788/. The preview server sends the same headers as production, including the Content Security Policy. Camera and motion sensors need a secure context: `localhost` counts, and a phone on your network needs HTTPS.

To try Shared Reality between two tabs or two browsers on one machine without deploying anything:

```powershell
node .\scripts\serve.mjs --signal
```

That runs the signaling worker in memory next to the site.

To try Sign in with X with no X account and no network:

```powershell
node .\scripts\serve.mjs --mock-x
```

That switches the `/api/x/` endpoints on against a stand-in for X. Without it they answer "not set up", as an unconfigured deployment does.

Deploy Pages:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy.ps1
```

That builds the site into `dist/` and deploys it together with `functions/`. Pushing to `main` does the same through the Deploy Pages workflow, after running the checks.

## Releases and caching

The app is plain ES modules that import each other by relative path. If those files kept the same address from release to release, any cache between the server and the phone could hand a new page an old module, and the app would stop at the first import that no longer matched.

So the site is built before it ships:

```powershell
node .\scripts\build.mjs
```

The build has no dependencies and does not bundle or rewrite code. It copies `public/` to `dist/` and moves the stylesheet and every module into a folder named after the release and a fingerprint of their contents:

```
/assets/r/4.2.0-1a2b3c4d5e/styles.css
/assets/r/4.2.0-1a2b3c4d5e/app/main-v400.js
```

The page names that folder, and the modules find each other inside it. A page can therefore only load the code it was built with. A new release is a new folder, so nothing cached from an older one can be picked up, and release files are served as `immutable` for a year. The page itself, `/sw.js`, and `/VERSION` are always asked for again.

The service worker is registered per build, answers release files from its saved copy, fetches the page fresh, drops older builds, and never touches `/api/`. A page left open offers Reload when a newer release ships. A saved page that outlives its release reloads itself once.

`node .\scripts\serve.mjs --dist` serves the built site with its real caching headers.

### Shared Reality signaling

Cross-device rooms use the Worker in `workers/signal/` (live at https://xray-signal.jonbailey.xyz/).

```powershell
powershell -ExecutionPolicy Bypass -File .\workers\signal\deploy.ps1
```

Set the worker URL in `public/index.html` meta `xray-signal`. Without it, same-browser tabs still work via BroadcastChannel. The worker stores SDP and ICE only (2 hour TTL). No camera media.

## Tests

From the repository root:

```powershell
node .\scripts\test_all.mjs
```

That runs every `scripts/test_*` file. Each can also be run by itself. They need no dependencies and no deploy.

| Check | What it covers |
|-------|----------------|
| `test_version_lockstep.js` | The version is the same everywhere it is written |
| `test_app_shell.mjs` | Modules and page fit together, the offline list is complete, and the browser never talks to X's API |
| `test_build.mjs` | The built site: one folder per release, caching headers, and the service worker's rules |
| `test_legibility.mjs` | Glass blend, Text shadow, auto-tint, and Ghost mode |
| `test_x_oauth.mjs` | Sign in with X: PKCE, sealed cookies, token exchange and renewal, sign-out |
| `test_x_feed.mjs` | Turning X's timeline into room cards, paging, rate limits |
| `test_x_budget.mjs` | Daily read budgets for the live feed, in memory, KV, and D1 (D1 needs Node 22.13 or later) |
| `test_x_client.mjs` | The browser side of Live X, run against the real endpoints and a stand-in for X |
| `test_insights.mjs` | Enrich insight: the xAI model, limits, timeout, and error messages |
| `test_pose.mjs`, `test_room_view.mjs` | Sensor and projection maths |
| `test_share_protocol.mjs`, `test_webrtc_room.mjs`, `test_signal_worker.mjs` | Room-field parsing, room codes, the signaling worker |
| `test_owned_feed.mjs`, `test_places.mjs`, `test_qr.mjs` | Feed import, places, the QR encoder |
| `test_browser.mjs` | A walk through the built site in headless Chrome |

`test_browser.mjs` opens the site the way a phone would: a 390 x 844 touch screen with a stand-in camera showing bright concrete. It checks that nothing is logged to the console, measures on screen that clear glass lets the scene through while words keep a bright face and a dark edge, walks Connect X when sign-in is not switched on, completes a sign-in against a stand-in for X, ships a second release under an open page, and opens the room with the server gone. It needs Chrome or Chromium (set `CHROME_BIN` if it is somewhere unusual) and is skipped when there is none. Add `--shots DIR` to keep screenshots, or `--no-browser` to `test_all.mjs` to leave it out.

The Test workflow runs all of this on every pull request.

## Deep links

| URL | Effect |
|-----|--------|
| `/?demo=1` | Open Demo Reality |
| `/?xray=1` | Open stage (live camera preferred) |
| `/?room=CODE` | Join Shared Reality room |
| `/?room=@a,@b` | Seed vector handles (v2 compat) |
| `/?lock=0` | Force scroll-depth (no world lock) |
| `/?whatsnew=1` | Open What's new |
| `/?place=ID` | Open a saved place on this device |
| `/?places=1` | Open Places |
| `/?feed=owned` | Show the imported feed |
| `/?import=1` | Open Feed Bay |
| `/?connect=x` | Open Live X: your live feed if signed in, otherwise the sign-in sheet |
| `/?scene=studio` | Pick the demo scene: `studio`, `neon`, `dusk`, or `day` |

## Architecture

Static PWA on Cloudflare Pages, with a handful of Pages Functions for Sign in with X. No dependencies anywhere.

```
public/
  index.html
  assets/styles.css
  assets/app/            # ES modules
    main-v400.js         # entry: wires the room together
    sensors/             # orientation events -> smoothed view (yaw, pitch, roll)
    render/              # projection, card and pin layout, demo scenes, glass and contrast
    features/            # Feed Bay, Live X, Place Memory, Shared Reality, glass controls, captures
    x-live.js            # Live X in the browser: asks this site, never X
    share-protocol.js    # allow-list for every Shared Reality message
    webrtc-room.js       # data channel pairing
    owned-feed.js        # feed file parsing, on device
    places.js            # Place Memory storage
    ...
  sw.js                  # offline shell
  _headers               # security and caching headers
functions/
  api/x/                 # Sign in with X endpoints (login, callback, me, feed, logout)
  _lib/                  # PKCE, sealed cookies, read budgets, timeline to room cards
scripts/                 # build, tests, and the preview server
workers/signal/          # optional ephemeral WebRTC signaling
```

World lock uses CSS transforms driven by the device orientation sensors (not Three.js). Without sensors, drag or use the arrow keys to look around.

Public copy is EN-only while i18n fan-out is paused.

## Browser notes

| Feature | Notes |
|---------|--------|
| World lock | iOS asks for motion access; the first tap into the room grants it, or tap **Turn on motion** |
| Moments | Needs MediaRecorder; falls back to stills |
| Shared Reality | WebRTC data channel + STUN. Anchors sync only while that channel is up. NAT may block rooms. No TURN server. |
| Camera | Comes back by itself after the tab was away or another app took the lens. If it cannot, the room drops to a demo scene and says so |
| Screen | Kept awake while the room is open, where the browser supports it (Settings: Keep the screen awake) |
| Desktop | Drag to look, drag the feed to scroll; use a phone for true world lock |

## Keyboard (stage open)

| Key | Action |
|-----|--------|
| Esc | Close sheet, deselect card, then exit the room |
| Left / Right | Turn (when motion sensors are not driving the view) |
| Enter | Select the focused card or pin |
| R | Re-anchor (writes the active place) |
| Space | Still capture |
| M | Record a Moment |
| P | Pin or unpin the selected card |
| L | Cycle Places |
| N | Note |
| F | Feed Bay |
| S | Next demo scene |
| I | Insight on the selected card |
| G | Ghost mode: no glass, text only |
| B | Glass blend panel |
| O | Open the selected live post on X |

## Credits

Concept and experimental product direction by [@suddenlyjon](https://x.com/suddenlyjon).  
Network host, v3 Anchored Reality, and v4 Grounded Reality: Pitchfork-and-Torch.

## Support

Use [GitHub Issues](https://github.com/Pitchfork-and-Torch/x-ray/issues) only.
