// rules.js - pure URL logic, kept apart from Chrome APIs so Node can test it.

// On YouTube, only video pages (/watch, /shorts) carry content worth
// judging. Everything else — homepage, search, channels, playlists — is
// navigation toward a video, and gets a pass.
function isYouTubeNavigation(urlString) {
  let url;
  try {
    url = new URL(urlString);
  } catch (e) {
    return false;
  }

  const isYouTube =
    url.hostname === "youtube.com" || url.hostname.endsWith(".youtube.com");
  if (!isYouTube) {
    return false;
  }

  const isVideoPage =
    url.pathname.startsWith("/watch") || url.pathname.startsWith("/shorts");
  return !isVideoPage;
}

// A URL is allowlisted if its hostname is an allowlisted domain or a
// subdomain of one ("www.psu.edu" matches "psu.edu"), or if it's an
// internal chrome:// / chrome-extension:// page.
function isAllowlisted(urlString, allowlist) {
  let url;
  try {
    url = new URL(urlString);
  } catch (e) {
    return true; // unparseable URL — don't try to block it
  }

  if (url.protocol === "chrome:" || url.protocol === "chrome-extension:") {
    return true;
  }

  return allowlist.some(
    (domain) =>
      url.hostname === domain || url.hostname.endsWith("." + domain)
  );
}

// Verdicts are cached per topic + origin + pathname. Query strings and
// fragments are generally ignored (tracking params etc. shouldn't split
// the cache) — EXCEPT when the query is the page's identity. On YouTube
// every video is /watch?v=..., so ignoring the query would give all
// videos one shared verdict. Keep the "v" param in the key there.
function cacheKey(topic, urlString) {
  const url = new URL(urlString);
  let key = `${topic}|${url.origin}${url.pathname}`;

  const videoId = url.searchParams.get("v");
  if (videoId) {
    key += `?v=${videoId}`;
  }

  return key;
}

if (typeof module !== "undefined") {
  module.exports = { isYouTubeNavigation, isAllowlisted, cacheKey };
}
