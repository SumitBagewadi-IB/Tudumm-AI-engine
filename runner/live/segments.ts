// Commodity (MCX) and currency (NSE CDS) futures prices for the Segments page. Prices only: these
// contracts expire and roll, so the call engine never sees them. Polled over REST, because the one
// 5paisa stream per login is kept for NSE stocks and index options.
import type { SnapshotRow } from "../../worker/src/market/types.ts";
import type { SegmentItem, SegmentKind, SegmentSnapshot, SegmentTrend } from "../../worker/src/market/segments.ts";
import { segmentSessionOpen } from "../../worker/src/market/segments.ts";
import { roundTo } from "../../worker/src/engine/util.ts";
import type { FivePaisa, FpScrip, FpTick } from "./fivepaisa.ts";
import { parseNetDate } from "./fivepaisa.ts";
import type { ScripRow } from "./india.ts";
import { istYmd } from "./india.ts";

interface Want { kind: SegmentKind; symbol: string; name: string; unit: string; decimals: number; quote?: string }
export const SEGMENT_WANTS: Want[] = [
  { kind: "commodity", symbol: "GOLD", name: "Gold", unit: "per 10 g", decimals: 0 },
  { kind: "commodity", symbol: "GOLDM", name: "Gold Mini", unit: "per 10 g", decimals: 0 },
  { kind: "commodity", symbol: "GOLDTEN", name: "Gold Ten", unit: "per 10 g", decimals: 0 },
  { kind: "commodity", symbol: "GOLDGUINEA", name: "Gold Guinea", unit: "per 8 g", decimals: 0 },
  { kind: "commodity", symbol: "GOLDPETAL", name: "Gold Petal", unit: "per 1 g", decimals: 0 },
  { kind: "commodity", symbol: "SILVER", name: "Silver", unit: "per kg", decimals: 0 },
  { kind: "commodity", symbol: "SILVERM", name: "Silver Mini", unit: "per kg", decimals: 0 },
  { kind: "commodity", symbol: "SILVERMIC", name: "Silver Micro", unit: "per kg", decimals: 0 },
  { kind: "commodity", symbol: "CRUDEOIL", name: "Crude oil", unit: "per barrel", decimals: 0 },
  { kind: "commodity", symbol: "CRUDEOILM", name: "Crude oil Mini", unit: "per barrel", decimals: 0 },
  { kind: "commodity", symbol: "NATURALGAS", name: "Natural gas", unit: "per mmBtu", decimals: 1 },
  { kind: "commodity", symbol: "NATGASMINI", name: "Natural gas Mini", unit: "per mmBtu", decimals: 1 },
  { kind: "commodity", symbol: "COPPER", name: "Copper", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "ALUMINIUM", name: "Aluminium", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "ALUMINI", name: "Aluminium Mini", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "ZINC", name: "Zinc", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "ZINCMINI", name: "Zinc Mini", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "LEAD", name: "Lead", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "LEADMINI", name: "Lead Mini", unit: "per kg", decimals: 2 },
  { kind: "commodity", symbol: "NICKEL", name: "Nickel", unit: "per kg", decimals: 1 },
  { kind: "commodity", symbol: "MENTHAOIL", name: "Mentha oil", unit: "per kg", decimals: 1 },
  { kind: "commodity", symbol: "COTTON", name: "Cotton", unit: "per candy", decimals: 0 },
  { kind: "currency", symbol: "USDINR", name: "US dollar", unit: "per $1", decimals: 4 },
  { kind: "currency", symbol: "EURINR", name: "Euro", unit: "per €1", decimals: 4 },
  { kind: "currency", symbol: "GBPINR", name: "British pound", unit: "per £1", decimals: 4 },
  { kind: "currency", symbol: "JPYINR", name: "Japanese yen", unit: "per ¥100", decimals: 4 },
];

/** NSE's cross-currency futures are quoted in dollars or yen, not rupees. */
const CROSS: Want[] = [
  { kind: "currency", symbol: "EURUSD", name: "Euro in dollars", unit: "per €1", decimals: 4, quote: "$" },
  { kind: "currency", symbol: "GBPUSD", name: "Pound in dollars", unit: "per £1", decimals: 4, quote: "$" },
  { kind: "currency", symbol: "USDJPY", name: "Dollar in yen", unit: "per $1", decimals: 2, quote: "¥" },
];
SEGMENT_WANTS.push(...CROSS);

export interface SegmentContract extends Want { scrip: FpScrip; expiry: string; trend?: SegmentTrend | null }

/** Where a contract's price stands against its own 20-day average. Contracts are short-lived, so a longer
 *  average isn't available for most of them. Null when there is too little history. */
export function trendOf(closes: number[]): SegmentTrend | null {
  if (closes.length < 25) return null;
  const avg = (end: number) => closes.slice(end - 20, end).reduce((a, b) => a + b, 0) / 20;
  const [now, before, last] = [avg(closes.length), avg(closes.length - 5), closes[closes.length - 1] as number];
  const dir = last > now && now > before ? "up" : last < now && now < before ? "down" : "flat";
  return { dir, avg20: now, monthPct: roundTo((last / (closes[closes.length - 21] as number) - 1) * 100, 1) };
}

