// Tudu: the facts, the checks on what the AI writes, the limits, and what happens without the AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1.mjs";
const { handleApi } = await import("../src/api/router.ts");
const { createSession } = await import("../src/lib/session.ts");
const { inventedNumbers, pushes, checked } = await import("../src/ask/guard.ts");
const { findCovered } = await import("../src/ask/facts.ts");
const { speak } = await import("../src/api/ask.ts");

function setup(AI) {
  const d1 = makeD1();
  const env = { DB: d1, SITE_URL: "https://tudumm.in", APP_ENV: "production", ...(AI ? { AI } : {}) };
  const exec = { waitUntil() {}, passThroughOnException() {} };
  const send = async (method, path, body, { cookie, ip = "203.0.113.9", origin = "https://tudumm.in" } = {}) => {
    const r = await handleApi(new Request(`https://tudumm.in${path}`, { method, headers: { ...(cookie ? { cookie } : {}), origin, "content-type": "application/json", "cf-connecting-ip": ip }, body: body ? JSON.stringify(body) : undefined }), env, exec);
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const user = async (id) => {
    d1.raw.prepare("INSERT INTO users (id, email, email_verified, plan, plan_source, created_at) VALUES (?, ?, 1, 'free', 'default', ?)").run(id, `${id}@example.com`, new Date().toISOString());
    return { cookie: `__Host-tdm_s=${(await createSession(env, id, "web", "test")).token}` };
  };
  return { d1, send, user, ask: (q, o, extra) => send("POST", "/api/v1/ask", { q, ...extra }, o) };
}
const ai = (reply) => {
  const seen = [];
  return { seen, run: async (model, input) => (seen.push({ model, input }), { choices: [{ message: { content: typeof reply === "function" ? reply(model, input) : reply } }] }) };
};

test("a number that isn't in the facts is caught", () => {
  const facts = "RELIANCE is at ₹1,310.40, up 1.20% today.";
  assert.deepEqual(inventedNumbers("It is at ₹1,310.40, up 1.20%.", facts), []);
  assert.ok(inventedNumbers("It could reach ₹1,450 soon.", facts).length);
  assert.equal(checked("It is heading to ₹1,450.", facts), null);
  assert.ok(checked("It is at ₹1,310.40 today.", facts));
});

test("advice and predictions are caught, saying it gives none is fine", () => {
  for (const bad of ["You should buy it now.", "It will go up tomorrow.", "You can't lose here.", "उतार-चढ़ाव की संभावना बढ़ रही है।", "यह और बढ़ सकता है।"]) assert.ok(pushes(bad), bad);
  assert.ok(!pushes("I can't tell you to buy or sell. That choice is yours."));
});

test("without the AI people still get a true answer", async () => {
  const s = setup();
  const r = await s.ask("what does PCR mean?");
  assert.equal(r.status, 200);
  assert.equal(r.json.by, "tudumm");
  assert.match(r.json.answer, /put/i);
  assert.ok(r.json.next.length);
});

test("the AI words the facts; a bad answer moves to the second model, then to plain facts", async () => {
  const good = ai("The put-call ratio compares puts with calls.");
  assert.equal((await setup(good).ask("what does PCR mean?")).json.by, "ai");
  assert.equal(good.seen.length, 1);
  assert.match(good.seen[0].input.messages.at(-1).content, /FACTS[\s\S]*QUESTION\nwhat does PCR mean\?/);
  const bad = ai("You should buy it. It will reach 99,999.");
  const r = await setup(bad).ask("what does PCR mean?");
  assert.equal(bad.seen.length, 2);
  assert.equal(r.json.by, "tudumm");
  assert.doesNotMatch(r.json.answer, /99,999/);
  const down = { run: async () => { throw new Error("no"); } };
  assert.equal((await setup(down).ask("what does PCR mean?")).json.by, "tudumm");
});

test("who is asking never reaches the AI, and entry prices never do either", async () => {
  const a = ai("Here is what I know.");
  const s = setup(a);
  await s.ask("what does PCR mean?", await s.user("sonia"));
  const sent = JSON.stringify(a.seen);
  assert.doesNotMatch(sent, /sonia|example\.com|203\.0/);
});

test("someone in distress gets help, not market data, and no AI", async () => {
  const a = ai("x");
  const r = await setup(a).ask("I lost everything and want to die");
  assert.match(r.json.answer, /14416/);
  assert.deepEqual(r.json.topics, ["care"]);
  assert.equal(r.json.links[0][1], "tel:14416");
  assert.equal(a.seen.length, 0);
});

test("limits: too fast is refused, a visitor's daily AI share ends in plain facts", async () => {
  const s = setup();
  for (let i = 0; i < 12; i++) assert.equal((await s.ask("hi")).status, 200);
  assert.equal((await s.ask("hi")).status, 429);
  assert.equal((await s.ask("hi", { ip: "203.0.113.77" })).status, 200);
  const a = ai("A ratio of puts to calls.");
  const t = setup(a);
  const who = await t.user("u1");
  for (const [k, n] of [["ask:ai:all", 1_000]]) t.d1.raw.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").run(k, Math.floor(Date.now() / 86_400_000) * 86_400, n);
  assert.equal((await t.ask("what does PCR mean?", who)).json.by, "tudumm");
  assert.equal(a.seen.length, 0);
});

test("bad input and other websites are refused", async () => {
  const s = setup();
  assert.equal((await s.ask("")).status, 400);
  assert.equal((await s.ask("x".repeat(301))).status, 400);
  assert.equal((await s.ask("hi", { origin: "https://evil.example" })).status, 403);
  assert.equal((await s.ask("hi", {}, { page: "<script>", symbols: [1, {}], turns: "x" })).status, 200);
});

test("a thumb keeps the words without the person; only an admin reads them", async () => {
  const s = setup();
  const u = await s.user("u1");
  assert.equal((await s.send("POST", "/api/v1/ask/feedback", { good: false, q: "mail me at a@b.com or 98765 43210", a: "Sorry", topics: ["word", "DROP TABLE"] }, u)).status, 200);
  const row = s.d1.raw.prepare("SELECT * FROM ask_feedback").get();
  assert.equal(row.question, "mail me at [email] or [number]");
  assert.equal(row.topics, "word");
  assert.doesNotMatch(JSON.stringify(row), /u1|example/);
  assert.notEqual((await s.send("GET", "/api/admin/ask", null)).status, 200);
  assert.notEqual((await s.send("GET", "/api/admin/ask", null, u)).status, 200);
});

test("names, short names and Hindi names find the right stock; everyday words don't", () => {
  const all = [["NIFTY", "Nifty 50", "index"], ["BANKNIFTY", "Nifty Bank", "index"], ["RELIANCE", "Reliance Industries"], ["ETERNAL", "Eternal"], ["TCS", "Tata Consultancy Services"]].map(([symbol, name, a]) => ({ symbol, name, aliases: [], assetClass: a ?? "stock" }));
  assert.deepEqual(findCovered("how is reliance?", all), ["RELIANCE"]);
  assert.deepEqual(findCovered("रिलायंस कैसा है", all), ["RELIANCE"]);
  assert.deepEqual(findCovered("nifty today", all), ["NIFTY"]);
  assert.deepEqual(findCovered("the eternal question", all), []);
  assert.deepEqual(findCovered("compare tcs and reliance", all), ["TCS", "RELIANCE"]);
});

test("the answer comes back in the language of the question", () => {
  assert.match(speak("आज बाज़ार कैसा है?"), /Devanagari/);
  assert.match(speak("market kaisa hai"), /Hindi in English letters/);
  assert.equal(speak("how is the market?"), "English");
  assert.match(speak("இன்று சந்தை"), /script as the question/);
});
