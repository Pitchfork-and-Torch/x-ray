# Feed Bay schema

Feed Bay reads posts on this device. It fetches nothing: not X, not a link, not a file from anywhere but your own hands.

The live X timeline that arrives with Sign in with X is a separate source. It does not pass through Feed Bay, is not limited to 80 cards, and is never exported. See [X_OAUTH_SETUP.md](./X_OAUTH_SETUP.md).

A feed is a JSON array of cards, NDJSON (one card per line), a markdown list, or an X archive `tweets.js` / `tweets.json` file you already have.

Example card (`public/feed-schema.json`):

```json
{
  "name": "Display name",
  "handle": "@handle",
  "body": "text",
  "likes": 0,
  "reposts": 0,
  "insight": "",
  "az": 0,
  "el": 0,
  "plane": "mid",
  "theme": "default"
}
```

Rules:

- HTML tags are stripped. A pasted HTML document is rejected.
- A paste that is only an `http` or `https` URL is rejected. Nothing is fetched.
- Pastes over 400 KB are rejected.
- At most 80 cards are kept.
- Archive files shaped like `window.YTD.tweets.part0 = [ ... ]` are parsed locally. `tweet.full_text` becomes `body`.
- Markdown lines look like `- @handle: text`. Numbered items, a bare `@handle: text` line, and a `## @handle` heading with the text on the lines below it also work. A bullet with no handle becomes a card from `@import`.
- In NDJSON, a line that cannot be read is skipped and counted. The rest of the file still imports.
- `&amp;`, `&quot;`, `&#39;`, `&lt;`, and `&gt;` in text are decoded, unless that would spell out a tag.
- `likes` and `reposts` are kept as whole numbers, zero or more.
- Export downloads JSON. The host does not receive the file.
- Vectors still only stamp handle labels onto the active feed.

`plane` is `near`, `mid`, or `far`. `az` and `el` are degrees, same fields as Demo Reality.
