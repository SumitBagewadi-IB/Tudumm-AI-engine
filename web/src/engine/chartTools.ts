// Everything the chart can add on top of price, worked out from the same bars. Pure: no drawing here.
import { sideWord } from "./words";
import { adx, atr, bollinger, donchian, ema, ichimoku, macd, obv, rsi, sma, stochastic, supertrend, swingLevels, type C } from "./ta";

export type PlanId = "free" | "pro" | "elite";
export const PLAN_RANK: Record<PlanId, number> = { free: 0, pro: 1, elite: 2 };

export type ToolId =
  | "ribbon" | "ema" | "sma200" | "volavg" | "year" | "prevday" | "calls" | "vwap"
  | "supertrend" | "bollinger" | "donchian" | "levels" | "pivots" | "fib" | "patterns" | "gaps" | "crosses" | "rsi" | "macd" | "stoch" | "adx" | "obv"
  | "profile" | "ichimoku" | "avwap" | "oi" | "move" | "strength" | "drawdown" | "squeeze" | "weekly";

export interface Tool {
  id: ToolId;
  plan: PlanId;
  name: string;
  /** What it tells you, in one plain line. */
  help: string;
  /** Only on 15-minute bars, or only on daily and weekly ones. */
  only?: "intraday" | "daily";
}

export const TOOLS: Tool[] = [
  { id: "ribbon", plan: "free", name: "Trend ribbon", help: "Bull, neutral or bear at every bar, from the price and its averages." },
  { id: "ema", plan: "free", name: "20 and 50 averages", help: "The short and medium trend." },
  { id: "sma200", plan: "free", name: "200 average", help: "The long trend. Many investors only buy above it." },
  { id: "vwap", plan: "free", name: "Session VWAP", help: "The average price paid today, by volume.", only: "intraday" },
  { id: "volavg", plan: "free", name: "Usual volume", help: "A line for normal volume, so busy days stand out." },
  { id: "year", plan: "free", name: "52-week high and low", help: "The edges of the past year.", only: "daily" },
  { id: "prevday", plan: "free", name: "Previous day's levels", help: "Yesterday's high, low and close." },
  { id: "calls", plan: "free", name: "Past Tudumm considerations", help: "Where each Pick or Drop was published, its Safe price, and how it ended." },
  { id: "supertrend", plan: "pro", name: "Supertrend", help: "A trailing line that flips when the trend does." },
  { id: "bollinger", plan: "pro", name: "Bollinger Bands", help: "The normal range around the 20 average." },
  { id: "donchian", plan: "pro", name: "20-bar channel", help: "The highest high and lowest low of the last 20 bars." },
  { id: "levels", plan: "pro", name: "Support and resistance", help: "Prices where moves have turned more than once." },
  { id: "pivots", plan: "pro", name: "Pivot points", help: "Reference levels worked out from the previous day's range." },
  { id: "fib", plan: "pro", name: "Fibonacci levels", help: "How far price has given back its last big move.", only: "daily" },
  { id: "patterns", plan: "pro", name: "Candle patterns", help: "Marks hammers, shooting stars and engulfing bars. Green hints up, red hints down.", only: "daily" },
  { id: "gaps", plan: "pro", name: "Open gaps", help: "Jumps between days that price hasn't filled yet.", only: "daily" },
  { id: "crosses", plan: "pro", name: "Average crossovers", help: "Marks each time the 20 average crosses the 50." },
  { id: "rsi", plan: "pro", name: "RSI", help: "Momentum from 0 to 100. Above 70 is stretched, below 30 washed out." },
  { id: "macd", plan: "pro", name: "MACD", help: "Whether momentum is building or fading." },
  { id: "stoch", plan: "pro", name: "Stochastic", help: "Where price sits in its recent range." },
  { id: "adx", plan: "pro", name: "Trend strength (ADX)", help: "Above 25 the trend is strong, whichever way it points." },
  { id: "obv", plan: "pro", name: "Volume flow (OBV)", help: "Whether volume arrives on rising or falling bars." },
  { id: "profile", plan: "elite", name: "Volume by price", help: "Where most trading happened, for the part of the chart you see." },
  { id: "ichimoku", plan: "elite", name: "Ichimoku cloud", help: "Trend, momentum and future support in one view." },
  { id: "avwap", plan: "elite", name: "Average price since the turn", help: "What buyers since the last big low, and high, paid on average.", only: "daily" },
  { id: "oi", plan: "elite", name: "Options walls and max pain", help: "Strikes with the most open calls and puts.", only: "daily" },
  { id: "move", plan: "elite", name: "Expected move", help: "The range option prices suggest by expiry.", only: "daily" },
  { id: "strength", plan: "elite", name: "Strength against another", help: "Rising means it's beating NIFTY, or any stock you pick.", only: "daily" },
  { id: "drawdown", plan: "elite", name: "Fall from peak", help: "How far below its best price it has been.", only: "daily" },
  { id: "squeeze", plan: "elite", name: "Quiet spells", help: "Marks unusually calm stretches, which often end in a bigger move either way." },
  { id: "weekly", plan: "elite", name: "Weekly Supertrend", help: "The bigger, weekly trend drawn over daily bars.", only: "daily" },
];
export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<ToolId, Tool>;
export const DEFAULT_TOOLS: ToolId[] = ["ribbon", "ema", "vwap", "volavg", "calls"];

