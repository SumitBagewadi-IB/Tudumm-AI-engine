// The nightly opportunity scan: every NSE share, plus futures and options positions, from NSE's
// end-of-day files. Runs after nse-eod and posts one compact snapshot.
import type { Ctx } from "../main.ts";
import { emptyBatch } from "../lib/sink.ts";
import { cacheGet, cachePut, fetchBuf, HttpStatus, pool } from "../lib/net.ts";
import { unzipFirst } from "../lib/unzip.ts";
import { scanMarket } from "../lib/scan.ts";
import type { AllRow, MarketDay } from "../lib/scan.ts";
import { NSE_ARCHIVES, cmUrl, csvObjects, foUrl } from "../../worker/src/data/nse.ts";
import { classifyBuildUp } from "../../worker/src/engine/options.ts";
import { roundTo } from "../../worker/src/engine/util.ts";
import type { OppFut } from "../../worker/src/market/opps.ts";
import { BY_SYMBOL, INSTRUMENTS } from "../../worker/src/market/instruments.ts";
import { AI_KEY, OPPS_KEY, SHARES_KEY } from "../../worker/src/market/opps.ts";
import { DAY_PREFIX, INDEX_KEY, LISTS_KEY, sharesKey } from "../../worker/src/site/data.ts";
import { buildPages, type IndexCloses } from "../lib/pages.ts";
import { WATCH_FILE } from "../live/watch.ts";
import { ageDays, istToday, prevWeekdays } from "./nse.ts";

const SESSIONS = 345;
const INDEX_SYMBOL = new Map(INSTRUMENTS.filter((i) => i.assetClass === "index").map((i) => [i.dataSymbol, i.symbol]));

/** Index closes nse-eod has already saved for these days. */
function indexCloses(days: MarketDay[]): IndexCloses {
  const out: IndexCloses = new Map();
  for (const d of days) {
    const hit = cacheGet<{ idx: { name: string; candle: { c: number }; changePct: number | null }[] | null }>(`nse/day-${d.date.replace(/-/g, "")}.json`);
    const rows = (hit?.idx ?? []).flatMap((x): [string, number, number][] => {
      const s = INDEX_SYMBOL.get(x.name);
      return s && x.candle.c > 0 && typeof x.changePct === "number" ? [[s, x.candle.c, x.changePct]] : [];
    });
    if (rows.length) out.set(d.date, rows.sort((a, b) => [...INDEX_SYMBOL.values()].indexOf(a[0]) - [...INDEX_SYMBOL.values()].indexOf(b[0])));
  }
  return out;
}

/** The public pages' data. Posted on its own, after the lists people use: a problem here must not hold those up. */
async function publicPages(ctx: Ctx, days: MarketDay[]): Promise<void> {
  const p = buildPages(days, indexCloses(days.slice(-5)));
  const b = emptyBatch();
  const add = (key: string, json: unknown, date: string) => b.snapshots.push({ key, json, asOf: `${date}T10:00:00.000Z`, source: "nse-archives" });
  p.shards.forEach((s, n) => add(sharesKey(n), s, s.date));
  add(INDEX_KEY, p.index, p.index.date);
  add(LISTS_KEY, p.lists, p.lists.date);
  for (const d of p.days) add(DAY_PREFIX + d.date, d, d.date);
  console.log(`  public pages: ${p.index.rows.length} full of ${p.shards.reduce((a, s) => a + s.rows.length, 0)} shares, ${p.lists.from} in the lists, ${p.days.length} day summaries`);
  await ctx.commit("site-pages", b, []);
}
const BUILD_UP: Record<string, string> = { long_buildup: "Buyers adding", short_buildup: "Sellers adding", short_covering: "Sellers leaving", long_unwinding: "Buyers leaving", flat: "Little change" };

async function csv(url: string): Promise<Record<string, string>[] | null> {
  try {
    const z = unzipFirst(await fetchBuf(url, {}, 120000), (n) => n.endsWith(".csv"));
    return z ? csvObjects(z.data.toString("utf8")) : null;
  } catch (e) {
    if (e instanceof HttpStatus && e.status === 404) return null;
    throw e;
  }
}

/** Every EQ-series row of one day; null for a holiday or a file that isn't out yet. */
async function allDay(ymd: string, now: Date, fresh = false): Promise<MarketDay | null> {
  const key = `nse/all-${ymd}.json`;
  const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  const hit = cacheGet<AllRow[] | { none: true }>(key);
  if (hit && !Array.isArray(hit)) return null;
  if (hit && (!fresh || hit[0]?.[10])) return { date, rows: hit };
  const raw = await csv(cmUrl(ymd));
  if (!raw) {
    if (ageDays(ymd, now) > 4) cachePut(key, { none: true });
    return null;
  }
  const rows = raw
    .filter((r) => r.SctySrs === "EQ")
    .map((r): AllRow => [r.TckrSymb ?? "", ...(["OpnPric", "HghPric", "LwPric", "ClsPric", "PrvsClsgPric", "TtlTradgVol", "TtlTrfVal", "TtlNbOfTxsExctd"].map((k) => Number(r[k]) || 0) as [number, number, number, number, number, number, number, number]), r.FinInstrmNm ?? "", r.ISIN ?? ""]);
  if (!rows.length) return null;
  cachePut(key, rows);
  return { date, rows };
}

