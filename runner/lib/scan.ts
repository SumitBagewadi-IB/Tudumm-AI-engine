// The opportunity scan itself: pure, no network. Every number on day i uses prices up to day i only.
import type { AiSnapshot, AiTier, OppFut, OppRecord, OppRow, OppSnapshot, SharesSnapshot } from "../../worker/src/market/opps.ts";
import { AI_TIERS, COST, HOLD, STOP_ATR } from "../../worker/src/market/opps.ts";
import { adjustSplits, roundTo } from "../../worker/src/engine/util.ts";

/** symbol, open, high, low, close, previous close, volume, traded value ₹, trades, [name, ISIN] */
export type AllRow = [string, number, number, number, number, number, number, number, number, string?, string?];
export interface MarketDay { date: string; rows: AllRow[] }

const MIN_VALUE = 5e7; // ₹5 crore a day
const MIN_PRICE = 20;
const WARM = 200;
/** Sessions the rule is re-measured over on every run. */
const RECORD_SESSIONS = 120;

export interface Series { symbol: string; o: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array; v: Float64Array; val: Float64Array; atr: Float64Array; m20: Float64Array; m50: Float64Array; m200: Float64Array; v20: Float64Array }

/** Mean of the last n values; NaN while any of them is missing. */
function mean(x: Float64Array, n: number): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  let sum = 0;
  let have = 0;
  for (let i = 0; i < x.length; i++) {
    const add = x[i] as number;
    if (!Number.isNaN(add)) (sum += add), have++;
    const old = i >= n ? (x[i - n] as number) : NaN;
    if (!Number.isNaN(old)) (sum -= old), have--;
    if (have === n) out[i] = sum / n;
  }
  return out;
}
const highest = (x: Float64Array, i: number, n: number) => {
  let m = -Infinity;
  for (let k = Math.max(0, i - n + 1); k <= i; k++) if ((x[k] as number) > m) m = x[k] as number;
  return m;
};

export function buildSeries(days: MarketDay[], keep: (symbol: string) => boolean): Series[] {
  const N = days.length;
  const by = new Map<string, { t: number; o: number; h: number; l: number; c: number; v: number; val: number }[]>();
  days.forEach((d, t) => {
    for (const r of d.rows) {
      if (!keep(r[0]) || !(r[1] > 0 && r[3] > 0 && r[4] > 0 && r[2] >= r[3])) continue;
      let a = by.get(r[0]);
      if (!a) by.set(r[0], (a = []));
      a.push({ t, o: r[1], h: r[2], l: r[3], c: r[4], v: r[6], val: r[7] });
    }
  });
  const out: Series[] = [];
  for (const [symbol, raw] of by) {
    const col = () => new Float64Array(N).fill(NaN);
    const [o, h, l, c, v, val, tr] = [col(), col(), col(), col(), col(), col(), col()];
    let prev = NaN;
    for (const b of adjustSplits(raw)) {
      o[b.t] = b.o; h[b.t] = b.h; l[b.t] = b.l; c[b.t] = b.c; v[b.t] = b.v; val[b.t] = b.val;
      if (!Number.isNaN(prev)) tr[b.t] = Math.max(b.h, prev) - Math.min(b.l, prev);
      prev = b.c;
    }
    out.push({ symbol, o, h, l, c, v, val, atr: mean(tr, 14), m20: mean(c, 20), m50: mean(c, 50), m200: mean(c, 200), v20: mean(val, 20) });
  }
  return out;
}

interface Cand { s: Series; mom: number; month: number; offHigh: number; atrPct: number; uptrend: boolean; up: number; gap: number; ext: number; strong: boolean; pass: boolean }

