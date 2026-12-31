// Response builders for /derivatives, /fundamentals, /context, /depth, /candles (shapes in README-market.md).
import type { Candle } from "../engine/types";
import { percentileRank, roundTo } from "../engine/util";
import type { InstrumentDef } from "./types";
import { INSTRUMENTS, naReasons, nseSessionOpen } from "./instruments";
import type { MarketDb } from "./store";
import { newestCandlesStmt, parseJson, readCandlesStmt, readSnapshotsStmt, stmt } from "./store";
import { toHours } from "./bars";
import type { ChainSnapshot, IndexFundSnapshot, VixHistorySnapshot } from "./snapshots";
import { benchmarkTrend } from "./snapshots";
import { confirmed, isCurrent, LIVE_MAX_SEC, readLive, withLiveBars } from "./live";

async function snaps(db: MarketDb, keys: string[]) {
  const [rows] = await db.read([readSnapshotsStmt(keys)]);
  return new Map((rows ?? []).map((r) => [String(r.key), { json: parseJson<unknown>(r.json, null), asOf: String(r.as_of), source: String(r.source) }]));
}

async function quotes(db: MarketDb, syms: string[]) {
  const [rows] = await db.read([stmt(`SELECT * FROM quotes_now WHERE symbol IN (SELECT value FROM json_each(?))`, JSON.stringify(syms))]);
  return new Map((rows ?? []).map((r) => [String(r.symbol), r]));
}

/* ---------------- derivatives ---------------- */
export async function derivativesView(db: MarketDb, i: InstrumentDef) {
  if (i.derivKind === "none") {
    return { available: false, kind: "none", symbol: i.symbol, reason: naReasons(i).derivatives ?? "No free derivatives feed for this instrument." };
  }
  const s = (await snaps(db, [`deriv:${i.symbol}`])).get(`deriv:${i.symbol}`);
  if (!s || !s.json) {
    return { available: false, kind: i.derivKind, symbol: i.symbol, reason: "No futures and options data yet. It arrives after the close." };
  }
  return chainView(i, s.json as ChainSnapshot, Date.now());
}

/** While the market is open an older chain keeps its strikes and open interest, without prices, for this long. */
const CHAIN_KEEP_SEC = 300;
/** The India VIX answer is kept 5 s at the edge and 25 s on the page. */
const VIX_MAX_MS = 30_000;

/** One strike: strike, call price, put price, open calls, open puts. Prices are null when nobody traded it that day. */
export type StrikeRow = [number, number | null, number | null, number, number];
const NEAR_STRIKES = 5;

/** The strikes near the price for every name with options, from the last evening's files. Names with a live chain
 *  (NIFTY, BANKNIFTY) are left out: their prices move, so the page asks for those on their own. */
export async function strikesView(db: MarketDb, now = Date.now()) {
  const fo = INSTRUMENTS.filter((i) => i.derivKind === "option_chain");
  const by = await snaps(db, fo.map((i) => `deriv:${i.symbol}`));
  return {
    items: fo.flatMap((i) => {
      const c = by.get(`deriv:${i.symbol}`)?.json as ChainSnapshot | null | undefined;
      if (!c?.rows?.length || c.source === "5paisa" || expiredAt(c.expiry, now)) return [];
      const mid = Math.max(0, c.rows.findIndex((r) => r.strike === c.atm));
      const near = c.rows.slice(Math.max(0, mid - NEAR_STRIKES), mid + NEAR_STRIKES + 1);
      return [{ symbol: i.symbol, expiry: c.expiry, lotSize: c.lotSize, tradeDate: c.tradeDate, more: c.rows.length > near.length, rows: near.map((r): StrikeRow => [r.strike, r.callLTP, r.putLTP, r.callOI, r.putOI]) }];
    }),
  };
}
/** NSE options stop trading at 15:30 IST on their expiry day. */
export const expiredAt = (expiry: string, now: number) => Date.parse(`${expiry}T10:00:00Z`) < now;

export function chainView(i: InstrumentDef, c: ChainSnapshot, now: number) {
  const ageSec = Math.max(0, Math.round((now - Date.parse(c.asOf)) / 1000));
  const live = c.source === "5paisa";
  // old option prices are worse than none while the market is open
  const old = live && ageSec > LIVE_MAX_SEC && nseSessionOpen(now);
  if (old && ageSec > CHAIN_KEEP_SEC) return { available: false, kind: i.derivKind, symbol: i.symbol, reason: "Live option prices are updating. They return in a moment." };
  return {
    available: true,
    kind: "option_chain",
    symbol: i.symbol,
    underlying: c.underlying,
    spot: old ? null : c.spot,
    expiry: c.expiry,
    dte: c.dte,
    tradeDate: c.tradeDate,
    rows: old ? c.rows.map((r) => ({ ...r, callLTP: null, putLTP: null })) : c.rows,
    atm: c.atm,
    step: c.step,
    pcr: c.pcr,
    pcrVolume: c.pcrVolume,
    maxPain: c.maxPain,
    ivAtm: c.ivAtm,
    ivRank: c.ivRank,
    skew: c.skew,
    callWall: c.callWall,
    putWall: c.putWall,
    buildUp: c.buildUp,
    futures: c.futures,
    futuresMarket: old ? null : (c.futuresMarket ?? null),
    oiAvailable: c.oiAvailable ?? true,
    quoteCoverage: c.quoteCoverage ? { ...c.quoteCoverage, ...(old ? { live: 0 } : {}) } : null,
    lotSize: c.lotSize,
    lotNote: c.lotNote,
    notes: c.notes,
    convention: c.convention,
    asOf: c.asOf,
    source: c.source,
    freshness: live ? "realtime" : "eod",
    stale: old,
    ageSec,
    proxyNote: i.proxyNote,
  };
}

