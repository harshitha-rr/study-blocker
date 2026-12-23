// index.js — the proxy server.
//
// The extension POSTs page data here; this server asks an AI model whether
// the page matches the study topic and returns { relevant, reason }.
//
// Why a server at all? An API key must never live inside the extension,
// where anyone who installs it could read it out of the source files.
//
// Two backends, picked with BACKEND in server/.env:
//   ollama    - free local model (default)
//   anthropic - Claude API, needs a key

require("dotenv").config();
const express = require("express");
const cors = require("cors");

const app = express();
// 3111 because 3000 is a popular default (Next.js dev servers, etc.)
const PORT = process.env.PORT || 3111;

const BACKEND = process.env.BACKEND || "ollama";

// Which local model to use. Must already be pulled: `ollama pull llama3.2`
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.2";
const OLLAMA_URL = "http://localhost:11434/api/generate";

const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

const ACTIVE_MODEL = BACKEND === "anthropic" ? ANTHROPIC_MODEL : OLLAMA_MODEL;

// How long we give the model before failing open. Local models are usually
// fast, but the very first request after Ollama starts loads the model into
// memory and can take a while.
const TIMEOUT_MS = 30000;

// CORS: the extension's requests come from a chrome-extension:// origin.
// The server only listens on localhost (see app.listen below).
app.use(cors());
app.use(express.json({ limit: "100kb" })); // page text is small; cap it anyway

// Build the instruction we send to the model. Small on purpose — latency
// and (later, with a paid API) cost scale with prompt size.
function buildPrompt(topic, url, title, text) {
  return `You are a strict study-focus filter. The user is studying: "${topic}"

Decide if the following web page is relevant to that study topic. Educational content about the topic, documentation, tutorials, videos and course pages about the topic count as relevant. Entertainment, social media feeds, and unrelated content do not. If you are uncertain, lean toward relevant — wrongly blocking study material is worse than letting a borderline page through.

URL: ${url}
Title: ${title}
Page text: ${text}

Reply with JSON only, no prose, no markdown fences, exactly this shape:
{"relevant": true or false, "reason": "one short sentence"}`;
}

// Free, private, runs on this computer.
async function askOllama(prompt) {
  const response = await fetch(OLLAMA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      prompt: prompt,
      stream: false,
      format: "json", // constrains output to valid JSON
      options: {
        num_predict: 100, // the reply should be tiny
        temperature: 0, // decisions should be consistent, not creative
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Ollama returned HTTP ${response.status}`);
  }

  const data = await response.json();
  return data.response;
}

// Paid, better judgment. The key stays in server/.env.
async function askAnthropic(prompt) {
  const response = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 200,
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Anthropic API returned HTTP ${response.status}`);
  }

  const data = await response.json();
  return data.content.find((block) => block.type === "text").text;
}

function askModel(prompt) {
  return BACKEND === "anthropic" ? askAnthropic(prompt) : askOllama(prompt);
}

// Parse the model's reply into { relevant, reason }. Strips markdown fences
// in case the model wraps its JSON in ```json ... ``` despite instructions.
function parseVerdict(raw) {
  const cleaned = raw
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const parsed = JSON.parse(cleaned); // throws on malformed JSON

  if (typeof parsed.relevant !== "boolean") {
    throw new Error("model reply missing boolean 'relevant' field");
  }

  return {
    relevant: parsed.relevant,
    reason: String(parsed.reason || "no reason given"),
  };
}

app.post("/check", async (req, res) => {
  const { topic, url, title, text } = req.body || {};

  if (!topic || !url) {
    return res.status(400).json({ error: "topic and url are required" });
  }

  try {
    const raw = await askModel(buildPrompt(topic, url, title || "", text || ""));
    const verdict = parseVerdict(raw);
    console.log(
      `[check] ${verdict.relevant ? "ALLOW" : "BLOCK"} ${url} — ${verdict.reason}`
    );
    return res.json(verdict);
  } catch (err) {
    // FAIL OPEN. A broken tool that blocks everything is worse than one
    // that blocks nothing. Any failure — Ollama down, timeout, garbage
    // JSON — allows the page.
    console.error(`[check] error, failing open for ${url}:`, err.message);
    return res.json({
      relevant: true,
      reason: "check failed — allowing page",
    });
  }
});

// Quick health check: confirms the server is up and which backend it uses.
app.get("/health", (req, res) => {
  res.json({ ok: true, backend: BACKEND, model: ACTIVE_MODEL });
});

// Bind to 127.0.0.1 so other devices on the network can't reach this server.
if (require.main === module) {
  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Study Blocker proxy listening on http://localhost:${PORT}`);
    console.log(`Backend: ${BACKEND} (${ACTIVE_MODEL})`);
  });
}

module.exports = { app, buildPrompt, parseVerdict };
