// Tudumm live feed: India realtime from 5paisa -> Worker ingest.
// Calls (signals) then refresh in near-realtime: every quote push steps open calls' lifecycle
// (entry fill, stop, T1, T2) on the Worker; completed bars trigger a fresh evaluation.
//
// Orders are NOT placed from here, ever. Kite orders go through relay/kite-relay.mjs after the owner
// confirms them in /admin/broker.
import { cacheGet, cachePut } from "../lib/net.ts";
import { LIVE_KEY, type LiveSnapshot } from "../../worker/src/market/live.ts";
import { ASK_MS, closingPrices, FeedClock, HEADLINE, listScrips, liveRow, nearFutures, WATCH_FILE, WatchBook } from "./watch.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { CandleRow, QuoteRow } from "../../worker/src/market/types.ts";
import { CORE, nseSessionOpen } from "../../worker/src/market/instruments.ts";
import { FivePaisa, FpError, FpFeed } from "./fivepaisa.ts";
import type { FpConfig, FpScrip } from "./fivepaisa.ts";
import { IN_DEFS, IndiaBook, VIX, backfillDaily, dayT, istYmd, loadScripCatalog, loadScrips, vixSnapshot } from "./india.ts";
import type { ScripRow } from "./india.ts";
import { hourHistory, type HourState } from "./hours.ts";
import { Gaps, historyBars, type GapState, filledBars } from "./gaps.ts";
import { IndiaDerivativesBook, selectNseIndexDerivatives } from "./derivatives.ts";
import { contractTrends, segmentSnapshots, selectSegmentContracts } from "./segments.ts";
import type { SegmentContract } from "./segments.ts";
import { segmentSessionOpen } from "../../worker/src/market/segments.ts";
import { Ingest } from "./push.ts";
import type { IngestBody, IngestResult } from "./push.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const IN_SYMBOLS = IN_DEFS.map((i) => i.symbol);
const isCore = (s: string) => CORE.has(s) || s === VIX;
/** Every price goes out every few seconds in one row (LIVE_KEY), and that is what users, call tracking and
 *  alerts read. Copying it into the per-instrument tables costs a write per instrument, so that happens only
 *  this often in the session, and right after the close: a full day then uses about a quarter of the
 *  database's free daily allowance. */
const STORE_MS = 300_000;
const STORE_DAY_BARS_MS = 1_800_000;
/** Outside the session (pre-open, last ticks after the close) nothing else carries the price. */
const STORE_CLOSED_MS = 60_000;
/** Public subscription key shipped in 5paisa's official py5paisa SDK (const.py JWT_HEADERS). */
const SDK_SUBSCRIPTION_KEY = "c89fab8d895a426d9e00db380b433027";

/* ---------------- config ---------------- */

interface Cfg {
  ingestUrl: string;
  token: string;
  fp: FpConfig | null;
  scripOverrides: Record<string, number>;
  india: boolean;
  pushMsIn: number;
  once: boolean;
  dryRun: boolean;
}

function num(v: string | undefined, def: number, min: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? n : def;
}