export const canUse = (plan: PlanId, t: Tool): boolean => PLAN_RANK[plan] >= PLAN_RANK[t.plan];
export const fits = (t: Tool, intraday: boolean): boolean => !t.only || (t.only === "intraday") === intraday;

/* ---------------- what to draw ---------------- */
export interface Point {
  t: number;
  v: number;
  color?: string;
}
export interface LineSpec {
  kind: "line" | "hist";
  /** Drawn under the price in its own strip when set. */
  pane?: string;
  /** Drawn over the volume bars. */
  onVolume?: boolean;
  color: string;
  width?: 1 | 2;
  dashed?: boolean;
  points: Point[];
  /** Later dates the axis must show even where the line is empty, so what follows lands on its own date. */
  blanks?: number[];
}
export interface Level {
  price: number;
  color: string;
  title: string;
  /** Belongs to a strip below, e.g. RSI 70. */
  pane?: string;
}
export interface Mark {
  t: number;
  where: "above" | "below";
  color: string;
  shape: "arrowUp" | "arrowDown" | "circle";
  text: string;
}
export interface Fill {
  points: { t: number; a: number; b: number }[];
  up: string;
  down: string;
}
export interface Drawing {
  lines: LineSpec[];
  levels: Level[];
  marks: Mark[];
  fills: Fill[];
  zones?: { from: number; to: number | null; low: number; high: number; safe: number; goal: number }[];
}

const COL = { blue: "#7FA7FF", violet: "#C9A6FF", gold: "#F5B841", green: "#3DD68C", red: "#FF5C4D", grey: "#8B93A3", teal: "#5AC8C8", cream: "#EEEAE0" };

const pts = (bars: C[], v: (number | null | undefined)[]): Point[] => bars.flatMap((b, i) => (Number.isFinite(v[i] as number) && v[i] !== null ? [{ t: b.t, v: v[i] as number }] : []));
const IST = 19_800;
const dayOf = (t: number) => Math.floor((t + IST) / 86_400);

export interface OiLevels {
  callWall?: number | null;
  putWall?: number | null;
  maxPain?: number | null;
  ivAtm?: number | null;
  dte?: number | null;
}
export interface PastCall {
  direction: "LONG" | "SHORT";
  issuedAt: string;
  closedAt: string | null;
  r: number | null;
  entryLow: number;
  entryHigh: number;
  stop: number;
  target: number;
}
export interface Extra {
  tfSec: number;
  bench?: { symbol: string; bars: C[] } | null;
  oi?: OiLevels | null;
  calls?: PastCall[];
}

