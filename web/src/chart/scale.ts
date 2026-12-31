// Chart arithmetic with no drawing: which bars are in view, where prices and dates fall, and which labels fit.
// Bars sit at whole numbers 0, 1, 2… so nights and weekends leave no holes.

/** The bar positions at the left and right edges of the plot. */
export interface View {
  from: number;
  to: number;
}
const MIN_BARS = 8;

/** Keeps a view a sensible width, with some bars always in sight. */
export function clampView(v: View, n: number): View {
  const most = Math.max(60, n * 1.25 + 10);
  const w = Math.min(most, Math.max(MIN_BARS, v.to - v.from));
  let from = v.to - v.from === w ? v.from : (v.from + v.to - w) / 2;
  const keep = Math.min(5, n);
  from = Math.min(from, n - keep);
  from = Math.max(from, keep - w);
  return { from, to: from + w };
}
/** Zooms so the bar under the pointer stays under it. `at` runs from 0 (left edge) to 1 (right edge). */
export function zoomView(v: View, factor: number, at: number, n: number): View {
  const w = v.to - v.from;
  const next = Math.min(Math.max(60, n * 1.25 + 10), Math.max(MIN_BARS, w * factor));
  const pivot = v.from + w * at;
  return clampView({ from: pivot - next * at, to: pivot + next * (1 - at) }, n);
}
export const panView = (v: View, by: number, n: number): View => clampView({ from: v.from + by, to: v.to + by }, n);

/** The same moment stays in view when bars arrive or old ones drop off; at the live edge it follows the newest. */
export function carryView(v: View, before: number[], after: number[]): View {
  const [b, a] = [before.length, after.length];
  if (!b || !a) return v;
  if (v.to >= b - 1) return { from: v.from + a - b, to: v.to + a - b };
  const i = Math.max(0, Math.min(b - 1, Math.round(v.from)));
  const by = indexOf(after, before[i]!) - i;
  return Number.isFinite(by) ? { from: v.from + by, to: v.to + by } : v;
}
export const openingView = (n: number, width: number): View => {
  const w = Math.max(45, Math.min(140, Math.round(width / 7)));
  return { from: Math.max(-2, n - w), to: Math.max(n, Math.min(w, MIN_BARS)) + 4 };
};

/** Position of a time among sorted times, with fractions between bars and steps of `sec` outside them. */
export function indexOf(times: number[], t: number, sec = 86_400): number {
  const n = times.length;
  if (!n) return NaN;
  if (t <= times[0]!) return (t - times[0]!) / sec;
  if (t >= times[n - 1]!) return n - 1 + (t - times[n - 1]!) / sec;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (times[m]! <= t) lo = m;
    else hi = m;
  }
  return lo + (t - times[lo]!) / (times[hi]! - times[lo]!);
}
export function timeAt(times: number[], i: number, sec = 86_400): number {
  const n = times.length;
  if (!n) return NaN;
  if (i <= 0) return times[0]! + i * sec;
  if (i >= n - 1) return times[n - 1]! + (i - n + 1) * sec;
  const lo = Math.floor(i);
  return times[lo]! + (times[lo + 1]! - times[lo]!) * (i - lo);
}

/* ---------------- prices ---------------- */
export interface Scale {
  lo: number;
  hi: number;
  top: number;
  height: number;
  log: boolean;
}
const f = (v: number, log: boolean) => (log ? Math.log(Math.max(v, 1e-9)) : v);
export const yOf = (s: Scale, v: number): number => s.top + ((f(s.hi, s.log) - f(v, s.log)) / (f(s.hi, s.log) - f(s.lo, s.log) || 1)) * s.height;
export function valueAt(s: Scale, y: number): number {
  const x = f(s.hi, s.log) - ((y - s.top) / s.height) * (f(s.hi, s.log) - f(s.lo, s.log));
  return s.log ? Math.exp(x) : x;
}
/** Round numbers across a range: 1, 2, 2.5 or 5 times a power of ten. */
export function niceTicks(lo: number, hi: number, most: number): number[] {
  if (!(hi > lo) || most < 1) return [];
  const raw = (hi - lo) / most;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = mag * ([1, 2, 2.5, 5, 10].find((k) => k * mag >= raw * 0.9999) ?? 10);
  const out: number[] = [];
  for (let k = Math.ceil(lo / step); k * step <= hi && out.length < 60; k++) out.push(Number((k * step).toPrecision(12)));
  return out;
}
/** Moves overlapping labels apart, keeping their order and staying between top and bottom. */
export function spread(ys: number[], h: number, top: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y: Math.min(bottom - h / 2, Math.max(top + h / 2, y)), i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k++) order[k]!.y = Math.max(order[k]!.y, order[k - 1]!.y + h);
  const last = order[order.length - 1];
  if (last && last.y > bottom - h / 2) {
    last.y = bottom - h / 2;
    for (let k = order.length - 2; k >= 0; k--) order[k]!.y = Math.min(order[k]!.y, order[k + 1]!.y - h);
  }
  const out: number[] = [];
  for (const o of order) out[o.i] = o.y;
  return out;
}

