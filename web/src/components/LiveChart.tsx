import { useEffect, useImperativeHandle, useRef, type RefObject } from "react";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Instrument, LiveStatus } from "../engine/types";
import { isTrade } from "../engine/types";
import { ema } from "../engine/indicators";
import { sessionVwap, volumeProfile } from "../engine/intraday";
import { activeLive } from "../engine/live";
import { entryMid } from "../engine/universe";
import type { Bar } from "../api/market";
import { draw, heikinAshi, type Extra, type ToolId } from "../engine/chartTools";
import { BandFill, C, EntryBand, ProfileBars } from "./PriceChart";

export type ChartStyle = "candles" | "line" | "area" | "heikin";
export type Range = "1M" | "3M" | "6M" | "1Y" | "All";
const RANGE_DAYS: Record<Range, number> = { "1M": 31, "3M": 92, "6M": 183, "1Y": 366, All: Infinity };
export interface ChartHandle {
  picture: () => HTMLCanvasElement | null;
}

export const TF_SECONDS: Record<string, number> = { "15m": 900, "1D": 86400, "1W": 604800 };

const NO_TOOLS: ToolId[] = [];

/**
 * Chart of real bars from GET /api/v1/market/candles.
 * For real-time instruments the last bar follows the live price; nothing is simulated.
 */
