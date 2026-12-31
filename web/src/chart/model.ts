// Turns bars and the chosen tools into what the chart draws. Pure: the same bars always give the same chart.
import type { Bar } from "../api/market";
import { draw, heikinAshi, type Extra, type ToolId } from "../engine/chartTools";
import { ema } from "../engine/indicators";
import { sessionVwap } from "../engine/intraday";
import type { Shape } from "./scale";

export type Look = "candles" | "line" | "area" | "heikin";
export interface Trace {
  /** 0 is the price area; strips below count from 1. */
  pane: number;
  onVolume: boolean;
  hist: boolean;
  color: string;
  width: number;
  dashed: boolean;
  v: (number | null)[];
  colors: (string | undefined)[] | null;
}
export interface LevelLine {
  price: number;
  color: string;
  title: string;
  pane: number;
  style: "dot" | "dash" | "solid";
}
export interface MarkAt {
  i: number;
  above: boolean;
  color: string;
  shape: "arrowUp" | "arrowDown" | "circle";
  text: string;
}
export interface Model {
  /** What is drawn; averaged for Heikin-Ashi. */
  bars: Bar[];
  /** The traded bars. */
  raw: Bar[];
  /** Every bar's time, then any later dates a tool reaches into. */
  times: number[];
  tfSec: number;
  look: Look;
  log: boolean;
  traces: Trace[];
  fills: { a: (number | null)[]; b: (number | null)[]; up: string; down: string }[];
  levels: LevelLine[];
  marks: MarkAt[];
  /** One box for each consideration: from the bar it was published on to the bar it closed on, or to the edge. */
  zones: { from: number; to: number | null; low: number; high: number; safe: number; goal: number }[];
  /** Titles of the strips under the price. */
  strips: string[];
  band: { lo: number; hi: number } | null;
  /** Prices that always stay in sight, such as a call's stop. */
  must: number[];
  profile: boolean;
  ribbon: Int8Array | null;
  /** The live or latest price; null while it isn't current. */
  last: number | null;
  shapes: Shape[];
}

export interface ModelInput {
  bars: Bar[];
  tfSec: number;
  look: Look;
  log: boolean;
  tools: ToolId[];
  extra?: Omit<Extra, "tfSec">;
  callLevels?: LevelLine[];
  band?: { lo: number; hi: number } | null;
  must?: number[];
  last: number | null;
  shapes?: Shape[];
}

/**
 * The price trend at each bar: 1 up, -1 down, 0 neither. Up needs the close above the 50 average and the 20 above
 * the 50, two bars running. Only bars up to that point count, so the past never changes.
 */
export function trendRibbon(bars: Bar[]): Int8Array {
  const c = bars.map((b) => b.c);
  const [a, b] = [ema(c, 20), ema(c, 50)];
  const out = new Int8Array(bars.length);
  let before = 0;
  for (let i = 0; i < bars.length; i++) {
    const now = !Number.isFinite(b[i]!) ? 0 : c[i]! > b[i]! && a[i]! > b[i]! ? 1 : c[i]! < b[i]! && a[i]! < b[i]! ? -1 : 0;
    out[i] = now === before ? now : 0;
    before = now;
  }
  return out;
}

export function buildModel(x: ModelInput): Model {
  const raw = x.bars;
  const n = raw.length;
  const later = new Set<number>();
  const end = raw[n - 1]?.t ?? 0;
  const drawn = x.tools.map((id) => draw(id, raw, { ...x.extra, tfSec: x.tfSec }));
  for (const d of drawn) for (const l of d.lines) for (const t of [...(l.blanks ?? []), ...l.points.map((p) => p.t)]) if (t > end) later.add(t);
  const times = [...raw.map((b) => b.t), ...[...later].sort((a, b) => a - b)];
  const at = new Map(times.map((t, i) => [t, i]));
  const row = (pts: { t: number; v: number }[]) => {
    const v = new Array<number | null>(times.length).fill(null);
    for (const p of pts) {
      const i = at.get(p.t);
      if (i !== undefined && Number.isFinite(p.v)) v[i] = p.v;
    }
    return v;
  };
  const m: Model = {
    raw, times, bars: x.look === "heikin" ? heikinAshi(raw) : raw, tfSec: x.tfSec, look: x.look, log: x.log,
    traces: [], fills: [], levels: [], marks: [], zones: [], strips: [], band: x.band ?? null, must: x.must ?? [],
    profile: x.tools.includes("profile"), ribbon: x.tools.includes("ribbon") ? trendRibbon(raw) : null, last: x.last, shapes: x.shapes ?? [],
  };
  const plain = (color: string, v: (number | null)[]): Trace => ({ pane: 0, onVolume: false, hist: false, color, width: 1.25, dashed: false, v, colors: null });
  if (x.tools.includes("ema")) {
    const c = raw.map((b) => b.c);
    for (const [k, color] of [[20, "#7FA7FF"], [50, "#C9A6FF"]] as const) m.traces.push(plain(color, ema(c, k).map((v) => (Number.isFinite(v) ? v : null))));
  }
  if (x.tools.includes("vwap") && x.tfSec < 86_400) m.traces.push(plain("#F5B841", row(sessionVwap(raw).map((p) => ({ t: p.t, v: p.value })))));
  for (const d of drawn) {
    const title = d.lines.find((l) => l.pane && l.points.length)?.pane;
    const pane = title ? m.strips.push(title) : 0;
    for (const l of d.lines) {
      if (!l.points.length) continue;
      let colors: (string | undefined)[] | null = null;
      if (l.points.some((p) => p.color)) {
        colors = new Array(times.length).fill(undefined);
        for (const p of l.points) {
          const i = at.get(p.t);
          if (i !== undefined) colors[i] = p.color;
        }
      }
      m.traces.push({ pane: l.pane ? pane : 0, onVolume: !!l.onVolume, hist: l.kind === "hist", color: l.color, width: l.width === 2 ? 2 : 1.25, dashed: !!l.dashed, v: row(l.points), colors });
    }
    for (const l of d.levels) if (!l.pane || pane) m.levels.push({ price: l.price, color: l.color, title: l.title, pane: l.pane ? pane : 0, style: "dot" });
    for (const f of d.fills) m.fills.push({ up: f.up, down: f.down, a: row(f.points.map((p) => ({ t: p.t, v: p.a }))), b: row(f.points.map((p) => ({ t: p.t, v: p.b }))) });
    for (const { from, to, ...k } of d.zones ?? []) {
      const i = at.get(from);
      if (i !== undefined) m.zones.push({ ...k, from: i, to: to === null ? null : (at.get(to) ?? null) });
    }
    for (const k of d.marks) {
      const i = at.get(k.t);
      if (i !== undefined) m.marks.push({ i, above: k.where === "above", color: k.color, shape: k.shape, text: k.text });
    }
  }
  m.levels.push(...(x.callLevels ?? []));
  return m;
}

