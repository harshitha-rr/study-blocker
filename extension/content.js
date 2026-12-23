// content.js — runs inside every web page (a "content script").
//
// Content scripts live in the page but in an isolated JS world: they can read
// the DOM but can't touch the page's own JS variables, and vice versa. They
// talk to the service worker via chrome.runtime.sendMessage.
//
// This one sends the page's title and first ~500 visible words to the service
// worker, and shows the block overlay when told to.

// Tags whose text is never useful for deciding what a page is "about".
const SKIPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "NAV",
  "FOOTER",
  "HEADER", // usually site chrome (logo, menu), not content
  "IFRAME",
  "SVG",
]);

const MAX_WORDS = 500;

// Walk the DOM collecting visible text, skipping junk tags, until we have
// enough words. TreeWalker visits text nodes in document order, which
// approximates "the text a human sees first".
function extractVisibleText() {
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        // Reject if any ancestor is a skipped tag.
        for (let el = node.parentElement; el; el = el.parentElement) {
          if (SKIPPED_TAGS.has(el.tagName)) {
            return NodeFilter.FILTER_REJECT;
          }
        }

        // Reject whitespace-only nodes (formatting noise).
        if (!node.textContent.trim()) {
          return NodeFilter.FILTER_REJECT;
        }

        // Reject text hidden via CSS. offsetParent is null for
        // display:none elements (cheap check, catches most cases).
        const parent = node.parentElement;
        if (parent && parent.offsetParent === null) {
          return NodeFilter.FILTER_REJECT;
        }

        return NodeFilter.FILTER_ACCEPT;
      },
    }
  );

  const words = [];
  while (walker.nextNode() && words.length < MAX_WORDS) {
    // Split each text node into words and take what we still need.
    const nodeWords = walker.currentNode.textContent.trim().split(/\s+/);
    words.push(...nodeWords.slice(0, MAX_WORDS - words.length));
  }

  return words.join(" ");
}

// Gather page data and hand it to the service worker. The worker decides
// what to do with it.
function reportPage() {
  const pageData = {
    kind: "pageData",
    url: location.href,
    title: document.title,
    text: extractVisibleText(),
  };

  // sendMessage can throw if the extension was reloaded and this old
  // content script is orphaned — swallow that, it's harmless.
  try {
    chrome.runtime.sendMessage(pageData);
  } catch (e) {
    // Extension context invalidated; nothing to do.
  }
}

// Many pages (especially YouTube) keep loading content after the initial
// load event. Wait a moment so the title and body text have settled.
if (document.readyState === "complete") {
  setTimeout(reportPage, 500);
} else {
  window.addEventListener("load", () => setTimeout(reportPage, 500));
}

// --- SPA navigation handling ---
// Sites like YouTube swap content with JavaScript instead of real page
// loads, so this script only runs once even as the user "navigates".
// Watch for URL changes: when one happens, clear any stale overlay (the
// old verdict was for the old page) and re-check after the new content
// has had a moment to render.
let lastReportedUrl = location.href;
setInterval(() => {
  if (location.href === lastReportedUrl) {
    return;
  }
  lastReportedUrl = location.href;

  removeOverlay(); // old page's verdict doesn't apply here

  // SPA pages fill in content gradually; give it a moment.
  setTimeout(reportPage, 1500);
}, 1000);

// ---------------------------------------------------------- block overlay

// The service worker sends "showOverlay" when the verdict is not-relevant.
chrome.runtime.onMessage.addListener((message) => {
  if (message.kind === "showOverlay") {
    showOverlay(message.topic, message.reason);
  }
});

let overlayHost = null; // the one element we add to the page

async function showOverlay(topic, reason) {
  if (overlayHost) return; // already showing

  // Host element + shadow DOM. "closed" mode means the page's JS can't
  // reach inside via .shadowRoot; combined with the shadow boundary
  // stopping page CSS, the overlay is isolated from the page.
  overlayHost = document.createElement("div");
  const shadow = overlayHost.attachShadow({ mode: "closed" });

  // Load our stylesheet into the shadow root. overlay.css is listed in
  // web_accessible_resources so the page context can fetch it.
  const cssUrl = chrome.runtime.getURL("overlay.css");
  const css = await (await fetch(cssUrl)).text();
  const style = document.createElement("style");
  style.textContent = css;
  shadow.appendChild(style);

  // Build the overlay with DOM APIs (not innerHTML) so the topic/reason
  // strings are always treated as text, never parsed as HTML.
  const overlay = document.createElement("div");
  overlay.className = "sb-overlay";

  const card = document.createElement("div");
  card.className = "sb-card";

  const emoji = document.createElement("div");
  emoji.className = "sb-emoji";
  emoji.textContent = "📚";

  const heading = document.createElement("p");
  heading.className = "sb-heading";
  heading.textContent = "Not what you're studying";

  const topicLine = document.createElement("p");
  topicLine.className = "sb-topic";
  topicLine.append("Current topic: ");
  const topicStrong = document.createElement("strong");
  topicStrong.textContent = topic;
  topicLine.appendChild(topicStrong);

  const reasonLine = document.createElement("p");
  reasonLine.className = "sb-reason";
  reasonLine.textContent = `"${reason}"`;

  const buttons = document.createElement("div");
  buttons.className = "sb-buttons";

  const backBtn = document.createElement("button");
  backBtn.className = "sb-btn sb-btn-back";
  backBtn.textContent = "← Go back";
  backBtn.addEventListener("click", () => history.back());

  const dismissBtn = document.createElement("button");
  dismissBtn.className = "sb-btn sb-btn-dismiss";
  dismissBtn.textContent = "Let me through";
  dismissBtn.addEventListener("click", dismissOverlay);

  buttons.append(backBtn, dismissBtn);
  card.append(emoji, heading, topicLine, reasonLine, buttons);
  overlay.appendChild(card);
  shadow.appendChild(overlay);

  document.documentElement.appendChild(overlayHost);

  // Freeze page scrolling behind the overlay.
  document.documentElement.style.overflow = "hidden";
}

// Remove the overlay without telling anyone (used on SPA navigation).
function removeOverlay() {
  if (!overlayHost) return;
  overlayHost.remove();
  overlayHost = null;
  document.documentElement.style.overflow = "";
}

// User clicked "Let me through": remove the overlay AND report it, so the
// worker can log it and remember the override for this page.
function dismissOverlay() {
  removeOverlay();
  try {
    chrome.runtime.sendMessage({ kind: "overlayDismissed", url: location.href });
  } catch (e) {
    // Extension reloaded; ignore.
  }
}
