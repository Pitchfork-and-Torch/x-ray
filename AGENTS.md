# X-Ray

Live: https://x-ray.jonbailey.xyz/  
Signal: https://xray-signal.jonbailey.xyz/  
Ship app: `.\deploy.ps1` (builds `dist/`, deploys it with `functions/` to Pages `x-ray-jonbailey`)  
Ship signal: `.\workers\signal\deploy.ps1` (Worker `xray-signal`)

Guest-first. Camera stays on device. Signaling stores SDP and ICE only (2 hour TTL). No TURN daemon. No account needed. Sign in with X is optional and read-only: guests never contact X, the browser only talks to this site's own `/api/x/` endpoints, and nothing is stored on the server except the day's read counts for the Live X budgets (hashed per user, dropped after the day). Setup: `docs/X_OAUTH_SETUP.md`.

Version: 4.2.1 Grounded Reality (release name: Daylight). Place Memory and Feed Bay stay on device. Shared Reality messages keep only the fields that type uses. Anchors sync only while the data channel is up.

Never deploy `public/` as it is. `node scripts/build.mjs` gives each release's code a folder of its own (`/assets/r/<version>-<fingerprint>/`), which is what keeps caches from mixing releases. Do not add version query strings to module imports.

Check: `node scripts/test_all.mjs` (add `--no-browser` to skip the headless Chrome walk-through).

Public copy: ASCII punctuation. EN-first while i18n is paused.
