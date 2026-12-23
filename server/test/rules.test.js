const test = require("node:test");
const assert = require("node:assert");
const { isAllowlisted, isYouTubeNavigation, cacheKey } = require("../../extension/rules.js");

test("allowlist covers subdomains but not lookalike domains", () => {
  assert.equal(isAllowlisted("https://www.psu.edu/x", ["psu.edu"]), true);
  assert.equal(isAllowlisted("https://notpsu.edu/", ["psu.edu"]), false);
  assert.equal(isAllowlisted("https://psu.edu.evil.com/", ["psu.edu"]), false);
});

test("chrome pages and broken URLs are never blocked", () => {
  assert.equal(isAllowlisted("chrome://extensions", []), true);
  assert.equal(isAllowlisted("not a url", []), true);
});

test("only YouTube video pages get judged", () => {
  assert.equal(isYouTubeNavigation("https://www.youtube.com/results?search_query=os"), true);
  assert.equal(isYouTubeNavigation("https://www.youtube.com/watch?v=abc"), false);
  assert.equal(isYouTubeNavigation("https://www.youtube.com/shorts/abc"), false);
  assert.equal(isYouTubeNavigation("https://example.com/"), false);
});

test("cache key ignores tracking params but keeps the video id", () => {
  const key = (url) => cacheKey("os", url);
  assert.equal(key("https://a.com/p?utm=1"), key("https://a.com/p?utm=2"));
  assert.notEqual(key("https://youtube.com/watch?v=1"), key("https://youtube.com/watch?v=2"));
  assert.notEqual(cacheKey("os", "https://a.com/"), cacheKey("math", "https://a.com/"));
});
