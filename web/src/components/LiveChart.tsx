// The price chart: real bars from GET /api/v1/market/candles, drawn by Tudumm's own engine (web/src/chart).
// For real-time instruments the last bar and every tool follow the live price; nothing is simulated.
import { useEffect, useImperativeHandle, useRef, type RefObject } from "react";
import type { Bar } from "../api/market";
import { ChartEngine, type Tool as DrawTool } from "../chart/engine";
import { buildModel, type LevelLine, type Look } from "../chart/model";
import type { Shape } from "../chart/scale";
import type { Extra, ToolId } from "../engine/chartTools";
import { activeLive } from "../engine/live";
import type { Instrument, LiveStatus } from "../engine/types";
import { isTrade } from "../engine/types";
import { entryMid } from "../engine/universe";

export type ChartStyle = Look;
export type { DrawTool };
export type Range = "1M" | "3M" | "6M" | "1Y" | "All";
const RANGE_DAYS: Record<Range, number> = { "1M": 31, "3M": 92, "6M": 183, "1Y": 366, All: Infinity };
export interface ChartHandle {
  picture: () => HTMLCanvasElement | null;
  latest: () => void;
  zoom: (factor: number) => void;
}
export const TF_SECONDS: Record<string, number> = { "15m": 900, "1D": 86400, "1W": 604800 };
const LONG = "#3DD68C";
const SHORT = "#FF5C4D";
const BRAND = "#F5B841";
const NONE: never[] = [];

function callLevels(inst: Instrument, status: LiveStatus): LevelLine[] {
  const s = inst.signal;
  if (!isTrade(s) || status === "sit_out") return [];
  const at = (price: number, color: string, title: string, style: LevelLine["style"] = "dash"): LevelLine => ({ price, color, title, style, pane: 0 });
  const hit = status === "t1_hit";
  return [at(s.stop, SHORT, hit ? "First stop" : "Stop", hit ? "dot" : "dash"), ...(hit ? [at(entryMid(s), BRAND, "Stop, now at entry", "solid")] : []), at(s.target1, LONG, "Target 1"), at(s.target2, LONG, "Target 2")];
}

/** The newest bar with a live price in it. A price from after the bar's end opens the next one. */
export function withPrice(bars: Bar[], price: number, atSec: number, tfSec: number): Bar[] {
  const last = bars[bars.length - 1];
  if (!last || !(price > 0) || atSec < last.t) return bars;
  if (atSec < last.t + tfSec) return [...bars.slice(0, -1), { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price }];
  const t = last.t + Math.floor((atSec - last.t) / tfSec) * tfSec;
  return [...bars, { t, o: price, h: price, l: price, c: price, v: 0 }];
}

export function LiveChart({
  inst, bars, tfSec, tickable, status, tools = NONE, extra, look = "candles", range = null, log = false, plain = false,
  shapes = NONE, alerts = NONE, draw = "none", label, onHover, onAxis, onShape, onPick, onDelete, onEdge, handle,
}: {
  inst: Instrument;
  bars: Bar[];
  tfSec: number;
  /** The last bar follows the live price. */
  tickable: boolean;
  status: LiveStatus;
  tools?: ToolId[];
  extra?: Omit<Extra, "tfSec">;
  look?: ChartStyle;
  range?: Range | null;
  log?: boolean;
  /** History only: no call levels, no live price. */
  plain?: boolean;
  shapes?: Shape[];
  alerts?: number[];
  draw?: DrawTool;
  label?: string;
  /** The bar under the pointer; null when the pointer leaves. */
  onHover?: (bar: Bar | null) => void;
  onAxis?: (price: number) => void;
  onShape?: (s: Shape) => void;
  onPick?: (id: string | null) => void;
  onDelete?: (id: string) => void;
  onEdge?: (atEdge: boolean) => void;
  handle?: RefObject<ChartHandle | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<ChartEngine | null>(null);
  const now = useRef<Bar[]>([]);
  const cb = useRef({ onHover, onAxis, onShape, onPick, onDelete, onEdge });
  cb.current = { onHover, onAxis, onShape, onPick, onDelete, onEdge };
  const dp = useRef(inst.decimals);
  dp.current = inst.decimals;
  useImperativeHandle(handle, () => ({ picture: () => engine.current?.picture() ?? null, latest: () => engine.current?.latest(), zoom: (f) => engine.current?.zoom(f) }), []);

  useEffect(() => {
    const fmt = new Map<number, Intl.NumberFormat>();
    const e = new ChartEngine(host.current!, {
      format: (p) => {
        const d = Math.max(0, dp.current);
        if (!fmt.has(d)) fmt.set(d, new Intl.NumberFormat("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
        return fmt.get(d)!.format(p);
      },
      onHover: (i) => cb.current.onHover?.(i === null ? null : (now.current[i] ?? null)),
      onAxis: (p) => cb.current.onAxis?.(p),
      onShape: (s) => cb.current.onShape?.(s),
      onPick: (id) => cb.current.onPick?.(id),
      onDelete: (id) => cb.current.onDelete?.(id),
      onEdge: (x) => cb.current.onEdge?.(x),
    });
    engine.current = e;
    return () => {
      engine.current = null;
      e.destroy();
    };
  }, []);

  // Everything is worked out again from the bars on each new price, so no tool lags behind another.
  useEffect(() => {
    const clean = bars.filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c));
    const store = tickable ? activeLive() : null;
    // daily bars marked at different times of day are different sets, so the view starts afresh for them
    const step = clean.slice(-10).reduce((min, k, i, a) => (i ? Math.min(min, k.t - a[i - 1]!.t) : min), Infinity);
    const s = inst.signal;
    const paint = () => {
      const tick = store?.getTick(inst.symbol);
      const live = !tick || tick.price > 0;
      now.current = tick ? withPrice(clean, tick.price, Math.floor((tick.at ?? 0) / 1000), tfSec) : clean;
      const arr = now.current;
      const levels = plain ? [] : callLevels(inst, status);
      const open = !plain && isTrade(s) && status !== "sit_out";
      // one strip more is one strip taller, so the price area is never squeezed
      const m = buildModel({
        bars: arr, tfSec, look, log, tools, extra, shapes,
        callLevels: [...levels, ...alerts.map((price): LevelLine => ({ price, color: "#EEEAE0", title: "Alert", pane: 0, style: "dot" }))],
        band: open ? { lo: s.entryLow, hi: s.entryHigh } : null,
        must: open ? [s.stop, s.target2, s.entryLow, s.entryHigh] : [],
        last: live && arr.length ? arr[arr.length - 1]!.c : null,
      });
      host.current?.style.setProperty("--strips", String(m.strips.length));
      engine.current?.set(m, `${inst.symbol}:${tfSec}:${step}`);
    };
    paint();
    return store?.subscribeSymbol(inst.symbol)(paint);
  }, [bars, inst, status, tfSec, tickable, look, log, tools, extra, plain, shapes, alerts]);

  useEffect(() => engine.current?.setTool(draw), [draw]);
  // going back in time, or returning, lands on the newest bar shown
  const was = useRef(plain);
  useEffect(() => {
    if (was.current !== plain) engine.current?.latest();
    was.current = plain;
  }, [plain]);
  // a chosen range wins over the opening view
  const ready = bars.length > 0;
  useEffect(() => {
    if (range && ready) engine.current?.showDays(RANGE_DAYS[range]);
  }, [range, ready, inst.symbol, tfSec]);

  return <div ref={host} className="chart" tabIndex={0} role="application" aria-label={label ?? `${inst.symbol} price chart. Left and right arrows move along the bars, plus and minus zoom.`} />;
}
