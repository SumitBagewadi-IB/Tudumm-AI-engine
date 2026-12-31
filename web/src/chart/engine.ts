// Tudumm's own chart. Two canvases: the chart itself, and the crosshair above it, so moving the pointer never
// redraws the bars. Everything is drawn once per screen refresh at most, and nothing runs while the chart is still.
import { SAFE, sideFull } from "../engine/words";
import { FACE } from "../components/faces";
import { fmtCompact } from "../engine/format";
import { volumeProfile } from "../engine/intraday";
import type { Model } from "./model";
import { carryView, clampView, fullLabel, gapTo, indexOf, measure, niceTicks, openingView, panView, planOf, spread, tickLabel, timeAt, timeTicks, valueAt, yOf, zoomView, type Scale, type Shape, type Spot, type View } from "./scale";

export type Tool = "none" | "line" | "level" | "measure" | "plan";
export interface Hooks {
  format: (p: number) => string;
  /** The traded bar under the pointer, or null. */
  onHover: (i: number | null) => void;
  /** The price axis was tapped at this price. */
  onAxis?: (price: number) => void;
  onShape?: (s: Shape) => void;
  onPick?: (id: string | null) => void;
  onDelete?: (id: string) => void;
  /** Whether the newest bar is in sight. */
  onEdge?: (atEdge: boolean) => void;
}
const COL = { bg: "#0F1216", text: "#8C8A81", grid: "rgba(35, 40, 51, 0.55)", line: "#232833", up: "#3DD68C", down: "#FF5C4D", brand: "#F5B841", ink: "#EEEAE0", chip: "#20252E", cross: "#5B6476" };
const FONT = '11px "Geist Mono Variable", "Geist Mono", ui-monospace, monospace';
const TIME_H = 24;
const LAB_H = 16;
const calm = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Box { w: number; h: number; plot: number; price: number; strip: number }
interface Finger { x: number; y: number }

export class ChartEngine {
  private base = document.createElement("canvas");
  private top = document.createElement("canvas");
  private g: CanvasRenderingContext2D;
  private o: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private axis = 60;
  private m: Model | null = null;
  private key = "";
  private view: View = { from: 0, to: 1 };
  private sc: Scale = { lo: 0, hi: 1, top: 0, height: 1, log: false };
  private range: [number, number] | null = null;
  private stretch = 1;
  private shift = 0;
  private raf = 0;
  private dirty = 0; // 1 crosshair, 2 everything
  private clock = 0;
  private cross: { x: number; y: number; stuck: boolean } | null = null;
  private hovered: number | null = null;
  private fingers = new Map<number, Finger>();
  private drag: null | { kind: "pan" | "price" | "time" | "scrub" | "shape" | "pinch"; x: number; y: number; moved: boolean; view: View; stretch: number; shift: number; gap: number } = null;
  private speed = 0;
  private lastMove = 0;
  private holdTimer = 0;
  private glide: null | { from: View; to: View; start: number } = null;
  private pulse = 0;
  private edge = true;
  private pending: { a: Spot; b: Spot } | null = null;
  private ruler: { a: Spot; b: Spot } | null = null;
  private picked: string | null = null;
  private tool: Tool = "none";
  private ticksFor: { times: number[]; gap: number; out: { i: number; w: number }[] } | null = null;
  private prof: { key: string; bars: unknown; out: ReturnType<typeof volumeProfile> } | null = null;
  private faces: Record<number, Path2D>;
  private ro: ResizeObserver;
  private stops: (() => void)[] = [];
  /** Milliseconds the last full drawing took. */
  cost = 0;

