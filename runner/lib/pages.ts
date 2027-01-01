// What the public share, list and day pages show, worked out from closing prices. Pure, no network.
// Every number on a day uses prices up to that day only.
import { LIST_IDS, SHARDS, shardOf } from "../../worker/src/site/data.ts";
import type { DaySnapshot, IndexSnapshot, ListId, ListRow, ListsSnapshot, SharePage, SharesPageSnapshot } from "../../worker/src/site/data.ts";
import { INSTRUMENTS } from "../../worker/src/market/instruments.ts";
import { roundTo } from "../../worker/src/engine/util.ts";
import { buildSeries, type MarketDay, type Series } from "./scan.ts";

const YEAR = 250;
const HALF = 126;
const BACK = [5, 21, 63, HALF, YEAR] as const;
const FULL_VALUE = 1e7; // ₹1 crore a day
const LIST_VALUE = 5e7;
const LIST_PRICE = 20;
const ROWS = 50;

export type IndexCloses = Map<string, [symbol: string, close: number, changePct: number][]>;
export interface PageData { shards: SharesPageSnapshot[]; index: IndexSnapshot; lists: ListsSnapshot; days: DaySnapshot[] }

const num = (x: number | undefined, d = 2): number | null => (x === undefined || !Number.isFinite(x) ? null : roundTo(x, d));
const pct = (now: number, then: number | undefined, d = 1) => (then !== undefined && then > 0 ? num((now / then - 1) * 100, d) : null);

/** First session whose price can be compared with today's. Bigger jumps than any daily limit are a demerger or a
 *  split the files don't explain: what came before is left out rather than shown as a gain or a loss. */
function startOf(s: Series, i: number): number {
  let next = NaN;
  let first = i;
  for (let k = i; k >= 0; k--) {
    const c = s.c[k] as number;
    if (Number.isNaN(c)) continue;
    const jump = (next as number) / c;
    if (!Number.isNaN(next) && (jump < 0.72 || jump > 1.35)) return first;
    next = s.o[k] as number;
    first = k;
  }
  return first;
}

/** The middle day's range over three months, % of the price. One crash or spike doesn't change what is usual. */
function usualSwing(s: Series, from: number, i: number): number {
  const all: number[] = [];
  for (let k = i; k > i - 63 && k > from; k--) {
    const [h, l, p] = [s.h[k], s.l[k], s.c[k - 1]] as [number, number, number];
    const r = ((Math.max(h, p) - Math.min(l, p)) / p) * 100;
    if (Number.isFinite(r)) all.push(r);
  }
  return all.length < 14 ? NaN : (all.sort((a, b) => a - b)[all.length >> 1] as number);
}

interface Look { s: Series; from: number; c: number; prev: number; swing: number; avgValue: number; volumeX: number; ret: (number | null)[]; hi: number; lo: number; whole: boolean }
function look(s: Series, i: number): Look | null {
  const c = s.c[i] as number;
  if (Number.isNaN(c)) return null;
  const from = startOf(s, i);
  const at = (k: number) => (k >= from ? (s.c[k] as number) : NaN);
  let vol = 0;
  let n = 0;
  let hi = i;
  let lo = i;
  for (let k = i; k > i - YEAR && k >= from; k--) {
    if (Number.isNaN(s.c[k] as number)) continue;
    if ((s.h[k] as number) > (s.h[hi] as number)) hi = k;
    if ((s.l[k] as number) < (s.l[lo] as number)) lo = k;
    if (k > i - 21 && k < i) (vol += s.v[k] as number), n++;
  }
  return { s, from, c, prev: at(i - 1), swing: usualSwing(s, from, i), avgValue: s.v20[i] as number, volumeX: n >= 15 && vol > 0 ? (s.v[i] as number) / (vol / n) : NaN, ret: BACK.map((b) => (Number.isNaN(at(i - b)) ? null : pct(c, at(i - b)))), hi, lo, whole: i - from >= YEAR - 10 };
}