/** Adds each contract's trend from its daily history. A contract without history just has no trend. */
export async function contractTrends(fp: Pick<FivePaisa, "historical">, contracts: SegmentContract[], nowMs: number): Promise<SegmentContract[]> {
  const out: SegmentContract[] = [];
  for (const c of contracts) {
    let trend: SegmentTrend | null = null;
    try {
      const today = istYmd(nowMs);
      const rows = await fp.historical(c.scrip, "1d", istYmd(nowMs - 120 * 86_400_000), today);
      trend = trendOf(rows.filter((r) => r[4] > 0 && r[5] > 0).map((r) => r[4]));
    } catch {
      /* shown without a trend */
    }
    out.push({ ...c, trend });
    await new Promise((r) => setTimeout(r, 200));
  }
  return out;
}

/** NSE's monthly currency contracts expire two working days before the month's last one. A weekly contract
 *  can expire after that, so "last in the month" isn't the same thing. Works for YYYY-MM. */
export function currencyMonthEnd(ym: string): string {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0));
  const weekday = () => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;
  while (!weekday()) d.setUTCDate(d.getUTCDate() - 1);
  for (let n = 0; n < 2; ) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (weekday()) n++;
  }
  return d.toISOString().slice(0, 10);
}

/** The contract to show: the nearest one that isn't about to expire. MCX trading moves to the next month a
 *  few days early; currency has weekly expiries too, but only the monthly one is widely traded. */
export function selectSegmentContracts(rows: ScripRow[], nowMs: number): SegmentContract[] {
  const out: SegmentContract[] = [];
  for (const w of SEGMENT_WANTS) {
    const mcx = w.kind === "commodity";
    const first = istYmd(nowMs + (mcx ? 3 : 1) * 86_400_000);
    let c = rows
      .filter((r) => r.exch === (mcx ? "M" : "N") && r.exchType === (mcx ? "D" : "U") && r.scripType === "XX" && new RegExp(`^${w.symbol} \\d`).test(r.names[0] ?? "") && /^\d{4}-\d{2}-\d{2}/.test(r.expiry))
      .map((r) => ({ code: r.code, expiry: r.expiry.slice(0, 10) }))
      .sort((a, b) => a.expiry.localeCompare(b.expiry));
    if (!mcx) {
      c = c.filter((x) => x.expiry <= currencyMonthEnd(x.expiry.slice(0, 7)));
      c = c.filter((x, i) => c[i + 1]?.expiry.slice(0, 7) !== x.expiry.slice(0, 7));
    }
    const hit = c.find((x) => x.expiry >= first);
    if (hit) out.push({ ...w, expiry: hit.expiry, scrip: { exch: mcx ? "M" : "N", exchType: mcx ? "D" : "U", code: hit.code } });
  }
  return out;
}

/** One snapshot per kind whose market is open (or for both with `force`). Contracts without a trade are left out. */
export function segmentSnapshots(contracts: SegmentContract[], ticks: FpTick[], nowMs: number, force = false): SnapshotRow[] {
  const by = new Map(ticks.map((t) => [`${t.Exch}|${t.ExchType}|${t.Token}`, t]));
  const pos = (x: unknown) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : null);
  const out: SnapshotRow[] = [];
  // Gold or crude trades every few seconds, so the newest trade in the answer shows how current all of it is:
  // a broker that is frozen but still answering repeats old ones.
  const seen = new Date(Math.min(nowMs, Math.max(0, ...ticks.map((t) => parseNetDate(t.TickDt) ?? 0).filter((at) => at <= nowMs + 5_000)))).toISOString();
  for (const kind of ["commodity", "currency"] as const) {
    if (!force && !segmentSessionOpen(kind, nowMs, 2)) continue;
    const items: SegmentItem[] = [];
    for (const c of contracts) {
      if (c.kind !== kind) continue;
      const t = by.get(`${c.scrip.exch}|${c.scrip.exchType}|${c.scrip.code}`);
      const price = pos(t?.LastRate);
      const at = t ? parseNetDate(t.TickDt) : null;
      if (!t || price === null || at === null || at > nowMs + 60_000) continue;
      // a contract that rarely trades can carry a meaningless previous close; currencies don't move 5% in a day
      const pc = pos(t.PClose);
      const prevClose = pc !== null && kind === "currency" && Math.abs(price / pc - 1) > 0.05 ? null : pc;
      items.push({
        symbol: c.symbol, name: c.name, unit: c.unit, decimals: c.decimals, expiry: c.expiry, price, prevClose,
        changePct: prevClose ? roundTo(((price - prevClose) / prevClose) * 100, 3) : null,
        dayHigh: pos(t.High), dayLow: pos(t.Low), volume: pos(t.TotalQty), asOf: new Date(at).toISOString(),
        trend: c.trend ?? null, quote: c.quote ?? "₹",
      });
    }
    if (!items.length) continue;
    const asOf = new Date(nowMs).toISOString();
    out.push({ key: `seg:${kind}`, json: { kind, items, asOf, seen } satisfies SegmentSnapshot, asOf, source: "5paisa" });
  }
  return out;
}