function loadCfg(argv: string[]): Cfg {
  const e = process.env;
  const base = (e.TUDUMM_URL ?? "https://tudumm.in").replace(/\/+$/, "");
  let token = e.INGEST_TOKEN ?? "";
  const tokenFile = join(homedir(), ".config", "tudumm", "ingest-token");
  if (!token && existsSync(tokenFile)) token = readFileSync(tokenFile, "utf8").trim();
  const need = ["FIVEPAISA_APP_KEY", "FIVEPAISA_ENCRYPTION_KEY", "FIVEPAISA_USER_ID", "FIVEPAISA_CLIENT_CODE", "FIVEPAISA_PIN", "FIVEPAISA_TOTP_SECRET"];
  const have = need.filter((k) => (e[k] ?? "").trim());
  if (have.length && have.length < need.length) throw new Error(`5paisa config incomplete: missing ${need.filter((k) => !have.includes(k)).join(", ")} (see runner/live.env.example)`);
  const fp: FpConfig | null = have.length
    ? {
        appKey: (e.FIVEPAISA_APP_KEY as string).trim(),
        encryptionKey: (e.FIVEPAISA_ENCRYPTION_KEY as string).trim(),
        userId: (e.FIVEPAISA_USER_ID as string).trim(),
        clientCode: (e.FIVEPAISA_CLIENT_CODE as string).trim(),
        pin: (e.FIVEPAISA_PIN as string).trim(),
        totpSecret: (e.FIVEPAISA_TOTP_SECRET as string).trim(),
        subscriptionKey: e.FIVEPAISA_SUBSCRIPTION_KEY === "none" ? null : (e.FIVEPAISA_SUBSCRIPTION_KEY ?? "").trim() || SDK_SUBSCRIPTION_KEY,
      }
    : null;
  const scripOverrides: Record<string, number> = {};
  for (const part of (e.FIVEPAISA_SCRIPS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [k, v] = part.split("=");
    if (k && Number(v) > 0) scripOverrides[k.trim().toUpperCase()] = Number(v);
  }
  const has = (f: string) => argv.includes(f);
  return {
    ingestUrl: `${base}/api/internal/ingest`,
    token,
    fp,
    scripOverrides,
    india: !!fp && !has("--no-india") && e.LIVE_INDIA !== "off",
    pushMsIn: num(e.PUSH_MS_IN, 5_000, 2_000),
    once: has("--once"),
    dryRun: has("--dry-run"),
  };
}

/* ---------------- logging ---------------- */

function stamp(): string {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(11, 19) + " IST";
}
const log = (scope: string, msg: string) => console.log(`${stamp()} [${scope}] ${msg}`);
const warn = (scope: string, msg: string) => console.warn(`${stamp()} [${scope}] ⚠ ${msg}`);

function istParts(ms: number) {
  const d = new Date(ms + 330 * 60000);
  return { ymd: d.toISOString().slice(0, 10), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function reportEngine(scope: string, r: IngestResult | null): void {
  const e = r?.engine;
  if (!e) return;
  if (e.issued?.length) log(scope, `★ new call(s): ${e.issued.join(", ")}`);
  for (const t of e.transitions ?? []) log(scope, `• ${t.symbol}: ${t.type}${t.outcome ? ` (${t.outcome})` : ""}`);
}

/* ---------------- main ---------------- */

export async function main(argv: string[]): Promise<number> {
  const cfg = loadCfg(argv);
  if (!cfg.token && !cfg.dryRun) {
    console.error("✖ INGEST_TOKEN is not set and ~/.config/tudumm/ingest-token doesn't exist. Run scripts/set-secrets.sh, or put INGEST_TOKEN in runner/live.env.");
    return 2;
  }
  if (!cfg.india) {
    console.error("✖ nothing to do: India needs FIVEPAISA_* in runner/live.env (see runner/live.env.example).");
    return 2;
  }
  const ingest = new Ingest(cfg.ingestUrl, cfg.token);
  const send = async (b: IngestBody): Promise<IngestResult | null> => {
    if (cfg.dryRun) {
      log("dry-run", `${b.job}: ${b.quotes?.length ?? 0} quotes, ${b.candles?.length ?? 0} candles, ${b.snapshots?.length ?? 0} snapshots, engine ${b.runEngine?.join(",") || "-"}, lifecycle ${b.lifecycle ? "yes" : "no"}`);
      return null;
    }
    return ingest.send(b);
  };
  log("live", `ingest → ${cfg.ingestUrl}${cfg.dryRun ? " (dry-run: nothing is sent)" : ""}`);
  log("live", `India (5paisa): ${cfg.india ? `on, push every ${cfg.pushMsIn / 1000}s in session` : cfg.fp ? "off" : "off — add FIVEPAISA_* to runner/live.env"}`);

  const timers: ReturnType<typeof setInterval>[] = [];
  let feed: FpFeed | null = null;
  let flush: () => Promise<unknown> = async () => undefined;
  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) return;
    stopping = true;
    for (const t of timers) clearInterval(t);
    feed?.stop();
    // candles since the last stored copy exist only here
    await Promise.race([flush().catch(() => undefined), new Promise((r) => setTimeout(r, 4_000))]);
    log("live", "stopped");
    process.exit(code);
  };
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));

  /* ---------- India ---------- */
  const fp = cfg.fp ? new FivePaisa(cfg.fp) : null;
  const book = new IndiaBook();
  flush = async () => {
    const candles = book.pendingIntradayCandles();
    if (candles.length) await send({ job: "live-india", candles });
  };
  let segContracts: SegmentContract[] = [];
  const seg = { day: "", nextLoadAt: 0, fails: 0, busy: false };
  let derivativesBook: IndiaDerivativesBook | null = null;
  let derivativeCatalogRows: ScripRow[] = [];
  let derivativesOn = false; // subscribed on the current feed
  const watch = new WatchBook();
  const clock = new FeedClock();
  let frozen = false;
  const GAP_FILE = "live-gaps.json";
  const gaps = new Gaps(cacheGet<GapState>(GAP_FILE), Date.now());
  let gapsSavedAt = 0;
  let nextRefillAt = 0;
  const saveGaps = () => {
    if (cfg.dryRun) return;
    gapsSavedAt = Date.now();
    try {
      cachePut(GAP_FILE, gaps.state);
    } catch (e) {
      warn("india", `couldn't save the missed-bar list: ${e instanceof Error ? e.message : "failed"}`);
    }
  };
  let watchKey = "";
  let equityRows: ScripRow[] = [];
  let futureRows: ScripRow[] = [];
  const ist = {
    loginDay: "",
    clockAt: 0,
    historyDays: 0, // 0 until the first full backfill succeeds
    backfillDue: false, // set by a login, cleared once history is stored
    nextBackfillAt: 0,
    restFails: 0, // consecutive REST fallbacks that returned nothing
    evalDay: "",
    closeDay: "",
    lastPricesDay: "", // day whose closing prices went out for every followed stock
    nextLastPricesAt: 0,
    finalDay: "", // day whose final bar came from an after-close history load
    refusals: 0,
    nextLoginAt: 0,
    loggedInAt: 0,
    lastMsgAt: 0,
    feedOpen: false,
    lastDerivatives: 0,
    lastDayBars: 0,
    lastStore: 0,
    storedInSession: false,
    lastHealth: 0,
    healthOk: null as boolean | null,
    busy: false,
  };
  const indiaHealth = async (ok: boolean, error: string | null, force = false) => {
    if (!force && ist.healthOk === ok && Date.now() - ist.lastHealth < 300_000) return;
    ist.healthOk = ok;
    ist.lastHealth = Date.now();
    try {
      await send({ job: "live-india", health: [{ source: "5paisa", ok, error }] });
    } catch {
      /* best effort */
    }
  };

  const indiaLogin = async (now: number): Promise<boolean> => {
    if (!fp) return false;
    try {
      await fp.login();
      ist.refusals = 0;
      log("india", `5paisa login ok (client ${fp.clientCode.replace(/.(?=.{3})/g, "•")})`);
      const { map, notes } = await loadScrips(fp, join(ROOT, "runner", ".cache"), cfg.scripOverrides, now);
      const lost = IN_SYMBOLS.filter((s) => !map.has(s));
      const lostCore = lost.filter(isCore);
      if (lostCore.length) throw new Error(`5paisa codes missing for ${lostCore.join(", ")} (${notes.join(", ")})`);
      if (lost.length) warn("india", `no 5paisa code for ${lost.join(", ")}: end-of-day prices only`);
      book.setScrips(map);
      try {
        const catalog = await loadScripCatalog(fp, join(ROOT, "runner", ".cache"), ["nse_fo"], now);
        derivativeCatalogRows = catalog.rows;
        futureRows = catalog.rows.filter((r) => r.scripType === "XX");
        derivativesBook = null;
        log("india", `5paisa index derivatives catalog loaded (${catalog.rows.length} contracts); waiting for fresh index spots to select near-ATM subscriptions`);
      } catch (e) {
        derivativeCatalogRows = [];
        derivativesBook = null;
        warn("india", `5paisa index derivatives feed disabled: ${e instanceof Error ? e.message : "catalog unavailable"}`);
      }
      try {
        equityRows = (await loadScripCatalog(fp, join(ROOT, "runner", ".cache"), ["nse_eq"], now)).rows;
      } catch (e) {
        warn("india", `list stocks have no live prices: ${e instanceof Error ? e.message : "catalog unavailable"}`);
      }
      watchKey = "";
      setWatch(now);
      book.bars.clear(); // yesterday's forming bars are final in D1 already
      // the day only counts as set up once the scrips are known; until then the clock keeps retrying
      ist.loginDay = istParts(now).ymd;
      ist.loggedInAt = Date.now();
      ist.restFails = 0;
      ist.backfillDue = true;
      ist.nextBackfillAt = 0;
      log("india", `scrips: ${notes.join(", ")}`);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "login failed";
      // repeated wrong-PIN/TOTP attempts can lock a broker account: stop after two refusals
      if (e instanceof FpError && /refused/.test(msg)) ist.refusals++;
      ist.nextLoginAt = now + (ist.refusals >= 2 ? 3_600_000 : Math.min(10 * 60_000, 60_000 * 2 ** Math.min(ist.refusals + 1, 3)));
      warn("india", msg);
      await indiaHealth(false, msg.slice(0, 180), true);
      if (ist.refusals >= 5) warn("india", "5paisa keeps refusing the login; India is paused so the account isn't locked. Check runner/live.env and restart.");
      else if (ist.refusals >= 2) warn("india", "5paisa refused the login again; the next try is in an hour so the account isn't locked. Check runner/live.env.");
      return false;
    }
  };

  const indiaBackfill = async (now: number, evaluate: boolean) => {
    if (!fp) return;
    // The full history is stored once per instrument; later starts only top it up. VIX history lives in
    // one snapshot that each start replaces, so it is always read in full.
    const full = new Set(storedHistory());
    const days = ist.historyDays ? 10 : 600;
    const b = await backfillDaily(fp, book.bySymbol, now, (s) => (days === 600 && full.has(s) ? 15 : days));
    for (const err of b.errors) warn("india", `history ${err}`);
    if (!b.candles.length && b.errors.length) {
      await indiaHealth(false, `history: ${b.errors[0]?.slice(0, 160)}`, true);
      throw new Error("history unavailable");
    }
    if (b.vixHist.length) book.vixHist = ist.historyDays ? [...book.vixHist, ...b.vixHist] : b.vixHist;
    const session = nseSessionOpen(now);
    const quotes: QuoteRow[] = [];
    for (const [sym, x] of b.lastTwo) {
      if (session && book.quotes.has(sym)) continue; // the stream is fresher
      // outside the session the last daily close is the price; stamp it at that day's 15:30 IST close
      const today = x.ymd === istYmd(now);
      const asOf = today && session ? new Date(now).toISOString() : `${x.ymd}T10:00:00.000Z`;
      quotes.push({ symbol: sym, price: x.last, prevClose: x.prev, changePct: x.prev ? Math.round(((x.last - x.prev) / x.prev) * 100000) / 1000 : null, asOf, source: "5paisa" });
    }
    const snaps = book.vixHist.length ? [vixSnapshot(book.vixHist, new Date(now).toISOString())] : [];
    const runEngine = evaluate ? IN_SYMBOLS.filter((s) => book.bySymbol.has(s)) : [];
    const r = cfg.dryRun
      ? await send({ job: "live-india", candles: b.candles, quotes, snapshots: snaps, runEngine, lifecycle: true })
      : await ingest.sendChunked("live-india", b.candles, { quotes, snapshots: snaps, health: [{ source: "5paisa", ok: true, error: null }], runEngine, lifecycle: true });
    ist.historyDays = Math.max(ist.historyDays, days);
    if (days === 600 && !cfg.dryRun) storedHistory([...full, ...b.lastTwo.keys()].filter((s) => s !== VIX));
    log("india", `history: ${b.candles.length} daily bars over ${days} days, ${quotes.length} quotes${snaps.length ? ", India VIX history" : ""}${runEngine.length ? "; engine evaluated India" : ""}`);
    reportEngine("india", r);
  };

  /** Fetch the 15-minute bars missed while the stream was silent. Unchanged bars cost no database write. */
  let refillBusy = false;
  const refillBars = async (now: number) => {
    if (!fp || refillBusy || now < nextRefillAt) return;
    gaps.silent(now);
    const want = gaps.due(now);
    const first = want[0];
    const last = want[want.length - 1];
    if (first === undefined || last === undefined) return;
    nextRefillAt = now + 300_000;
    const wanted = new Set(want);
    const candles: CandleRow[] = [];
    const failed: string[] = [];
    const symbols = [...book.bySymbol].filter(([s]) => s !== VIX);
    refillBusy = true;
    try {
    for (const [symbol, scrip] of symbols) {
      if (Date.now() - now > 240_000) {
        failed.push(symbol); // slow history: the rest gets its turn next time
        continue;
      }
      try {
        candles.push(...historyBars(symbol, await fp.historical(scrip, "15m", istYmd(first * 1000), istYmd(last * 1000)), wanted));
      } catch (e) {
        failed.push(symbol);
        if (failed.length === 1) warn("india", `missed bars: ${e instanceof Error ? e.message : "failed"}`);
        if (failed.length >= 5 && !candles.length) break; // history is down: don't ask 50 times
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    // a push already on its way may carry our half-seen bars: let it land first
    for (let i = 0; ist.busy && i < 150; i++) await new Promise((r) => setTimeout(r, 200));
    book.replaceIntraday(candles);
    for (let i = 0; i < candles.length; i += 1500) await send({ job: "live-india", candles: candles.slice(i, i + 1500) });
    if (!candles.length && failed.length >= 5) {
      nextRefillAt = Date.now() + 600_000; // the broker's history is down, which says nothing about these bars
      return;
    }
    const lost = gaps.settle(want, filledBars(candles, symbols.length));
    saveGaps();
    log("india", `missed bars: ${candles.length} bars at ${new Set(candles.map((c) => c.t)).size} of ${want.length} times fetched for ${symbols.length - failed.length} of ${symbols.length} instruments`);
    if (lost.length) warn("india", `gave up on ${lost.length} missed bar times; 5paisa has no history for them`);
    } finally {
      refillBusy = false;
    }
  };

  /** 1-hour bars for the longer charts: once the day is over, a few minutes at a time. */
  const HOURS_FILE = "hour-history.json";
  let hoursBusy = false;
  let nextHoursAt = 0;
  const hoursTick = async (now: number) => {
    const min = istParts(now).min;
    if (!fp?.accessToken || hoursBusy || cfg.dryRun || now < nextHoursAt || nseSessionOpen(now) || (min >= 8 * 60 + 30 && min < 16 * 60 + 5)) return;
    const client = fp;
    hoursBusy = true;
    nextHoursAt = now + 600_000;
    try {
      const symbols = [...book.bySymbol.keys()].filter((s) => s !== VIX);
      const r = await hourHistory({
        state: cacheGet<HourState>(HOURS_FILE) ?? { days: {} },
        symbols,
        now: () => Date.now(),
        bars15: async (symbol, from, to) => historyBars(symbol, await client.historical(book.bySymbol.get(symbol) as FpScrip, "15m", from, to), (t) => nseSessionOpen(t * 1000)),
        send: (candles) => send({ job: "live-hours", candles }),
        save: (s) => cachePut(HOURS_FILE, s),
      });
      if (r.stored) log("india", `hourly history: ${r.stored} bars stored${r.left ? `; ${r.left} requests left` : ""}`);
      if (r.failed) warn("india", `hourly history: ${r.failed} requests failed (${(r.error ?? "").slice(0, 160)})`);
      if (!r.left) nextHoursAt = now + 3_600_000;
    } finally {
      hoursBusy = false;
    }
  };

  const storedHistory = (save?: string[]): string[] => {
    const file = join(ROOT, "runner", ".cache", "history-stored.json");
    try {
      if (save) {
        mkdirSync(join(ROOT, "runner", ".cache"), { recursive: true });
        writeFileSync(file, JSON.stringify([...new Set(save)]));
        return save;
      }
      return JSON.parse(readFileSync(file, "utf8")) as string[];
    } catch {
      return []; // unknown: send the full history again
    }
  };

  /** Follow the stocks on the newest nightly lists. Cheap when nothing changed, so the clock calls it too. */
  const setWatch = (now: number) => {
    const symbols = cacheGet<string[]>(WATCH_FILE) ?? [];
    const key = `${istYmd(now)}|${symbols.join()}`;
    if (key === watchKey || (!equityRows.length && !futureRows.length)) return;
    watchKey = key;
    const stocks = listScrips(equityRows, symbols, new Set(book.bySymbol.keys()));
    for (const [s, x] of HEADLINE) stocks.set(s, x);
    const futures = nearFutures(futureRows, now);
    const scrips = watch.set(stocks, futures);
    feed?.setWatch(scrips);
    log("india", `also following ${stocks.size} list stocks and ${futures.size} stock futures`);
  };

  const startFeed = () => {
    if (!fp || feed || !book.bySymbol.size) return;
    const cashCodes = new Set([...book.bySymbol.values()].map((s) => s.code));
    feed = new FpFeed(fp, [...book.bySymbol.values()], {
      onTicks: (ticks) => {
        const at = Date.now();
        // only cash ticks prove the cash prices are alive (the heartbeat re-stamps them as current)
        if (ticks.some((t) => cashCodes.has(Number(t.Token)))) {
          ist.lastMsgAt = at;
          const missed = gaps.heard(at);
          if (missed) log("india", `prices were silent for a while: ${missed} 15-minute bars to fetch again`);
          if (missed || at - gapsSavedAt > 60_000) saveGaps();
        }
        clock.note(ticks, at);
        for (const t of ticks) book.apply(t, at, clock.seen("NC", at));
        derivativesBook?.apply(ticks, at, clock.seen("ND", at));
        watch.apply(ticks, at, clock);
        startDerivatives();
      },
      onOpenInterest: (rows) => derivativesBook?.applyOpenInterest(rows, Date.now()),
      onState: (s, detail) => {
        ist.feedOpen = s === "open";
        (s === "open" ? log : warn)("india", `feed ${s}: ${detail}`);
      },
    });
    feed.setWatch(watch.scrips);
    feed.start();
  };
  const startDerivatives = () => {
    if (!feed || !nseSessionOpen(Date.now()) || !derivativeCatalogRows.length) return;
    const now = Date.now();
    const spots = new Map<string, number>();
    for (const s of ["NIFTY", "BANKNIFTY"]) {
      const q = book.quotes.get(s);
      const age = q ? now - Date.parse(q.asOf) : Infinity;
      if (q && q.source === "5paisa" && age >= 0 && age <= 30_000) spots.set(s, q.price);
    }
    if (spots.size !== 2) return;
    if (derivativesBook) {
      const currentBook = derivativesBook;
      const mustReselect = [...spots].some(([underlying, price]) => {
        const strikes = currentBook.contracts
          .filter((c) => c.underlying === underlying && c.kind === "option" && c.strike !== null)
          .flatMap((c) => c.strike === null ? [] : [c.strike]);
        return strikes.length > 0 && (price < Math.min(...strikes) || price > Math.max(...strikes));
      });
      if (!mustReselect) return;
      derivativesOn = false;
      derivativesBook = null;
      log("india", "5paisa index moved outside subscribed strikes; refreshing the near-ATM contract set");
    }
    if (!derivativesBook) {
      try {
        const contracts = selectNseIndexDerivatives(derivativeCatalogRows, now, spots);
        if (!contracts.length) {
          derivativeCatalogRows = [];
          warn("india", "5paisa index derivatives feed unavailable: no active NIFTY/BANKNIFTY contracts match the catalog");
          return;
        }
        derivativesBook = new IndiaDerivativesBook(contracts);
        log("india", `5paisa index derivatives subscriptions: ${contracts.length} near-ATM contracts across NIFTY/BANKNIFTY`);
      } catch (e) {
        derivativeCatalogRows = [];
        warn("india", `5paisa index derivatives feed unavailable: ${e instanceof Error ? e.message : "contract selection failed"}`);
        return;
      }
    }
    if (derivativesOn) return;
    derivativesOn = true;
    feed.setExtra(derivativesBook.contracts.map((c) => c.scrip));
  };
  const stopFeed = () => {
    const was = !!feed;
    derivativesOn = false;
    if (feed) {
      feed.stop();
      feed = null;
    }
    ist.feedOpen = false;
    if (was) log("india", "feed stopped");
  };

  /** Session push: the row with every price each time; the stored copies of quotes and bars every few minutes
   *  (quotes only while the stream is demonstrably alive). Always step open calls. */
  const indiaPush = async () => {
    if (!fp || ist.busy || !book.bySymbol.size) return;
    const now = Date.now();
    const snapshots = now - ist.lastDerivatives >= 9_000 ? (derivativesBook?.takeSnapshots(book.quotes, now) ?? []) : [];
    if (snapshots.length) ist.lastDerivatives = now;
    if (!nseSessionOpen(now) && !book.dirty.size && !snapshots.length && !book.pendingIntradayCandles().length) return;
    ist.busy = true;
    let quotes: QuoteRow[] = [];
    try {
      const alive = ist.feedOpen && now - ist.lastMsgAt < 15_000;
      const open = nseSessionOpen(now);
      // the first push after the close stores the closing prices at once
      const due = now - ist.lastStore > (open ? STORE_MS : STORE_CLOSED_MS) || (!open && ist.storedInSession);
      const dayDue = due && (!open || now - ist.lastDayBars > STORE_DAY_BARS_MS);
      const iso = new Date(now).toISOString();
      quotes = due ? book.takeQuotes(alive, iso, STORE_MS + 120_000) : [];
      const intradayCandles = due ? book.pendingIntradayCandles() : [];
      const candles = [...(dayDue ? book.bars.values() : []), ...intradayCandles];
      // One row with every current price: this is what users see, so it goes out with every push.
      if (open) {
        // Each price says how long ago it was confirmed when that is over 20 s, and the server and the browser
        // allow it that much less time: no price is ever shown more than a minute after its last confirmation.
        const row = liveRow(book, watch, clock, now, alive, derivativesBook);
        if (row) snapshots.push({ key: LIVE_KEY, json: row, asOf: iso, source: "5paisa" });
        const stuck = clock.frozen("NC", now);
        if (stuck !== frozen) (stuck ? warn : log)("india", stuck ? "no new trades from 5paisa for 20 s: prices are withheld" : "new trades are arriving");
        frozen = stuck;
      }
      if (!quotes.length && !candles.length && !snapshots.length) return;
      const r = await send({ job: "live-india", quotes, candles, snapshots, lifecycle: true });
      if (r) book.acknowledgeIntradayCandles(intradayCandles);
      if (due) {
        ist.lastStore = now;
        ist.storedInSession = open;
      }
      if (dayDue) ist.lastDayBars = now;
      reportEngine("india", r);
      await indiaHealth(true, null);
    } catch (e) {
      for (const q of quotes) book.dirty.add(q.symbol); // send again with the next push
      warn("india", e instanceof Error ? e.message : "push failed");
    } finally {
      ist.busy = false;
    }
  };

  /** REST fallback for scrips the websocket hasn't ticked recently (also covers indices if the feed omits them). */
  let restBusy = false;
  let restAt = 0;
  let restSent = 0;
  const indiaRest = async () => {
    if (!fp || !fp.accessToken || !nseSessionOpen(Date.now())) return;
    // every 5 s is for the few quiet stocks; with the stream down or frozen it is every price, so less often
    if (restBusy || Date.now() - restAt < (clock.frozen("NC", Date.now()) ? 14_000 : ist.feedOpen ? 0 : 9_000)) return;
    const quiet = book.quiet(Date.now(), ASK_MS);
    const others = watch.quiet(Date.now(), ASK_MS);
    if (!quiet.length && !others.length) return;
    restBusy = true;
    restAt = Date.now();
    restSent += Math.ceil((quiet.length + others.length) / 50);
    try {
      const ticks = await fp.marketFeed([...quiet.map((s) => book.bySymbol.get(s)).filter((x): x is NonNullable<typeof x> => !!x), ...others]);
      const at = Date.now();
      clock.note(ticks, at);
      for (const t of ticks) book.apply(t, at, clock.seen("NC", at));
      watch.apply(ticks, at, clock);
      ist.restFails = ticks.length ? 0 : ist.restFails + 1;
      startDerivatives();
    } catch (e) {
      ist.restFails++;
      warn("india", `REST fallback: ${e instanceof Error ? e.message : "failed"}`);
      if (!ist.feedOpen) await indiaHealth(false, "REST fallback failed; feed down");
    } finally {
      restBusy = false;
    }
  };

  /** Commodity and currency futures: latest prices every 10 s while MCX or NSE currency is open. */
  const segmentsPoll = async (force = false) => {
    const now = Date.now();
    if (!fp?.accessToken || seg.busy || (!force && !segmentSessionOpen("commodity", now, 2) && !segmentSessionOpen("currency", now, 2))) return;
    seg.busy = true;
    try {
      const day = istYmd(now);
      if (seg.day !== day && now >= seg.nextLoadAt) {
        seg.nextLoadAt = now + 300_000;
        const { rows } = await loadScripCatalog(fp, join(ROOT, "runner", ".cache"), ["mcx_fo", "ncd_fo"], now);
        segContracts = await contractTrends(fp, selectSegmentContracts(rows, now), now);
        seg.day = day;
        log("segments", segContracts.map((c) => `${c.symbol} ${c.expiry}`).join(", ") || "no contracts found");
      }
      if (!segContracts.length) return;
      const snapshots = segmentSnapshots(segContracts, await fp.marketFeed(segContracts.map((c) => c.scrip)), now, force);
      if (snapshots.length) await send({ job: "live-segments", snapshots });
      if (seg.fails >= 4) log("segments", "prices are back");
      seg.fails = 0;
    } catch (e) {
      if (++seg.fails === 4) warn("segments", `${e instanceof Error ? e.message : "failed"} (4 times in a row)`);
      // After NSE closes nothing else notices a revoked token, so ask for a new login here.
      if (seg.fails >= 12 && !nseSessionOpen(now) && now - ist.loggedInAt > 1_800_000) {
        seg.fails = 0;
        ist.loginDay = "";
      }
    } finally {
      seg.busy = false;
    }
  };

  /** Daily rhythm (IST, weekdays): 08:45 login + top-up history · 09:00–15:35 stream · 16:01 evaluate. */
  const indiaClock = async () => {
    if (!fp) return;
    const now = Date.now();
    // A computer waking from sleep can run with a wrong clock for a while. Times noted by it are worth nothing.
    if (now < ist.clockAt - 60_000) {
      ist.nextLoginAt = 0; // login codes need the right time, so refusals were probably the clock's fault; five in all still stop it
      ist.nextLastPricesAt = ist.lastStore = ist.lastHealth = ist.lastDerivatives = ist.lastDayBars = 0;
      restAt = nextRefillAt = seg.nextLoadAt = 0;
      ist.loggedInAt = Math.min(ist.loggedInAt, now);
      ist.lastMsgAt = Math.min(ist.lastMsgAt, now);
      ist.nextBackfillAt = Math.min(ist.nextBackfillAt, now);
      warn("india", "the computer's clock was set back; signing in again now if needed");
    }
    ist.clockAt = now;
    // Two refusals can be a wrong PIN or a fault at the broker. One careful try an hour, three in all, then stop.
    if (ist.refusals >= 5) return;
    const p = istParts(now);
    const weekday = p.dow >= 1 && p.dow <= 5;
    if (ist.loginDay !== p.ymd && now >= ist.nextLoginAt && (ist.loginDay === "" || (weekday && p.min >= 8 * 60 + 45 && p.min < 16 * 60 + 30))) {
      stopFeed();
      if (!(await indiaLogin(now))) return;
    }
    if (!fp.accessToken) return;
    const inWindow = weekday && p.min >= 9 * 60 && p.min < 15 * 60 + 35;
    // Stream and REST both silent for a while in the session: the token has probably been revoked
    // (e.g. a login elsewhere). Log in again, at most once every 10 minutes.
    if (nseSessionOpen(now) && ist.restFails >= 12 && now - ist.lastMsgAt > 120_000 && now - ist.loggedInAt > 600_000) {
      warn("india", "no data from 5paisa for 2 minutes; logging in again");
      ist.loginDay = "";
      return;
    }
    setWatch(now);
    if (inWindow) startFeed();
    else if (feed) {
      stopFeed();
      await indiaPush(); // flush the last ticks
    }
    // after the close: push the final daily bars once, then evaluate on the completed bar (closeOffset 16:00 IST)
    if (weekday && p.min >= 15 * 60 + 36 && ist.closeDay !== p.ymd && book.bars.size) {
      const vix = book.quotes.get(VIX);
      if (vix) book.vixHist = [...book.vixHist.filter(([d]) => d !== p.ymd), [p.ymd, vix.price]];
      try {
        await send({ job: "live-india", candles: [...book.bars.values()].filter((c) => c.t === dayT(p.ymd)), snapshots: book.vixHist.length ? [vixSnapshot(book.vixHist, new Date(now).toISOString())] : [], lifecycle: true });
        ist.closeDay = p.ymd; // only once stored, so a failed push is retried on the next tick
        log("india", "session closed: final daily bars pushed");
        log("india", `longest time between index values: ${[...book.indexGapMs].map(([s, ms]) => `${s} ${Math.round(ms / 1000)} s`).join(", ") || "none seen"}; ${restSent} REST price requests`);
        book.indexGapMs.clear();
        restSent = 0;
      } catch (e) {
        warn("india", e instanceof Error ? e.message : "close push failed");
      }
    }
    // Once the session is over, the nightly lists show today's closing prices until the evening scan replaces
    // them. Asked for directly, so it also works when this process started after the close.
    if (weekday && p.min >= 15 * 60 + 32 && p.min < 21 * 60 && ist.lastPricesDay !== p.ymd && now >= ist.nextLastPricesAt && book.bySymbol.size) {
      ist.nextLastPricesAt = now + 60_000;
      try {
        const codes = new Map([...[...book.bySymbol].map(([s, x]): [number, string] => [x.code, s]), ...watch.stockCodes]);
        const ticks = await fp.marketFeed([...book.bySymbol.values(), ...watch.scrips]);
        const q = closingPrices(ticks, codes, now);
        const fut = closingPrices(ticks, new Map([...watch.futureCodes].map(([code, x]) => [code, x.symbol])), now);
        const f = Object.fromEntries([...watch.futureCodes.values()].flatMap(({ symbol, expiry }) => {
          const x = fut[symbol];
          return x ? [[symbol, { p: x.p, c: x.c, a: x.a, e: expiry }]] : [];
        }));
        const n = Object.keys(q).length;
        if (n) {
          const iso = new Date(now).toISOString();
          await send({ job: "live-india", snapshots: [{ key: LIVE_KEY, json: { at: iso, q, f } satisfies LiveSnapshot, asOf: iso, source: "5paisa" }] });
          // a few quiet stocks may never answer; most of them must
          if (n >= codes.size * 0.9) ist.lastPricesDay = p.ymd;
          log("india", `closing prices sent for ${n} of ${codes.size} stocks and ${Object.keys(f).length} futures`);
        }
      } catch (e) {
        warn("india", `closing prices: ${e instanceof Error ? e.message : "failed"}`);
      }
    }
    // After startFeed, so history never delays live prices. A failure here must not end the process:
    // a restart means another 5paisa login. If the feed wasn't running at the close, today's final bar
    // comes from history instead.
    const afterClose = weekday && p.min >= 15 * 60 + 36;
    const needsFinalBar = weekday && p.min >= 16 * 60 + 1 && ist.closeDay !== p.ymd && ist.finalDay !== p.ymd;
    if ((ist.backfillDue || needsFinalBar) && now >= ist.nextBackfillAt) {
      ist.nextBackfillAt = now + 120_000;
      try {
        await indiaBackfill(now, !ist.historyDays);
        ist.backfillDue = false;
        if (afterClose) ist.finalDay = p.ymd;
      } catch (e) {
        warn("india", `history: ${e instanceof Error ? e.message : "failed"}; retrying in 2 minutes`);
      }
    }
    // On its own: a slow history must hold up neither prices nor the next sign-in.
    const refill = refillBars(now).catch((e) => warn("india", `missed bars: ${e instanceof Error ? e.message : "failed"}; retrying in 5 minutes`));
    if (cfg.once) await refill;
    else void refill.then(() => hoursTick(Date.now())).catch((e) => warn("india", `hourly history: ${e instanceof Error ? e.message : "failed"}`));
    if (weekday && p.min >= 16 * 60 + 1 && ist.evalDay !== p.ymd && (ist.closeDay === p.ymd || ist.finalDay === p.ymd)) {
      try {
        const r = cfg.dryRun ? null : await ingest.evaluate("live-india", IN_SYMBOLS);
        ist.evalDay = p.ymd;
        log("india", `daily bar completed: engine evaluated ${IN_SYMBOLS.length} instruments`);
        reportEngine("india", r);
      } catch (e) {
        warn("india", e instanceof Error ? e.message : "evaluation failed");
      }
    }
  };
  /** One clock at a time: a slow login or backfill must not overlap the next tick. */
  let clockBusy = false;
  const indiaTick = async () => {
    if (clockBusy) return;
    clockBusy = true;
    try {
      await indiaClock();
    } catch (e) {
      warn("india", e instanceof Error ? e.message : "clock failed");
    } finally {
      clockBusy = false;
    }
  };

  /* ---------- start ---------- */
  if (cfg.india) {
    await indiaTick();
    if (cfg.once && fp?.accessToken) {
      await indiaRest();
      await indiaPush();
      await segmentsPoll(true);
    }
  }
  if (cfg.once) {
    stopFeed(); // an open stream would keep the process alive
    log("live", "--once: done");
    return 0;
  }
  if (cfg.india) {
    timers.push(setInterval(indiaTick, 20_000));
    timers.push(setInterval(indiaPush, cfg.pushMsIn));
    timers.push(setInterval(indiaRest, 5_000));
    timers.push(setInterval(segmentsPoll, 10_000));
    void segmentsPoll(true); // show the last prices after a start outside market hours too
  }
  log("live", `running (India). Ctrl-C to stop.`);
  return await new Promise<number>(() => {
    /* run until a signal */
  });
}
