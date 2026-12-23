const test = require("node:test");
const assert = require("node:assert");
const { app, parseVerdict } = require("../index.js");

const realFetch = global.fetch;

async function check(modelReply, body = { topic: "os", url: "https://a.com" }) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  // Fake only the model call; the request to our own server is real.
  global.fetch = (url, options) =>
    String(url).startsWith(base) ? realFetch(url, options) : modelReply();
  try {
    const response = await fetch(`${base}/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  } finally {
    global.fetch = realFetch;
    server.close();
  }
}

test("parses JSON wrapped in markdown fences", () => {
  assert.deepEqual(parseVerdict('```json\n{"relevant": false, "reason": "x"}\n```'), {
    relevant: false,
    reason: "x",
  });
});

test("rejects a reply without a true/false verdict", () => {
  assert.throws(() => parseVerdict('{"relevant": "no"}'));
});

test("returns the model's verdict", async () => {
  const { json } = await check(async () =>
    Response.json({ response: '{"relevant": false, "reason": "dance video"}' })
  );
  assert.deepEqual(json, { relevant: false, reason: "dance video" });
});

test("fails open when the model is down or replies with junk", async () => {
  const down = await check(async () => { throw new Error("connection refused"); });
  const junk = await check(async () => Response.json({ response: "sorry, no" }));
  assert.equal(down.json.relevant, true);
  assert.equal(junk.json.relevant, true);
});

test("rejects requests without a topic", async () => {
  const { status } = await check(async () => {}, { url: "https://a.com" });
  assert.equal(status, 400);
});