export function draw(tool: ToolId, bars: C[], x: Extra): Drawing {
  const d: Drawing = { lines: [], levels: [], marks: [], fills: [] };
  const last = bars[bars.length - 1];
  if (!last || bars.length < 2) return d;
  const closes = bars.map((b) => b.c);
  const line = (v: (number | null)[], color: string, o: Partial<LineSpec> = {}) => d.lines.push({ kind: "line", color, points: pts(bars, v), ...o });
  switch (tool) {
    case "sma200":
      line(sma(closes, 200), COL.grey, { width: 2 });
      break;
    case "volavg":
      line(sma(bars.map((b) => b.v), 20), COL.cream, { onVolume: true });
      break;
    case "year": {
      const y = bars.filter((b) => b.t > last.t - 365 * 86_400);
      d.levels.push({ price: Math.max(...y.map((b) => b.h)), color: COL.grey, title: "52w high" }, { price: Math.min(...y.map((b) => b.l)), color: COL.grey, title: "52w low" });
      break;
    }
    case "prevday": {
      const unit = x.tfSec > 86_400 ? "week" : "day";
      const p = previousDay(bars, x.tfSec);
      if (p) d.levels.push({ price: p.h, color: COL.teal, title: `Prev ${unit} high` }, { price: p.l, color: COL.teal, title: `Prev ${unit} low` }, { price: p.c, color: COL.grey, title: `Prev ${unit} close` });
      break;
    }
    case "calls":
      for (const c of x.calls ?? []) {
        const at = barAt(bars, Date.parse(c.issuedAt) / 1000, x.tfSec);
        if (at !== null) d.marks.push({ t: at, where: c.direction === "LONG" ? "below" : "above", color: COL.gold, shape: c.direction === "LONG" ? "arrowUp" : "arrowDown", text: sideWord(c.direction) });
        const end = c.closedAt ? barAt(bars, Date.parse(c.closedAt) / 1000, x.tfSec) : null;
        if (at !== null && c.stop > 0) (d.zones ??= []).push({ from: at, to: end, low: c.entryLow, high: c.entryHigh, safe: c.stop, goal: c.target });
        if (end !== null) d.marks.push({ t: end, where: "above", color: (c.r ?? 0) > 0 ? COL.green : (c.r ?? 0) < 0 ? COL.red : COL.grey, shape: "circle", text: c.r === null || c.r === 0 ? "Closed flat" : `${c.r > 0 ? "+" : "−"}${Math.abs(c.r).toFixed(1)}R` });
      }
      break;
    case "supertrend": {
      const s = supertrend(bars, 10, 3);
      d.lines.push({ kind: "line", color: COL.green, width: 2, points: bars.flatMap((b, i) => (s[i]?.value == null ? [] : [{ t: b.t, v: s[i]!.value as number, color: s[i]!.dir === 1 ? COL.green : COL.red }])) });
      break;
    }
    case "bollinger": {
      const b = bollinger(closes);
      line(b.map((p) => p.up), COL.teal);
      line(b.map((p) => p.lo), COL.teal);
      d.fills.push({ up: "rgba(90, 200, 200, 0.07)", down: "rgba(90, 200, 200, 0.07)", points: bars.flatMap((k, i) => (b[i]!.up === null ? [] : [{ t: k.t, a: b[i]!.up as number, b: b[i]!.lo as number }])) });
      break;
    }
    case "donchian": {
      const c = donchian(bars, 20);
      line(c.map((p) => p.upper), COL.violet, { dashed: true });
      line(c.map((p) => p.lower), COL.violet, { dashed: true });
      break;
    }
    case "levels":
      for (const l of keyLevels(bars)) d.levels.push({ price: l.price, color: l.price >= last.c ? COL.red : COL.green, title: `${l.price >= last.c ? "Resistance" : "Support"} · ${l.touches} turns` });
      break;
    case "pivots": {
      const p = previousDay(bars, x.tfSec);
      if (!p) break;
      const pp = (p.h + p.l + p.c) / 3;
      const r = p.h - p.l;
      for (const [title, price, color] of [["R2", pp + r, COL.red], ["R1", 2 * pp - p.l, COL.red], ["Pivot", pp, COL.gold], ["S1", 2 * pp - p.h, COL.green], ["S2", pp - r, COL.green]] as const) d.levels.push({ price, color, title });
      break;
    }
    case "fib": {
      const s = lastSwing(bars);
      if (s) for (const f of [0.236, 0.382, 0.5, 0.618, 0.786]) d.levels.push({ price: s.to - (s.to - s.from) * f, color: COL.gold, title: `${(f * 100).toFixed(1)}%` });
      break;
    }
    case "patterns":
      d.marks.push(...candlePatterns(bars.slice(-130)));
      break;
    case "gaps":
      for (const g of openGaps(bars).slice(-3)) d.levels.push({ price: g.lo, color: COL.violet, title: "Gap from" }, { price: g.hi, color: COL.violet, title: "Gap to" });
      break;
    case "crosses": {
      const a = ema(closes, 20);
      const b = ema(closes, 50);
      for (let i = 1; i < bars.length; i++) {
        const [a0, b0, a1, b1] = [a[i - 1], b[i - 1], a[i], b[i]];
        if (a0 == null || b0 == null || a1 == null || b1 == null) continue;
        if (a0 <= b0 && a1 > b1) d.marks.push({ t: bars[i]!.t, where: "below", color: COL.green, shape: "arrowUp", text: "20 over 50" });
        if (a0 >= b0 && a1 < b1) d.marks.push({ t: bars[i]!.t, where: "above", color: COL.red, shape: "arrowDown", text: "20 under 50" });
      }
      break;
    }
    case "rsi":
      line(rsi(closes, 14), COL.violet, { pane: "RSI" });
      d.levels.push({ price: 70, color: COL.grey, title: "", pane: "RSI" }, { price: 30, color: COL.grey, title: "", pane: "RSI" });
      break;
    case "macd": {
      const m = macd(closes);
      d.lines.push({ kind: "hist", pane: "MACD", color: COL.green, points: pts(bars, m.map((p) => p.hist)).map((p) => ({ ...p, color: p.v >= 0 ? "rgba(61, 214, 140, 0.5)" : "rgba(255, 92, 77, 0.5)" })) });
      line(m.map((p) => p.macd), COL.blue, { pane: "MACD" });
      line(m.map((p) => p.signal), COL.gold, { pane: "MACD" });
      break;
    }
    case "stoch": {
      const s = stochastic(bars);
      line(s.map((p) => p.k), COL.blue, { pane: "Stochastic" });
      line(s.map((p) => p.d), COL.gold, { pane: "Stochastic" });
      d.levels.push({ price: 80, color: COL.grey, title: "", pane: "Stochastic" }, { price: 20, color: COL.grey, title: "", pane: "Stochastic" });
      break;
    }
    case "adx":
      line(adx(bars).map((p) => p.adx), COL.gold, { pane: "Trend strength" });
      d.levels.push({ price: 25, color: COL.grey, title: "", pane: "Trend strength" });
      break;
    case "obv":
      line(obv(bars), COL.teal, { pane: "Volume flow" });
      break;
    case "ichimoku": {
      const ahead = futureTimes(last.t, x.tfSec, 26);
      const c = ichimoku(bars, ahead);
      const blanks = c.cloud.length ? ahead.filter((t) => t < c.cloud[0]!.t) : [];
      line(c.conversion, COL.blue);
      line(c.base, COL.red);
      d.lines.push({ kind: "line", color: "rgba(61, 214, 140, 0.55)", points: c.cloud.map((p) => ({ t: p.t, v: p.a })), blanks }, { kind: "line", color: "rgba(255, 92, 77, 0.55)", points: c.cloud.map((p) => ({ t: p.t, v: p.b })) });
      d.fills.push({ up: "rgba(61, 214, 140, 0.10)", down: "rgba(255, 92, 77, 0.10)", points: c.cloud });
      break;
    }
    case "avwap": {
      const back = bars.slice(-250);
      const lo = back.reduce((m, b) => (b.l < m.l ? b : m));
      const hi = back.reduce((m, b) => (b.h > m.h ? b : m));
      d.lines.push({ kind: "line", color: COL.green, width: 2, points: anchoredVwap(bars, lo.t) }, { kind: "line", color: COL.red, width: 2, points: anchoredVwap(bars, hi.t) });
      break;
    }
    case "oi":
      if (x.oi?.callWall) d.levels.push({ price: x.oi.callWall, color: COL.red, title: "Most calls" });
      if (x.oi?.putWall) d.levels.push({ price: x.oi.putWall, color: COL.green, title: "Most puts" });
      if (x.oi?.maxPain) d.levels.push({ price: x.oi.maxPain, color: COL.gold, title: "Max pain" });
      break;
    case "move": {
      const m = expectedMove(last.c, x.oi);
      if (m) d.levels.push({ price: last.c + m, color: COL.violet, title: "Expected high" }, { price: last.c - m, color: COL.violet, title: "Expected low" });
      break;
    }
    case "strength":
      if (x.bench) line(relativeStrength(bars, x.bench.bars), COL.gold, { pane: `Against ${x.bench.symbol}`, width: 2 });
      break;
    case "drawdown": {
      let peak = -Infinity;
      d.lines.push({ kind: "hist", pane: "Fall from peak %", color: "rgba(255, 92, 77, 0.45)", points: bars.map((b) => ((peak = Math.max(peak, b.h)), { t: b.t, v: (b.c / peak - 1) * 100 })) });
      break;
    }
    case "squeeze":
      for (const t of squeezes(bars)) d.marks.push({ t, where: "below", color: COL.violet, shape: "circle", text: "Quiet" });
      break;
    case "weekly":
      if (x.tfSec === 86_400) d.lines.push({ kind: "line", color: COL.green, width: 2, dashed: true, points: weeklyTrend(bars) });
      break;
    default: // ribbon, ema, vwap and profile are worked out in chart/model.ts
  }
  return d;
}