/** Every liquid stock on day i, with `pass` = the full rule. */
function judge(series: Series[], i: number): { liquid: Cand[]; breadth: number } {
  const liquid: Cand[] = [];
  for (const s of series) {
    const at = (x: Float64Array, k = i) => x[k] as number;
    const c = at(s.c);
    const atrPct = at(s.atr) / c;
    if (!(at(s.v20) > MIN_VALUE) || !(c >= MIN_PRICE) || Number.isNaN(at(s.m200)) || Number.isNaN(at(s.c, i - 126)) || Number.isNaN(at(s.c, i - 21)) || !(atrPct > 0.01 && atrPct < 0.07)) continue;
    let up = 0;
    let all = 0;
    let gap = 0;
    for (let k = i - 49; k <= i; k++) {
      all += at(s.v, k);
      if (at(s.c, k) > at(s.c, k - 1)) up += at(s.v, k);
      gap = Math.max(gap, Math.abs(at(s.o, k) / at(s.c, k - 1) - 1));
    }
    liquid.push({
      s, atrPct, gap, up: up / all, strong: false, pass: false,
      mom: at(s.c, i - 21) / at(s.c, i - 126) - 1, month: c / at(s.c, i - 21) - 1, offHigh: 1 - c / highest(s.h, i, 250),
      uptrend: c > at(s.m50) && at(s.m50) > at(s.m200) && at(s.m50) > at(s.m50, i - 20), ext: (c - at(s.m20)) / at(s.atr),
    });
  }
  const cut = [...liquid].sort((a, b) => a.mom - b.mom)[Math.floor(liquid.length * 0.7)]?.mom ?? Infinity;
  for (const x of liquid) {
    x.strong = x.mom >= cut;
    x.pass = x.uptrend && x.strong && x.offHigh < 0.1 && x.up < 0.7;
  }
  const above = liquid.filter((x) => (x.s.c[i] as number) > (x.s.m50[i] as number)).length;
  return { liquid, breadth: liquid.length ? above / liquid.length : 0 };
}

/** Bought at the next open, out at the stop or after HOLD sessions, less costs. */
function outcome(x: Cand, i: number): number | null {
  const s = x.s;
  const e = i + 1;
  const entry = s.o[e] as number;
  if (Number.isNaN(entry)) return null;
  const stop = entry - STOP_ATR * (s.atr[i] as number);
  let last = entry;
  for (let j = e; j < e + HOLD; j++) {
    if (Number.isNaN(s.c[j] as number)) continue;
    if ((s.l[j] as number) <= stop) {
      last = j > e ? Math.min(stop, s.o[j] as number) : stop;
      break;
    }
    last = s.c[j] as number;
  }
  return last / entry - 1 - COST;
}

/** What each AI Analyst lists. Each is a stricter version of the one before. */
const TIER: Record<AiTier, (x: Cand) => boolean> = {
  free: (x) => x.uptrend,
  pro: (x) => x.uptrend && x.strong,
  elite: (x) => x.pass,
};

const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