  constructor(private host: HTMLElement, private hooks: Hooks) {
    this.g = this.base.getContext("2d")!;
    this.o = this.top.getContext("2d")!;
    this.faces = { 1: new Path2D(FACE.bull), 0: new Path2D(FACE.neutral), [-1]: new Path2D(FACE.bear) };
    for (const c of [this.base, this.top]) {
      c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
      c.setAttribute("aria-hidden", "true");
      host.append(c);
    }
    this.top.style.touchAction = "pan-y";
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.listen();
    this.resize();
    void document.fonts?.ready.then(() => this.ask(2));
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.holdTimer);
    this.ro.disconnect();
    this.stops.forEach((f) => f());
    this.base.remove();
    this.top.remove();
    this.m = null;
  }

  /** New contents. `key` names the instrument and bar length; a new one starts from the opening view. */
  set(m: Model, key: string) {
    const old = this.m;
    this.m = m;
    if (key !== this.key || !old || !old.raw.length) {
      this.key = key;
      this.reset(false);
      this.ruler = this.pending = this.cross = null;
    } else {
      const a = old.raw.map((b) => b.t);
      const b = m.raw.map((x) => x.t);
      if (a.length !== b.length || a[0] !== b[0]) {
        this.view = clampView(carryView(this.view, a, b), b.length);
        if (this.glide) this.glide = null;
      }
      if (old.last !== m.last && m.last !== null && old.last !== null) this.pulse = performance.now();
    }
    if (this.picked && !m.shapes.some((s) => s.id === this.picked)) this.picked = null;
    this.hovered = -1;
    this.ask(2);
  }
  setTool(t: Tool) {
    this.tool = t;
    this.pending = null;
    if (t !== "none") this.pick(null);
    this.top.style.cursor = t === "none" ? "" : "crosshair";
    this.ask(1);
  }
  clearRuler() {
    this.ruler = null;
    this.ask(1);
  }
  /** The opening view, with the price scale back to automatic. */
  reset(smooth = true) {
    if (!this.m) return;
    this.stretch = 1;
    this.shift = 0;
    this.range = smooth ? this.range : null;
    this.go(openingView(this.m.raw.length, Math.max(1, this.w - this.axis)), smooth);
  }
  latest() {
    if (!this.m) return;
    const w = this.view.to - this.view.from;
    const to = this.m.raw.length + Math.min(4, w * 0.1);
    this.go({ from: to - w, to }, true);
  }
  showDays(days: number) {
    const b = this.m?.raw;
    const last = b?.[b.length - 1];
    if (!b || !last) return;
    const from = Number.isFinite(days) ? b.findIndex((k) => k.t >= last.t - days * 86_400) : 0;
    this.go({ from: Math.max(0, from) - 1, to: b.length + 3 }, true);
  }
  zoom(factor: number) {
    if (this.m) this.go(zoomView(this.view, factor, 0.5, this.m.raw.length), true);
  }
  picture(): HTMLCanvasElement | null {
    if (!this.m || !this.w) return null;
    this.cross = null;
    this.paint(true);
    this.paintTop();
    const c = document.createElement("canvas");
    c.width = this.base.width;
    c.height = this.base.height;
    const g = c.getContext("2d");
    if (!g) return null;
    g.drawImage(this.base, 0, 0);
    g.drawImage(this.top, 0, 0);
    return c;
  }

  /* ---------------- frames ---------------- */
  private ask(level: 1 | 2) {
    this.dirty = Math.max(this.dirty, level);
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t));
  }
  private frame(t: number) {
    this.raf = 0;
    const dt = Math.min(48, Math.max(1, t - this.clock || 16));
    this.clock = t;
    let more = false;
    if (this.glide && this.m) {
      const k = Math.min(1, (performance.now() - this.glide.start) / 260);
      const e = 1 - (1 - k) ** 3;
      const { from: a, to: b } = this.glide;
      this.view = { from: a.from + (b.from - a.from) * e, to: a.to + (b.to - a.to) * e };
      if (k >= 1) this.glide = null;
      else more = true;
      this.dirty = 2;
    }
    if (this.speed && !this.drag && this.m) {
      const v = panView(this.view, this.speed * dt, this.m.raw.length);
      const stuck = v.from === this.view.from;
      this.view = v;
      this.speed *= Math.exp(-dt / 170);
      if (stuck || Math.abs(this.speed) * this.gapPx() < 0.02) this.speed = 0;
      else more = true;
      this.dirty = 2;
    }
    if (this.dirty === 2 && this.paint(false, dt)) more = true;
    if (this.dirty) this.paintTop();
    this.dirty = 0;
    if (more) this.ask(2);
  }
  private go(v: View, smooth: boolean) {
    if (!this.m) return;
    this.speed = 0;
    const to = clampView(v, this.m.raw.length);
    if (!smooth || calm()) {
      this.view = to;
      this.glide = null;
    } else this.glide = { from: this.view, to, start: performance.now() };
    this.ask(2);
  }
  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (!w || !h || (w === this.w && h === this.h && dpr === this.dpr)) return;
    const first = !this.w;
    const spacing = first ? 0 : this.gapPx();
    [this.w, this.h, this.dpr] = [w, h, dpr];
    for (const c of [this.base, this.top]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    if (first) this.reset(false);
    else if (this.m && spacing > 0) this.view = clampView({ from: this.view.to - (w - this.axis) / spacing, to: this.view.to }, this.m.raw.length);
    // straight away, so a resized canvas never flashes empty
    this.paint(true);
    this.paintTop();
  }

  /* ---------------- places ---------------- */
  private box(): Box {
    const strips = this.m?.strips.length ?? 0;
    const strip = strips ? Math.min(this.w < 600 ? 70 : 84, ((this.h - TIME_H) * 0.65) / strips) : 0;
    return { w: this.w, h: this.h, plot: this.w - this.axis, price: this.h - TIME_H - strip * strips, strip };
  }
  private gapPx() {
    return (this.w - this.axis) / (this.view.to - this.view.from || 1);
  }
  private x(i: number) {
    return (i - this.view.from) * this.gapPx();
  }
  private iAt(x: number) {
    return this.view.from + x / this.gapPx();
  }
  private snap(v: number) {
    return Math.round(v * this.dpr) / this.dpr;
  }
  private spot(x: number, y: number, magnet: boolean): Spot {
    const m = this.m!;
    const i = this.iAt(x);
    const near = Math.round(i);
    const b = m.bars[near];
    let p = valueAt(this.sc, y);
    if (magnet && b) {
      const hit = [b.o, b.h, b.l, b.c].map((v) => ({ v, d: Math.abs(yOf(this.sc, v) - y) })).sort((q, r) => q.d - r.d)[0]!;
      if (hit.d < 10) p = hit.v;
    }
    return { t: b ? b.t : timeAt(m.times, i, m.tfSec), p };
  }

  /* ---------------- the chart ---------------- */
  private paint(settle: boolean, dt = 16): boolean {
    const m = this.m;
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    if (!m || !m.bars.length || this.w < 40) return false;
    const began = performance.now();
    g.font = FONT;
    let moving = false;
    const B = this.box();
    const a = Math.max(0, Math.floor(this.view.from) - 1);
    const z = Math.min(m.times.length - 1, Math.ceil(this.view.to) + 1);
    const zb = Math.min(m.bars.length - 1, z);

    // price range: the bars and lines in sight, plus a call's levels
    let lo = Infinity;
    let hi = -Infinity;
    const see = (v: number | null | undefined) => {
      if (v === null || v === undefined || !Number.isFinite(v)) return;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    };
    for (let i = a; i <= zb; i++) {
      const b = m.bars[i]!;
      see(b.l);
      see(b.h);
    }
    if (lo === Infinity) {
      see(m.bars[m.bars.length - 1]!.c * 0.98);
      see(m.bars[m.bars.length - 1]!.c * 1.02);
    }
    // a stray line far from the price must not flatten the bars
    const [bl, bh] = [lo, hi];
    const room = Math.max(bh - bl, bh * 0.002);
    for (const t of m.traces) if (!t.pane && !t.onVolume) for (let i = a; i <= z; i++) if (t.v[i] != null && t.v[i]! > bl - room && t.v[i]! < bh + room) see(t.v[i]);
    m.must.forEach(see);
    if (hi - lo < hi * 0.0005) {
      lo -= hi * 0.002;
      hi += hi * 0.002;
    }
    const f = (v: number) => (m.log ? Math.log(Math.max(v, 1e-9)) : v);
    const mid = (f(lo) + f(hi)) / 2;
    const half = ((f(hi) - f(lo)) / 2) * this.stretch;
    let want: [number, number] = [mid - half + this.shift * half, mid + half + this.shift * half];
    if (this.range && this.sc.log === m.log && !settle && !calm() && this.drag?.kind !== "price") {
      const k = 1 - Math.exp(-dt / 55);
      const eased: [number, number] = [this.range[0] + (want[0] - this.range[0]) * k, this.range[1] + (want[1] - this.range[1]) * k];
      if (Math.abs(eased[0] - want[0]) + Math.abs(eased[1] - want[1]) > (want[1] - want[0]) * 0.002) {
        want = eased;
        moving = true;
      }
    }
    this.range = want;
    const un = (v: number) => (m.log ? Math.exp(v) : v);
    const topPad = Math.max(18, B.price * 0.07);
    const sc = (this.sc = { lo: un(want[0]), hi: un(want[1]), top: topPad, height: B.price * 0.76 - topPad, log: m.log });

    // the axis is as wide as its longest price
    const wide = Math.ceil(Math.max(g.measureText(this.hooks.format(sc.hi)).width, 40)) + 16;
    if (Math.abs(wide - this.axis) > 3) {
      const gap = this.gapPx();
      this.axis = wide;
      this.view = { from: this.view.to - (this.w - wide) / gap, to: this.view.to };
      return this.paint(settle, dt);
    }

    const gap = this.gapPx();
    const cut = (x: number, y: number, w: number, h: number, fn: () => void) => {
      g.save();
      g.beginPath();
      g.rect(x, y, w, h);
      g.clip();
      fn();
      g.restore();
    };

    // grid, dates and prices
    const every = 72 / gap;
    if (!this.ticksFor || this.ticksFor.times !== m.times || Math.abs(this.ticksFor.gap / every - 1) > 0.12) this.ticksFor = { times: m.times, gap: every, out: timeTicks(m.times, every) };
    g.fillStyle = COL.grid;
    const hair = 1 / this.dpr;
    const dates = this.ticksFor.out.filter((t) => t.i >= a && t.i <= z);
    for (const t of dates) g.fillRect(this.snap(this.x(t.i)), 0, hair, B.h - TIME_H);
    const loSee = valueAt(sc, B.price);
    const hiSee = valueAt(sc, 0);
    let lastY = Infinity;
    const prices = niceTicks(Math.max(loSee, 0), hiSee, Math.max(2, Math.round(B.price / 52))).filter((p) => {
      const y = yOf(sc, p);
      if (y > B.price - 8 || y < 8 || lastY - y < 24) return false;
      lastY = y;
      return true;
    });
    for (const p of prices) g.fillRect(0, this.snap(yOf(sc, p)), B.plot, hair);

    cut(0, 0, B.plot, B.price, () => {
      this.paintProfile(m, sc, a, zb, B);
      if (m.band) {
        const [y1, y2] = [yOf(sc, m.band.hi), yOf(sc, m.band.lo)];
        g.fillStyle = "rgba(245, 184, 65, 0.10)";
        g.fillRect(0, y1, B.plot, Math.max(2, y2 - y1));
        g.fillStyle = "rgba(245, 184, 65, 0.55)";
        g.fillRect(0, this.snap(y1), B.plot, hair);
        g.fillRect(0, this.snap(y2), B.plot, hair);
      }
      this.paintZones(m, sc, a, z, gap, B);
      for (const fl of m.fills) this.paintFill(fl, sc, a, z);
      this.paintVolume(m, a, zb, z, B);
      this.paintBars(m, sc, a, zb, gap, B);
      for (const t of m.traces) if (!t.pane && !t.onVolume) this.paintTrace(t, sc, a, z, gap);
      this.paintMarks(m, sc, a, zb, gap);
      this.paintRibbon(m, a, zb, gap, B);
    });

    // strips
    m.strips.forEach((title, k) => {
      const top = B.price + k * B.strip;
      g.fillStyle = COL.line;
      g.fillRect(0, this.snap(top), B.w, hair);
      const s = this.stripScale(m, k + 1, a, z, top, B.strip);
      if (!s) return;
      cut(0, top, B.plot, B.strip, () => {
        for (const l of m.levels) if (l.pane === k + 1) this.rule(l.price, s, l.color, "dot", B.plot);
        for (const t of m.traces) if (t.pane === k + 1) this.paintTrace(t, s, a, z, gap);
        g.fillStyle = COL.text;
        g.textAlign = "left";
        g.textBaseline = "top";
        g.fillText(title, 8, top + 6);
      });
      g.textBaseline = "middle";
      g.textAlign = "left";
      g.fillStyle = COL.text;
      for (const v of niceTicks(s.lo, s.hi, 2)) g.fillText(small(v), B.plot + 7, Math.min(top + B.strip - 8, Math.max(top + 8, yOf(s, v))));
    });

    // axes
    g.fillStyle = COL.line;
    g.fillRect(this.snap(B.plot), 0, hair, B.h - TIME_H);
    g.fillRect(0, this.snap(B.h - TIME_H), B.w, hair);
    g.textBaseline = "middle";
    g.textAlign = "center";
    for (const t of dates) {
      const label = tickLabel(m.times[t.i]!, t.w);
      const half2 = g.measureText(label).width / 2;
      const x = this.x(t.i);
      if (x < half2 + 2 || x > B.plot - half2 - 2) continue;
      g.fillStyle = t.w >= 3 ? COL.ink : COL.text;
      g.fillText(label, x, B.h - TIME_H / 2 + 1);
    }
    this.paintLevels(m, sc, B, prices);
    this.paintShapes(m, B);
    if (this.pulse) moving = this.paintPulse(m, sc, B) || moving;

    const atEdge = this.view.to >= m.raw.length - 0.5;
    if (atEdge !== this.edge) {
      this.edge = atEdge;
      this.hooks.onEdge?.(atEdge);
    }
    this.cost = performance.now() - began;
    return moving;
  }

  private paintBars(m: Model, sc: Scale, a: number, z: number, gap: number, B: Box) {
    const g = this.g;
    if (m.look === "line" || m.look === "area") {
      g.beginPath();
      for (let i = a; i <= z; i++) g[i === a ? "moveTo" : "lineTo"](this.x(i), yOf(sc, m.bars[i]!.c));
      g.strokeStyle = COL.brand;
      g.lineWidth = 2;
      g.lineJoin = "round";
      g.stroke();
      if (m.look === "area" && z >= a) {
        g.lineTo(this.x(z), B.price);
        g.lineTo(this.x(a), B.price);
        const s = g.createLinearGradient(0, sc.top, 0, B.price);
        s.addColorStop(0, "rgba(245, 184, 65, 0.28)");
        s.addColorStop(1, "rgba(245, 184, 65, 0)");
        g.fillStyle = s;
        g.fill();
      }
      return;
    }
    const px = 1 / this.dpr;
    // whole device pixels, an even gap either side of the wick
    let body = Math.max(1, Math.floor(gap * 0.72 * this.dpr));
    const wick = Math.max(1, Math.round(this.dpr * (gap > 14 ? 1.4 : 1)));
    if ((body - wick) % 2) body = Math.max(wick, body - 1);
    for (const up of [true, false]) {
      g.fillStyle = up ? COL.up : COL.down;
      g.beginPath();
      for (let i = a; i <= z; i++) {
        const b = m.bars[i]!;
        if (b.c >= b.o !== up) continue;
        const cx = Math.round(this.x(i) * this.dpr);
        const [h, l] = [this.snap(yOf(sc, b.h)), this.snap(yOf(sc, b.l))];
        g.rect((cx - (wick >> 1)) * px, h, wick * px, Math.max(px, l - h));
        if (gap < 2.5) continue;
        const [t, u] = [this.snap(yOf(sc, Math.max(b.o, b.c))), this.snap(yOf(sc, Math.min(b.o, b.c)))];
        g.rect((cx - (wick >> 1) - ((body - wick) >> 1)) * px, t, body * px, Math.max(px, u - t));
      }
      g.fill();
    }
  }
  private paintVolume(m: Model, a: number, zb: number, z: number, B: Box) {
    const g = this.g;
    let most = 0;
    for (let i = a; i <= zb; i++) most = Math.max(most, m.raw[i]!.v || 0);
    if (!most) return;
    const floor = B.price - (m.ribbon ? 7 : 0);
    const s: Scale = { lo: 0, hi: most, top: floor - B.price * 0.15, height: B.price * 0.15, log: false };
    const w = Math.max(1 / this.dpr, this.gapPx() * 0.72);
    for (const up of [true, false]) {
      g.fillStyle = up ? "rgba(61, 214, 140, 0.30)" : "rgba(255, 92, 77, 0.30)";
      g.beginPath();
      for (let i = a; i <= zb; i++) {
        const b = m.raw[i]!;
        if (b.c >= b.o !== up || !(b.v > 0)) continue;
        const y = yOf(s, b.v);
        g.rect(this.x(i) - w / 2, y, w, floor - y);
      }
      g.fill();
    }
    for (const t of m.traces) if (t.onVolume) this.paintTrace(t, s, a, z, this.gapPx());
  }
  private paintTrace(t: Model["traces"][number], s: Scale, a: number, z: number, gap: number) {
    const g = this.g;
    if (t.hist) {
      const zero = yOf(s, Math.min(s.hi, Math.max(s.lo, 0)));
      const w = Math.max(1 / this.dpr, gap * 0.72);
      for (let i = a; i <= z; i++) {
        const v = t.v[i];
        if (v == null) continue;
        const y = yOf(s, v);
        g.fillStyle = t.colors?.[i] ?? t.color;
        g.fillRect(this.x(i) - w / 2, Math.min(y, zero), w, Math.max(1 / this.dpr, Math.abs(zero - y)));
      }
      return;
    }
    g.lineWidth = t.width;
    g.lineJoin = "round";
    g.setLineDash(t.dashed ? [5, 4] : []);
    let color = "";
    let open = false;
    let px = 0;
    let py = 0;
    let has = false;
    for (let i = a; i <= z; i++) {
      const v = t.v[i];
      if (v == null) continue;
      const [x, y] = [this.x(i), yOf(s, v)];
      const c = t.colors?.[i] ?? t.color;
      if (c !== color || !open) {
        if (open) g.stroke();
        g.beginPath();
        g.strokeStyle = color = c;
        if (has) g.moveTo(px, py);
        else g.moveTo(x, y);
        open = true;
      }
      g.lineTo(x, y);
      [px, py, has] = [x, y, true];
    }
    if (open) g.stroke();
    g.setLineDash([]);
  }
  private paintFill(fl: Model["fills"][number], s: Scale, a: number, z: number) {
    const g = this.g;
    for (const up of [true, false]) {
      g.fillStyle = up ? fl.up : fl.down;
      g.beginPath();
      for (let i = a + 1; i <= z; i++) {
        const [a0, b0, a1, b1] = [fl.a[i - 1], fl.b[i - 1], fl.a[i], fl.b[i]];
        if (a0 == null || b0 == null || a1 == null || b1 == null || a1 >= b1 !== up) continue;
        const [x0, x1] = [this.x(i - 1), this.x(i)];
        g.moveTo(x0, yOf(s, a0));
        g.lineTo(x1, yOf(s, a1));
        g.lineTo(x1, yOf(s, b1));
        g.lineTo(x0, yOf(s, b0));
      }
      g.fill();
    }
  }
  private paintProfile(m: Model, sc: Scale, a: number, z: number, B: Box) {
    if (!m.profile || z < a) return;
    const key = `${a}:${z}`;
    if (!this.prof || this.prof.key !== key || this.prof.bars !== m.raw) this.prof = { key, bars: m.raw, out: volumeProfile(m.raw.slice(a, z + 1)) };
    const p = this.prof.out;
    if (!p) return;
    const most = Math.max(...p.bins);
    if (!(most > 0)) return;
    p.bins.forEach((v, i) => {
      const [y1, y2] = [yOf(sc, p.low + (i + 1) * p.width), yOf(sc, p.low + i * p.width)];
      const at = p.low + (i + 0.5) * p.width;
      this.g.fillStyle = at >= p.val && at <= p.vah ? "rgba(127, 167, 255, 0.24)" : "rgba(127, 167, 255, 0.11)";
      this.g.fillRect(0, y1 + 1, B.plot * 0.24 * (v / most), Math.max(1 / this.dpr, y2 - y1 - 1));
    });
  }
  /** Red between the entry and Safe, green between the entry and the target, only for the days it was open. */
  private paintZones(m: Model, sc: Scale, a: number, z: number, gap: number, B: Box) {
    const g = this.g;
    for (const k of m.zones) {
      if (k.from > z || (k.to !== null && k.to < a)) continue;
      const x0 = this.x(k.from) - gap / 2;
      const w = Math.max(3, (k.to === null ? B.plot : this.x(k.to) + gap / 2) - x0);
      const box = (p: number, q: number, color: string) => {
        const [y1, y2] = [yOf(sc, p), yOf(sc, q)];
        g.fillStyle = color;
        g.fillRect(x0, Math.min(y1, y2), w, Math.max(1, Math.abs(y2 - y1)));
      };
      const pick = k.safe < k.low;
      box(pick ? k.low : k.high, k.safe, "rgba(255, 92, 77, 0.09)");
      box(pick ? k.high : k.low, k.goal, "rgba(61, 214, 140, 0.07)");
      box(k.low, k.high, "rgba(245, 184, 65, 0.22)");
      box(k.safe, k.safe, COL.down);
    }
  }
  private paintMarks(m: Model, sc: Scale, a: number, z: number, gap: number) {
    const g = this.g;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const used = new Map<string, number>();
    for (const k of m.marks) {
      const b = m.bars[k.i];
      if (!b || k.i < a || k.i > z) continue;
      const slot = `${k.i}${k.above}`;
      const n = used.get(slot) ?? 0;
      used.set(slot, n + 1);
      const dir = k.above ? -1 : 1;
      const x = this.x(k.i);
      const y = yOf(sc, k.above ? b.h : b.l) + dir * (12 + n * 26);
      g.fillStyle = k.color;
      g.beginPath();
      if (k.shape === "circle") g.arc(x, y, 3.5, 0, Math.PI * 2);
      else {
        const u = k.shape === "arrowUp" ? -1 : 1;
        g.moveTo(x, y + u * 5);
        g.lineTo(x - 5, y - u * 4);
        g.lineTo(x + 5, y - u * 4);
      }
      g.fill();
      if (gap > 3.5) g.fillText(k.text, x, y + dir * 12);
    }
  }
  /** Green, amber or red under every bar, with a bull or bear mark where a long enough stretch begins. */
  private paintRibbon(m: Model, a: number, z: number, gap: number, B: Box) {
    if (!m.ribbon) return;
    const g = this.g;
    const y = B.price - 5;
    for (let i = a; i <= z; ) {
      const side = m.ribbon[i]!;
      let e = i;
      while (e + 1 <= z && m.ribbon[e + 1] === side) e++;
      const [x0, x1] = [this.x(i) - gap / 2, this.x(e) + gap / 2];
      g.fillStyle = side > 0 ? COL.up : side < 0 ? COL.down : "rgba(245, 184, 65, 0.55)";
      g.fillRect(x0, y, x1 - x0 - (gap > 3 ? 1 : 0), 4);
      const left = Math.max(x0, 0);
      if (side && x1 - left > 40) {
        g.save();
        g.translate(left + 2, y - 21);
        g.scale(0.42, 0.42);
        g.fill(this.faces[side]!, "evenodd");
        g.restore();
      }
      i = e + 1;
    }
  }
  private stripScale(m: Model, pane: number, a: number, z: number, top: number, height: number): Scale | null {
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of m.traces) {
      if (t.pane !== pane) continue;
      if (t.hist) [lo, hi] = [Math.min(lo, 0), Math.max(hi, 0)];
      for (let i = a; i <= z; i++) {
        const v = t.v[i];
        if (v != null) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
      }
    }
    if (lo === Infinity) return null;
    for (const l of m.levels) if (l.pane === pane) [lo, hi] = [Math.min(lo, l.price), Math.max(hi, l.price)];
    if (hi === lo) [lo, hi] = [lo - 1, hi + 1];
    return { lo, hi, top: top + 20, height: height - 27, log: false };
  }
  private rule(price: number, s: Scale, color: string, style: "dot" | "dash" | "solid", w: number) {
    const g = this.g;
    const y = this.snap(yOf(s, price)) + 0.5 / this.dpr;
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.setLineDash(style === "dot" ? [2, 3] : style === "dash" ? [6, 4] : []);
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
    g.setLineDash([]);
  }
  /** Level lines and their prices. Labels that would overlap move apart; the live price always shows. */
  private paintLevels(m: Model, sc: Scale, B: Box, ticks: number[]) {
    const g = this.g;
    const all = m.levels.filter((l) => !l.pane);
    const p = this.prof?.out;
    if (m.profile && p) all.push({ price: p.poc, color: COL.brand, title: "Most traded", pane: 0, style: "dot" });
    let seen = all.map((l) => ({ ...l, y: yOf(sc, l.price), live: false })).filter((l) => l.y >= 0 && l.y <= B.price);
    if (m.last !== null) {
      const b = m.raw[m.raw.length - 1]!;
      const y = yOf(sc, m.last);
      if (y >= 0 && y <= B.price) {
        const at = seen.length;
        seen.push({ price: m.last, color: b.c >= b.o ? COL.up : COL.down, title: "", pane: 0, style: "dot", y, live: true });
        const max = Math.floor(B.price / LAB_H) - 1;
        if (seen.length > max) seen = [...seen.slice(0, at).sort((q, r) => Math.abs(q.y - y) - Math.abs(r.y - y)).slice(0, Math.max(0, max - 1)), seen[at]!];
      }
    }
    for (const l of seen) this.rule(l.price, sc, l.color, l.style, B.plot);
    const ys = spread(seen.map((l) => l.y), LAB_H, 0, B.price);
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.fillStyle = COL.text;
    for (const t of ticks) {
      const y = yOf(sc, t);
      if (!ys.some((v) => Math.abs(v - y) < LAB_H - 2)) g.fillText(this.hooks.format(t), B.plot + 7, y);
    }
    seen.forEach((l, i) => {
      const y = ys[i]!;
      g.fillStyle = l.color;
      if (l.live) {
        round(g, B.plot + 1, y - LAB_H / 2, this.axis - 2, LAB_H, 3);
        g.fill();
        g.fillStyle = "#0A0B0D";
      }
      g.fillText(this.hooks.format(l.price), B.plot + 7, y);
      if (!l.title) return;
      const w = g.measureText(l.title).width + 10;
      g.fillStyle = "rgba(15, 18, 22, 0.86)";
      round(g, B.plot - w - 3, y - LAB_H / 2, w, LAB_H, 3);
      g.fill();
      g.fillStyle = l.color;
      g.fillText(l.title, B.plot - w + 2, y);
    });
  }
  private paintPulse(m: Model, sc: Scale, B: Box): boolean {
    const k = (performance.now() - this.pulse) / 700;
    if (k >= 1 || m.last === null || calm()) {
      this.pulse = 0;
      return false;
    }
    const x = this.x(m.bars.length - 1);
    if (x > B.plot) return true;
    this.g.beginPath();
    this.g.arc(x, yOf(sc, m.last), 3 + k * 11, 0, Math.PI * 2);
    this.g.strokeStyle = `rgba(238, 234, 224, ${(0.7 * (1 - k)).toFixed(3)})`;
    this.g.lineWidth = 1.5;
    this.g.stroke();
    return true;
  }
  private ends(s: { a: Spot; b: Spot }): [number, number, number, number] {
    const m = this.m!;
    return [this.x(indexOf(m.times, s.a.t, m.tfSec)), yOf(this.sc, s.a.p), this.x(indexOf(m.times, s.b.t, m.tfSec)), yOf(this.sc, s.b.p)];
  }
  private paintShapes(m: Model, B: Box) {
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(0, 0, B.plot, B.price);
    g.clip();
    for (const s of m.shapes) {
      const on = s.id === this.picked;
      if (s.kind === "plan") {
        this.paintPlan(g, s, B, on);
        continue;
      }
      g.strokeStyle = g.fillStyle = COL.ink;
      g.lineWidth = on ? 2.25 : 1.5;
      const [x1, y1, x2, y2] = this.ends(s);
      g.beginPath();
      if (s.kind === "level") {
        g.moveTo(0, y1);
        g.lineTo(B.plot, y1);
      } else {
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
      }
      g.stroke();
      if (s.kind === "level") {
        g.textAlign = "left";
        g.textBaseline = "bottom";
        g.fillText(this.hooks.format(s.a.p), 8, y1 - 3);
      } else if (on)
        for (const [x, y] of [[x1, y1], [x2, y2]] as const) {
          g.beginPath();
          g.arc(x, y, 4, 0, Math.PI * 2);
          g.fill();
        }
    }
    g.restore();
  }

  /** A person's own trade: where they'd trade, their Safe price, and twice the risk as a goal. */
  private paintPlan(g: CanvasRenderingContext2D, s: { a: Spot; b: Spot }, B: Box, on: boolean) {
    const p = planOf(s);
    const x = Math.min(this.ends(s)[0], B.plot - 150);
    const at = (v: number) => yOf(this.sc, v);
    const box = (p1: number, p2: number, color: string) => {
      g.fillStyle = color;
      g.fillRect(x, Math.min(at(p1), at(p2)), B.plot - x, Math.abs(at(p2) - at(p1)));
    };
    box(p.entry, p.safe, `rgba(255, 92, 77, ${on ? 0.2 : 0.12})`);
    box(p.entry, p.goal, `rgba(61, 214, 140, ${on ? 0.16 : 0.09})`);
    g.textAlign = "left";
    g.textBaseline = "middle";
    const ys = spread([p.entry, p.safe, p.goal].map(at), LAB_H, 0, B.price);
    const lab = Math.max(4, Math.min(x + 4, B.plot - g.measureText(`My ${SAFE} ${this.hooks.format(p.safe)}`).width - 14)); // names stay readable on a phone
    ([[p.entry, `My ${sideFull(p.side)}`, COL.brand], [p.safe, `My ${SAFE}`, COL.down], [p.goal, "Twice the risk", COL.up]] as const).forEach(([v, name, color], i) => {
      g.fillStyle = color;
      g.fillRect(x, this.snap(at(v)), B.plot - x, on ? 2 : 1);
      const text = `${name} ${this.hooks.format(v)}`;
      g.fillStyle = "rgba(15, 18, 22, 0.86)";
      round(g, lab, ys[i]! - LAB_H / 2, g.measureText(text).width + 10, LAB_H, 3);
      g.fill();
      g.fillStyle = color;
      g.fillText(text, lab + 5, ys[i]!);
    });
  }

  /* ---------------- the layer above ---------------- */
  private paintTop() {
    const o = this.o;
    const m = this.m;
    o.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    o.clearRect(0, 0, this.w, this.h);
    if (!m || !m.bars.length) return;
    o.font = FONT;
    const B = this.box();
    const measuring = this.tool === "measure" || this.tool === "none";
    if (this.pending && this.tool === "plan") {
      if (this.pending.a.p !== this.pending.b.p) this.paintPlan(o, this.pending, B, true);
    } else if (this.pending && !measuring) {
      const [x1, y1, x2, y2] = this.ends(this.pending);
      o.strokeStyle = COL.ink;
      o.lineWidth = 1.5;
      o.beginPath();
      o.moveTo(this.tool === "level" ? 0 : x1, this.tool === "level" ? y2 : y1);
      o.lineTo(this.tool === "level" ? B.plot : x2, y2);
      o.stroke();
    }
    const r = (measuring && this.pending) || this.ruler;
    if (r) this.paintRuler(r, B);

    const c = this.cross;
    let i: number | null = null;
    if (c && c.x <= B.plot && c.x >= 0) {
      i = Math.max(0, Math.min(m.bars.length - 1, Math.round(this.iAt(c.x))));
      const x = this.snap(this.x(i));
      o.strokeStyle = COL.cross;
      o.lineWidth = 1;
      o.setLineDash([3, 3]);
      o.beginPath();
      if (x >= 0 && x <= B.plot) {
        o.moveTo(x, 0);
        o.lineTo(x, B.h - TIME_H);
      }
      const y = this.snap(c.y);
      if (c.y < B.price) {
        o.moveTo(0, y);
        o.lineTo(B.plot, y);
      }
      o.stroke();
      o.setLineDash([]);
      if (c.y < B.price) this.chip(this.hooks.format(valueAt(this.sc, c.y)), B.plot + 1, y, "axis");
      this.chip(fullLabel(m.times[i]!, m.tfSec < 86_400), Math.max(0, Math.min(B.plot, x)), B.h - TIME_H / 2, "time");
      // the value of each strip at that bar
      m.strips.forEach((title, k) => {
        const v = m.traces.filter((t) => t.pane === k + 1 && !t.hist).concat(m.traces.filter((t) => t.pane === k + 1 && t.hist)).map((t) => t.v[i!])[0];
        if (v == null) return;
        o.font = FONT;
        o.textAlign = "left";
        o.textBaseline = "top";
        o.fillStyle = COL.ink;
        o.fillText(small(v), 16 + o.measureText(title).width, B.price + k * B.strip + 6);
      });
    }
    if (i !== this.hovered) {
      this.hovered = i;
      this.hooks.onHover(i);
    }
  }
  private chip(text: string, x: number, y: number, where: "axis" | "time") {
    const o = this.o;
    const w = o.measureText(text).width + 12;
    const left = where === "axis" ? x : Math.max(0, Math.min(this.w - w, x - w / 2));
    o.fillStyle = COL.chip;
    round(o, left, y - LAB_H / 2 - 1, where === "axis" ? this.axis - 2 : w, LAB_H + 2, 3);
    o.fill();
    o.fillStyle = COL.ink;
    o.textAlign = "left";
    o.textBaseline = "middle";
    o.fillText(text, left + 6, y);
  }
  private paintRuler(r: { a: Spot; b: Spot }, B: Box) {
    const o = this.o;
    const m = this.m!;
    const [x1, y1, x2, y2] = this.ends(r);
    const d = measure(r.a, r.b, m.times, m.tfSec);
    const up = d.change >= 0;
    o.fillStyle = up ? "rgba(61, 214, 140, 0.13)" : "rgba(255, 92, 77, 0.13)";
    o.strokeStyle = up ? COL.up : COL.down;
    o.lineWidth = 1;
    o.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    o.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    const n = Math.abs(d.bars);
    const text = [`${up ? "+" : "−"}${Math.abs(d.pct).toFixed(2)}%  ${up ? "+" : "−"}${this.hooks.format(Math.abs(d.change))}`, `${n} ${n === 1 ? "bar" : "bars"}${m.tfSec >= 86_400 ? `, ${Math.abs(d.days)} days` : ""}`];
    const w = Math.max(...text.map((t) => o.measureText(t).width)) + 16;
    const x = Math.max(4, Math.min(B.plot - w - 4, (x1 + x2) / 2 - w / 2));
    const y = up ? Math.max(4, Math.min(y1, y2) - 44) : Math.min(B.price - 42, Math.max(y1, y2) + 6);
    o.fillStyle = COL.chip;
    round(o, x, y, w, 38, 5);
    o.fill();
    o.textAlign = "left";
    o.textBaseline = "middle";
    o.fillStyle = up ? COL.up : COL.down;
    o.fillText(text[0]!, x + 8, y + 12);
    o.fillStyle = COL.ink;
    o.fillText(text[1]!, x + 8, y + 27);
  }

  /* ---------------- hands ---------------- */
  private on<K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) {
    el.addEventListener(type, fn as EventListener, o);
    this.stops.push(() => el.removeEventListener(type, fn as EventListener, o));
  }
  private at(e: { clientX: number; clientY: number }): Finger {
    const r = this.top.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private zone(p: Finger): "price" | "time" | "plot" {
    const B = this.box();
    return p.y > B.h - TIME_H ? "time" : p.x > B.plot ? "price" : "plot";
  }
  private hit(p: Finger): string | null {
    for (const s of [...(this.m?.shapes ?? [])].reverse()) {
      const [x1, y1, x2, y2] = this.ends(s);
      if (s.kind === "plan" && p.x >= Math.min(x1, this.box().plot - 150) - 4 && p.y > Math.min(y1, y2) - 6 && p.y < Math.max(y1, y2) + 6) return s.id;
      if (s.kind !== "plan" && (s.kind === "level" ? Math.abs(p.y - y1) : gapTo(p.x, p.y, x1, y1, x2, y2)) < 8) return s.id;
    }
    return null;
  }
  private pick(id: string | null) {
    if (id === this.picked) return;
    this.picked = id;
    this.hooks.onPick?.(id);
    this.ask(2);
  }
  private start(kind: NonNullable<ChartEngine["drag"]>["kind"], p: Finger) {
    this.drag = { kind, x: p.x, y: p.y, moved: false, view: this.view, stretch: this.stretch, shift: this.shift, gap: this.gapPx() };
    this.glide = null;
    this.speed = 0;
  }
  private listen() {
    const el = this.top;
    this.on(el, "pointerdown", (e) => {
      if (!this.m || (e.pointerType === "mouse" && e.button !== 0)) return;
      const p = this.at(e);
      this.fingers.set(e.pointerId, p);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer already left */
      }
      window.clearTimeout(this.holdTimer);
      if (this.fingers.size === 2) {
        const [a, b] = [...this.fingers.values()] as [Finger, Finger];
        this.pending = null;
        this.start("pinch", { x: (a.x + b.x) / 2, y: Math.abs(a.x - b.x) });
        return;
      }
      if (this.fingers.size > 2) return;
      const zone = this.zone(p);
      const draws = this.tool !== "none" || (e.shiftKey && e.pointerType === "mouse");
      if (zone === "plot" && draws && p.y < this.box().price) {
        this.ruler = null;
        const a = this.spot(p.x, p.y, true);
        this.pending = { a, b: a };
        this.start("shape", p);
        this.ask(1);
      } else {
        this.start(zone === "plot" ? "pan" : zone, p);
        if (zone === "plot" && e.pointerType !== "mouse")
          this.holdTimer = window.setTimeout(() => {
            if (!this.drag || this.drag.moved || this.fingers.size !== 1) return;
            this.drag.kind = "scrub";
            this.cross = { ...p, stuck: true };
            this.ask(1);
          }, 260);
      }
    });
    this.on(el, "pointermove", (e) => {
      const p = this.at(e);
      const m = this.m;
      if (!m) return;
      const d = this.drag;
      if (this.fingers.has(e.pointerId)) this.fingers.set(e.pointerId, p);
      if (!d) {
        if (e.pointerType !== "mouse") return;
        this.cross = { ...p, stuck: false };
        const zone = this.zone(p);
        el.style.cursor = this.tool !== "none" ? "crosshair" : zone === "price" ? "ns-resize" : zone === "time" ? "ew-resize" : this.hit(p) ? "pointer" : "crosshair";
        this.ask(1);
        return;
      }
      if (!this.fingers.has(e.pointerId)) return;
      const n = m.raw.length;
      const [dx, dy] = [p.x - d.x, p.y - d.y];
      if (Math.hypot(dx, dy) > 4 && d.kind !== "pinch") d.moved = true;
      if (d.kind === "pinch") {
        const f = [...this.fingers.values()];
        if (f.length < 2) return;
        const [a, b] = f as [Finger, Finger];
        const mid = (a.x + b.x) / 2;
        const plot = this.w - this.axis;
        const factor = Math.max(20, d.y) / Math.max(20, Math.abs(a.x - b.x));
        d.moved = true;
        this.view = panView(zoomView(d.view, factor, d.x / plot, n), (-(mid - d.x) / plot) * (d.view.to - d.view.from) * factor, n);
        this.ask(2);
      } else if (!d.moved) return;
      else if (d.kind === "pan") {
        window.clearTimeout(this.holdTimer);
        const now = performance.now();
        const before = this.view.from;
        this.view = panView(d.view, -dx / d.gap, n);
        if (d.stretch !== 1 && e.pointerType === "mouse") this.shift = d.shift + (dy / this.sc.height) * 2;
        const dt = Math.max(1, now - this.lastMove);
        this.speed = dt > 80 ? 0 : this.speed * 0.6 + ((this.view.from - before) / dt) * 0.4;
        this.lastMove = now;
        if (this.cross) this.cross = e.pointerType === "mouse" ? { ...p, stuck: false } : null;
        this.ask(2);
      } else if (d.kind === "price") {
        this.stretch = Math.min(12, Math.max(0.15, d.stretch * Math.exp(dy / 160)));
        this.ask(2);
      } else if (d.kind === "time") {
        this.view = zoomView(d.view, Math.exp(-dx / 200), 1, n);
        this.ask(2);
      } else if (d.kind === "scrub") {
        this.cross = { ...p, stuck: true };
        this.ask(1);
      } else if (this.pending) {
        this.pending = { a: this.pending.a, b: this.spot(p.x, Math.min(p.y, this.box().price), true) };
        if (e.pointerType === "mouse") this.cross = { ...p, stuck: false };
        this.ask(1);
      }
    });
    const end = (e: PointerEvent, cancelled: boolean) => {
      if (!this.fingers.delete(e.pointerId)) return;
      window.clearTimeout(this.holdTimer);
      const d = this.drag;
      if (!d) return;
      if (d.kind === "pinch") {
        const left = [...this.fingers.values()][0];
        if (left) {
          this.start("pan", left);
          this.drag!.moved = true;
        } else this.drag = null;
        return;
      }
      this.drag = null;
      if (cancelled) {
        this.pending = null;
        this.speed = 0;
        return this.ask(1);
      }
      const p = this.at(e);
      if (d.kind === "pan" && d.moved) {
        if (performance.now() - this.lastMove > 60 || calm()) this.speed = 0;
        this.ask(2);
      } else if (d.kind === "shape" && this.pending) {
        const { a, b } = this.pending;
        this.pending = null;
        if (this.tool === "level") this.hooks.onShape?.({ id: newId(), kind: "level", a: b, b });
        else if (d.moved && this.tool === "plan") a.p !== b.p && a.p + 2 * (a.p - b.p) > 0 && this.hooks.onShape?.({ id: newId(), kind: "plan", a, b });
        else if (d.moved && this.tool === "line") this.hooks.onShape?.({ id: newId(), kind: "line", a, b });
        else if (d.moved) this.ruler = { a, b };
        this.ask(2);
      } else if (!d.moved && d.kind === "price") this.hooks.onAxis?.(this.near(p.y));
      else if (!d.moved && d.kind === "pan") {
        const id = this.hit(p);
        this.pick(id);
        this.ruler = null;
        if (e.pointerType !== "mouse" && !id) {
          const same = this.cross && Math.round(this.iAt(this.cross.x)) === Math.round(this.iAt(p.x));
          this.cross = same ? null : { ...p, stuck: true };
        }
        this.ask(1);
      }
    };
    this.on(el, "pointerup", (e) => end(e, false));
    this.on(el, "pointercancel", (e) => end(e, true));
    this.on(el, "pointerleave", (e) => {
      if (e.pointerType === "mouse" && !this.drag) {
        this.cross = null;
        this.ask(1);
      }
    });
    // Up and down still scrolls the page, except while a finger is on a bar, an axis, a drawing or zooming.
    this.on(el, "touchmove", (e) => {
      if (e.cancelable && this.drag && (this.drag.kind !== "pan" || e.touches.length > 1)) e.preventDefault();
    }, { passive: false });
    this.on(el, "contextmenu", (e) => {
      if (this.cross?.stuck) e.preventDefault(); // a long press reads a bar
    });
    this.on(el, "wheel", (e) => {
      if (!this.m) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 30 : 1;
      const [dx, dy] = [e.deltaX * unit, e.deltaY * unit];
      this.glide = null;
      this.speed = 0;
      const n = this.m.raw.length;
      if (Math.abs(dx) > Math.abs(dy)) this.view = panView(this.view, dx / this.gapPx(), n);
      else this.view = zoomView(this.view, Math.exp(Math.max(-120, Math.min(120, dy)) * (e.ctrlKey ? 0.01 : 0.0022)), Math.min(1, Math.max(0, this.at(e).x / (this.w - this.axis))), n);
      this.ask(2);
    }, { passive: false });
    this.on(el, "dblclick", (e) => {
      if (this.zone(this.at(e)) === "price") {
        this.stretch = 1;
        this.shift = 0;
        this.ask(2);
      } else if (this.tool === "none") this.reset();
    });
    this.on(this.host, "keydown", (e) => this.press(e));
    this.on(this.host, "blur", () => {
      if (this.cross?.stuck) {
        this.cross = null;
        this.ask(1);
      }
    });
  }
  private press(e: KeyboardEvent) {
    const m = this.m;
    if (!m?.bars.length || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = (by: number) => {
      const last = m.bars.length - 1;
      const i = Math.max(0, Math.min(last, (this.cross ? Math.round(this.iAt(this.cross.x)) : last + (by > 0 ? 0 : 1)) + by));
      this.glide = null;
      if (i < this.view.from + 1) this.view = panView(this.view, i - this.view.from - 2, m.raw.length);
      if (i > this.view.to - 1) this.view = panView(this.view, i - this.view.to + 2, m.raw.length);
      this.cross = { x: this.x(i), y: yOf(this.sc, m.bars[i]!.c), stuck: true };
      this.ask(2);
    };
    const act: Record<string, () => void> = {
      ArrowLeft: () => step(e.shiftKey ? -10 : -1),
      ArrowRight: () => step(e.shiftKey ? 10 : 1),
      "+": () => this.zoom(0.75),
      "=": () => this.zoom(0.75),
      "-": () => this.zoom(1.33),
      Home: () => step(-m.bars.length),
      End: () => step(m.bars.length),
      "0": () => this.reset(),
      Escape: () => {
        this.cross = this.ruler = this.pending = null;
        this.pick(null);
        this.ask(1);
      },
      Delete: () => this.picked && this.hooks.onDelete?.(this.picked),
      Backspace: () => this.picked && this.hooks.onDelete?.(this.picked),
    };
    const f = act[e.key];
    if (!f) return;
    e.preventDefault();
    f();
  }
  /** The price at a height, or the exact level when one is within a few pixels. */
  private near(y: number): number {
    const l = (this.m?.levels ?? []).filter((x) => !x.pane).map((x) => ({ p: x.price, d: Math.abs(yOf(this.sc, x.price) - y) })).sort((a, b) => a.d - b.d)[0];
    return l && l.d < 7 ? l.p : valueAt(this.sc, y);
  }
}

const newId = () => Math.random().toString(36).slice(2, 10);
const small = (v: number) => (Math.abs(v) >= 10_000 ? fmtCompact(v) : v.toFixed(Math.abs(v) < 10 ? 2 : 1));
function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}
