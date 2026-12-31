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

test("ingest neither stores nor sends on a live row that was held up in market hours", async (t) => {
  const NOW = Date.parse("2026-12-30T05:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const post = async (ageSec) => {
    const writes = [];
    const sent = [];
    const waits = [];
    const env = envFor(async (statements) => {
      writes.push(...statements);
      return statements.map(() => ({ results: [] }));
    });
    env.INGEST_TOKEN = "test-token";
    env.HUB = { idFromName: () => "x", get: () => ({ publish: async (m) => void sent.push(...m) }) };
    const at = new Date(NOW - ageSec * 1000).toISOString();
    const response = await handleIngest(new Request("https://api.test/api/internal/ingest", {
      method: "POST",
      headers: { authorization: "Bearer test-token", "content-type": "application/json" },
      body: JSON.stringify({ job: "test-job", candles: [{ symbol: "SBIN", tf: "15m", t: NOW / 1000 - 900, o: 1, h: 1, l: 1, c: 1, v: 1 }], snapshots: [{ key: "live:prices", json: { at, q: { SBIN: { p: 800, c: 1, a: NOW / 1000 - 30 } } }, asOf: at, source: "5paisa" }] }),
    }), env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    assert.equal(response.status, 200);
    return { wrote: (await response.json()).wrote, stored: writes.some((w) => JSON.stringify(w.params).includes("live:prices")), sent: sent.length };
  };
  const fresh = await post(5);
  assert.deepEqual([fresh.stored, fresh.sent, fresh.wrote.candles], [true, 1, 1]);
  const late = await post(21);
  assert.deepEqual([late.stored, late.sent, late.wrote.candles], [false, 0, 1]);
});

test("a live price the feed confirmed too long ago is stale; a quiet but confirmed one is not", async () => {
  const { buildUniverse } = await import("../src/market/universe.ts");
  const now = Date.parse("2026-12-30T05:00:00Z");
  const q = (k) => ({ p: 800, c: 1, pc: 790, a: now / 1000 - 100, ...(k ? { k } : {}) });
  const json = JSON.stringify({ at: new Date(now - 6_000).toISOString(), q: { SBIN: q(), TCS: q(26), INFY: q(35) } });
  const db = { read: async (stmts) => stmts.map((s) => (s.sql.includes("FROM snapshots") ? [{ key: "live:prices", json }] : [])) };
  const u = await buildUniverse(db, now);
  const stale = Object.fromEntries(u.instruments.map((i) => [i.symbol, i.stale]));
  assert.deepEqual([stale.SBIN, stale.TCS, stale.INFY], [false, false, true]);
});

test("Indian 15-minute candles serve stored 5paisa bars without daily-price fallback", async () => {
  const env = envFor(async (statements) => statements.map(({ sql }) => {
    if (sql.includes("FROM candles")) {
      return { results: [{ symbol: "SBIN", t: 1_794_541_500, o: 800, h: 805, l: 799, c: 804, v: 250 }] };
    }
    return { results: [{ source: "5paisa", as_of: "2026-11-13T04:00:00.000Z" }] };
  }));
  const response = await handleMarket(new Request("https://api.test/api/v1/market/candles?symbol=SBIN&tf=15m&limit=400"), env, ctx);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.source, "5paisa");
  assert.equal(payload.tf, "15m");
  assert.deepEqual(payload.bars.map((b) => [b.t, b.c]), [[1_794_541_500, 804]]);
  assert.match(payload.note, /latest one is still forming/);
});

