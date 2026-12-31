// Reading the mood history: one stock's days, or everything that changed lately.
import { INSTRUMENTS } from "./instruments";
import type { MarketDb } from "./store";
import { jsonList, stmt } from "./store";

const DAY = 86_400_000;
const back = (now: number, days: number) => new Date(now + 19_800_000 - days * DAY).toISOString().slice(0, 10);

/** Newest day last: [day, side, strong, score]. */
export async function moodDays(db: MarketDb, symbol: string, now = Date.now()) {
  const [rows] = await db.read([stmt(`SELECT day, side, strong, score FROM mood_history WHERE symbol = ? AND day >= ? ORDER BY day LIMIT 200`, symbol, back(now, 183))]);
  return { symbol, days: (rows ?? []).map((r) => [String(r.day), String(r.side), Number(r.strong), Number(r.score)] as const) };
}

/** Every change of the last two weeks, newest first. */
export async function moodChanges(db: MarketDb, now = Date.now()) {
  // one short range per covered stock, never the whole table
  const [rows] = await db.read([
    stmt(
      `SELECT symbol, day, side, strong, prev FROM (
         SELECT m.symbol, m.day, m.side, m.strong, LAG(m.side) OVER (PARTITION BY m.symbol ORDER BY m.day) AS prev
         FROM json_each(?1) j CROSS JOIN mood_history m WHERE m.symbol = j.value AND m.day >= ?2)
       WHERE prev IS NOT NULL AND prev <> side AND day >= ?3 ORDER BY day DESC, symbol LIMIT 500`,
      jsonList(INSTRUMENTS.map((i) => i.symbol)),
      back(now, 28),
      back(now, 14),
    ),
  ]);
  return { changes: (rows ?? []).map((r) => ({ symbol: String(r.symbol), day: String(r.day), from: String(r.prev), to: String(r.side), strong: Number(r.strong) === 1 })) };
}