export function buildPages(days: MarketDay[], closes: IndexCloses = new Map(), history = 5): PageData {
  const i = days.length - 1;
  const today = days[i] as MarketDay;
  if (days.length < 200) throw new Error(`pages: only ${days.length} trading days of prices, 200 needed`);
  const info = new Map(today.rows.filter((r) => (r[10] ?? "").startsWith("INE") && r[4] > 0).map((r) => [r[0], r]));
  const name = (x: string) => info.get(x)?.[9] || x;
  const date = (k: number) => (days[k] as MarketDay).date;
  // adjusted prices match the file's own close on the last day, so nothing here disagrees with it
  const series = buildSeries(days, (s) => info.has(s));
  const change = (sym: string, L: Look) => {
    const r = info.get(sym);
    return r && r[5] > 0 ? roundTo((r[4] / r[5] - 1) * 100, 2) : (pct(L.c, L.prev, 2) ?? 0);
  };
  const looks = series.map((s) => look(s, i)).filter((x): x is Look => !!x);
  const m = (x: Look, a: Float64Array) => (x.from <= i - (a === x.s.m200 ? 199 : a === x.s.m50 ? 49 : 19) ? (a[i] as number) : NaN);
  // three months of trading is enough to describe a newly listed share; the lists below need the full 200 sessions
  const full = looks.filter((x) => x.avgValue >= FULL_VALUE && i - x.from >= 62);
  const ranks = [3, 4].map((k) => {
    const all = full.map((x) => x.ret[k]).filter((x): x is number => x !== null && x !== undefined).sort((a, b) => a - b);
    return (x: Look): number | null => {
      const r = x.ret[k];
      if (r === null || r === undefined || all.length < 50) return null;
      let below = 0;
      while (below < all.length && (all[below] as number) < r) below++;
      return Math.round((below / all.length) * 100);
    };
  }) as [(x: Look) => number | null, (x: Look) => number | null];
  const like = alike(full, i, name);

  const page = (x: Look): SharePage => {
    const s = x.s;
    const isFull = like.has(s.symbol);
    const weekly: number[] = [];
    let wk = i;
    for (let k = i; k >= 0 && k > i - YEAR - 1 && k >= x.from; k -= 5) {
      if (Number.isNaN(s.c[k] as number)) continue;
      weekly.unshift(roundTo(s.c[k] as number, 2));
      wk = k;
    }
    const last: SharePage["days"] = [];
    for (let k = i; k >= x.from && last.length < (isFull ? 10 : 3); k--)
      if (!Number.isNaN(s.c[k] as number)) last.push([date(k), roundTo(s.o[k] as number, 2), roundTo(s.h[k] as number, 2), roundTo(s.l[k] as number, 2), roundTo(s.c[k] as number, 2), Math.round(s.v[k] as number)]);
    return {
      symbol: s.symbol, name: name(s.symbol), full: isFull,
      o: roundTo(s.o[i] as number, 2), h: roundTo(s.h[i] as number, 2), l: roundTo(s.l[i] as number, 2), c: roundTo(x.c, 2),
      changePct: change(s.symbol, x), volume: Math.round(s.v[i] as number), valueCr: roundTo((s.val[i] as number) / 1e7, 2), avgValueCr: num(x.avgValue / 1e7), volumeX: num(x.volumeX),
      returns: x.ret as SharePage["returns"], high: [roundTo(s.h[x.hi] as number, 2), date(x.hi)], low: [roundTo(s.l[x.lo] as number, 2), date(x.lo)], span: Math.min(YEAR, i - x.from + 1),
      avg: [num(m(x, s.m20)), num(m(x, s.m50)), num(m(x, s.m200))], swingPct: num(x.swing, 1),
      rank: isFull ? [ranks[0](x), ranks[1](x)] : [null, null], weekly: isFull ? weekly : [], weeklyFrom: date(wk), days: last, like: like.get(s.symbol) ?? [],
    };
  };
  const shards = Array.from({ length: SHARDS }, (): SharesPageSnapshot => ({ date: today.date, rows: [] }));
  for (const x of looks) shards[shardOf(x.s.symbol)]?.rows.push(page(x));
  const value = (x: Look) => x.s.val[i] as number;
  const index: IndexSnapshot = { date: today.date, rows: [...full].sort((a, b) => b.avgValue - a.avgValue).map((x) => [x.s.symbol, name(x.s.symbol), roundTo(x.c, 2), change(x.s.symbol, x)]) };

  const pool = full.filter((x) => x.avgValue >= LIST_VALUE && x.c >= LIST_PRICE && !Number.isNaN(m(x, x.s.m200)));
  const row = (x: Look, v: number | null): ListRow => [x.s.symbol, name(x.s.symbol), roundTo(x.c, 2), change(x.s.symbol, x), v ?? 0];
  const list = (keep: (x: Look) => boolean, sort: (x: Look) => number, v: (x: Look) => number | null) => {
    const hit = pool.filter(keep).sort((a, b) => sort(b) - sort(a));
    return { total: hit.length, rows: hit.slice(0, ROWS).map((x) => row(x, v(x))) };
  };
  const [m50, m200] = [(x: Look) => m(x, x.s.m50), (x: Look) => m(x, x.s.m200)];
  const over200 = (x: Look) => pct(x.c, m200(x)) ?? 0;
  const falling = (x: Look) => x.c < m50(x) && m50(x) < m200(x) && m50(x) < (x.s.m50[i - 20] as number);
  const day = (x: Look) => change(x.s.symbol, x);
  const cr = (x: Look) => num(value(x) / 1e7);
  const lists: Record<ListId, { total: number; rows: ListRow[] }> = {
    "top-gainers": list((x) => day(x) > 0, day, cr),
    "top-losers": list((x) => day(x) < 0, (x) => -day(x), cr),
    "most-traded": list(() => true, value, cr),
    "52-week-high": list((x) => x.whole && x.hi === i, value, (x) => x.ret[4] ?? x.ret[3] ?? null),
    "52-week-low": list((x) => x.whole && x.lo === i, value, (x) => x.ret[4] ?? x.ret[3] ?? null),
    "unusual-volume": list((x) => x.volumeX >= 2, (x) => x.volumeX, (x) => num(x.volumeX, 1)),
    "crossed-200-day-average": list((x) => over200(x) > 0 && (x.s.c[i - 5] as number) < (x.s.m200[i - 5] as number), value, over200),
    "falling-trend": list((x) => falling(x) && x.ret[3] !== null, (x) => -(x.ret[3] as number), (x) => x.ret[3] ?? null),
    "calmest-shares": list((x) => x.swing > 0, (x) => -x.swing, (x) => num(x.swing, 1)),
  };
  for (const id of LIST_IDS) if (!lists[id]) throw new Error(`pages: list ${id} is missing`);
  const trendOf = (x: Look): 1 | 0 | -1 => (x.c > m50(x) && m50(x) > m200(x) ? 1 : x.c < m50(x) && m50(x) < m200(x) ? -1 : 0);
  const bySymbol = new Map(looks.map((x) => [x.s.symbol, x]));
  const followed = INSTRUMENTS.filter((x) => x.assetClass === "equity");
  const sectors = followed.flatMap((f): ListsSnapshot["sectors"] => {
    const x = bySymbol.get(f.symbol);
    return x ? [[f.symbol, roundTo(x.c, 2), change(f.symbol, x), x.ret[3] ?? null, trendOf(x)]] : [];
  });

  const summary = (k: number): DaySnapshot => {
    const raw = days[k] as MarketDay;
    const seen = new Set<string>();
    let [up, down, flat, total] = [0, 0, 0, 0];
    const moves = new Map<string, number>();
    for (const r of raw.rows) {
      // older files carry no company code; today's list of companies stands in for it
      if (seen.has(r[0]) || !(r[4] > 0) || !((r[10] ?? "").startsWith("INE") || (!r[10] && info.has(r[0])))) continue;
      seen.add(r[0]);
      total += r[7];
      const mv = r[5] > 0 ? (r[4] / r[5] - 1) * 100 : 0;
      moves.set(r[0], mv);
      if (r[4] > r[5]) up++;
      else if (r[4] < r[5]) down++;
      else flat++;
    }
    const liquid = series.map((s) => look(s, k)).filter((x): x is Look => !!x && x.avgValue >= LIST_VALUE && x.c >= LIST_PRICE && !Number.isNaN(x.s.m200[k] as number) && moves.has(x.s.symbol));
    const share = (f: (x: Look) => boolean) => (liquid.length ? Math.round((liquid.filter(f).length / liquid.length) * 100) : 0);
    const mv = (x: Look) => roundTo(moves.get(x.s.symbol) as number, 2);
    const top = (by: (x: Look) => number, keep = (_: Look) => true): ListRow[] =>
      liquid.filter(keep).sort((a, b) => by(b) - by(a)).slice(0, 10).map((x) => [x.s.symbol, name(x.s.symbol), (raw.rows.find((r) => r[0] === x.s.symbol)?.[4] as number), mv(x), roundTo((x.s.val[k] as number) / 1e7, 2)]);
    const before = days.slice(Math.max(0, k - 20), k).map((d) => d.rows.reduce((a, r) => a + (info.has(r[0]) ? r[7] : 0), 0));
    const same = raw.rows.reduce((a, r) => a + (info.has(r[0]) ? r[7] : 0), 0);
    const groups = new Map<string, number[]>();
    for (const f of followed) if (moves.has(f.symbol) && f.sector) groups.set(f.sector, [...(groups.get(f.sector) ?? []), moves.get(f.symbol) as number]);
    return {
      date: raw.date, prev: k > 0 ? date(k - 1) : null, up, down, flat, from: liquid.length,
      above50Pct: share((x) => x.c > (x.s.m50[k] as number)), above200Pct: share((x) => x.c > (x.s.m200[k] as number)),
      highs: liquid.filter((x) => x.whole && x.hi === k).length, lows: liquid.filter((x) => x.whole && x.lo === k).length,
      valueCr: Math.round(total / 1e7), valueX: before.length === 20 ? num(same / (before.reduce((a, b) => a + b, 0) / 20)) : null,
      indices: closes.get(raw.date) ?? [], gainers: top(mv, (x) => mv(x) > 0), losers: top((x) => -mv(x), (x) => mv(x) < 0), traded: top((x) => x.s.val[k] as number),
      sectors: [...groups].map(([g, a]): DaySnapshot["sectors"][number] => [g, roundTo(a.reduce((p, q) => p + q, 0) / a.length, 2), a.length]).sort((a, b) => b[1] - a[1]),
    };
  };
  const first = Math.max(YEAR, days.length - history);
  const dayList: DaySnapshot[] = [];
  for (let k = Math.min(first, i); k <= i; k++) dayList.push(summary(k));
  return { shards, index, lists: { date: today.date, from: pool.length, lists, sectors }, days: dayList };
}

