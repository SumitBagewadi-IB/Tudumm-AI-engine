// 1-hour and 4-hour bars made from 15-minute ones. Hours count from the 9:15 open, as brokers in India draw them:
// 1H bars start at 9:15, 10:15 … 15:15 (the last is 15 minutes long); 4H bars at 9:15 and 13:15.
import type { Candle } from "../engine/types";

const DAY = 86_400;
const OPEN = 13_500; // 9:15 in India, in seconds of the UTC day

/** Start of the 1- or 4-hour bar that a 15-minute bar belongs to. */
export function hourStart(t: number, hours: 1 | 4): number {
  const day = Math.floor(t / DAY) * DAY + OPEN;
  return day + Math.floor((t - day) / (hours * 3600)) * hours * 3600;
}

/** `bars` in time order; 15-minute or 1-hour ones. */
export function toHours(bars: Candle[], hours: 1 | 4): Candle[] {
  const out: Candle[] = [];
  for (const b of bars) {
    const t = hourStart(b.t, hours);
    const w = out[out.length - 1];
    if (w && w.t === t) {
      w.h = Math.max(w.h, b.h);
      w.l = Math.min(w.l, b.l);
      w.c = b.c;
      w.v += b.v;
    } else out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
  }
  return out;
}