/* ---------------- fundamentals ---------------- */
type Metric = { key: string; label: string; value: number | null; unit: string };

export async function fundamentalsView(db: MarketDb, i: InstrumentDef) {
  const na = (reason: string) => ({ available: false, symbol: i.symbol, kind: "na", reason, metrics: [] as Metric[], asOf: null, source: null });
  if (i.assetClass === "index") {
    const s = (await snaps(db, [`fund:${i.symbol}`])).get(`fund:${i.symbol}`);
    if (!s || !s.json) return na("No index figures yet. They arrive after the close.");
    const f = s.json as IndexFundSnapshot;
    const pctl = f.pe !== null && f.peHistory.length >= 60 ? percentileRank(f.peHistory.map((x) => x[1]), f.pe) : null;
    return {
      available: true,
      symbol: i.symbol,
      kind: "index",
      metrics: [
        { key: "pe", label: "P/E", value: f.pe, unit: "x" },
        { key: "pb", label: "P/B", value: f.pb, unit: "x" },
        { key: "divYield", label: "Dividend yield", value: f.divYield, unit: "%" },
        { key: "pePercentile1y", label: "P/E percentile (past year)", value: pctl, unit: "pctl" },
      ] as Metric[],
      basis: "index",
      periodEnd: f.date,
      asOf: s.asOf,
      source: "nse-archives",
    };
  }
  return na(naReasons(i).fundamentals ?? "No free fundamentals source for this instrument.");
}

/* ---------------- context ---------------- */
type Item = { kind: "sentiment" | "macro"; label: string; value: number | string; note: string };

export async function contextView(db: MarketDb, i: InstrumentDef) {
  const items: Item[] = [];
  const row = await readLive(db);
  const live = isCurrent(row, Date.now()) ? row : null;
  let asOf: string | null = null;
  const touch = (a: string) => (asOf = !asOf || a > asOf ? a : asOf);
  const vix = async (quoteKey: string, histKey: string, label: string) => {
    const [qs, ss] = await Promise.all([quotes(db, [quoteKey]), snaps(db, [histKey])]);
    const q = qs.get(quoteKey);
    if (!q) return;
    const h = ss.get(histKey)?.json as VixHistorySnapshot | null;
    const now = Date.now();
    const x = live?.q[quoteKey];
    const open = nseSessionOpen(now);
    const cur = !open || (confirmed(live, x, now) && now - (x?.a ?? 0) * 1000 <= VIX_MAX_MS) ? x : undefined;
    // an old level isn't today's mood
    if (!cur && open && now - Date.parse(String(q.as_of)) > VIX_MAX_MS) return void items.push({ kind: "sentiment", label, value: "—", note: "Updating" });
    const px = cur ? cur.p : Number(q.price);
    const pctl = h && h.history.length >= 60 ? percentileRank(h.history.map((x) => x[1]), px) : null;
    const chg = cur ? cur.c : q.change_pct !== null ? Number(q.change_pct) : null;
    items.push({ kind: "sentiment", label, value: px, note: `${chg !== null ? `${chg >= 0 ? "+" : ""}${roundTo(chg, 1)}% on the day` : "level"}${pctl !== null ? ` · ${pctl}th percentile of the past year` : ""}` });
    touch(cur ? new Date(cur.a * 1000).toISOString() : String(q.as_of));
  };
  await vix("INDIAVIX", "ctx:IN", "India VIX (NSE)");
  if (i.benchmark) {
    const [rows] = await db.read([readCandlesStmt([i.benchmark], "1D", 260)]);
    const bars: Candle[] = (rows ?? []).map((r) => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }));
    const bt = benchmarkTrend(i.benchmark, bars);
    if (bt) {
      const word = bt.aboveEma200 && bt.ema50Rising ? "uptrend" : !bt.aboveEma200 && !bt.ema50Rising ? "downtrend" : "mixed";
      items.push({ kind: "macro", label: `${i.benchmark} trend`, value: word, note: `${bt.aboveEma200 ? "Above" : "Below"} its 200-day EMA; 50-day EMA ${bt.ema50Rising ? "rising" : "falling"}.` });
    }
  }
  if (!items.length) return { available: false, symbol: i.symbol, items, reason: naReasons(i).context ?? "No market-mood data for this one yet.", asOf: null };
  return { available: true, symbol: i.symbol, items, asOf, reason: null };
}