export function scanMarket(days: MarketDay[], fo: Map<string, OppFut>, contracts: number, foDate: string | null): { opps: OppSnapshot; ai: AiSnapshot; shares: SharesSnapshot } {
  const N = days.length;
  const i = N - 1;
  if (N < WARM + HOLD + 30) throw new Error(`opportunity scan: only ${N} trading days of prices, ${WARM + HOLD + 30} needed`);
  const today = days[i] as MarketDay;
  const info = new Map(today.rows.map((r) => [r[0], { name: r[9] ?? r[0], isin: r[10] ?? "" }]));
  // company shares only (INE…): funds and gold/liquid ETFs trade in the same series
  const stocks = new Set([...info].filter(([, x]) => x.isin.startsWith("INE")).map(([k]) => k));
  if (stocks.size < 500) throw new Error(`opportunity scan: only ${stocks.size} company shares in the ${today.date} file`);
  // shares that have since stopped trading stay in, so the record isn't flattered by survivors
  const series = buildSeries(days, (s) => stocks.has(s) || !info.has(s));

  const from = Math.max(WARM, i - HOLD - RECORD_SESSIONS + 1);
  const listed = new Map<number, Set<string>>();
  const past = Object.fromEntries(AI_TIERS.map((t) => [t, { rule: [] as number[], market: [] as number[], picks: 0, wins: 0 }])) as Record<AiTier, { rule: number[]; market: number[]; picks: number; wins: number }>;
  let now: ReturnType<typeof judge> | null = null;
  for (let k = from; k <= i; k++) {
    const j = judge(series, k);
    listed.set(k, new Set(j.liquid.filter((x) => x.pass).map((x) => x.s.symbol)));
    if (k === i) now = j;
    if (k + HOLD > i) continue;
    const all = j.liquid.map((x) => ({ x, r: outcome(x, k) })).filter((x): x is { x: Cand; r: number } => x.r !== null);
    const market = avg(all.map((a) => a.r));
    for (const t of AI_TIERS) {
      const mine = all.filter((a) => TIER[t](a.x)).map((a) => a.r);
      if (!mine.length) continue;
      const p = past[t];
      p.picks += mine.length;
      p.wins += mine.filter((r) => r > 0).length;
      p.rule.push(avg(mine));
      p.market.push(market);
    }
  }
  const { liquid, breadth } = now as ReturnType<typeof judge>;
  const month = [...liquid].map((x) => x.month).sort((a, b) => a - b)[liquid.length >> 1] ?? 0;
  const pct = (x: number, d = 1) => roundTo(x * 100, d);
  const streak = (sym: string) => {
    let n = 0;
    for (let k = i; k >= from && listed.get(k)?.has(sym); k--) n++;
    return n;
  };
  const traded = [...liquid].sort((a, b) => (b.s.v20[i] as number) - (a.s.v20[i] as number));
  const base = (x: Cand) => ({ symbol: x.s.symbol, name: info.get(x.s.symbol)?.name ?? x.s.symbol, price: roundTo(x.s.c[i] as number, 2), changePct: pct((x.s.c[i] as number) / (x.s.c[i - 1] as number) - 1, 2) });
  const rows: OppRow[] = traded
    .filter((x) => x.pass)
    .map((x) => {
      const c = x.s.c[i] as number;
      const day = c / (x.s.c[i - 1] as number) - 1;
      return {
        ...base(x),
        momentumPct: pct(x.mom, 0), offHighPct: pct(Math.max(0, x.offHigh)), upVolPct: pct(x.up, 0), atrPct: pct(x.atrPct), valueCr: roundTo((x.s.v20[i] as number) / 1e7, 0),
        stop: roundTo(c - STOP_ATR * (x.s.atr[i] as number), 2), days: streak(x.s.symbol),
        extra: { market: breadth > 0.5, month: x.month > month, calm: x.gap < 0.1, room: x.ext < 3, risk: STOP_ATR * x.atrPct <= 0.1, spike: Math.abs(day) < 0.05 },
        fut: fo.get(x.s.symbol) ?? null,
      };
    });
  const up = liquid.filter((x) => x.uptrend);
  const strong = up.filter((x) => x.strong);
  const record = (t: AiTier): OppRecord | null => {
    const p = past[t];
    return p.rule.length >= 30
      ? { from: (days[from] as MarketDay).date, to: (days[i - HOLD] as MarketDay).date, sessions: p.rule.length, picks: p.picks, winPct: pct(p.wins / p.picks, 0), avgPct: pct(avg(p.rule), 2), marketPct: pct(avg(p.market), 2) }
      : null;
  };
  const ai: AiSnapshot = { date: today.date, scanned: stocks.size, tiers: AI_TIERS.map((id) => ({ id, record: record(id), rows: traded.filter(TIER[id]).map(base) })) };
  const opps: OppSnapshot = {
    date: today.date, scanned: stocks.size, breadthPct: pct(breadth, 0), contracts, foDate, record: record("elite"), rows,
    funnel: { liquid: liquid.length, uptrend: up.length, momentum: strong.length, nearHigh: strong.filter((x) => x.offHigh < 0.1).length, listed: rows.length },
  };
  // for search: every company share that traded today, most traded first
  const trend = new Map(liquid.map((x) => [x.s.symbol, x.uptrend ? 1 : 0] as [string, 1 | 0]));
  const shares: SharesSnapshot = {
    date: today.date,
    rows: today.rows
      .filter((r) => stocks.has(r[0]) && r[4] > 0)
      .sort((a, b) => b[7] - a[7])
      .map((r) => [r[0], info.get(r[0])?.name ?? r[0], r[4], r[5] > 0 ? pct(r[4] / r[5] - 1, 2) : 0, trend.get(r[0]) ?? null]),
  };
  return { opps, ai, shares };
}