/** The newest bar with a live price in it. A price from after the bar's end opens the next one, but only in market hours. */
export function withPrice(bars: Bar[], price: number, atSec: number, tfSec: number): Bar[] {
  const last = bars[bars.length - 1];
  if (!last || !(price > 0) || atSec < last.t) return bars;
  if (atSec < last.t + tfSec) return [...bars.slice(0, -1), { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price }];
  const minute = Math.floor(((atSec + 19_800) % 86_400) / 60); // Indian time
  if (tfSec < 86_400 && (minute < 555 || minute >= 930)) return bars; // the closing price is not a new bar
  const t = last.t + Math.floor((atSec - last.t) / tfSec) * tfSec;
  return [...bars, { t, o: price, h: price, l: price, c: price, v: 0 }];
}

/* ---------------- one bar in plain words ---------------- */
/** What stands out about a bar, judged only from the bars before it. `open` means it is still forming. */
export function explainBar(bars: Bar[], i: number, unit: string, open = false): string {
  const b = bars[i];
  const p = bars[i - 1];
  if (!b || !p || !(p.c > 0)) return "";
  const move = (x: number) => (bars[x]!.c / bars[x - 1]!.c - 1) * 100;
  const pct = move(i);
  const out: string[] = [];
  const word = Math.abs(pct) < 0.05 ? "Flat" : `${pct > 0 ? "Up" : "Down"} ${Math.abs(pct).toFixed(1)}%`;
  // within a day, volume is judged against the same time on earlier days: the first bar is always busy, the last hour short
  const clock = b.t % 86_400;
  const back = (clock ? bars.slice(Math.max(0, i - 520), i).filter((k) => k.t % 86_400 === clock) : bars.slice(Math.max(0, i - 20), i)).filter((k) => k.v > 0).slice(-20);
  const usual = back.reduce((s, k) => s + k.v, 0) / (back.length || 1);
  const r = !open && back.length >= 10 && b.v > 0 ? b.v / usual : null; // half a day's volume says nothing
  out.push(`${word}${open ? " so far" : ""}${r === null ? "" : r >= 1.5 ? ` on ${r.toFixed(1)} times the usual volume` : r <= 0.6 ? " on thin volume" : " on normal volume"}.`);
  // biggest move
  let k = i - 1;
  while (k >= 1 && (pct > 0 ? move(k) < pct : move(k) > pct)) k--;
  if (Math.abs(pct) >= 1 && i - k > 20) out.push(k < 1 ? `The biggest ${pct > 0 ? "rise" : "fall"} on this chart.` : `The biggest ${pct > 0 ? "rise" : "fall"} in ${i - k} ${unit}.`);
  // highest or lowest close
  if (out.length < 2) {
    let h = i - 1;
    while (h >= 0 && bars[h]!.c < b.c) h--;
    let l = i - 1;
    while (l >= 0 && bars[l]!.c > b.c) l--;
    const verb = open ? "On course for the" : "The";
    if (i - h > 50) out.push(`${verb} highest close in ${i - h - 1} ${unit}.`);
    else if (i - l > 50) out.push(`${verb} lowest close in ${i - l - 1} ${unit}.`);
  }
  // crossing the 50 average
  if (out.length < 2 && !open && i >= 55) {
    const e = ema(bars.slice(0, i + 1).map((x) => x.c), 50);
    const side = (x: number) => Math.sign(bars[x]!.c - e[x]!);
    if (side(i) !== 0 && side(i) !== side(i - 1)) {
      let n = i - 1;
      while (n >= 50 && side(n) !== side(i)) n--;
      if (i - n > 5) out.push(`Closed ${side(i) > 0 ? "above" : "below"} its 50 average for the first time in ${i - n - 1} ${unit}.`);
    }
  }
  return out.join(" ");
}

/* ---------------- test yourself ---------------- */
export const GUESS_AHEAD = 10;
/** Bars old enough to test yourself on: over 90 days back, enough history before, enough bars after. */
export function guessSpots(bars: Bar[], now: number): number[] {
  const out: number[] = [];
  for (let i = 60; i + GUESS_AHEAD < bars.length; i++) if (bars[i + GUESS_AHEAD]!.t < now - 90 * 86_400) out.push(i);
  return out;
}
