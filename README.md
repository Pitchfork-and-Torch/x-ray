# X-Ray 4.1.0 - Grounded Reality

![The X-Ray demo room: a feed of glass cards hanging in a painted studio, with two pinned cards on the walls.](docs/room.jpg)

**Your posts. Your room. On this device.**

Spatial posts over live camera, on this device. Import a feed you already have, save the layout as a Place, and share anchors with another phone. This host does not fetch X. Camera frames and captures are not uploaded.

- **Live:** https://x-ray.jonbailey.xyz/
- **Signaling:** https://xray-signal.jonbailey.xyz/
- **Original experimental app:** https://x-ray.grok.me/
- **Concept:** [@suddenlyjon](https://x.com/suddenlyjon)
- **License:** MIT
- **Version:** 4.1.0 (`VERSION` + [CHANGELOG.md](./CHANGELOG.md))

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

Camera frames and captures still never leave the device. This host still does not fetch X. Full notes in [CHANGELOG.md](./CHANGELOG.md).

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

What can leave the browser:

- Shared Reality: SDP and ICE to set up the connection. While a room is connected, pin positions, handle labels, up to 180 characters of each pin's text, and reactions go to the other device (never video). Anchors sync only while the data channel is up. NAT may block rooms. No TURN server.
- Optional Enrich: post text to `api.x.ai` only if you paste a key and tap Enrich
- Visit counts on `hits.jonbailey.xyz` (page loads, not camera)

No accounts. No TURN daemon. Signaling stores SDP and ICE only (2 hour TTL).

Every Shared Reality message passes an allow-list that keeps only the fields its type uses. The [room fields card](docs/infographic.png) lists them; since 4.1.0 a shared card may also carry a `pinned` flag.

## Quick start

Nothing to install or build. With Node 20 or later:

```powershell
node .\scripts\serve.mjs
```

Then open http://127.0.0.1:8788/. The preview server sends the same headers as production, including the Content Security Policy. Camera and motion sensors need a secure context: `localhost` counts, and a phone on your network needs HTTPS.

To try Shared Reality between two tabs or two browsers on one machine without deploying anything:

```powershell
node .\scripts\serve.mjs --signal
```

That runs the signaling worker in memory next to the site.

Deploy Pages:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy.ps1
```

### Shared Reality signaling

Cross-device rooms use the Worker in `workers/signal/` (live at https://xray-signal.jonbailey.xyz/).

```powershell
powershell -ExecutionPolicy Bypass -File .\workers\signal\deploy.ps1
```

Set the worker URL in `public/index.html` meta `xray-signal`. Without it, same-browser tabs still work via BroadcastChannel. The worker stores SDP and ICE only (2 hour TTL). No camera media.

## Tests

From the repository root:

```powershell
node .\scripts\test_version_lockstep.js
node .\scripts\test_app_shell.mjs
node .\scripts\test_pose.mjs
node .\scripts\test_room_view.mjs
node .\scripts\test_legibility.mjs
node .\scripts\test_share_protocol.mjs
node .\scripts\test_webrtc_room.mjs
node .\scripts\test_signal_worker.mjs
node .\scripts\test_owned_feed.mjs
node .\scripts\test_places.mjs
node .\scripts\test_qr.mjs
```

These check version lockstep, that the app's modules and page fit together and the offline cache is complete, sensor and projection maths, card contrast, room-field parsing, room codes, the signaling worker, feed import, places, and the QR encoder. They need no dependencies and no deploy.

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
| `/?scene=studio` | Pick the demo scene: `studio`, `neon`, `dusk`, or `day` |

## Architecture

Static PWA (Cloudflare Pages), zero build:

```
public/
  index.html
  assets/styles.css
  assets/app/            # ES modules
    main-v400.js         # entry: wires the room together
    sensors/             # orientation events -> smoothed view (yaw, pitch, roll)
    render/              # projection, card and pin layout, demo scenes, contrast
    features/            # Feed Bay, Place Memory, Shared Reality, captures
    share-protocol.js    # allow-list for every Shared Reality message
    webrtc-room.js       # data channel pairing
    owned-feed.js        # feed file parsing, on device
    places.js            # Place Memory storage
    ...
  sw.js                  # offline cache
scripts/                 # tests and the preview server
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

## Credits

Concept and experimental product direction by [@suddenlyjon](https://x.com/suddenlyjon).  
Network host, v3 Anchored Reality, and v4 Grounded Reality: Pitchfork-and-Torch.

## Support

Use [GitHub Issues](https://github.com/Pitchfork-and-Torch/x-ray/issues) only.