/** For each share, the six whose daily moves went with it most closely over six months. */
function alike(full: Look[], i: number, name: (s: string) => string): Map<string, [string, string, number][]> {
  const n = HALF;
  const rows: { sym: string; v: Float32Array }[] = [];
  const out = new Map<string, [string, string, number][]>(full.map((x) => [x.s.symbol, []]));
  for (const x of full) {
    if (x.from > i - n) continue;
    const v = new Float32Array(n);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const r = (x.s.c[i - k] as number) / (x.s.c[i - k - 1] as number) - 1;
      v[k] = Number.isFinite(r) ? r : 0;
      sum += v[k] as number;
    }
    let sq = 0;
    for (let k = 0; k < n; k++) (v[k] = (v[k] as number) - sum / n), (sq += (v[k] as number) ** 2);
    if (!(sq > 0)) continue;
    const len = Math.sqrt(sq);
    for (let k = 0; k < n; k++) v[k] = (v[k] as number) / len;
    rows.push({ sym: x.s.symbol, v });
  }
  const best = rows.map(() => [] as [number, number][]);
  const put = (a: [number, number][], j: number, r: number) => {
    if (a.length === 6 && r <= (a[5] as [number, number])[1]) return;
    a.push([j, r]);
    a.sort((p, q) => q[1] - p[1]);
    if (a.length > 6) a.pop();
  };
  for (let a = 0; a < rows.length; a++)
    for (let b = a + 1; b < rows.length; b++) {
      const [x, y] = [(rows[a] as { v: Float32Array }).v, (rows[b] as { v: Float32Array }).v];
      let r = 0;
      for (let k = 0; k < n; k++) r += (x[k] as number) * (y[k] as number);
      put(best[a] as [number, number][], b, r);
      put(best[b] as [number, number][], a, r);
    }
  rows.forEach((x, a) => out.set(x.sym, (best[a] as [number, number][]).filter(([, r]) => r >= 0.4).map(([j, r]) => [(rows[j] as { sym: string }).sym, name((rows[j] as { sym: string }).sym), roundTo(r, 2)])));
  return out;
}
