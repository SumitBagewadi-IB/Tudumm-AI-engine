// Turns each kind of card into the same shareable item.
import type { FuturePrice, FnoRow } from "../api/market";
import type { ListPrices, OppRow } from "../api/opps";
import type { Idea } from "../api/rooms";
import type { Instrument, LiveStatus } from "../engine/types";
import { isTrade } from "../engine/types";
import { mood } from "../engine/mood";
import type { ShareItem } from "../engine/share";
import { fmtLevel, fmtNum, fmtPrice, fmtSignedPct } from "../engine/format";
import type { Tick } from "../engine/live";
import { fmtAsOf } from "./badges";

const at = (iso: string | number | null | undefined) => (iso ? fmtAsOf(typeof iso === "number" ? new Date(iso).toISOString() : iso, { date: true }) : null);
const STATUS: Partial<Record<LiveStatus, string>> = { pending: "Waiting for the entry price", active: "Active", t1_hit: "First target reached" };

export function instrumentItem(inst: Instrument, tick: Tick | undefined, status: LiveStatus, from: string, fno?: FnoRow): ShareItem {
  const s = inst.signal;
  const shown = tick?.price ?? inst.price;
  const price = Number.isFinite(shown) ? shown : null;
  const base = {
    symbol: inst.symbol,
    name: inst.name,
    price: price === null ? null : fmtPrice(inst, price),
    changePct: price !== null && inst.prevClose > 0 ? (price / inst.prevClose - 1) * 100 : null,
    when: at(tick?.at || inst.asOf),
    path: `/app/i/${encodeURIComponent(inst.symbol)}`,
    from,
  };
  const fut: [string, string][] =
    fno && !fno.expired ? [...(fno.future ? [["Future", fmtPrice(inst, fno.future.price)] as [string, string]] : []), ...(fno.pcr !== null ? [["Put-call ratio", fmtNum(fno.pcr, 2)] as [string, string]] : [])] : [];
  if (isTrade(s) && STATUS[status]) {
    return {
      ...base,
      headline: `${s.direction === "LONG" ? "Long" : "Short"} call`,
      tone: s.direction === "LONG" ? "up" : "down",
      rows: [
        ["Status", STATUS[status] as string],
        ["Entry", `${fmtLevel(inst, s.entryLow)} to ${fmtLevel(inst, s.entryHigh)}`],
        ["Stop", fmtLevel(inst, s.stop)],
        ["Targets", `${fmtLevel(inst, s.target1)} and ${fmtLevel(inst, s.target2)}`],
        ...fut,
      ],
      by: s.analyst ? `By ${s.analyst.name}${s.analyst.regNo ? ` (${s.analyst.regNo})` : ""}` : "By Tudumm's rules engine",
      levels: price === null ? null : { stop: s.stop, entryLow: s.entryLow, entryHigh: s.entryHigh, target1: s.target1, target2: s.target2, price },
    };
  }
  const m = mood(s);
  return {
    ...base,
    headline: m.side ? `Reads ${m.label.toLowerCase()}` : "No reading yet",
    tone: m.side === "bull" ? "up" : m.side === "bear" ? "down" : m.side ? "flat" : "wait",
    rows: [...(m.up || m.down ? [["Checks pointing up", `${m.up} of ${m.known}`], ["Checks pointing down", `${m.down} of ${m.known}`]] as [string, string][] : []), ...fut],
  };
}

export function futureItem(x: FuturePrice, kind: "commodity" | "currency"): ShareItem {
  const t = x.trend;
  const exp = new Date(`${x.expiry}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return {
    symbol: x.symbol,
    name: `${x.name} future, ${exp}`,
    headline: t ? (t.dir === "up" ? "Uptrend" : t.dir === "down" ? "Downtrend" : "Sideways") : kind === "commodity" ? "MCX price" : "NSE currency price",
    tone: t?.dir ?? "wait",
    price: `${x.quote ?? "₹"}${fmtNum(x.price, x.decimals)} ${x.unit}`.trim(),
    changePct: x.changePct,
    when: at(x.asOf),
    rows: [
      ...(t ? [["Move in 20 days", fmtSignedPct(t.monthPct)] as [string, string]] : []),
      ...(x.dayHigh !== null && x.dayLow !== null ? [["Day range", `${fmtNum(x.dayLow, x.decimals)} to ${fmtNum(x.dayHigh, x.decimals)}`] as [string, string]] : []),
    ],
    path: `/app/segments?segment=${kind}`,
    from: kind,
  };
}

export function oppItem(r: OppRow, date: string, covered: boolean, prices: ListPrices): ShareItem {
  const inr = (n: number) => `₹${fmtNum(n, 2)}`;
  return {
    symbol: r.symbol,
    name: r.name,
    headline: "Passed the nightly scan",
    tone: "up",
    price: r.price === null ? null : inr(r.price),
    changePct: r.changePct,
    when: prices.asOf ? at(prices.asOf) : `close on ${new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`,
    rows: [
      ["Six-month rise", fmtSignedPct(r.momentumPct, 0)],
      ["Below 52-week high", `${r.offHighPct.toFixed(1)}%`],
      ["Usual daily swing", `${r.atrPct.toFixed(1)}%`],
    ],
    by: "A stock to research, not a call to buy",
    path: covered ? `/app/i/${encodeURIComponent(r.symbol)}` : `/app/opportunities?stock=${encodeURIComponent(r.symbol)}`,
    from: "opportunities",
  };
}

/** Only what a free visitor can already see: never the reasoning, which is part of a plan. */
export function ideaItem(i: Idea, move: number | null): ShareItem {
  return {
    symbol: i.symbol,
    name: i.title,
    headline: "Long-term idea",
    tone: "wait",
    price: null,
    changePct: null,
    when: null,
    rows: [["Held for", `${i.horizonMonths} months or more`], ...(move !== null ? [[i.status === "closed" ? "Price move, start to close" : "Price move since published", fmtSignedPct(move, 1)] as [string, string]] : [])],
    by: `By ${i.analyst.name}${i.analyst.regNo ? ` (${i.analyst.regNo})` : ""}`,
    path: `/app/invest?idea=${encodeURIComponent(i.id)}`,
    from: "invest-room",
  };
}