/* ---------------- the workings ---------------- */

/** The bar a moment falls in; null when it's outside the bars shown. */
export function barAt(bars: C[], sec: number, tfSec: number): number | null {
  const first = bars[0];
  if (!first || !Number.isFinite(sec) || sec < first.t) return null;
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i]!.t <= sec) return sec - bars[i]!.t < Math.max(tfSec, 86_400) * 5 ? bars[i]!.t : null;
  return null;
}

/** High, low and close of the last finished day before the newest bar's day. */
export function previousDay(bars: C[], tfSec: number): { h: number; l: number; c: number } | null {
  const last = bars[bars.length - 1];
  if (!last) return null;
  if (tfSec >= 86_400) {
    const p = bars[bars.length - 2];
    return p ? { h: p.h, l: p.l, c: p.c } : null;
  }
  const before = bars.filter((b) => dayOf(b.t) < dayOf(last.t));
  const day = before.length ? dayOf(before[before.length - 1]!.t) : null;
  const p = before.filter((b) => dayOf(b.t) === day);
  return p.length ? { h: Math.max(...p.map((b) => b.h)), l: Math.min(...p.map((b) => b.l)), c: p[p.length - 1]!.c } : null;
}

/** Up to three levels either side of the price where at least two swings turned within half a usual day's range. */
export function keyLevels(bars: C[]): { price: number; touches: number }[] {
  const a = atr(bars, 14)[bars.length - 1];
  const last = bars[bars.length - 1];
  if (!a || !last) return [];
  const { highs, lows } = swingLevels(bars, 3, 250);
  const turns = [...highs, ...lows].map((s) => s.price).sort((x, y) => x - y);
  const groups: number[][] = [];
  for (const p of turns) {
    const g = groups[groups.length - 1];
    if (g && p - g[0]! <= a * 0.75) g.push(p);
    else groups.push([p]);
  }
  const found = groups.filter((g) => g.length >= 2).map((g) => ({ price: g.reduce((x, y) => x + y, 0) / g.length, touches: g.length }));
  const near = (above: boolean) =>
    found
      .filter((l) => (above ? l.price > last.c : l.price <= last.c))
      .sort((x, y) => Math.abs(x.price - last.c) - Math.abs(y.price - last.c))
      .slice(0, 3);
  return [...near(false), ...near(true)].sort((x, y) => x.price - y.price);
}