test("Indian 15-minute candles are unavailable rather than mislabeled when only EOD data exists", async () => {
  const env = envFor(async (statements) => statements.map(({ sql }) => sql.includes("FROM candles")
    ? { results: [{ symbol: "SBIN", t: 1_794_541_500, o: 800, h: 805, l: 799, c: 804, v: 250 }] }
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

test("segments: prices follow their own market's hours, and a day without trades shows the last close as that", async () => {
  const { segmentsView } = await import("../src/market/segments.ts");
  const now = Date.parse("2026-12-30T14:00:00Z"); // 19:30 IST: only MCX is open
  const iso = (sec) => new Date(now - sec * 1000).toISOString();
  const view = async (seen, trade) => (await segmentsView({ read: async () => [[{ key: "seg:commodity", source: "5paisa", json: JSON.stringify({ kind: "commodity", items: [{ symbol: "GOLD", asOf: iso(trade) }], asOf: iso(5), seen: iso(seen) }) }]] }, now)).commodity;
  assert.deepEqual([(await view(10, 10)).live, (await view(30, 3_000)).live, (await view(31, 31)).live], [true, true, false]);
  const holiday = await view(86_400, 86_400);
  assert.deepEqual([holiday.open, holiday.live, holiday.asOf, holiday.items.length], [false, false, iso(86_400), 1]);
});

test("option chain: after 20 s without news the strikes stay and the prices go", async () => {
  const { chainView } = await import("../src/market/views.ts");
  const { BY_SYMBOL } = await import("../src/market/instruments.ts");
  const at = Date.parse("2026-12-30T05:00:00Z");
  const c = { asOf: new Date(at).toISOString(), source: "5paisa", spot: 100, rows: [{ strike: 100, callOI: 5, putOI: 6, callLTP: 7, putLTP: 8 }], futuresMarket: { price: 101 }, quoteCoverage: { selected: 2, listed: 2, live: 2 } };
  const v = (sec, x = {}) => chainView(BY_SYMBOL.get("NIFTY"), { ...c, ...x }, at + sec * 1000);
  assert.deepEqual([v(20).spot, v(20).rows[0].callLTP, v(20).stale], [100, 7, false]);
  assert.deepEqual([v(21).spot, v(21).futuresMarket, v(21).quoteCoverage.live, v(21).stale, v(21).rows], [null, null, 0, true, [{ strike: 100, callOI: 5, putOI: 6, callLTP: null, putLTP: null }]]);
  assert.equal(v(301).available, false);
  assert.equal(v(3_000, { source: "nse-archives" }).rows[0].callLTP, 7, "a day-end chain carries its date");
});

test("strike prices: day-end lists around the price; live chains and past expiries are left out", async () => {
  const { strikesView } = await import("../src/market/views.ts");
  const now = Date.parse("2026-12-31T05:00:00Z");
  const row = (k) => ({ strike: k, callOI: 500, putOI: 1000, callLTP: k === 1200 ? null : 9.5, putLTP: 3 });
  const chain = (symbol, x = {}) => ({ key: `deriv:${symbol}`, source: "x", as_of: "", json: JSON.stringify({ source: "nse-archives", expiry: "2027-01-25", tradeDate: "2026-12-30", lotSize: 500, atm: 1200, rows: Array.from({ length: 31 }, (_, i) => row(1050 + i * 10)), ...x }) });
  const { items } = await strikesView({ read: async () => [[chain("RELIANCE"), chain("NIFTY", { source: "5paisa" }), chain("TCS", { expiry: "2026-12-30" }), chain("INFY", { rows: [] })]] }, now);
  assert.deepEqual(items.map((x) => x.symbol), ["RELIANCE"]);
  assert.deepEqual([items[0].rows.length, items[0].rows[0][0], items[0].rows[5], items[0].more, items[0].lotSize], [11, 1150, [1200, null, 3, 500, 1000], true, 500]);
});

test("1-hour and 4-hour candles: stored hours, then today's from 15-minute bars and the live price", async (t) => {
  const { candlesView } = await import("../src/market/views.ts");
  const { BY_SYMBOL } = await import("../src/market/instruments.ts");
  const now = Date.parse("2026-12-30T05:20:00Z"); // 10:50
  t.mock.timers.enable({ apis: ["Date"], now });
  const at = (s) => Date.parse(s) / 1000;
  const open = at("2026-12-30T03:45:00Z");
  const bar = (tm, c, v = 1) => ({ t: tm, o: c, h: c + 1, l: c - 1, c, v });
  const hours = [bar(at("2026-12-29T07:45:00Z"), 700), bar(at("2026-12-29T09:45:00Z"), 710)]; // 13:15 and 15:15 yesterday
  const quarters = [bar(at("2026-12-29T09:45:00Z"), 1), bar(open - 900, 5), ...[0, 1, 2, 3, 4].map((i) => bar(open + i * 900, 720 + i))];
  const db = (ago, source = "5paisa") => ({ read: async (stmts) => stmts.map(({ sql, params }) => {
    if (sql.includes("FROM snapshots")) return [{ key: "live:prices", json: JSON.stringify({ at: new Date(now - ago * 1000).toISOString(), q: { SBIN: { p: 750, c: 1, a: now / 1000 - ago, b: [[open + 5400, 724, 751, 724, 750, 3]] } } }) }];
    if (sql.includes("quotes_now")) return [{ source, as_of: new Date(now).toISOString() }];
    return params.includes("1H") ? hours : quarters;
  }) });
  const get = (tf, ...a) => candlesView(db(...a), BY_SYMBOL.get("SBIN"), tf, 300);
  const one = await get("1H", 5);
  assert.deepEqual(one.bars.map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]), [
    [hours[0].t, 700, 701, 699, 700, 1], [hours[1].t, 710, 711, 709, 710, 1],
    [open, 720, 724, 719, 723, 4], [open + 3600, 724, 751, 723, 750, 4],
  ], "no pre-open bar, and yesterday's stored hour isn't replaced");
  const four = await get("4H", 5);
  assert.deepEqual(four.bars.map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]), [[hours[0].t, 700, 711, 699, 710, 2], [open, 720, 751, 719, 750, 8]]);
  assert.deepEqual([one.tf, four.tf, one.freshness], ["1H", "4H", "realtime"]);
  assert.equal((await get("1H", 30)).bars.at(-1).c, 724, "a price the feed no longer confirms isn't drawn");
  assert.deepEqual((await get("4H", 5, "nse-archives")).bars, []);
});

