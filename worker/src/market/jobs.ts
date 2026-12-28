// Which instruments the Worker still has to evaluate. Prices are pushed by the runner (5paisa live feed and
// the NSE end-of-day files); the Worker fetches no market data itself.
import { BY_SYMBOL, INSTRUMENTS } from "./instruments";
import type { MarketDb } from "./store";
import { jsonList, stmt } from "./store";

/** Daily instruments whose newest COMPLETED bar hasn't been evaluated yet (bounded per run). */
export async function dueDailyEvaluations(db: MarketDb, now: Date, max: number): Promise<string[]> {
  const nowSec = Math.floor(now.getTime() / 1000);
  const daily = INSTRUMENTS.filter((i) => i.tf === "1D").map((i) => i.symbol);
  const [latest, state] = await db.read([
    // one primary-key seek per symbol (MAX(t) for a fixed symbol+tf), not a scan of every candle
    stmt(`SELECT j.value AS symbol, (SELECT MAX(t) FROM candles c WHERE c.symbol = j.value AND c.tf = '1D') AS mt FROM json_each(?) j`, jsonList(daily)),
    stmt(`SELECT symbol, last_bar_t FROM engine_state`),
  ]);
  const evaluated = new Map((state ?? []).map((r) => [String(r.symbol), r.last_bar_t === null ? null : Number(r.last_bar_t)]));
  const due: { s: string; t: number }[] = [];
  for (const r of latest ?? []) {
    const i = BY_SYMBOL.get(String(r.symbol));
    if (!i || i.tf !== "1D" || r.mt === null || r.mt === undefined) continue;
    // the newest completed bar (today's bar isn't final until after the close)
    let t = Number(r.mt);
    if (t + i.closeOffsetSec > nowSec) t -= 86400;
    const last = evaluated.get(i.symbol);
    if (last === undefined || last === null || t > last) due.push({ s: i.symbol, t });
  }
  // the benchmark first so its trend is current, then the oldest pending
  due.sort((a, b) => (a.s === "NIFTY" ? -1 : 0) - (b.s === "NIFTY" ? -1 : 0) || a.t - b.t);
  return due.slice(0, max).map((d) => d.s);
}