/** The biggest move of the last 120 bars, from where it began to where it ended. */
export function lastSwing(bars: C[]): { from: number; to: number } | null {
  const b = bars.slice(-120);
  if (b.length < 20) return null;
  const hi = b.reduce((m, x, i) => (x.h > b[m]!.h ? i : m), 0);
  const lo = b.reduce((m, x, i) => (x.l < b[m]!.l ? i : m), 0);
  if (hi === lo) return null;
  return lo < hi ? { from: b[lo]!.l, to: b[hi]!.h } : { from: b[hi]!.h, to: b[lo]!.l };
}

export function candlePatterns(bars: C[]): Mark[] {
  const out: Mark[] = [];
  const up = (t: number, text: string) => out.push({ t, where: "below", color: COL.green, shape: "circle", text });
  const down = (t: number, text: string) => out.push({ t, where: "above", color: COL.red, shape: "circle", text });
  for (let i = 6; i < bars.length; i++) {
    const b = bars[i]!;
    const p = bars[i - 1]!;
    const range = b.h - b.l;
    if (!(range > 0)) continue;
    const body = Math.abs(b.c - b.o);
    const pBody = Math.abs(p.c - p.o);
    const top = b.h - Math.max(b.o, b.c);
    const tail = Math.min(b.o, b.c) - b.l;
    const before = p.c - bars[i - 6]!.c; // a reversal needs something to reverse
    if (b.c > b.o && p.c < p.o && b.c >= p.o && b.o <= p.c && body > pBody && pBody > 0 && before < 0) up(b.t, "Engulf");
    else if (b.c < b.o && p.c > p.o && b.c <= p.o && b.o >= p.c && body > pBody && pBody > 0 && before > 0) down(b.t, "Engulf");
    else if (tail > 2 * body && top < range * 0.15 && body > range * 0.05 && before < 0) up(b.t, "Hammer");
    else if (top > 2 * body && tail < range * 0.15 && body > range * 0.05 && before > 0) down(b.t, "Star");
  }
  return out;
}