export function LiveChart({
  inst,
  bars,
  tfSec,
  tickable,
  showEma,
  showVwap,
  showProfile,
  status,
  tools = NO_TOOLS,
  extra,
  look = "candles",
  range = null,
  log = false,
  onHover,
  handle,
}: {
  inst: Instrument;
  bars: Bar[];
  tfSec: number;
  tickable: boolean;
  showEma: boolean;
  showVwap: boolean;
  showProfile: boolean;
  status: LiveStatus;
  tools?: ToolId[];
  extra?: Omit<Extra, "tfSec">;
  look?: ChartStyle;
  range?: Range | null;
  log?: boolean;
  /** The bar under the pointer; null when the pointer leaves. */
  onHover?: (bar: Bar | null) => void;
  handle?: RefObject<ChartHandle | null>;
}) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const e20 = useRef<ISeriesApi<"Line"> | null>(null);
  const e50 = useRef<ISeriesApi<"Line"> | null>(null);
  const vwap = useRef<ISeriesApi<"Line"> | null>(null);
  const data = useRef<Bar[]>([]);
  const lines = useRef<IPriceLine[]>([]);
  const profileLines = useRef<IPriceLine[]>([]);
  const profileBars = useRef<ProfileBars | null>(null);
  const shape = useRef<ISeriesApi<"Line"> | ISeriesApi<"Area"> | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const hover = useRef(onHover);
  hover.current = onHover;
  const lookRef = useRef(look);
  lookRef.current = look;
  useImperativeHandle(handle, () => ({ picture: () => chart.current?.takeScreenshot() ?? null }), []);
  const showProfileRef = useRef(showProfile);
  const viewSet = useRef<{ chart: unknown; view: string }>({ chart: null, view: "" });

  const refreshProfile = () => {
    const c = chart.current;
    const m = main.current;
    profileLines.current.forEach((priceLine) => m?.removePriceLine(priceLine));
    profileLines.current = [];
    profileBars.current?.set([]);
    if (!c || !m || !showProfileRef.current || !data.current.length) return;
    const range = c.timeScale().getVisibleLogicalRange();
    const from = range ? Math.max(0, Math.floor(range.from)) : Math.max(0, data.current.length - 130);
    const to = range ? Math.min(data.current.length - 1, Math.ceil(range.to)) : data.current.length - 1;
    const profile = volumeProfile(data.current.slice(from, to + 1));
    if (!profile) return;
    const most = Math.max(...profile.bins);
    profileBars.current?.set(profile.bins.map((v, i) => ({ lo: profile.low + i * profile.width, hi: profile.low + (i + 1) * profile.width, share: v / most, core: profile.low + (i + 0.5) * profile.width >= profile.val && profile.low + (i + 0.5) * profile.width <= profile.vah })));
    const add = (price: number, color: string, title: string) => profileLines.current.push(
      m.createPriceLine({ price, color, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title }),
    );
    add(profile.poc, C.brand, "Most traded");
  };

  // Tools add and remove points on the time axis, which moves the view. `keep` is what the reader was
  // looking at before a redraw; `want` is a view asked for but not painted yet, and it wins.
  type View = { from: number; to: number };
  const want = useRef<View | null>(null);
  const keep = useRef<{ view: View; count: number } | null>(null);
  const setView = (v: View) => {
    want.current = v;
    chart.current?.timeScale().setVisibleLogicalRange(v);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (want.current === v) want.current = null;
    }));
  };

  // create once per instrument and timeframe
  useEffect(() => {
    if (!el.current) return;
    const host = el.current;
    const s = inst.signal;
    const c = createChart(host, {
      autoSize: false,
      width: host.clientWidth || 1,
      height: host.clientHeight || 1,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: C.text,
        fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: true,
        panes: { separatorColor: C.line, separatorHoverColor: "rgba(255,255,255,0.06)" },
      },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.line },
      timeScale: { borderColor: C.line, timeVisible: tfSec < 86400, secondsVisible: false, rightOffset: 6 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#4a5263", labelBackgroundColor: "#20252E" },
        horzLine: { color: "#4a5263", labelBackgroundColor: "#20252E" },
      },
      localization: { priceFormatter: (p: number) => p.toLocaleString("en-IN", { minimumFractionDigits: inst.decimals, maximumFractionDigits: inst.decimals }) },
    });
    let lastWidth = host.clientWidth || 1;
    let lastHeight = host.clientHeight || 1;
    const resizeChart = () => {
      const { clientWidth, clientHeight } = host;
      if (clientWidth <= 0 || clientHeight <= 0 || (clientWidth === lastWidth && clientHeight === lastHeight)) return;
      c.resize(clientWidth, clientHeight, true);
      lastWidth = clientWidth;
      lastHeight = clientHeight;
    };
    const resizeObserver = new ResizeObserver(resizeChart);
    resizeObserver.observe(host);
    window.addEventListener("resize", resizeChart);
    const lvls = isTrade(s) ? [s.stop, s.target2, s.entryLow, s.entryHigh] : [];
    const autoscale = (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
      const res = original();
      if (!res || !lvls.length) return res;
      return { ...res, priceRange: { minValue: Math.min(res.priceRange.minValue, ...lvls), maxValue: Math.max(res.priceRange.maxValue, ...lvls) } };
    };
    const m = c.addSeries(CandlestickSeries, {
      upColor: C.long,
      downColor: C.short,
      borderVisible: false,
      wickUpColor: C.long,
      wickDownColor: C.short,
      priceLineColor: "#EEEAE0",
      priceLineStyle: LineStyle.Dotted,
      autoscaleInfoProvider: autoscale,
    });
    m.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } });
    vol.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    e20.current = c.addSeries(LineSeries, { color: C.ema20, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    e50.current = c.addSeries(LineSeries, { color: C.ema50, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    vwap.current = c.addSeries(LineSeries, { color: C.brand, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    markers.current = createSeriesMarkers(m, []);
    m.attachPrimitive((profileBars.current = new ProfileBars()));
    c.subscribeCrosshairMove((p) => {
      const at = p.time as number | undefined;
      hover.current?.(at === undefined || !p.point ? null : (data.current.find((b) => b.t === at) ?? null));
    });
    if (isTrade(s)) m.attachPrimitive(new EntryBand(s.entryLow, s.entryHigh));
    c.timeScale().subscribeVisibleLogicalRangeChange(refreshProfile);
    chart.current = c;
    main.current = m;
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", resizeChart);
      c.timeScale().unsubscribeVisibleLogicalRangeChange(refreshProfile);
      c.remove();
      want.current = null;
      keep.current = null;
      chart.current = null;
      main.current = null;
      vol.current = null;
      vwap.current = null;
      shape.current = null;
      markers.current = null;
      profileBars.current = null;
      lines.current = [];
      profileLines.current = [];
    };
  }, [inst.symbol, tfSec]); // eslint-disable-line react-hooks/exhaustive-deps

  const pushBar = (b: Bar) => {
    const k = lookRef.current === "heikin" ? heikinAshi(data.current)[data.current.length - 1]! : b;
    main.current?.update({ time: b.t as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c });
    shape.current?.update({ time: b.t as UTCTimestamp, value: b.c });
  };
  const emaTail = () => {
    const arr = data.current;
    const closes = arr.map((k) => k.c);
    const a = ema(closes, 20);
    const b = ema(closes, 50);
    const last = arr[arr.length - 1];
    if (!last) return;
    if (Number.isFinite(a[a.length - 1])) e20.current?.update({ time: last.t as UTCTimestamp, value: a[a.length - 1] });
    if (Number.isFinite(b[b.length - 1])) e50.current?.update({ time: last.t as UTCTimestamp, value: b[b.length - 1] });
  };

  // chart style: the candles stay (they carry the levels and the scale) and go clear under a line or area
  useEffect(() => {
    const c = chart.current;
    const m = main.current;
    if (!c || !m) return;
    const candles = look === "candles" || look === "heikin";
    const col = (x: string) => (candles ? x : "transparent");
    m.applyOptions({ upColor: col(C.long), downColor: col(C.short), wickUpColor: col(C.long), wickDownColor: col(C.short) });
    if (candles) return;
    const common = { priceLineVisible: false, lastValueVisible: false, lineWidth: 2 as const };
    const s = look === "line" ? c.addSeries(LineSeries, { ...common, color: C.brand }) : c.addSeries(AreaSeries, { ...common, lineColor: C.brand, topColor: "rgba(245, 184, 65, 0.28)", bottomColor: "rgba(245, 184, 65, 0)" });
    shape.current = s;
    return () => {
      shape.current = null;
      if (chart.current === c) c.removeSeries(s);
    };
  }, [look, inst.symbol, tfSec]);
  useEffect(() => {
    main.current?.priceScale().applyOptions({ mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal });
  }, [log, inst.symbol, tfSec]);

  // data
  useEffect(() => {
    const m = main.current;
    if (!m || !chart.current) return;
    const arr = bars.filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c)).map((b) => ({ ...b }));
    data.current = arr;
    m.setData((look === "heikin" ? heikinAshi(arr) : arr).map((k) => ({ time: k.t as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c })));
    shape.current?.setData(arr.map((k) => ({ time: k.t as UTCTimestamp, value: k.c })));
    vol.current?.setData(arr.map((k) => ({ time: k.t as UTCTimestamp, value: k.v ?? 0, color: k.c >= k.o ? "rgba(61, 214, 140, 0.32)" : "rgba(255, 92, 77, 0.32)" })));
    const closes = arr.map((k) => k.c);
    const toLine = (vals: number[]) => vals.map((v, i) => ({ time: arr[i].t as UTCTimestamp, value: v })).filter((p) => Number.isFinite(p.value));
    e20.current?.setData(toLine(ema(closes, 20)));
    e50.current?.setData(toLine(ema(closes, 50)));
    vwap.current?.setData(sessionVwap(arr).map((p) => ({ time: p.t as UTCTimestamp, value: p.value })));
    // Set the view once per chart, timeframe and data set; a refresh must not pull the reader out of history.
    const step = arr.slice(-10).reduce((min, k, i, a) => (i ? Math.min(min, k.t - a[i - 1].t) : min), Infinity);
    const view = `${tfSec}:${step}`;
    const first = viewSet.current.chart !== chart.current || viewSet.current.view !== view;
    if (arr.length > 0 && first) viewSet.current = { chart: chart.current, view };
    if (arr.length > 0 && first) setView({ from: Math.max(-2, arr.length - 130), to: arr.length + 4 });
    refreshProfile();
  }, [bars, look]);

  // a chosen range wins over the opening view
  useEffect(() => {
    const c = chart.current;
    const arr = data.current;
    const last = arr[arr.length - 1];
    if (!c || !last || !range) return;
    const from = arr.findIndex((b) => b.t >= last.t - RANGE_DAYS[range] * 86_400);
    setView({ from: Math.max(0, from) - 1, to: arr.length + 3 });
  }, [range, bars.length > 0, inst.symbol, tfSec]); // eslint-disable-line react-hooks/exhaustive-deps

  // tools: everything chosen is drawn from the same bars, and cleared before the next drawing
  const toolKey = tools.join();
  useEffect(() => {
    const c = chart.current;
    const m = main.current;
    const v = vol.current;
    const arr = data.current;
    if (!c || !m || !v || !arr.length) return;
    const series: ISeriesApi<SeriesType>[] = [];
    const levels: IPriceLine[] = [];
    const fills: BandFill[] = [];
    const marks = [];
    let pane = 1;
    for (const id of tools) {
      const d = draw(id, arr, { ...extra, tfSec });
      const below = d.lines.some((l) => l.pane) ? pane++ : 0;
      let first: ISeriesApi<SeriesType> | null = null;
      for (const l of d.lines) {
        if (!l.points.length) continue;
        const o = { priceLineVisible: false, lastValueVisible: !!l.pane, ...(l.onVolume ? { priceScaleId: "vol" } : {}), ...(l.pane ? { priceFormat: { type: "volume" as const } } : {}) };
        const title = l.pane && !first ? l.pane : "";
        const s: ISeriesApi<SeriesType> =
          l.kind === "hist"
            ? c.addSeries(HistogramSeries, { ...o, color: l.color, lastValueVisible: false, title }, below)
            : c.addSeries(LineSeries, { ...o, color: l.color, lineWidth: l.width ?? 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, crosshairMarkerVisible: false, title }, below);
        s.setData([...(l.blanks ?? []).map((t) => ({ time: t as UTCTimestamp })), ...l.points.map((p) => ({ time: p.t as UTCTimestamp, value: p.v, ...(p.color ? { color: p.color } : {}) }))]);
        series.push(s);
        first ??= s;
      }
      for (const l of d.levels) {
        const on = l.pane ? first : m;
        const line = on?.createPriceLine({ price: l.price, color: l.color, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: !l.pane, title: l.title });
        if (line && !l.pane) levels.push(line);
      }
      for (const f of d.fills) {
        const b = new BandFill(f.points, f.up, f.down);
        m.attachPrimitive(b);
        fills.push(b);
      }
      marks.push(...d.marks);
      if (below) c.panes()[below]?.setStretchFactor(0.28);
    }
    // each strip adds its own height, so the price area never gets squeezed
    el.current?.style.setProperty("--strips", String(c.panes().length - 1));
    markers.current?.setMarkers(marks.sort((a, b) => a.t - b.t).map((k) => ({ time: k.t as UTCTimestamp, position: k.where === "above" ? "aboveBar" : "belowBar", color: k.color, shape: k.shape, text: k.text })));
    const kept = keep.current;
    keep.current = null;
    if (want.current) setView(want.current);
    else if (kept) {
      const added = kept.view.to >= kept.count - 1 ? arr.length - kept.count : 0; // at the live edge, follow new bars
      setView({ from: kept.view.from + added, to: kept.view.to + added });
    }
    return () => {
      if (chart.current !== c) return; // the chart itself is gone
      const view = c.timeScale().getVisibleLogicalRange();
      if (view) keep.current = { view: { from: view.from, to: view.to }, count: data.current.length };
      markers.current?.setMarkers([]);
      levels.forEach((l) => m.removePriceLine(l));
      fills.forEach((f) => m.detachPrimitive(f));
      series.forEach((s) => c.removeSeries(s));
    };
  }, [toolKey, bars, extra, inst.symbol, tfSec]); // eslint-disable-line react-hooks/exhaustive-deps

  // real-time: the last bar follows the live price (and rolls over when a new bar opens)
  useEffect(() => {
    if (!tickable) return;
    const store = activeLive();
    return store.subscribeSymbol(inst.symbol)(() => {
      const arr = data.current;
      if (!arr.length) return;
      const tk = store.getTick(inst.symbol);
      const px = tk.price;
      main.current?.applyOptions({ lastValueVisible: px > 0, priceLineVisible: px > 0 });
      if (!(px > 0)) return;
      const nowSec = Math.floor((tk.at ?? Date.now()) / 1000);
      let last = arr[arr.length - 1];
      if (nowSec >= last.t + tfSec) {
        const t = last.t + Math.floor((nowSec - last.t) / tfSec) * tfSec;
        last = { t, o: last.c, h: Math.max(last.c, px), l: Math.min(last.c, px), c: px, v: 0 };
        arr.push(last);
      } else {
        last = { ...last, h: Math.max(last.h, px), l: Math.min(last.l, px), c: px };
        arr[arr.length - 1] = last;
      }
      pushBar(last);
      emaTail();
      vwap.current?.setData(sessionVwap(arr).map((p) => ({ time: p.t as UTCTimestamp, value: p.value })));
      refreshProfile();
    });
  }, [inst.symbol, tickable, tfSec]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    e20.current?.applyOptions({ visible: showEma });
    e50.current?.applyOptions({ visible: showEma });
  }, [showEma, inst.symbol, tfSec]);

  useEffect(() => {
    vwap.current?.applyOptions({ visible: showVwap && tfSec === 900 });
  }, [showVwap, tfSec, inst.symbol]);

  useEffect(() => {
    showProfileRef.current = showProfile;
    refreshProfile();
  }, [showProfile, bars, inst.symbol, tfSec]);

  // signal levels
  useEffect(() => {
    const m = main.current;
    const s = inst.signal;
    if (!m) return;
    lines.current.forEach((l) => m.removePriceLine(l));
    lines.current = [];
    if (!isTrade(s) || status === "sit_out") return;
    const add = (price: number, color: string, title: string, style = LineStyle.Dashed) =>
      lines.current.push(m.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
    add(s.stop, C.short, status === "t1_hit" ? "SL (orig)" : "SL", status === "t1_hit" ? LineStyle.Dotted : LineStyle.Dashed);
    if (status === "t1_hit") add(entryMid(s), C.brand, "SL → BE", LineStyle.Solid);
    add(s.target1, C.long, "T1");
    add(s.target2, C.long, "T2");
  }, [status, inst, tfSec]);

  return <div ref={el} className="chart" />;
}