/* ---------------- dates, in Indian time ---------------- */
const IST = 19_800;
const ist = (t: number) => new Date((t + IST) * 1000);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** How big a step this bar starts: 4 a year, 3 a month, 2 a day, 1 an hour, 0 nothing. */
export function weightOf(t: number, prev: number | undefined): number {
  if (prev === undefined) return 0;
  const [a, b] = [ist(t), ist(prev)];
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return 4;
  if (a.getUTCMonth() !== b.getUTCMonth()) return 3;
  if (a.getUTCDate() !== b.getUTCDate()) return 2;
  return a.getUTCHours() !== b.getUTCHours() ? 1 : 0;
}
/** Dates to print, biggest steps first, at least `gap` bars apart. Worked out for every bar, so labels stay put while panning. */
export function timeTicks(times: number[], gap: number): { i: number; w: number }[] {
  const by: number[][] = [[], [], [], [], []];
  for (let i = 1; i < times.length; i++) by[weightOf(times[i]!, times[i - 1])]!.push(i);
  const taken = new Uint8Array(times.length);
  const out: { i: number; w: number }[] = [];
  const g = Math.max(1, Math.ceil(gap));
  for (let w = 4; w >= 0; w--)
    for (const i of by[w]!) {
      if (taken[i]) continue;
      out.push({ i, w });
      taken.fill(1, Math.max(0, i - g + 1), i + g);
    }
  return out.sort((a, b) => a.i - b.i);
}
const two = (n: number) => String(n).padStart(2, "0");
export function tickLabel(t: number, w: number): string {
  const d = ist(t);
  if (w === 4) return String(d.getUTCFullYear());
  if (w === 3) return MONTHS[d.getUTCMonth()]!;
  if (w === 2) return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}
export function fullLabel(t: number, time: boolean): string {
  const d = ist(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}${time ? `, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : ""}`;
}

/* ---------------- drawings ---------------- */
export interface Spot {
  t: number;
  p: number;
}
export interface Shape {
  id: string;
  /** "plan" is a person's own trade: a is the price to trade at, b is their Safe price. */
  kind: "line" | "level" | "plan";
  a: Spot;
  b: Spot;
}
/** Distance from a point to a segment. */
export function gapTo(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const k = dx || dy ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - x1 - k * dx, py - y1 - k * dy);
}
/** A person's own plan: Safe below the price is a Pick, above it a Drop. The goal is twice the risk. */
export const planOf = (s: Pick<Shape, "a" | "b">) => ({ side: s.b.p < s.a.p ? ("LONG" as const) : ("SHORT" as const), entry: s.a.p, safe: s.b.p, goal: s.a.p + 2 * (s.a.p - s.b.p), risk: Math.abs(s.a.p - s.b.p) });
/** What a ruler says between two spots. */
export function measure(a: Spot, b: Spot, times: number[], sec: number): { change: number; pct: number; bars: number; days: number } {
  return {
    change: b.p - a.p,
    pct: a.p ? (b.p / a.p - 1) * 100 : 0,
    bars: Math.round(indexOf(times, b.t, sec) - indexOf(times, a.t, sec)),
    days: Math.round((b.t - a.t) / 86_400),
  };
}
const okSpot = (s: unknown): s is Spot => !!s && Number.isFinite((s as Spot).t) && Number.isFinite((s as Spot).p) && (s as Spot).p > 0;
/** Saved drawings are read back carefully: anything damaged is dropped. */
export function readShapes(raw: string | null): Shape[] {
  try {
    const l = JSON.parse(raw ?? "[]") as Shape[];
    return Array.isArray(l) ? l.filter((s) => s && typeof s.id === "string" && ["line", "level", "plan"].includes(s.kind) && okSpot(s.a) && okSpot(s.b)).slice(0, 50) : [];
  } catch {
    return [];
  }
}