/** Jumps of 0.5% or more between one bar's range and the next that no later bar has closed. */
export function openGaps(bars: C[]): { t: number; lo: number; hi: number }[] {
  const out: { t: number; lo: number; hi: number }[] = [];
  for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1]!;
    const b = bars[i]!;
    const g = b.l > p.h * 1.005 ? { t: b.t, lo: p.h, hi: b.l, up: true } : b.h < p.l * 0.995 ? { t: b.t, lo: b.h, hi: p.l, up: false } : null;
    if (g && !bars.slice(i + 1).some((k) => (g.up ? k.l <= g.lo : k.h >= g.hi))) out.push({ t: g.t, lo: g.lo, hi: g.hi });
  }
  return out;
}

export function anchoredVwap(bars: C[], from: number): Point[] {
  let pv = 0;
  let v = 0;
  return bars.flatMap((b) => {
    if (b.t < from) return [];
    pv += ((b.h + b.l + b.c) / 3) * b.v;
    v += b.v;
    return v > 0 ? [{ t: b.t, v: pv / v }] : [];
  });
}

/** The usual one-in-three-times-exceeded range by expiry that at-the-money option prices imply. */
export function expectedMove(price: number, oi: OiLevels | null | undefined): number | null {
  if (!oi?.ivAtm || !(oi.ivAtm > 0) || oi.dte == null || !(oi.dte > 0)) return null;
  return price * (oi.ivAtm / 100) * Math.sqrt(oi.dte / 365);
}

/** Price divided by the other's, set to 100 where both begin. */
export function relativeStrength(bars: C[], bench: C[]): (number | null)[] {
  const by = new Map(bench.map((b) => [dayOf(b.t), b.c]));
  let base: number | null = null;
  return bars.map((b) => {
    const o = by.get(dayOf(b.t));
    if (!o) return null;
    base ??= b.c / o;
    return (b.c / o / base) * 100;
  });
}

/** Supertrend of whole weeks. Each day carries the last finished week's value, never its own week's. */
export function weeklyTrend(bars: C[]): Point[] {
  const week = (t: number) => Math.floor((dayOf(t) + 3) / 7); // weeks begin on Monday
  const weeks: C[] = [];
  for (const b of bars) {
    const w = weeks[weeks.length - 1];
    if (w && week(w.t) === week(b.t)) Object.assign(w, { h: Math.max(w.h, b.h), l: Math.min(w.l, b.l), c: b.c, v: w.v + b.v });
    else weeks.push({ ...b });
  }
  const s = supertrend(weeks, 10, 3);
  const at = new Map(weeks.map((w, i) => [week(w.t), s[i - 1]]));
  return bars.flatMap((b) => {
    const p = at.get(week(b.t));
    return p?.value == null ? [] : [{ t: b.t, v: p.value, color: p.dir === 1 ? COL.green : COL.red }];
  });
}

/** The first bar of each spell where the daily range is among its narrowest tenth of the past 120 bars. */
export function squeezes(bars: C[]): number[] {
  const w = bollinger(bars.map((b) => b.c)).map((p) => (p.up === null ? null : ((p.up as number) - (p.lo as number)) / (p.mid as number)));
  const out: number[] = [];
  let on = false;
  for (let i = 0; i < bars.length; i++) {
    const past = w.slice(Math.max(0, i - 119), i + 1).filter((x): x is number => x !== null);
    const now = past.length >= 60 && w[i] !== null ? past.filter((x) => x < (w[i] as number)).length / past.length <= 0.1 : false;
    if (now && !on) out.push(bars[i]!.t);
    on = now;
  }
  return out;
}

/** Times for lines drawn ahead of the last bar; weekends skipped. None on intraday bars. */
export function futureTimes(from: number, tfSec: number, n: number): number[] {
  if (tfSec < 86_400) return [];
  const out: number[] = [];
  for (let t = from + tfSec; out.length < n; t += tfSec) if (tfSec > 86_400 || ![0, 6].includes(new Date((t + IST) * 1000).getUTCDay())) out.push(t);
  return out;
}

