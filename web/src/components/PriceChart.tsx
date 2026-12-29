import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";

/*
 * Shared chart primitives for LiveChart (the simulated-candle PriceChart was removed with Demo mode;
 * every chart now draws real bars from /api/v1/market/candles).
 */

type DrawTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

/** Shaded entry-zone band drawn behind the candles (series primitive, lightweight-charts v5). */
export class EntryBand implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private readonly views: readonly IPrimitivePaneView[];
  constructor(
    private lo: number,
    private hi: number,
  ) {
    const renderer: IPrimitivePaneRenderer = {
      draw: () => undefined,
      drawBackground: (target: DrawTarget) => {
        const s = this.series;
        if (!s) return;
        const y1 = s.priceToCoordinate(this.hi);
        const y2 = s.priceToCoordinate(this.lo);
        if (y1 === null || y2 === null) return;
        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, verticalPixelRatio: vpr }) => {
          const top = Math.round(Math.min(y1, y2) * vpr);
          const h = Math.max(2, Math.round(Math.abs(y2 - y1) * vpr));
          ctx.fillStyle = "rgba(245, 184, 65, 0.10)";
          ctx.fillRect(0, top, bitmapSize.width, h);
          ctx.fillStyle = "rgba(245, 184, 65, 0.55)";
          const lw = Math.max(1, Math.round(vpr));
          ctx.fillRect(0, top, bitmapSize.width, lw);
          ctx.fillRect(0, top + h - lw, bitmapSize.width, lw);
        });
      },
    };
    this.views = [{ zOrder: () => "bottom", renderer: () => renderer }];
  }
  attached(p: SeriesAttachedParameter<Time, SeriesType>) {
    this.series = p.series;
  }
  detached() {
    this.series = null;
  }
  paneViews() {
    return this.views;
  }
}

/** Shading between two lines, coloured by which one is on top (Bollinger Bands, the Ichimoku cloud). */
export class BandFill implements ISeriesPrimitive<Time> {
  private at: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly views: readonly IPrimitivePaneView[];
  constructor(pts: { t: number; a: number; b: number }[], up: string, down: string) {
    const renderer: IPrimitivePaneRenderer = {
      draw: () => undefined,
      drawBackground: (target: DrawTarget) => {
        const p = this.at;
        if (!p) return;
        const ts = p.chart.timeScale();
        const xy = pts.map((q) => ({ x: ts.timeToCoordinate(q.t as unknown as Time), a: p.series.priceToCoordinate(q.a), b: p.series.priceToCoordinate(q.b), up: q.a >= q.b }));
        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
          for (let i = 1; i < xy.length; i++) {
            const [l, r] = [xy[i - 1]!, xy[i]!];
            if (l.x === null || r.x === null || l.a === null || l.b === null || r.a === null || r.b === null) continue;
            if (r.x * hpr < 0 || l.x * hpr > bitmapSize.width) continue;
            ctx.fillStyle = r.up ? up : down;
            ctx.beginPath();
            ctx.moveTo(l.x * hpr, l.a * vpr);
            ctx.lineTo(r.x * hpr, r.a * vpr);
            ctx.lineTo(r.x * hpr, r.b * vpr);
            ctx.lineTo(l.x * hpr, l.b * vpr);
            ctx.closePath();
            ctx.fill();
          }
        });
      },
    };
    this.views = [{ zOrder: () => "bottom", renderer: () => renderer }];
  }
  attached(p: SeriesAttachedParameter<Time, SeriesType>) {
    this.at = p;
  }
  detached() {
    this.at = null;
  }
  paneViews() {
    return this.views;
  }
}

/** Volume by price: bars growing from the left edge, the 70% area brighter. */
export class ProfileBars implements ISeriesPrimitive<Time> {
  private at: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private rows: { lo: number; hi: number; share: number; core: boolean }[] = [];
  private readonly views: readonly IPrimitivePaneView[];
  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: () => undefined,
      drawBackground: (target: DrawTarget) => {
        const s = this.at?.series;
        if (!s) return;
        const ys = this.rows.map((r) => ({ ...r, y1: s.priceToCoordinate(r.hi), y2: s.priceToCoordinate(r.lo) }));
        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, verticalPixelRatio: vpr }) => {
          for (const r of ys) {
            if (r.y1 === null || r.y2 === null) continue;
            ctx.fillStyle = r.core ? "rgba(127, 167, 255, 0.24)" : "rgba(127, 167, 255, 0.11)";
            const top = Math.round(r.y1 * vpr);
            ctx.fillRect(0, top + 1, Math.round(bitmapSize.width * 0.24 * r.share), Math.max(1, Math.round(r.y2 * vpr) - top - 1));
          }
        });
      },
    };
    this.views = [{ zOrder: () => "bottom", renderer: () => renderer }];
  }
  set(rows: { lo: number; hi: number; share: number; core: boolean }[]) {
    this.rows = rows;
    this.at?.requestUpdate();
  }
  attached(p: SeriesAttachedParameter<Time, SeriesType>) {
    this.at = p;
  }
  detached() {
    this.at = null;
  }
  paneViews() {
    return this.views;
  }
}

export const C = {
  text: "#807E75",
  grid: "rgba(35, 40, 51, 0.55)",
  line: "#232833",
  long: "#3DD68C",
  short: "#FF5C4D",
  brand: "#F5B841",
  ema20: "#7FA7FF",
  ema50: "#C9A6FF",
};
