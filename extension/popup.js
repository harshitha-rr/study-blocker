// popup.js — logic for the toolbar popup.
//
// The popup is a real page that Chrome creates when you click the extension
// icon and destroys when it closes. It shares chrome.storage with the
// service worker, which is how the two communicate state.
//
// Storage keys used:
//   topic         — string, what the user is studying
//   sessionActive — boolean, whether the blocking session is on
//   allowlist     — array of always-allowed domains
//   verdictCache  — cached AI verdicts (cleared when the topic changes)

const topicInput = document.getElementById("topic");
const toggleButton = document.getElementById("toggle");
const statusText = document.getElementById("status");
const allowlistEl = document.getElementById("allowlist");
const newDomainInput = document.getElementById("newDomain");
const addDomainButton = document.getElementById("addDomain");

// On open, load saved state so the popup reflects reality.
// chrome.storage APIs are async and promise-based in MV3.
async function restoreState() {
  const { topic, sessionActive } = await chrome.storage.local.get([
    "topic",
    "sessionActive",
  ]);

  topicInput.value = topic || "";
  render(Boolean(sessionActive));
  await renderAllowlist();
}

// Update button + status line to match whether a session is running.
function render(active) {
  if (active) {
    toggleButton.textContent = "Stop session";
    toggleButton.classList.add("active");
    statusText.textContent = "Session running.";
    topicInput.disabled = true; // topic is locked while a session runs
  } else {
    toggleButton.textContent = "Start session";
    toggleButton.classList.remove("active");
    statusText.textContent = "";
    topicInput.disabled = false;
  }
}

async function toggleSession() {
  const { sessionActive, topic: savedTopic } = await chrome.storage.local.get([
    "sessionActive",
    "topic",
  ]);

  if (sessionActive) {
    // Stop: flip the flag, keep the topic so it's prefilled next time.
    await chrome.storage.local.set({ sessionActive: false });
    render(false);
    return;
  }

  // Start: require a topic first.
  const topic = topicInput.value.trim();
  if (!topic) {
    statusText.textContent = "Enter a topic first.";
    return;
  }

  // New topic → old cached verdicts are meaningless. Clear them.
  if (topic !== savedTopic) {
    await chrome.storage.local.remove("verdictCache");
  }

  await chrome.storage.local.set({ topic, sessionActive: true });
  render(true);
}

toggleButton.addEventListener("click", toggleSession);

// Enter in the text field = click start.
topicInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    toggleSession();
  }
});

// ------------------------------------------------------- allowlist editor

async function renderAllowlist() {
  const { allowlist } = await chrome.storage.local.get("allowlist");
  const domains = allowlist || [];

  allowlistEl.textContent = ""; // clear and rebuild

  for (const domain of domains) {
    const li = document.createElement("li");

    const name = document.createElement("span");
    name.textContent = domain;

    const removeBtn = document.createElement("button");
    removeBtn.textContent = "✕";
    removeBtn.title = `Remove ${domain}`;
    removeBtn.addEventListener("click", () => removeDomain(domain));

    li.append(name, removeBtn);
    allowlistEl.appendChild(li);
  }
}

async function addDomain() {
  // Normalize: lowercase, strip scheme/path/whitespace so users can paste
  // full URLs ("https://www.wikipedia.org/wiki/X" → "www.wikipedia.org").
  let domain = newDomainInput.value.trim().toLowerCase();
  domain = domain.replace(/^[a-z]+:\/\//, "").split("/")[0];

  if (!domain) return;

  const { allowlist } = await chrome.storage.local.get("allowlist");
  const domains = allowlist || [];

  if (!domains.includes(domain)) {
    domains.push(domain);
    await chrome.storage.local.set({ allowlist: domains });
  }

  newDomainInput.value = "";
  await renderAllowlist();
}

async function removeDomain(domain) {
  const { allowlist } = await chrome.storage.local.get("allowlist");
  const domains = (allowlist || []).filter((d) => d !== domain);
  await chrome.storage.local.set({ allowlist: domains });
  await renderAllowlist();
}

addDomainButton.addEventListener("click", addDomain);
newDomainInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    addDomain();
  }
});

restoreState();