/** Heikin-Ashi: averaged candles that make a trend easier to see. Not real traded prices. */
export function heikinAshi(bars: C[]): C[] {
  let o = 0;
  let c = 0;
  return bars.map((b, i) => {
    const nc = (b.o + b.h + b.l + b.c) / 4;
    o = i ? (o + c) / 2 : (b.o + b.c) / 2;
    c = nc;
    return { ...b, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c) };
  });
}

/* ---------------- the read-out under the chart (daily bars) ---------------- */
export interface Fact {
  id: string;
  plan: PlanId;
  label: string;
  value: string;
  note: string;
  tone: "up" | "down" | "flat";
}
const pc = (x: number, d = 1) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%`;
const tone = (x: number, dead = 0): Fact["tone"] => (x > dead ? "up" : x < -dead ? "down" : "flat");

export function changeOver(bars: C[], n: number): number | null {
  const a = bars[bars.length - 1 - n];
  const b = bars[bars.length - 1];
  return a && b && a.c > 0 ? (b.c / a.c - 1) * 100 : null;
}

export function facts(bars: C[], bench: { symbol: string; bars: C[] } | null, money: (v: number) => string): Fact[] {
  const last = bars[bars.length - 1];
  if (!last || bars.length < 60) return [];
  const closes = bars.map((b) => b.c);
  const i = bars.length - 1;
  const out: Fact[] = [];
  const e20 = ema(closes, 20)[i] as number;
  const e50 = ema(closes, 50)[i] as number;
  const s200 = sma(closes, 200)[i];
  const trend = last.c > e50 && e20 > e50 ? 1 : last.c < e50 && e20 < e50 ? -1 : 0;
  out.push({ id: "trend", plan: "free", label: "Trend", tone: tone(trend), value: trend > 0 ? "Up" : trend < 0 ? "Down" : "Sideways", note: s200 ? `${last.c >= s200 ? "Above" : "Below"} its 200-day average` : "Price against its 20 and 50-day averages" });
  const year = bars.filter((b) => b.t > last.t - 365 * 86_400);
  const hi = Math.max(...year.map((b) => b.h));
  const lo = Math.min(...year.map((b) => b.l));
  const pos = hi > lo ? ((last.c - lo) / (hi - lo)) * 100 : 50;
  out.push({ id: "range", plan: "free", label: "In its 52-week range", tone: tone(pos - 50, 20), value: `${pos.toFixed(0)} of 100`, note: `${((1 - last.c / hi) * 100).toFixed(1)}% below the high of ${money(hi)}` });
  const a = atr(bars, 14)[i];
  if (a) out.push({ id: "swing", plan: "free", label: "Usual daily move", tone: "flat", value: `${((a / last.c) * 100).toFixed(1)}%`, note: `About ${money(a)} between the day's high and low` });
  const v20 = sma(bars.map((b) => b.v), 20)[i - 1];
  if (v20 && last.v > 0) out.push({ id: "volume", plan: "free", label: "Volume, latest day", tone: "flat", value: `${(last.v / v20).toFixed(1)}× usual`, note: last.v / v20 >= 1.5 ? "Busier than normal" : last.v / v20 <= 0.6 ? "Quieter than normal" : "About normal" });
  const r = rsi(closes, 14)[i];
  if (r != null) out.push({ id: "momentum", plan: "pro", label: "Momentum (RSI)", tone: tone(r - 50, 5), value: r.toFixed(0), note: r >= 70 ? "Stretched after a strong run" : r <= 30 ? "Washed out after a fall" : r >= 50 ? "Buyers have the edge" : "Sellers have the edge" });
  const lv = keyLevels(bars);
  const sup = lv.filter((l) => l.price <= last.c).pop();
  const res = lv.find((l) => l.price > last.c);
  if (sup || res)
    out.push({
      id: "levels", plan: "pro", label: "Nearest turning points", tone: "flat",
      value: `${sup ? money(sup.price) : "—"} / ${res ? money(res.price) : "—"}`,
      note: `${sup ? `${((1 - sup.price / last.c) * 100).toFixed(1)}% down to support` : "No support found below"}; ${res ? `${((res.price / last.c - 1) * 100).toFixed(1)}% up to resistance` : "none above"}`,
    });
  const x = adx(bars)[i]?.adx;
  if (x != null) out.push({ id: "adx", plan: "pro", label: "Trend strength", tone: x >= 25 ? tone(trend) : "flat", value: x >= 40 ? "Very strong" : x >= 25 ? "Strong" : x >= 18 ? "Building" : "Weak", note: x >= 25 ? "Moves have kept going the same way" : "Moves have tended to fade" });
  if (bench) {
    const mine = changeOver(bars, 63);
    const theirs = changeOver(bench.bars, 63);
    if (mine !== null && theirs !== null) out.push({ id: "strength", plan: "elite", label: `Against ${bench.symbol}, 3 months`, tone: tone(mine - theirs, 1), value: pc(mine - theirs), note: `${pc(mine)} against ${pc(theirs)}` });
  }
  const ranges = bars.map((b, k) => ((atr14(bars)[k] ?? NaN) / b.c) * 100).slice(-250).filter(Number.isFinite);
  if (ranges.length > 100) {
    const now = ranges[ranges.length - 1]!;
    const rank = (ranges.filter((z) => z < now).length / ranges.length) * 100;
    out.push({ id: "calm", plan: "elite", label: "How jumpy it is now", tone: "flat", value: rank >= 75 ? "Jumpy" : rank <= 25 ? "Calm" : "Normal", note: `Daily moves are bigger than on ${rank.toFixed(0)}% of days this year` });
  }
  const e = afterLikeToday(bars);
  if (e) out.push({ id: "history", plan: "elite", label: `After ${e.label}`, tone: "flat", value: e.n >= 5 ? `${e.up} of ${e.n} rose` : "Too few to say", note: e.n >= 5 ? `Average ${pc(e.avg)} ten days later, ${pc(e.base)} for any day. A small sample, not a forecast.` : `It happened ${e.n} ${e.n === 1 ? "time" : "times"} before in this data` });
  return out;
}
const atrMemo = new WeakMap<C[], (number | null)[]>();
function atr14(bars: C[]): (number | null)[] {
  let a = atrMemo.get(bars);
  if (!a) atrMemo.set(bars, (a = atr(bars, 14)));
  return a;
}

