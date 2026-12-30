import { useSyncExternalStore } from "react";
import type { Instrument, Layer, LayerId, Universe, TradeSignal, Style } from "./types";
import { isTrade } from "./types";

/**
 * The live dataset: GET /api/v1/market/universe, normalised by api/market.ts and installed by
 * DataProvider (polled every 5 s). There is no bundled or simulated fallback — until the API
 * answers, the universe is empty and the UI says so. The exports below are ES-module live
 * bindings (`export let`), so importers always see the current universe; components that render
 * from it subscribe with `useDataset()`.
 */

/** Everything Tudumm covers. Saved lists, alerts and room entries for any other symbol are dropped,
 *  so a new instrument must be added here as well as on the server. */
const COVERED = new Set(
  `
  NIFTY BANKNIFTY FINNIFTY MIDCPNIFTY RELIANCE HDFCBANK TCS INFY ICICIBANK SBIN ADANIENT ADANIGREEN ADANIPORTS ADANIPOWER AXISBANK BAJFINANCE
  BANKBARODA BEL BHARTIARTL BHEL BOSCHLTD CANBK CHOLAFIN COFORGE DIVISLAB DIXON DRREDDY ETERNAL HAL HCLTECH HINDALCO INDIGO INDUSINDBK ITC
  JIOFIN JSWSTEEL KOTAKBANK LAURUSLABS LT LUPIN MARUTI NTPC PAYTM PFC PNB SHRIRAMFIN SUNPHARMA SWIGGY TATASTEEL TECHM TITAN TRENT TVSMOTOR
  `.trim().split(/\s+/),
);
export const isCovered = (symbol: string): boolean => COVERED.has(symbol.toUpperCase());

/** Static labels (not market data). The API sends the same list. */
export const LAYERS: Layer[] = [
  { id: "price", label: "Price & Structure" },
  { id: "flow", label: "Order Flow" },
  { id: "derivatives", label: "Derivatives" },
  { id: "fundamentals", label: "Fundamentals" },
  { id: "context", label: "Context & Sentiment" },
];

export const EMPTY_UNIVERSE: Universe = { meta: null, layers: LAYERS, instruments: [], indices: [] };

export let universe: Universe = EMPTY_UNIVERSE;
export let instruments: Instrument[] = [];
export let layers: Layer[] = LAYERS;

let bySymbol = new Map<string, Instrument>();
let aliasIndex = new Map<string, Instrument>();
export let tradeInstruments: Instrument[] = [];
export let sitOutInstruments: Instrument[] = [];

function index(list: Instrument[]) {
  bySymbol = new Map(list.map((i) => [i.symbol, i]));
  aliasIndex = new Map<string, Instrument>();
  for (const inst of list) {
    aliasIndex.set(inst.symbol.toUpperCase(), inst);
    for (const a of inst.aliases ?? []) aliasIndex.set(a.toUpperCase(), inst);
  }
  tradeInstruments = list.filter((i) => isTrade(i.signal));
  sitOutInstruments = list.filter((i) => i.signal.status === "sit_out");
}
index(instruments);

let version = 0;
const listeners = new Set<() => void>();

export function setDataset(next: Universe) {
  universe = next;
  instruments = next.instruments;
  layers = next.layers?.length ? next.layers : LAYERS;
  index(instruments);
  version++;
  listeners.forEach((l) => l());
}

export function datasetVersion() {
  return version;
}

/** Re-render when the universe changes (every live poll). */
export function useDataset(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}

export function getInstrument(symbol: string | undefined): Instrument | undefined {
  if (!symbol) return undefined;
  return bySymbol.get(symbol.toUpperCase()) ?? resolveAlias(symbol);
}

export function resolveAlias(q: string): Instrument | undefined {
  return aliasIndex.get(q.trim().toUpperCase());
}

export const LAYER_ORDER: LayerId[] = ["price", "flow", "derivatives", "fundamentals", "context"];
export const LAYER_SHORT: Record<LayerId, string> = {
  price: "Price",
  flow: "Flow",
  derivatives: "Derivs",
  fundamentals: "Fund",
  context: "Context",
};
export const LAYER_LABEL: Record<LayerId, string> = {
  price: "Price & Structure",
  flow: "Order Flow",
  derivatives: "Derivatives",
  fundamentals: "Fundamentals",
  context: "Context & Sentiment",
};

export const STYLE_LABEL: Record<Style, string> = {
  intraday: "Intraday",
  swing: "Swing",
  positional: "Positional",
  investing: "Investing",
};

export function entryMid(s: TradeSignal): number {
  return (s.entryLow + s.entryHigh) / 2;
}
export function riskPerUnit(s: TradeSignal): number {
  return Math.abs(entryMid(s) - s.stop);
}
/** Signed R multiple of a price for this signal (positive = in favour of the call). */
export function rAt(s: TradeSignal, price: number): number {
  const risk = riskPerUnit(s);
  if (risk === 0) return 0;
  const d = s.direction === "LONG" ? price - entryMid(s) : entryMid(s) - price;
  return d / risk;
}

/** Layers with score >= 15 count as "agreeing" (engine v0 uses the same threshold). */
export const AGREE_THRESHOLD = 15;
export function agreement(scores: Record<LayerId, number | null>) {
  let agree = 0;
  let applicable = 0;
  let na = 0;
  for (const l of LAYER_ORDER) {
    const v = scores[l];
    if (v === null || v === undefined) {
      na++;
      continue;
    }
    applicable++;
    if (v >= AGREE_THRESHOLD) agree++;
  }
  return { agree, applicable, na };
}