/** Full company names; the price file only has short capitals ("DIVI S LABORATORIES LTD"). */
async function companyNames(): Promise<Map<string, string>> {
  const key = "nse/names.json";
  const text = await fetchBuf(`${NSE_ARCHIVES}/content/equities/EQUITY_L.csv`).then((b) => b.toString("utf8"), () => null);
  if (!text) return new Map(cacheGet<[string, string][]>(key) ?? []);
  const m = csvObjects(text).map((r): [string, string] => [r.SYMBOL ?? "", (r["NAME OF COMPANY"] ?? "").replace(/[\s.]*\b(Ltd|Limited)\.?$/i, "").trim()]);
  const ok = m.filter(([s, n]) => s && n);
  if (ok.length > 500) cachePut(key, ok);
  return new Map(ok);
}

/** Futures and options positions per underlying on the scan's own day. */
export function foPositions(raw: Record<string, string>[]): Map<string, OppFut> {
  const n = (x: string | undefined) => Number(x) || 0;
  const by = new Map<string, { oi: number; chg: number; ce: number; pe: number; expiry: string; close: number; prev: number; lot: number }>();
  for (const r of raw) {
    const sym = r.TckrSymb ?? "";
    if (!/^ST[FO]$/.test(r.FinInstrmTp ?? "")) continue;
    let a = by.get(sym);
    if (!a) by.set(sym, (a = { oi: 0, chg: 0, ce: 0, pe: 0, expiry: "9", close: 0, prev: 0, lot: 0 }));
    if (r.FinInstrmTp === "STF") {
      a.oi += n(r.OpnIntrst);
      a.chg += n(r.ChngInOpnIntrst);
      if ((r.XpryDt ?? "9") < a.expiry) Object.assign(a, { expiry: r.XpryDt, close: n(r.ClsPric), prev: n(r.PrvsClsgPric), lot: n(r.NewBrdLotQty) });
    } else if (r.OptnTp === "CE") a.ce += n(r.OpnIntrst);
    else if (r.OptnTp === "PE") a.pe += n(r.OpnIntrst);
  }
  const out = new Map<string, OppFut>();
  for (const [sym, a] of by) {
    const before = a.oi - a.chg;
    if (!(a.prev > 0 && before > 0)) continue;
    const oiPct = (a.chg / before) * 100;
    out.set(sym, { buildUp: BUILD_UP[classifyBuildUp((a.close / a.prev - 1) * 100, oiPct)] as string, oiChangePct: roundTo(oiPct, 1), pcr: a.ce > 0 ? roundTo(a.pe / a.ce, 2) : null, lot: a.lot || null });
  }
  return out;
}

export async function opportunities(ctx: Ctx): Promise<void> {
  const cand = prevWeekdays(ctx.a.date ?? istToday(ctx.now), Math.ceil(SESSIONS * 1.08) + 6);
  let failed = 0;
  const got = await pool(cand, ctx.a.concurrency, async (d) => {
    try {
      return await allDay(d, ctx.now);
    } catch {
      failed++;
      return null;
    }
  });
  let days = got.filter((d): d is MarketDay => !!d).sort((a, b) => a.date.localeCompare(b.date)).slice(-SESSIONS);
  if (failed > 3) throw new Error(`opportunity scan: ${failed} NSE files couldn't be read; the last list stays up`);
  const last = days[days.length - 1];
  if (!last) throw new Error("opportunity scan: no NSE files");
  const ymd = last.date.replace(/-/g, "");
  // names and ISINs come from the newest file
  const named = await allDay(ymd, ctx.now, true);
  if (named) days = [...days.slice(0, -1), named];
  // the F&O file can land hours after the cash one: until then use the day before, and say so
  let fo: Record<string, string>[] = [];
  let foDate: string | null = null;
  for (const d of days.slice(-3).reverse()) {
    fo = (await csv(foUrl(d.date.replace(/-/g, ""))).catch(() => null)) ?? [];
    if (fo.length) {
      foDate = d.date;
      break;
    }
  }
  const names = await companyNames();
  const today = days[days.length - 1] as MarketDay;
  days[days.length - 1] = { date: today.date, rows: today.rows.map((r): AllRow => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], BY_SYMBOL.get(r[0])?.name ?? names.get(r[0]) ?? r[9], r[10]]) };
  const { opps: snap, ai, shares } = scanMarket(days, foPositions(fo), fo.length, foDate);
  const f = snap.funnel;
  console.log(`  ${snap.date}: ${snap.scanned} shares and ${snap.contracts} F&O contracts → liquid ${f.liquid} → uptrend ${f.uptrend} → strong ${f.momentum} → near high ${f.nearHigh} → listed ${f.listed} (${snap.rows.filter((r) => r.fut).length} with futures)`);
  if (snap.record) console.log(`  rule over ${snap.record.sessions} sessions: ${snap.record.picks} picks, ${snap.record.winPct}% up, average ${snap.record.avgPct}% vs ${snap.record.marketPct}% for the average stock`);
  const b = emptyBatch();
  const asOf = `${snap.date}T10:00:00.000Z`;
  b.snapshots.push({ key: OPPS_KEY, json: snap, asOf, source: "nse-archives" });
  b.snapshots.push({ key: AI_KEY, json: ai, asOf, source: "nse-archives" });
  b.snapshots.push({ key: SHARES_KEY, json: shares, asOf, source: "nse-archives" });
  for (const t of ai.tiers) if (t.record) console.log(`  AI Analyst ${t.id}: ${t.rows.length} stocks; ${t.record.winPct}% up, average ${t.record.avgPct}% vs ${t.record.marketPct}%`);
  await ctx.commit("opps-scan", b, []);
  // the live feed follows these stocks from the next session on
  cachePut(WATCH_FILE, [...new Set([...ai.tiers.flatMap((t) => t.rows.map((r) => r.symbol)), ...snap.rows.map((r) => r.symbol)])]);
  await publicPages(ctx, days);
}