const EVENTS: { label: string; is: (b: C[], i: number, r: (number | null)[]) => boolean }[] = [
  { label: "a new 50-day high", is: (b, i) => i >= 50 && b[i]!.c > Math.max(...b.slice(i - 50, i).map((x) => x.h)) },
  { label: "a new 50-day low", is: (b, i) => i >= 50 && b[i]!.c < Math.min(...b.slice(i - 50, i).map((x) => x.l)) },
  { label: "RSI above 70", is: (_, i, r) => (r[i] ?? 50) >= 70 },
  { label: "RSI below 30", is: (_, i, r) => (r[i] ?? 50) <= 30 },
  { label: "three falling days", is: (b, i) => i >= 3 && b[i]!.c < b[i - 1]!.c && b[i - 1]!.c < b[i - 2]!.c && b[i - 2]!.c < b[i - 3]!.c },
  { label: "three rising days", is: (b, i) => i >= 3 && b[i]!.c > b[i - 1]!.c && b[i - 1]!.c > b[i - 2]!.c && b[i - 2]!.c > b[i - 3]!.c },
  { label: "a day that rose", is: (b, i) => i >= 1 && b[i]!.c > b[i - 1]!.c },
  { label: "a day that fell", is: (b, i) => i >= 1 && b[i]!.c <= b[i - 1]!.c },
];
const AHEAD = 10;

/** What followed earlier days like the latest one. Overlapping repeats within ten days count once. */
export function afterLikeToday(bars: C[]): { label: string; n: number; up: number; avg: number; base: number } | null {
  const i = bars.length - 1;
  if (i < 120) return null;
  const r = rsi(bars.map((b) => b.c), 14);
  const ev = EVENTS.find((e) => e.is(bars, i, r));
  if (!ev) return null;
  const after = (k: number) => (bars[k + AHEAD]!.c / bars[k]!.c - 1) * 100;
  const hits: number[] = [];
  const any: number[] = [];
  let next = 0;
  for (let k = 50; k + AHEAD <= i; k++) {
    any.push(after(k));
    if (k >= next && ev.is(bars, k, r)) {
      hits.push(after(k));
      next = k + AHEAD;
    }
  }
  const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
  return { label: ev.label, n: hits.length, up: hits.filter((x) => x > 0).length, avg: mean(hits), base: mean(any) };
}
