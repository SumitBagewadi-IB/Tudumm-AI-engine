import "../../runner/lib/register.ts";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";

const { handleMarket } = await import("../src/market/routes.ts");
const { handleIngest } = await import("../src/market/ingest.ts");
const subtle = globalThis.crypto.subtle;
const originalTimingSafeEqual = subtle.timingSafeEqual;
subtle.timingSafeEqual = (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));

function envFor(batch) {
  return {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return { sql, params };
          },
        };
      },
      async batch(statements) {
        return batch(statements);
      },
    },
  };
}

const ctx = { waitUntil() {} };

test("ledger head uses the indexed head sequence rather than a full-table count", async () => {
  let sql = "";
  const env = envFor(async (statements) => {
    sql = statements[0].sql;
    return [{ results: [{ seq: 42, hash: "head-hash", at: "2026-11-13T10:00:00.000Z" }] }];
  });
  const response = await handleMarket(new Request("https://api.test/api/v1/market/ledger/head"), env, ctx);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    count: 42,
    headSeq: 42,
    headHash: "head-hash",
    asOf: "2026-11-13T10:00:00.000Z",
  });
  assert.doesNotMatch(sql, /COUNT\s*\(/i);
});

test("D1 read quota exhaustion returns a retryable JSON response", async () => {
  const env = envFor(async () => {
    throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
  });
  const response = await handleMarket(new Request("https://api.test/api/v1/market/universe"), env, ctx);
  assert.equal(response.status, 503);
  assert.ok(Number(response.headers.get("Retry-After")) > 0);
  assert.match((await response.json()).detail, /read quota.*midnight UTC/i);
});

test("ingest returns a retryable JSON response when D1 writes fail", async () => {
  const env = envFor(async () => {
    throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
  });
  env.INGEST_TOKEN = "test-token";
  const request = new Request("https://api.test/api/internal/ingest", {
    method: "POST",
    headers: { authorization: "Bearer test-token", "content-type": "application/json" },
    body: JSON.stringify({ job: "test-job", health: [{ source: "5paisa", ok: true, error: null }] }),
  });
  const response = await handleIngest(request, env, ctx);
  assert.equal(response.status, 503);
  assert.ok(Number(response.headers.get("Retry-After")) > 0);
  assert.equal((await response.json()).error, "market_unavailable");
});

test("Indian 15-minute candles serve stored 5paisa bars without daily-price fallback", async () => {
  const env = envFor(async (statements) => statements.map(({ sql }) => {
    if (sql.includes("SELECT symbol, t, o, h, l, c, v FROM")) {
      return { results: [{ symbol: "SBIN", t: 1_794_540_600, o: 800, h: 805, l: 799, c: 804, v: 250 }] };
    }
    return { results: [{ source: "5paisa", as_of: "2026-11-13T04:00:00.000Z" }] };
  }));
  const response = await handleMarket(new Request("https://api.test/api/v1/market/candles?symbol=SBIN&tf=15m&limit=400"), env, ctx);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.source, "5paisa");
  assert.equal(payload.tf, "15m");
  assert.equal(payload.bars.length, 1);
  assert.match(payload.note, /latest one is still forming/);
});

test("Indian 15-minute candles are unavailable rather than mislabeled when only EOD data exists", async () => {
  const env = envFor(async (statements) => statements.map(({ sql }) => sql.includes("SELECT symbol, t, o, h, l, c, v FROM")
    ? { results: [{ symbol: "SBIN", t: 1_794_540_600, o: 800, h: 805, l: 799, c: 804, v: 250 }] }
    : { results: [{ source: "nse-archives", as_of: "2026-11-12T10:30:00.000Z" }] }));
  const response = await handleMarket(new Request("https://api.test/api/v1/market/candles?symbol=SBIN&tf=15m"), env, ctx);
  const payload = await response.json();
  assert.equal(payload.source, "nse-archives");
  assert.deepEqual(payload.bars, []);
  assert.match(payload.note, /while live prices are coming in/);
});

after(() => {
  if (originalTimingSafeEqual) subtle.timingSafeEqual = originalTimingSafeEqual;
  else delete subtle.timingSafeEqual;
});

test("segments: marks stale or missing prices honestly and hides expired option data", async () => {
  const { segmentsView } = await import("../src/market/segments.ts");
  const now = Date.parse("2026-12-28T11:00:00Z"); // 16:30 IST, both markets open
  const row = (key, json, source = "5paisa") => ({ key, json: JSON.stringify(json), as_of: json.asOf, source });
  const chain = { expiry: "2026-12-29", futures: { close: 1325, nearExpiry: "2026-12-29" }, futuresMarket: null, buildUp: { label: "Long build-up" }, pcr: 0.9, maxPain: 1320, ivAtm: 20, lotSize: 500, asOf: "2026-12-24T10:00:00.000Z" };
  const db = { read: async () => [[
    row("deriv:RELIANCE", chain, "nse-archives"),
    row("deriv:TCS", { ...chain, expiry: "2026-11-23" }, "nse-archives"),
    row("deriv:NIFTY", { ...chain, futures: null, buildUp: null, pcr: null, maxPain: null, asOf: "2026-12-28T10:00:00.000Z" }),
    row("eod:NIFTY", { ...chain, pcr: 1.1, maxPain: 25300 }, "nse-archives"),
    row("seg:commodity", { kind: "commodity", items: [{ symbol: "GOLD" }], asOf: "2026-12-28T10:40:00.000Z" }),
  ]] };
  const v = await segmentsView(db, now);
  assert.deepEqual(v.fno.map((r) => [r.symbol, r.expired, r.freshness, r.future?.price ?? null, r.pcr, r.restAsOf]), [
    ["NIFTY", false, "realtime", null, 1.1, "2026-12-24T10:00:00.000Z"], // gaps filled from the last close, with its date
    ["RELIANCE", false, "eod", null, 0.9, null], // four days old: the dated figures stay, the price doesn't
    ["TCS", true, "eod", null, 0.9, null],
  ]);
  const closing = { read: async () => [[...(await db.read())[0], row("live:prices", { at: "2026-12-28T10:05:00.000Z", q: {}, f: { RELIANCE: { p: 1300, c: 1, a: Date.parse("2026-12-28T09:59:00Z") / 1000, e: "2026-12-29" } } })]] };
  const rel = (await segmentsView(closing, now)).fno.find((r) => r.symbol === "RELIANCE");
  assert.deepEqual([rel.future.price, rel.restAsOf], [1300, chain.asOf], "today's closing price stands in until the evening files");
  assert.deepEqual([v.commodity.open, v.commodity.live, v.commodity.items.length], [true, false, 1]);
  assert.deepEqual([v.currency.open, v.currency.live, v.currency.items], [true, false, []]);
});
