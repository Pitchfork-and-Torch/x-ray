# Switching on Sign in with X

X-Ray can float a signed-in visitor's own X home timeline in the room. It is off until the site owner sets it up. Until then, Connect X explains that sign-in is not switched on, and Demo Reality, Feed Bay, Places, and Shared Reality work exactly as before.

Setup takes three values and one callback URL.

## What you need

| Where | Name | Value |
|-------|------|-------|
| X Developer Portal | Callback URI | `https://x-ray.jonbailey.xyz/api/x/callback` |
| Cloudflare Pages | `X_CLIENT_ID` | The X app's OAuth 2.0 Client ID |
| Cloudflare Pages | `X_CLIENT_SECRET` | The X app's OAuth 2.0 Client Secret. Needed only when the X app is a confidential client (see step 1) |
| Cloudflare Pages | `X_SESSION_SECRET` | A random string of your own, at least 32 characters. It encrypts the sign-in cookie |

## 1. Create the X app

1. Open the [X Developer Portal](https://developer.x.com/en/portal/dashboard) and create a project and an app, or pick an existing app.
2. In the app's settings, open **User authentication settings** and choose **Set up**.
3. **App permissions:** Read.
4. **Type of App:** either works.
   - **Web App, Automated App or Bot** is a confidential client. X gives you a Client ID and a Client Secret. Set both `X_CLIENT_ID` and `X_CLIENT_SECRET`.
   - **Native App** is a public client. X gives you a Client ID only. Set `X_CLIENT_ID` and leave `X_CLIENT_SECRET` out.
5. **Callback URI / Redirect URL:** `https://x-ray.jonbailey.xyz/api/x/callback`. It must match exactly, including `https` and no trailing slash.
6. **Website URL:** `https://x-ray.jonbailey.xyz/`
7. Save. Copy the **OAuth 2.0 Client ID** (and Client Secret, if there is one) from **Keys and tokens**. These are not the API Key and API Key Secret, which belong to OAuth 1.0a and are not used here.

X-Ray asks for three scopes: `tweet.read`, `users.read`, and `offline.access`. That is enough to read the home timeline and the profile name, and to keep the session going without asking again. It cannot post, like, follow, or read messages.

The home timeline endpoint (`GET /2/users/:id/timelines/reverse_chronological`) has to be included in the X app's API plan. If it is not, sign-in still works, and the room then says that X did not allow the timeline to be read. Check the plan's endpoint list and rate limits in the Developer Portal.

## 2. Make a session secret

Any random string of 32 characters or more will do. One way, with Node:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Keep it out of the repository. Changing it later signs everyone out, which is also how to end every session at once.

## 3. Add the values to Cloudflare Pages

In the Cloudflare dashboard: **Workers & Pages**, then the `x-ray-jonbailey` project, then **Settings**, then **Variables and Secrets**. Add each value for the **Production** environment. Choose the type **Secret** for `X_CLIENT_SECRET` and `X_SESSION_SECRET` so they are encrypted and hidden after saving.

Or from a terminal, once per name:

```powershell
npx wrangler pages secret put X_CLIENT_ID --project-name x-ray-jonbailey
npx wrangler pages secret put X_CLIENT_SECRET --project-name x-ray-jonbailey
npx wrangler pages secret put X_SESSION_SECRET --project-name x-ray-jonbailey
```

## 4. Deploy again

New values apply from the next deployment. Run the **Deploy Pages** workflow (or `.\deploy.ps1`).

## 5. Check it

Open https://x-ray.jonbailey.xyz/api/x/status. It should say:

```json
{ "configured": true, "signedIn": false, "user": null }
```

If it says `"configured": false`, the `missing` list names what is not set (or, for `X_SESSION_SECRET`, what is shorter than 32 characters).

Then open the site and tap **Connect X**. After approving on X you land back in the room with your timeline, and the feed chip reads `LIVE X @yourhandle`.

## How it works

The browser never holds a credential and never calls X's API. Everything goes through five small endpoints on this site, which run as Cloudflare Pages Functions from `functions/api/x/`:

| Endpoint | What it does |
|----------|--------------|
| `GET /api/x/login` (also `/api/x/auth`) | Starts sign-in. Makes a one-time PKCE verifier and state, seals them in a ten-minute cookie, and sends the visitor to `https://x.com/i/oauth2/authorize` |
| `GET /api/x/callback` | X sends the visitor back here. Checks the state, trades the code for tokens at `https://api.x.com/2/oauth2/token`, reads the profile, seals the session in a cookie, and returns to `/` |
| `GET /api/x/me` (also `/api/x/status`) | Says whether sign-in is switched on and who is signed in. Never returns a token |
| `GET /api/x/feed` | Reads the signed-in visitor's home timeline, newest first, and returns it as room cards. Takes `pagination_token` for older posts and `since_id` for new ones. Renews the access token by itself when it runs out |
| `POST /api/x/logout` | Asks X to revoke the tokens and clears the cookie. Accepts requests from this site only |

Things worth knowing:

- **The cookie.** The session lives in one cookie, `__Host-xray_session`, set `HttpOnly; Secure; SameSite=Lax`. Page scripts cannot read it, and it is only ever sent to this site. Its contents are encrypted with AES-256-GCM under a key derived from `X_SESSION_SECRET`, so it cannot be read or altered without that secret. It lasts 60 days, or until sign-out.
- **Nothing is stored on the server.** There is no database and no log of timelines. Each request carries its own session, and the timeline is passed straight through to the browser.
- **On the device.** The browser keeps the last timeline it loaded so the room opens at once next time, and drops it on sign-out. Pinned live posts are kept with your places.
- **Pictures** load from X's image servers (`pbs.twimg.com`, `abs.twimg.com`). Those are the only outside hosts the Content Security Policy allows images from.
- **Guests never contact X.** Without sign-in the page makes one request to this site's own `/api/x/me` and nothing else.
- **Rate limits.** When X asks for a pause, the room says when to try again and stops asking until then.

## Other hosts

The callback URL is built from whatever host the request arrives on, so each host needs its own entry in the X app's callback list:

- `https://x-ray-jonbailey.pages.dev/api/x/callback` for the Pages address
- Branch previews have their own hostnames. Sign-in will not complete on a preview unless that exact hostname is added.

To pin the callback to one address regardless of host, set `X_REDIRECT_URI` to the full URL.

## Trying it locally

No X account or network is needed to see the whole flow. The preview server can stand in for X:

```powershell
node .\scripts\serve.mjs --mock-x
```

Open http://127.0.0.1:8788/ and tap Connect X. The sign-in, the timeline, paging, token renewal, and sign-out all run through the same code that runs in production.

To use a real X app locally, add `http://127.0.0.1:8788/api/x/callback` to the app's callback list and start the preview server with the three values in the environment:

```powershell
$env:X_CLIENT_ID = "..."
$env:X_SESSION_SECRET = "..."
node .\scripts\serve.mjs
```

Use Chrome or Firefox for this. Safari does not keep `Secure` cookies on plain `http`, even on `127.0.0.1`.

## Switching it off

Remove `X_CLIENT_ID` (or `X_SESSION_SECRET`) and deploy again. Connect X goes back to explaining that sign-in is not switched on, and existing cookies stop working.
