# Study Blocker

A Chrome extension that blocks web pages based on whether the page **content**
matches what you're currently studying — not based on a domain blocklist.

A YouTube lecture on round-robin scheduling and a YouTube dance video are the
same domain; this tool reads the actual page and decides. Set your topic to
"CPU scheduling algorithms" and the lecture stays open while the dance video
gets a full-screen block.

![The block screen](docs/overlay.png)

## Results

Scored with the free local model (`llama3.2`) on the intros of 32 Wikipedia pages, across two study topics:

| | |
|---|---|
| Study pages kept open | 16 of 16 |
| Unrelated pages blocked | 16 of 16 |
| Median time per check | 2.1 s |

These pages are clearly on or off topic, so expect more mistakes on borderline ones. Rerun it with `node eval/run.js` while the server is running.

## How it works

```
popup (set topic) ─→ chrome.storage
                          │
page loads ─→ content.js extracts title + first 500 words
                          │
              background.js (service worker)
                allowlist? → allow, done
                cached verdict? → use it
                else → POST /check to local server
                          │
              server/index.js asks the AI model
                          │
              { relevant: true/false, reason }
                          │
        relevant → nothing happens
        not relevant → content.js shows a full-screen overlay
```

The AI backend is **Ollama** (a free, local model) by default, or the Anthropic API.

## Setup

### 1. Install Ollama (the free AI backend)

Download from [ollama.com/download](https://ollama.com/download) (or
`brew install ollama`), then pull the model:

```bash
ollama pull llama3.2
```

Make sure the Ollama app is running (menu-bar icon on macOS).

### 2. Run the proxy server

```bash
cd server
npm install
npm start
```

You should see `Study Blocker proxy listening on http://localhost:3111`.
Leave this terminal window open — the server must be running for checks to
happen. (If it isn't, the extension **fails open**: pages are allowed, never
wrongly blocked.)

Sanity check: open <http://localhost:3111/health> in a browser — you should
see `{"ok":true,"backend":"ollama","model":"llama3.2"}`.

### 3. Load the extension in Chrome

1. Open `chrome://extensions`
2. Turn on **Developer mode** (toggle, top-right)
3. Click **Load unpacked** and select this project's `extension/` folder
4. Click the puzzle-piece icon in the Chrome toolbar and **pin** Study
   Blocker so its icon is always visible

## Using it

1. Click the Study Blocker icon in the toolbar
2. Type what you're studying (e.g. `CPU scheduling algorithms`)
3. Click **Start session**
4. Browse. Pages unrelated to your topic get a full-screen block with the
   reason; related pages open normally. The first check on a page takes a
   few seconds (local model); revisits are instant (cached for 24 h).
5. Click the icon → **Stop session** when you're done

The popup also has an **always-allowed sites** list (canvas.psu.edu, psu.edu,
docs.google.com, localhost by default) — those are never checked or blocked.
Add or remove domains there.

## Testing end to end

1. Start the server and a session with topic `CPU scheduling algorithms`
2. Visit `https://en.wikipedia.org/wiki/Round-robin_scheduling` → should load
   normally
3. Visit some unrelated entertainment page → after a few seconds, the block
   overlay should appear
4. Watch the raw verdicts: on `chrome://extensions`, click **service
   worker** on the Study Blocker card — the console logs every
   ALLOW/BLOCK decision, its reason, and whether it came from cache
5. The server terminal logs the same decisions on its side

## Design notes

- **Fail open.** Server down, Ollama down, malformed reply, timeout — the
  page is allowed. A broken tool that blocks everything is worse than one
  that blocks nothing.
- **Caching.** Verdicts are cached in `chrome.storage.local` keyed by
  `topic + origin + pathname` (query strings ignored), expiring after 24
  hours. Changing the topic clears the cache.
- **MV3 service workers die** after ~30 s idle, so no state lives in
  variables — everything is read from `chrome.storage` per event.
- **The overlay uses shadow DOM** so page CSS can't restyle it, and a
  maximum z-index so nothing stacks above it. It's dismissible by design
  ("Let me through"), and dismissals are logged.

## Using the Anthropic API instead

```bash
cp .env.example .env    # inside server/
```

Set `BACKEND=anthropic` and add your `ANTHROPIC_API_KEY`, then restart the server. The key stays on the server because anyone who installs an extension can read its files. This backend hasn't been scored yet.

## Tests

```bash
cd server
npm test
```

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Nothing ever blocks | Server not running (`npm start` in `server/`), or no session started, or Ollama app not running |
| `check failed — allowing page` in logs | Same as above — the server or Ollama is unreachable |
| Verdicts feel wrong | The free local model is weaker than Claude; try the Anthropic backend for better judgment |
| No logs at all | Open the service-worker console *then* load a page; logs from before it was open aren't shown. Also confirm a session is running |
| Port 3111 busy | Set `PORT=...` in `server/.env` and update `SERVER_URL` in `extension/background.js` |