/* ---------------- depth ---------------- */
export function depthView(i: InstrumentDef) {
  return { available: false, symbol: i.symbol, reason: "NSE order book isn't available on this data.", topOfBook: null };
}

/* ---------------- candles ---------------- */
/** Hourly bars kept per instrument: about half a year. */
export const HOUR_BARS = 1000;
/** Stored 1-hour bars. They change once a day, so the route keeps them for half an hour. */
export async function storedHours(db: MarketDb, symbol: string): Promise<Bar[]> {
  const [rows] = await db.read([newestCandlesStmt(symbol, "1H", HOUR_BARS)]);
  return inOrder(rows);
}
const INTRADAY_NOTE: Record<string, [some: string, none: string]> = {
  "15m": ["Each candle covers 15 minutes. The latest one is still forming.", "No 15-minute candles yet. They build up during market hours."],
  "1H": ["Hours count from the 9:15 open, so the last candle of a day covers 15 minutes.", "No 1-hour candles yet. They build up during market hours."],
  "4H": ["Two candles a day: 9:15 to 1:15 and 1:15 to 3:30.", "No 4-hour candles yet. They build up during market hours."],
};

export async function candlesView(db: MarketDb, i: InstrumentDef, tf: string, limit: number, hours: (symbol: string) => Promise<Bar[]> = (s) => storedHours(db, s)) {
  if (tf === "15m" || tf === "1H" || tf === "4H") {
    const long = tf !== "15m";
    // Only the 15-minute bars after the stored hours are needed: about a day of them.
    const past = long ? await hours(i.symbol) : [];
    const till = past[past.length - 1]?.t ?? 0;
    const [[rows, quote], live] = await Promise.all([
      db.read([newestCandlesStmt(i.symbol, "15m", long ? 400 : limit, till), stmt(`SELECT source, as_of FROM quotes_now WHERE symbol = ?`, i.symbol)]),
      readLive(db),
    ]);
    const now = Date.now();
    // a price the feed no longer confirms adds nothing to the stored bars
    const cur = !nseSessionOpen(now) || confirmed(live, live?.q[i.symbol], now) ? live : null;
    // the feed can leave a flat bar just before the open or after the close
    let bars = withLiveBars(inOrder(rows), cur?.q[i.symbol], cur?.at, "15m").filter((b) => nseSessionOpen(b.t * 1000));
    if (long) {
      const one = [...past, ...toHours(bars, 1).filter((b) => b.t > till)];
      bars = tf === "1H" ? one : toHours(one, 4);
    }
    bars = bars.slice(-limit);
    const liveQuote = quote?.[0]?.source === "5paisa";
    const [some, none] = INTRADAY_NOTE[tf] as [string, string];
    return {
      symbol: i.symbol,
      tf,
      requestedTf: tf,
      ohlc: true,
      bars: liveQuote ? bars : [],
      source: liveQuote ? "5paisa" : i.source,
      freshness: liveQuote ? "realtime" : i.freshness,
      asOf: liveQuote && quote?.[0]?.as_of ? String(quote[0].as_of) : null,
      note: !liveQuote ? "These candles appear while live prices are coming in." : bars.length ? some : none,
    };
  }
  const weekly = tf === "1W";
  const [[rows], live] = await Promise.all([db.read([newestCandlesStmt(i.symbol, "1D", weekly ? Math.min(400, limit * 5) : limit)]), readLive(db)]);
  let bars = inOrder(rows);
  // today's bar from the live row, unless the stored one is from a later day
  const lq = live?.q[i.symbol];
  if (lq && confirmed(live, lq, Date.now()) && (!bars.length || lq.a >= (bars[bars.length - 1]?.t ?? 0)) && nseSessionOpen(Date.now())) bars = withLiveBars(bars, lq, live?.at, "1D").slice(weekly ? 0 : -limit);
  let note: string | null = null;
  let served = "1D";
  if (weekly) {
    bars = toWeekly(bars).slice(-limit);
    served = "1W";
    note = "Weekly bars aggregated from daily bars (weeks start Monday).";
  }
  return { symbol: i.symbol, tf: served, requestedTf: tf, ohlc: i.ohlc, bars, source: i.source, freshness: i.freshness, asOf: bars.length ? new Date((bars[bars.length - 1]?.t ?? 0) * 1000).toISOString() : null, note };
}

type Bar = Candle;
const rowBar = (r: Record<string, unknown>): Bar => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) });
const inOrder = (rows: Record<string, unknown>[] | undefined): Bar[] => (rows ?? []).map(rowBar).sort((a, b) => a.t - b.t);

export function toWeekly(bars: { t: number; o: number; h: number; l: number; c: number; v: number }[]) {
  const out: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  for (const b of bars) {
    const day = Math.floor(b.t / 86400);
    const monday = (day - ((new Date(b.t * 1000).getUTCDay() + 6) % 7)) * 86400;
    const w = out[out.length - 1];
    if (w && w.t === monday) {
      w.h = Math.max(w.h, b.h);
      w.l = Math.min(w.l, b.l);
      w.c = b.c;
      w.v += b.v;
    } else out.push({ t: monday, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
  }
  return out;
}