test("candles and India VIX use the live row only while the feed confirms the price", async (t) => {
  const { candlesView, contextView } = await import("../src/market/views.ts");
  const { BY_SYMBOL } = await import("../src/market/instruments.ts");
  const now = Date.parse("2026-12-30T05:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const bucket = Math.floor(now / 900_000) * 900;
  const day = Date.parse("2026-12-30T00:00:00Z") / 1000;
  const db = (ago, x) => ({ read: async (stmts) => stmts.map(({ sql }) => {
    if (sql.includes("FROM snapshots")) return [{ key: "live:prices", source: "5paisa", as_of: "", json: JSON.stringify({ at: new Date(now - ago * 1000).toISOString(), q: { SBIN: { p: 800, c: 1, a: now / 1000 - 200, pc: 790, d: [1, 900, 1, 9], b: [[bucket, 1, 900, 1, 800, 9]], ...x }, INDIAVIX: { p: 13.5, c: 1, a: now / 1000 - ago, ...x } } }) }];
    if (sql.includes("quotes_now")) return [{ symbol: "INDIAVIX", price: 12, change_pct: 1, source: "5paisa", as_of: new Date(now - 200_000).toISOString() }];
    return sql.includes("candles") ? [{ t: sql.includes("15m") ? bucket : day, o: 1, h: 1, l: 1, c: 700, v: 1 }] : [];
  }) });
  const last = async (tf, ...a) => (await candlesView(db(...a), BY_SYMBOL.get("SBIN"), tf, 300)).bars.at(-1)?.c;
  const vix = async (...a) => (await contextView(db(...a), BY_SYMBOL.get("SBIN"))).items[0].value;
  for (const tf of ["15m", "1D"]) {
    assert.equal(await last(tf, 5, {}), 800);
    assert.equal(await last(tf, 5, { k: 30 }), 800);
    assert.notEqual(await last(tf, 6, { k: 35 }), 800);
    assert.notEqual(await last(tf, 21, {}), 800);
  }
  assert.deepEqual([await vix(5, {}), await vix(6, { k: 35 }), await vix(21, {})], [13.5, "—", "—"]);
});

test("a visitor who reads the database too often is told to wait; a broken limiter lets everyone through", async () => {
  let reads = 0;
  const db = { prepare: () => ({ bind() { return this; }, all: async () => (reads++, { results: [] }) }), batch: async (s) => (reads++, s.map(() => ({ results: [] }))) };
  const keys = [];
  const ask = (READS) => handleMarket(new Request("https://api.test/api/v1/market/ledger/head", { headers: { "cf-connecting-ip": "2001:db8:1:2:3::9" } }), { DB: db, READS }, { waitUntil() {} });
  const no = await ask({ limit: async ({ key }) => (keys.push(key), { success: false }) });
  assert.equal(no.status, 429);
  assert.equal(no.headers.get("retry-after"), "60");
  assert.equal(reads, 0);
  assert.deepEqual(keys, ["2001:db8:1:2::/64"]);
  assert.equal((await ask({ limit: async () => { throw new Error("down"); } })).status, 200);
  assert.ok(reads > 0);
});
