# Switching on Sign in with X

X-Ray can float a signed-in visitor's own X home timeline in the room. It is off until the site owner sets it up. Until then, Connect X explains that sign-in is not switched on, and Demo Reality, Feed Bay, Places, and Shared Reality work exactly as before.

Setup takes three values and one callback URL. X bills for the posts it returns, so also look at [Daily read budgets](#daily-read-budgets) before opening sign-in to others.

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

## Daily read budgets

X charges for every post its API returns, and anyone with an X account can sign in. So `/api/x/feed` keeps two daily budgets: one for each signed-in person and one for the whole site. They are on from the first deploy, with these defaults:

| Variable | Default | What it limits |
|----------|---------|----------------|
| `X_USER_DAILY_READS` | 150 | Reads per day for one X account |
| `X_GLOBAL_DAILY_READS` | 600 | Reads per day for everyone together |

### How reads are counted

- One read is one post returned by X. A full page is 30 reads. A refresh that finds two new posts costs 2.
- Every request that reaches X costs at least 1 read, including a refresh with nothing new and a request X refuses. This keeps a flood of empty requests bounded too.
- Before asking X, the endpoint sets aside up to 30 reads and asks for no more than that. What X does not return goes back into the budget. If X's answer is lost on the way, the whole amount stays counted.
- Both budgets start again at midnight UTC, the same day boundary X uses when it bills.
- When a budget is used up, the endpoint answers `429` with `{"error": "rate_limited", "budget": "user" or "global", "retryAt": <midnight UTC in ms>}` and does not call X. The room says the daily limit is reached and when new posts can load. Posts already loaded stay on screen, and the visitor stays signed in.

### Choosing the numbers

At the time of writing X lists post reads at $0.005 each, so 150 reads is about $0.75 and 600 is about $3.00 a day. X also bills separately for media returned with those posts, which these budgets do not count, and it charges only once a day for the same post, which they count every time. Check [X's pricing](https://docs.x.com/x-api/getting-started/pricing) and set a spending limit for the X app as well.

To change a budget, add the variable in Cloudflare Pages next to the others (step 3) and deploy again. Use a whole number. `0` stops all timeline reads. Anything that is not a whole number is ignored and the default applies.

### Where the counts are kept

Bind one of these so that every copy of the endpoint shares the same counts. Without either, each running copy counts in its own memory. That works with no setup, but Cloudflare runs several copies and restarts them often, so the real total can pass the budget.

**D1 database (recommended).** Counts are exact, even when many requests arrive together.

1. In the Cloudflare dashboard, open **D1 SQL database**, choose **Create Database**, and name it `xray-read-budget`. Or run `npx wrangler d1 create xray-read-budget`.
2. Go to **Workers & Pages**, then `x-ray-jonbailey`, then **Settings**, **Bindings**, **Add**, **D1 database**.
3. Set **Variable name** to `X_BUDGET_DB` and pick `xray-read-budget`.
4. Deploy again. The table `x_read_budget` is created on the first timeline request.

**KV namespace (alternative).** Do the same with a **Workers KV** namespace bound as `X_BUDGET_KV`. KV suits a quiet site. It accepts about one write a second to the same key, so requests close together wait a moment, and counts can take up to a minute to reach other regions. Requests made at the same moment in different places can therefore go somewhat over budget. Each request makes up to two writes, and KV's free plan allows 1,000 writes a day.

If both are bound, D1 is used. If bound storage fails, the endpoint answers `503` and does not call X until storage works again. The reason appears in the Pages Functions logs.

The counts hold no posts, tokens, or X ids. Each person appears as a keyed hash of their X id and the date, made with `X_SESSION_SECRET`, so the same person looks different each day. D1 drops earlier days on the next request. KV entries expire an hour after the day ends.

The signaling worker is left out of this on purpose. It stores SDP and ICE only, for two hours, and is deployed separately.

## How it works

The browser never holds a credential and never calls X's API. Everything goes through five small endpoints on this site, which run as Cloudflare Pages Functions from `functions/api/x/`:

| Endpoint | What it does |
|----------|--------------|
| `GET /api/x/login` (also `/api/x/auth`) | Starts sign-in. Makes a one-time PKCE verifier and state, seals them in a ten-minute cookie, and sends the visitor to `https://x.com/i/oauth2/authorize` |
| `GET /api/x/callback` | X sends the visitor back here. Checks the state, trades the code for tokens at `https://api.x.com/2/oauth2/token`, reads the profile, seals the session in a cookie, and returns to `/` |
| `GET /api/x/me` (also `/api/x/status`) | Says whether sign-in is switched on and who is signed in. Never returns a token |
| `GET /api/x/feed` | Reads the signed-in visitor's home timeline, newest first, and returns it as room cards. Takes `pagination_token` for older posts and `since_id` for new ones. Renews the access token by itself when it runs out. Spends from the daily read budgets first |
| `POST /api/x/logout` | Asks X to revoke the tokens and clears the cookie. Accepts requests from this site only |

Things worth knowing:

- **The cookie.** The session lives in one cookie, `__Host-xray_session`, set `HttpOnly; Secure; SameSite=Lax`. Page scripts cannot read it, and it is only ever sent to this site. Its contents are encrypted with AES-256-GCM under a key derived from `X_SESSION_SECRET`, so it cannot be read or altered without that secret. It lasts 60 days, or until sign-out.
- **No sign-ins or timelines are stored on the server.** Each request carries its own session, and the timeline is passed straight through to the browser. The only thing kept is the day's count of reads, under a hashed name (see [Daily read budgets](#daily-read-budgets)).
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

The daily read budgets apply here too and are counted in memory. To see what a used-up budget looks like, start with a small one:

```powershell
$env:X_USER_DAILY_READS = "40"
node .\scripts\serve.mjs --mock-x
```

To use a real X app locally, add `http://127.0.0.1:8788/api/x/callback` to the app's callback list and start the preview server with the three values in the environment:

```powershell
$env:X_CLIENT_ID = "..."
$env:X_SESSION_SECRET = "..."
node .\scripts\serve.mjs
```

Use Chrome or Firefox for this. Safari does not keep `Secure` cookies on plain `http`, even on `127.0.0.1`.

## Switching it off

Remove `X_CLIENT_ID` (or `X_SESSION_SECRET`) and deploy again. Connect X goes back to explaining that sign-in is not switched on, and existing cookies stop working.
