// background.js — the extension's service worker (Manifest V3).
//
// In MV3 there is no persistent background page. Chrome starts this worker
// when an event fires and kills it after ~30s of inactivity. That's why we
// never keep state in module-level variables — everything we need is read
// from chrome.storage on every event.
//
// Flow: content script sends page data → we check allowlist → check cache →
// call the proxy server → tell the content script to block (or not).

importScripts("rules.js"); // isAllowlisted, isYouTubeNavigation, cacheKey

// Where the proxy server lives. It must be running (`npm start` in server/)
// or every check fails open and nothing is ever flagged.
const SERVER_URL = "http://localhost:3111/check";

// Cache entries older than this are ignored (and rewritten on next visit).
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// Domains that are always allowed without asking the AI. Users can edit this
// list in the popup; these are just the first-install defaults.
const DEFAULT_ALLOWLIST = [
  "canvas.psu.edu",
  "psu.edu",
  "docs.google.com",
  "localhost",
];

// Seed the allowlist on first install (not on every worker start — that
// would clobber the user's edits).
chrome.runtime.onInstalled.addListener(async () => {
  console.log("[study-blocker] extension installed / reloaded");
  const { allowlist } = await chrome.storage.local.get("allowlist");
  if (!allowlist) {
    await chrome.storage.local.set({ allowlist: DEFAULT_ALLOWLIST });
  }
});

// All messages from content scripts and the popup arrive here.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.kind === "pageData") {
    // onMessage listeners can't be async directly (the return value has
    // special meaning), so do the async work in a fire-and-forget call.
    handlePageData(message, sender);
  } else if (message.kind === "overlayDismissed") {
    handleDismissal(message.url);
  }
});

async function handlePageData(pageData, sender) {
  const { topic, sessionActive, allowlist } = await chrome.storage.local.get([
    "topic",
    "sessionActive",
    "allowlist",
  ]);

  // No active session → the extension stays completely silent.
  if (!sessionActive) {
    return;
  }

  // Allowlisted site → skip the AI entirely. Free and instant.
  if (isAllowlisted(pageData.url, allowlist || [])) {
    console.log(`[study-blocker] ALLOW (allowlist) ${pageData.url}`);
    return;
  }

  // YouTube navigation pages (homepage, search results, channel pages) are
  // how you FIND study videos — blocking them traps the user before they
  // can search. Only actual video pages get judged.
  if (isYouTubeNavigation(pageData.url)) {
    console.log(`[study-blocker] ALLOW (yt navigation) ${pageData.url}`);
    return;
  }

  // Cache, then server.
  let verdict = await readCache(topic, pageData.url);
  let source = "cache";
  if (!verdict) {
    verdict = await checkRelevance(topic, pageData);
    source = "server";
    // Only cache real verdicts — a fail-open "server was down" answer
    // shouldn't stick around for 24 hours.
    if (!verdict.failedOpen) {
      await writeCache(topic, pageData.url, verdict);
    }
  }

  console.log(
    `[study-blocker] ${verdict.relevant ? "ALLOW" : "BLOCK"} (${source}) ` +
      `${pageData.url}\n  reason: ${verdict.reason}`
  );

  // Irrelevant page → tell that tab's content script to show the overlay.
  if (!verdict.relevant && sender.tab && sender.tab.id !== undefined) {
    try {
      await chrome.tabs.sendMessage(sender.tab.id, {
        kind: "showOverlay",
        topic: topic,
        reason: verdict.reason,
      });
    } catch (e) {
      // Tab was closed or navigated away before we finished — fine.
    }
  }
}

// "Let me through" was clicked. Log it, and overwrite the cached verdict
// with an allow — the user overruled the model, so don't re-block this
// page on the next visit (or on the SPA re-check a second later).
async function handleDismissal(url) {
  console.log(`[study-blocker] overlay DISMISSED on ${url}`);
  const { topic } = await chrome.storage.local.get("topic");
  if (topic) {
    await writeCache(topic, url, {
      relevant: true,
      reason: "you dismissed the block on this page",
    });
  }
}

// ------------------------------------------------------------------- cache

async function readCache(topic, urlString) {
  const { verdictCache } = await chrome.storage.local.get("verdictCache");
  if (!verdictCache) return null;

  const entry = verdictCache[cacheKey(topic, urlString)];
  if (!entry) return null;

  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    return null; // expired; will be overwritten by the fresh verdict
  }

  return { relevant: entry.relevant, reason: entry.reason };
}

async function writeCache(topic, urlString, verdict) {
  const { verdictCache } = await chrome.storage.local.get("verdictCache");
  const cache = verdictCache || {};

  cache[cacheKey(topic, urlString)] = {
    relevant: verdict.relevant,
    reason: verdict.reason,
    ts: Date.now(),
  };

  await chrome.storage.local.set({ verdictCache: cache });
}

// ------------------------------------------------------------- server call

// Ask the proxy server whether this page matches the topic.
// Fails open: any error means { relevant: true } so the user is never
// trapped by a dead server or network hiccup.
async function checkRelevance(topic, pageData) {
  try {
    const response = await fetch(SERVER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: topic,
        url: pageData.url,
        title: pageData.title,
        text: pageData.text,
      }),
    });

    if (!response.ok) {
      throw new Error(`server returned HTTP ${response.status}`);
    }

    return await response.json();
  } catch (err) {
    console.warn(`[study-blocker] check failed, allowing page: ${err.message}`);
    return {
      relevant: true,
      reason: "check failed — allowing page",
      failedOpen: true, // marker so we don't cache this non-verdict
    };
  }
}
