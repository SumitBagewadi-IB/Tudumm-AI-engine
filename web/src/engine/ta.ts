// Indicators for the chart. The ones the checks also use come from the server's own code, so the chart
// and the calls can never disagree about them.
import { sma } from "../../../worker/src/engine/indicators";
export { atr, donchian, ema, macd, rsi, sma, supertrend, swingLevels } from "../../../worker/src/engine/indicators";

export interface C {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}
type N = number | null;

export function bollinger(closes: number[], n = 20, k = 2): { mid: N; up: N; lo: N }[] {
  return sma(closes, n).map((mid, i) => {
    if (mid === null) return { mid: null, up: null, lo: null };
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (closes[j]! - mid) ** 2;
    const sd = Math.sqrt(s / n);
    return { mid, up: mid + k * sd, lo: mid - k * sd };
  });
}

export function stochastic(bars: C[], n = 14, smooth = 3): { k: N; d: N }[] {
  const raw = bars.map((b, i): N => {
    if (i < n - 1) return null;
    const w = bars.slice(i - n + 1, i + 1);
    const hi = Math.max(...w.map((x) => x.h));
    const lo = Math.min(...w.map((x) => x.l));
    return hi > lo ? ((b.c - lo) / (hi - lo)) * 100 : 50;
  });
  const avg = (x: N[]): N[] => x.map((_, i) => {
    const w = x.slice(Math.max(0, i - smooth + 1), i + 1);
    return w.length === smooth && w.every((z) => z !== null) ? (w as number[]).reduce((a, b) => a + b, 0) / smooth : null;
  });
  const k = avg(raw);
  const d = avg(k);
  return k.map((x, i) => ({ k: x, d: d[i] ?? null }));
}

/** Wilder's ADX. */
export function adx(bars: C[], n = 14): { adx: N }[] {
  const out: { adx: N }[] = bars.map(() => ({ adx: null }));
  if (bars.length < 2 * n + 1) return out;
  let tr = 0;
  let pdm = 0;
  let ndm = 0;
  let dx = 0;
  let cur = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]!;
    const p = bars[i - 1]!;
    const up = b.h - p.h;
    const dn = p.l - b.l;
    const t = Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
    const pd = up > dn && up > 0 ? up : 0;
    const nd = dn > up && dn > 0 ? dn : 0;
    if (i <= n) {
      tr += t;
      pdm += pd;
      ndm += nd;
      if (i < n) continue;
    } else {
      tr += t - tr / n;
      pdm += pd - pdm / n;
      ndm += nd - ndm / n;
    }
    const sum = pdm + ndm;
    const x = sum > 0 ? (100 * Math.abs(pdm - ndm)) / sum : 0;
    if (i < 2 * n) {
      dx += x;
      if (i === 2 * n - 1) out[i] = { adx: (cur = dx / n) };
    } else out[i] = { adx: (cur = (cur * (n - 1) + x) / n) };
  }
  return out;
}

export function obv(bars: C[]): number[] {
  let s = 0;
  return bars.map((b, i) => {
    const p = bars[i - 1];
    if (p) s += b.c > p.c ? b.v : b.c < p.c ? -b.v : 0;
    return s;
  });
}

export function ichimoku(bars: C[], ahead: number[]): { conversion: N[]; base: N[]; cloud: { t: number; a: number; b: number }[] } {
  const mid = (n: number) =>
    bars.map((_, i): N => {
      if (i < n - 1) return null;
      const w = bars.slice(i - n + 1, i + 1);
      return (Math.max(...w.map((x) => x.h)) + Math.min(...w.map((x) => x.l))) / 2;
    });
  const conversion = mid(9);
  const base = mid(26);
  const slow = mid(52);
  const times = [...bars.map((b) => b.t), ...ahead];
  const cloud = bars.flatMap((_, i) => {
    const t = times[i + 26];
    return t === undefined || conversion[i] === null || base[i] === null || slow[i] === null ? [] : [{ t, a: ((conversion[i] as number) + (base[i] as number)) / 2, b: slow[i] as number }];
  });
  return { conversion, base, cloud };
}
