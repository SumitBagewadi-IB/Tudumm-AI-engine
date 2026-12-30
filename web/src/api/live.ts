// The page's one open connection for live prices (worker/src/hub.ts). While it delivers, pages ask the server
// about once a minute; the moment it goes quiet they go back to asking every few seconds. Nothing depends on it.
import { useSyncExternalStore } from "react";
import { nseSession } from "../engine/sessions";
import type { PricePush, SegmentPush } from "../engine/livePush";
import type { DerivativesRes } from "./market";

interface ChainPush { t: "d"; at: string; symbol: string; view: DerivativesRes }
type Push = ((PricePush | SegmentPush | ChainPush) & { late?: number }) | { t: "calls"; at: string };

/** Prices come every 5 s, commodities and currencies every 10 s, index options every 10 s. */
const QUIET_MS = { p: 11_000, s: 21_000, d: 14_000 };
/** Nothing pushed stays on screen longer than this without a newer push. Commodities and currencies are up to 30 s old
 *  when sent and option prices 40 s, so neither is ever over a minute old. */
const KEEP_MS = { s: 26_000, d: 20_000 };
/** Share prices: they are up to 40 s old when sent (worker/src/market/live.ts), so nothing shown is over a minute old. */
const KEEP_PRICES_MS = 17_000;
const HIDDEN_MS = 60_000;

interface Got<T> { msg: T; ms: number }
export interface Pushed {
  p: Got<PricePush> | null;
  s: Partial<Record<"commodity" | "currency", Got<SegmentPush>>>;
  d: Record<string, Got<ChainPush>>;
}
let got: Pushed = { p: null, s: {}, d: {} };
let ws: WebSocket | null = null;
let fails = 0;
let nextTry = 0;
let openedAt = 0;
let hiddenAt = 0;
let chain = "";
let timer = 0;
let users = 0;
let flowing = "";

const data = new Set<() => void>();
const flow = new Set<() => void>();
const calls = new Set<() => void>();
const prices = new Set<(p: PricePush) => void>();
const on = <T,>(set: Set<T>, f: T) => (set.add(f), () => void set.delete(f));
const tell = (set: Set<() => void>) => [...set].forEach((f) => f());

const recent = (x: Got<unknown> | null | undefined, ms: number) => !!x && Date.now() - x.ms < ms;
export const pricesFlow = () => recent(got.p, QUIET_MS.p);
export const segmentsFlow = () =>
  (recent(got.s.commodity, QUIET_MS.s) || recent(got.s.currency, QUIET_MS.s)) && (nseSession().state !== "open" || pricesFlow());
export const chainFlows = (symbol: string) => recent(got.d[symbol], QUIET_MS.d);
/** The last prices sent and when, if that was after `since`. */
export const lastPrices = (since: number): Got<PricePush> | null => (recent(got.p, KEEP_PRICES_MS) && got.p!.ms >= since ? got.p : null);

/** Prices arrived. */
export const onPrices = (f: (p: PricePush) => void) => on(prices, f);
/** A call was published or changed. */
export const onCalls = (f: () => void) => on(calls, f);
/** Something started or stopped arriving, so how often to ask has changed. */
export const onFlow = (f: () => void) => on(flow, f);

/** The hours anything can be sent: weekdays from just before the open until commodities close. */
function worthwhile(): boolean {
  const ist = new Date(Date.now() + 19_800_000);
  const day = ist.getUTCDay();
  return day > 0 && day < 6 && ist.getUTCHours() * 60 + ist.getUTCMinutes() >= 535;
}

function receive(text: string) {
  let m: Push;
  try {
    m = JSON.parse(text) as Push;
  } catch {
    return;
  }
  if (m.t === "calls") return tell(calls);
  const ms = Date.now() - (m.late ?? 0);
  if (m.t === "p") {
    if (got.p && Date.parse(m.at) < Date.parse(got.p.msg.at)) return;
    got = { ...got, p: { msg: m, ms } };
    const p = m;
    prices.forEach((f) => f(p));
  } else if (m.t === "s") got = { ...got, s: { ...got.s, [m.kind]: { msg: m, ms } } };
  else if (m.t === "d") got = { ...got, d: { ...got.d, [m.symbol]: { msg: m, ms } } };
  else return;
  tell(data);
  check();
}

function connect() {
  openedAt = 0;
  let s: WebSocket;
  try {
    s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/v1/live`);
  } catch {
    nextTry = Infinity; // blocked in this browser: asking works everywhere
    return;
  }
  ws = s;
  s.onopen = () => {
    openedAt = Date.now();
    if (chain) s.send(chain);
  };
  s.onmessage = (e) => typeof e.data === "string" && ws === s && receive(e.data);
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    // spread out, so everyone doesn't come back in the same second after a release
    fails = openedAt && Date.now() - openedAt > 30_000 ? 1 : fails + 1;
    nextTry = Date.now() + Math.min(300_000, 1000 * 2 ** fails) * (0.5 + Math.random());
  };
}

function disconnect() {
  const s = ws;
  ws = null;
  s?.close();
}

/** Tell the pages when a kind of message starts or stops arriving, or a pushed price has aged out. */
function check() {
  const now = [pricesFlow(), segmentsFlow(), chainFlows("NIFTY"), chainFlows("BANKNIFTY"), recent(got.p, KEEP_PRICES_MS), recent(got.s.commodity, KEEP_MS.s), recent(got.s.currency, KEEP_MS.s), recent(got.d.NIFTY, KEEP_MS.d), recent(got.d.BANKNIFTY, KEEP_MS.d)].join();
  if (now === flowing) return;
  flowing = now;
  tell(flow);
  got = { ...got };
  tell(data);
}

function tick() {
  if (document.visibilityState === "visible") hiddenAt = 0;
  else hiddenAt ||= Date.now();
  const want = worthwhile() && !(hiddenAt && Date.now() - hiddenAt > HIDDEN_MS);
  if (!want) disconnect();
  else if (!ws && Date.now() >= nextTry) connect();
  check();
}

/** Keep the connection open while any page needs it. */
export function startLive(): () => void {
  if (typeof WebSocket === "undefined") return () => undefined;
  if (!users++) {
    timer = window.setInterval(tick, 1_000);
    tick();
  }
  return () => {
    if (--users) return;
    window.clearInterval(timer);
    disconnect();
  };
}

/** Which index's option prices are on screen. */
export function watchChain(symbol: string): () => void {
  chain = symbol;
  if (ws?.readyState === 1) ws.send(chain);
  return () => {
    if (chain !== symbol) return;
    chain = "";
    if (ws?.readyState === 1) ws.send("");
  };
}

const sub = (f: () => void) => on(data, f);
/** What has been sent lately; anything too old to show is left out. */
export function usePushed() {
  const g = useSyncExternalStore(sub, () => got);
  return {
    p: recent(g.p, KEEP_PRICES_MS) ? g.p!.msg : null,
    s: (["commodity", "currency"] as const).flatMap((k) => (recent(g.s[k], KEEP_MS.s) ? [g.s[k]!.msg] : [])),
    chain: (symbol: string) => (recent(g.d[symbol], KEEP_MS.d) ? g.d[symbol].msg : null),
  };
}
