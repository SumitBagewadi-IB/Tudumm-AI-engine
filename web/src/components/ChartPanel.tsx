// The price chart with everything around it: style, range, tools by plan, the bar under the pointer,
// and a read-out in plain words.
import { SAFE, sideFull } from "../engine/words";
import { TradeGuide } from "./TradeGuide";
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, ChartCandlestick, Check, ChevronsRight, Expand, Lock, Shrink, SlidersHorizontal } from "lucide-react";
import { marketApi, type Bar, type CandlesRes, type DerivativesRes, type LedgerEntryV2 } from "../api/market";
import { track } from "../api/events";
import { useSession } from "../api/session";
import { pricesFlow } from "../api/live";
import { useApi } from "../api/useApi";
import { canUse, changeOver, DEFAULT_TOOLS, facts, fits, TOOL, TOOLS, type PastCall, type PlanId, type Tool, type ToolId } from "../engine/chartTools";
import { fmtCompact, fmtPrice, fmtSignedPct } from "../engine/format";
import { intradayStats } from "../engine/intraday";
import { useTick } from "../engine/live";
import { nseSession } from "../engine/sessions";
import type { Instrument, LiveStatus } from "../engine/types";
import { isTrade } from "../engine/types";
import { getInstrument, instruments } from "../engine/universe";
import { fmtAsOf, NAState } from "./badges";
import { explainBar, withPrice } from "../chart/model";
import { AlertAsk, DrawBar, drawTip, GuessBar, GuessIcon, RewindBar, RewindIcon, useCanAlert, useChartAlerts, useShapes } from "./chartExtras";
import { LiveChart, TF_SECONDS, type ChartHandle, type ChartStyle, type DrawTool, type Range } from "./LiveChart";
import { fmtInr, openUpgrade } from "./plans";
import { usePlans } from "../api/config";
import { toast } from "./ui";

const TF_NAME: Record<string, string> = { "15m": "15 min", "1H": "1 hour", "4H": "4 hour", "1D": "Daily", "1W": "Weekly" };
const STYLES: { id: ChartStyle; name: string; plan: PlanId }[] = [
  { id: "candles", name: "Candles", plan: "free" },
  { id: "line", name: "Line", plan: "free" },
  { id: "area", name: "Area", plan: "free" },
  { id: "heikin", name: "Heikin-Ashi", plan: "pro" },
];
const RANGES: Range[] = ["1M", "3M", "6M", "1Y", "All"];
/** Hourly bars go back about half a year. */
const rangesFor = (tf: string): Range[] => (tf === "15m" ? [] : tf === "1H" || tf === "4H" ? ["1M", "3M", "All"] : RANGES);
const PLAN_NAME: Record<PlanId, string> = { free: "Basic", pro: "Intermediate", elite: "Pro" };

/* ---------------- the person's own setup, kept on this device ---------------- */
interface Setup {
  tools: ToolId[];
  look: ChartStyle;
  log: boolean;
  against: string;
}
const KEY = "tudumm.chart";
const START: Setup = { tools: DEFAULT_TOOLS, look: "candles", log: false, against: "NIFTY" };
export function readSetup(raw: string | null): Setup {
  try {
    const s = JSON.parse(raw ?? "null") as Partial<Setup> | null;
    if (!s || typeof s !== "object") return START;
    return {
      tools: Array.isArray(s.tools) ? s.tools.filter((x): x is ToolId => typeof x === "string" && x in TOOL) : START.tools,
      look: STYLES.some((x) => x.id === s.look) ? (s.look as ChartStyle) : "candles",
      log: s.log === true,
      against: typeof s.against === "string" ? s.against : "NIFTY",
    };
  } catch {
    return START;
  }
}
function useSetup(): [Setup, (p: Partial<Setup>) => void] {
  const [s, set] = useState<Setup>(() => {
    try {
      return readSetup(window.localStorage.getItem(KEY));
    } catch {
      return START;
    }
  });
  const change = (p: Partial<Setup>) =>
    set((old) => {
      const next = { ...old, ...p };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* private mode: it lasts until the page closes */
      }
      return next;
    });
  return [s, change];
}

const cleanBars = (d: CandlesRes | undefined): Bar[] => d?.bars ?? NO_BARS;
const NO_BARS: Bar[] = [];
const NO_ALERTS: never[] = [];

function pastCalls(all: LedgerEntryV2[] | undefined, symbol: string): PastCall[] {
  const mine = (all ?? []).filter((e) => e.symbol === symbol);
  return mine
    .filter((e) => e.type === "issue")
    .map((e) => {
      const end = mine.find((x) => x.type === "close" && x.signalId === e.signalId);
      return { direction: e.direction, issuedAt: e.at, closedAt: end?.at ?? null, r: end?.r ?? null, entryLow: e.entryLow, entryHigh: e.entryHigh, stop: e.stop, target: e.target1 };
    });
}

export function ChartPanel({ inst, status }: { inst: Instrument; status: LiveStatus }) {
  const realtime = inst.freshness === "realtime";
  const tfs = realtime ? ["15m", "1H", "4H", "1D", "1W"] : ["1D", "1W"];
  const s = inst.signal;
  const sigTf = (s as { timeframe?: string }).timeframe;
  const [tf, setTf] = useState<string>(sigTf && tfs.includes(sigTf) ? sigTf : tfs[0]!);
  const [range, setRange] = useState<Range | null>(null);
  const [open, setOpen] = useState(false);
  const [bar, setBar] = useState<Bar | null>(null);
  const [setup, change] = useSetup();
  const plan = (useSession().me?.plan.id ?? "free") as PlanId;
  const box = useRef<HTMLElement>(null);
  const pic = useRef<ChartHandle | null>(null);
  const full = useFullscreen(box);
  const [mode, setMode] = useState<"now" | "rewind" | "guess">("now");
  const [cutT, setCutT] = useState<number | null>(null);
  const [tool, setTool] = useState<DrawTool>("none");
  const [picked, setPicked] = useState<string | null>(null);
  const [alertAt, setAsk] = useState<number | null>(null);
  const [edge, setEdge] = useState(true);
  const art = useShapes(inst.symbol);
  const alerts = useChartAlerts(inst.symbol);
  const canAlert = useCanAlert();
  const leave = () => (setMode("now"), setCutT(null));

  const intraday = TF_SECONDS[tf]! < 86_400;
  const load = (sym: string, t: string) => () => marketApi.candles(sym, t, 400);
  const q = useApi<CandlesRes>(`mkt:candles:${inst.symbol}:${tf}`, load(inst.symbol, tf), { refreshMs: 30_000, staleMs: 5_000, pushed: pricesFlow, pushedMs: intraday ? 60_000 : 300_000 });
  const daily = useApi<CandlesRes>(`mkt:candles:${inst.symbol}:1D`, load(inst.symbol, "1D"), { refreshMs: 60_000, staleMs: 5_000, pushed: pricesFlow, pushedMs: 300_000 });
  const tick = useTick(inst.symbol);
  const d = q.data as (CandlesRes & { note?: string | null }) | undefined;
  const all = cleanBars(d);
  const cut = mode === "now" || cutT === null ? -1 : all.findIndex((b) => b.t === cutT);
  const past = cut >= 0;
  const bars = useMemo(() => (past ? all.slice(0, cut + 1) : all), [all, cut, past]);
  const effTf = d?.tf ?? tf;

  const on = useMemo(() => setup.tools.filter((id) => canUse(plan, TOOL[id]) && fits(TOOL[id], intraday)), [setup.tools, plan, intraday]);
  const look = canUse(plan, { plan: STYLES.find((x) => x.id === setup.look)!.plan } as Tool) ? setup.look : "candles";

  // Extra data is fetched only for the tools that use it.
  const against = setup.against === inst.symbol || !getInstrument(setup.against) ? (inst.symbol === "NIFTY" ? "BANKNIFTY" : "NIFTY") : setup.against;
  const pro = plan === "elite";
  const bench = useApi<CandlesRes>(on.includes("strength") ? `mkt:candles:${against}:${tf}` : null, load(against, tf), { refreshMs: 60_000, staleMs: 30_000, pushed: pricesFlow, pushedMs: 300_000 });
  const benchDaily = useApi<CandlesRes>(pro ? `mkt:candles:${against}:1D` : null, load(against, "1D"), { refreshMs: 60_000, staleMs: 30_000, pushed: pricesFlow, pushedMs: 300_000 });
  const oi = useApi<DerivativesRes>(on.includes("oi") || on.includes("move") ? `mkt:deriv:${inst.symbol}` : null, () => marketApi.derivatives(inst.symbol), { refreshMs: 30_000, staleMs: 10_000 });
  const ledger = useApi<LedgerEntryV2[]>(on.includes("calls") ? "mkt:ledger:all" : null, () => marketApi.ledgerAll(), { staleMs: 300_000 });
  const extra = useMemo(
    () => {
      // rewound, the chart knows only what was known then
      const till = past ? (cutT as number) : Infinity;
      return {
        bench: bench.data ? { symbol: against, bars: cleanBars(bench.data).filter((b) => b.t <= till) } : null,
        oi: !past && oi.data?.available ? oi.data : null,
        calls: pastCalls(ledger.data, inst.symbol).filter((c) => Date.parse(c.issuedAt) / 1000 <= till).map((c) => (c.closedAt && Date.parse(c.closedAt) / 1000 > till ? { ...c, closedAt: null, r: null } : c)),
      };
    },
    [bench.data, against, oi.data, ledger.data, inst.symbol, past, cutT],
  );

  const toggle = (t: Tool) => {
    if (!canUse(plan, t)) return ask(t.plan, `${t.name} comes with ${PLAN_NAME[t.plan]}`, t.id);
    const has = setup.tools.includes(t.id);
    if (!has) track("chart_tool", { tool: t.id, symbol: inst.symbol });
    change({ tools: has ? setup.tools.filter((x) => x !== t.id) : [...setup.tools, t.id] });
  };
  const ask = (p: PlanId, title: string, from: string) => {
    if (document.fullscreenElement) void document.exitFullscreen();
    if (p !== "free") openUpgrade({ plan: p, from: `chart-${from}`, title });
  };
  const pickLook = (x: (typeof STYLES)[number]) => (canUse(plan, x as unknown as Tool) ? change({ look: x.id }) : ask(x.plan, `${x.name} candles come with ${PLAN_NAME[x.plan]}`, x.id));

  // the newest bar follows the live price between refreshes
  const sec = TF_SECONDS[effTf] ?? 86400;
  const tickable = realtime && effTf === tf && !past;
  const waiting = !(tick.price > 0) && nseSession().state === "open"; // its price is too old to show
  const liveBars = useMemo(() => (tickable ? withPrice(bars, tick.price, Math.floor((tick.at ?? 0) / 1000), sec) : bars), [bars, tickable, tick.price, tick.at, sec]);
  const shown = bar ?? liveBars[liveBars.length - 1] ?? null;
  const at = shown ? liveBars.findIndex((b) => b.t === shown.t) : -1;
  const prev = liveBars[at - 1];
  // the newest bar is unfinished while its time is still running
  const forming = !past && !!shown && at === liveBars.length - 1 && Date.now() / 1000 < shown.t + sec && nseSession().state === "open";
  const why = useMemo(() => explainBar(liveBars, at, tf === "1D" ? "days" : tf === "1W" ? "weeks" : "bars", forming), [liveBars, at, tf, forming]);
  const startRewind = () => {
    if (!canUse(plan, { plan: "pro" } as Tool)) return ask("pro", "Rewind comes with Intermediate", "rewind");
    if (all.length < 40) return toast("There isn't enough history here to rewind yet");
    track("chart_tool", { tool: "rewind", symbol: inst.symbol });
    setBar(null);
    setCutT(all[Math.max(30, all.length - 41)]!.t);
    setMode("rewind");
  };
  const startGuess = () => {
    setBar(null);
    setTf("1D");
    setRange(null);
    setCutT(null);
    setMode("guess");
  };
  const money = (v: number) => fmtPrice(inst, v, { currency: false });

  return (
    <section className={`panel chart-panel o-1 ${full.on ? "is-full" : ""}`} aria-label="Price chart" ref={box}>
      <div className="chart-panel__bar">
        <div className="chart-panel__scroll">
        <div className="seg" role="group" aria-label="Bar length">
          {tfs.map((x) => (
            <button key={x} type="button" aria-pressed={tf === x} onClick={() => (setTf(x), setRange(null), setBar(null), leave())}>
              {TF_NAME[x]}
            </button>
          ))}
        </div>
        {rangesFor(tf).length > 0 && (
          <div className="seg" role="group" aria-label="Period shown">
            {rangesFor(tf).map((x) => (
              <button key={x} type="button" aria-pressed={range === x} onClick={() => setRange(x)}>
                {x}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="fchip" aria-expanded={open} aria-controls="chart-tools" onClick={() => setOpen((o) => !o)}>
          <SlidersHorizontal size={14} aria-hidden="true" /> Chart tools <span className="count">{on.length}</span>
        </button>
        <button type="button" className="fchip" aria-pressed={mode === "rewind"} title="Go back to any day and watch what followed" onClick={() => (mode === "rewind" ? leave() : startRewind())}>
          <RewindIcon locked={!canUse(plan, { plan: "pro" } as Tool)} /> Rewind
        </button>
        <button type="button" className="fchip" aria-pressed={mode === "guess"} title="Guess what a past chart did next" onClick={() => (mode === "guess" ? leave() : startGuess())}>
          <GuessIcon /> Test yourself
        </button>
        </div>
        <span className="chart-panel__acts">
          <DrawBar tool={tool} set={setTool} picked={picked} remove={() => picked && art.remove(picked)} count={art.shapes.length} clear={art.clear} />
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Save the chart as a picture" title="Save as a picture" onClick={() => savePicture(pic.current, inst, TF_NAME[effTf] ?? effTf)}>
            <Camera size={15} />
          </button>
          {full.can && (
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={full.on ? "Leave full screen" : "Full screen"} title={full.on ? "Leave full screen" : "Full screen"} onClick={full.toggle}>
              {full.on ? <Shrink size={15} /> : <Expand size={15} />}
            </button>
          )}
        </span>
      </div>

      {open && (
        <div className="ctools" id="chart-tools">
          <div className="ctools__row">
            <span className="eyebrow">
              <ChartCandlestick size={13} aria-hidden="true" /> Style
            </span>
            {STYLES.map((x) => (
              <button key={x.id} type="button" className="fchip" aria-pressed={look === x.id} onClick={() => pickLook(x)}>
                {!canUse(plan, x as unknown as Tool) && <Lock size={12} aria-label={`Needs ${PLAN_NAME[x.plan]}`} />} {x.name}
              </button>
            ))}
            <button type="button" className="fchip" aria-pressed={setup.log} title="Equal percentage moves look equally tall" onClick={() => change({ log: !setup.log })}>
              Percent scale
            </button>
          </div>
          {(["free", "pro", "elite"] as const).map((p) => (
            <ToolGroup key={p} plan={p} mine={plan} on={setup.tools} intraday={intraday} toggle={toggle} ask={() => ask(p, `Open all ${PLAN_NAME[p]} chart tools`, "group")} />
          ))}
          {on.includes("strength") && (
            <label className="ctools__against">
              <span>Compare with</span>
              <select className="select" value={against} onChange={(e) => change({ against: e.target.value })}>
                {instruments
                  .filter((i) => i.symbol !== inst.symbol)
                  .map((i) => (
                    <option key={i.symbol}>{i.symbol}</option>
                  ))}
              </select>
            </label>
          )}
        </div>
      )}

      {shown && (
        <p className="ohlc mono" aria-label={bar ? "The bar under the pointer" : "The latest bar"}>
          <span className="t2">{barDate(shown.t, intraday)}</span>
          <span>O {money(shown.o)}</span>
          <span>H {money(shown.h)}</span>
          <span>L {money(shown.l)}</span>
          <span>C {money(shown.c)}</span>
          {prev && <span className={shown.c >= prev.c ? "c-long" : "c-short"}>{fmtSignedPct((shown.c / prev.c - 1) * 100)}</span>}
          {shown.v > 0 && <span className="t2">Vol {fmtCompact(shown.v)}</span>}
        </p>
      )}
      {!d && !q.error && (
        <>
          <p className="ohlc mono" aria-hidden="true">&nbsp;</p>
          <p className="cwhy" aria-hidden="true" />
        </>
      )}
      {shown && <p className={`cwhy ${tool === "none" ? "" : "t2"}`}>{drawTip(tool) ?? why}</p>}
      {mode === "rewind" && past && <RewindBar bars={all} at={cut} set={(i) => setCutT(all[i]!.t)} close={leave} time={intraday} />}
      {mode === "guess" && effTf === "1D" && all.length > 0 && <GuessBar key={inst.symbol} bars={all} symbol={inst.symbol} set={(i) => (setBar(null), setCutT(all[i]!.t))} close={leave} />}
      {alertAt !== null && !past && <AlertAsk inst={inst} price={alertAt} now={tick.price} close={() => setAsk(null)} />}
      {mode === "now" && <TradeGuide inst={inst} status={status} plan={art.shapes.find((x) => x.kind === "plan")} drawing={tool === "plan"} mark={() => setTool(tool === "plan" ? "none" : "plan")} remove={art.remove} />}
      <Legend on={on} s={s} status={past ? "sit_out" : status} />

      {q.error && !d ? (
        <div className="chart chart--na">
          <NAState title="The chart didn't load" reason="The price above still updates.">
            <button type="button" className="btn btn--sm" onClick={() => void q.reload()}>
              Try again
            </button>
          </NAState>
        </div>
      ) : !d ? (
        <div className="chart chart--loading" role="status">
          <span className="t3">Loading the chart…</span>
        </div>
      ) : bars.length === 0 ? (
        <div className="chart chart--na">
          <NAState title="No prices to draw yet" reason={d.note ?? "They appear after the feed's next update."} />
        </div>
      ) : (
        <div className="chart-wrap">
          <LiveChart
            inst={inst}
            bars={bars}
            tfSec={sec}
            tickable={tickable}
            status={status}
            plain={past}
            tools={on}
            extra={extra}
            look={look}
            range={range}
            log={setup.log}
            shapes={art.shapes}
            alerts={past ? NO_ALERTS : alerts}
            draw={tool}
            onHover={setBar}
            onAxis={canAlert && !past ? setAsk : undefined}
            onShape={(x) => (x.kind === "plan" && art.shapes.filter((k) => k.kind === "plan").forEach((k) => art.remove(k.id)), art.add(x), x.kind !== "level" && setTool("none"))}
            onPick={setPicked}
            onDelete={art.remove}
            onEdge={setEdge}
            handle={pic}
          />
          {!edge && (
            <button type="button" className="chart-wrap__now btn btn--sm" onClick={() => pic.current?.latest()}>
              Latest <ChevronsRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {!past && tf === "15m" && bars.length > 0 && <Today bars={bars} money={money} />}
      {!past && <Readout inst={inst} daily={cleanBars(daily.data)} bench={benchDaily.data ? { symbol: against, bars: cleanBars(benchDaily.data) } : null} plan={plan} ask={ask} />}
      <p className="chart-panel__foot">
        {d && bars.length > 0 && (
          <>
            {TF_NAME[effTf] ?? effTf} chart, {bars.length} {bars.length === 1 ? "bar" : "bars"}{intraday && d.asOf ? `, latest from ${fmtAsOf(d.asOf, { date: true })}` : ""}
            {!tickable ? "" : waiting ? "; the last one is waiting for a new price" : "; the last one follows the live price"}.{past ? " Later prices are hidden." : canAlert ? " Tap a price on the right to set an alert." : ""} {look === "heikin" ? "Heikin-Ashi bars are averages, not traded prices. " : ""}
            {d.note ? `${d.note} ` : ""}
          </>
        )}
      </p>
    </section>
  );
}

function ToolGroup({ plan, mine, on, intraday, toggle, ask }: { plan: PlanId; mine: PlanId; on: ToolId[]; intraday: boolean; toggle: (t: Tool) => void; ask: () => void }) {
  const list = TOOLS.filter((t) => t.plan === plan);
  const locked = !canUse(mine, list[0]!);
  const price = usePlans().find((p) => p.id === plan)?.priceInrPaise ?? 0;
  return (
    <div className="ctools__group">
      <p className="ctools__head">
        <b>{PLAN_NAME[plan]}</b>
        {locked && (
          <button type="button" className="u-link" onClick={ask}>
            Open these {list.length} for {fmtInr(price)}
          </button>
        )}
      </p>
      <ul>
        {list.map((t) => {
          const off = !fits(t, intraday);
          return (
            <li key={t.id}>
              <button type="button" className="ctool" aria-pressed={!locked && on.includes(t.id)} disabled={off && !locked} onClick={() => toggle(t)}>
                <span className="ctool__box" aria-hidden="true">
                  {locked ? <Lock size={11} /> : on.includes(t.id) ? <Check size={12} /> : null}
                </span>
                <span>
                  <b>{t.name}</b>
                  <small>{off ? (t.only === "daily" ? "For daily and weekly bars." : "For 15-minute and hourly bars.") : t.help}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Legend({ on, s, status }: { on: ToolId[]; s: Instrument["signal"]; status: LiveStatus }) {
  const call = isTrade(s) && status !== "sit_out";
  const items: [string, string][] = [];
  if (on.includes("ema")) items.push(["#7FA7FF", "20 average"], ["#C9A6FF", "50 average"]);
  if (on.includes("sma200")) items.push(["#8B93A3", "200 average"]);
  if (on.includes("vwap")) items.push(["#F5B841", "VWAP"]);
  if (on.includes("avwap")) items.push(["#3DD68C", "Since the low"], ["#FF5C4D", "Since the high"]);
  if (call) items.push(["#FF5C4D", SAFE], ["#3DD68C", "Targets"]);
  if (!items.length) return null;
  return (
    <div className="chart-legend mono" aria-hidden="true">
      {call && (
        <span>
          <i className="lg-zone" /> {sideFull(s.direction)}
        </span>
      )}
      {items.map(([c, l]) => (
        <span key={l}>
          <i style={{ background: c }} /> {l}
        </span>
      ))}
    </div>
  );
}

/** Today at a glance, on the 15-minute chart. */
function Today({ bars, money }: { bars: Bar[]; money: (v: number) => string }) {
  const st = useMemo(() => intradayStats(bars), [bars]);
  return (
    <div className="chart-panel__stats" aria-label="Today at a glance">
      <span>Usual 15-minute move {st.atr === null ? "—" : money(st.atr)}</span>
      <span>Latest volume {st.relativeVolume === null ? "—" : `${st.relativeVolume.toFixed(1)}× recent bars`}</span>
      <span>First 30 minutes {st.openingRange ? `${money(st.openingRange.low)} to ${money(st.openingRange.high)}` : "still forming"}</span>
    </div>
  );
}

const PERIODS: [string, number][] = [["1 week", 5], ["1 month", 21], ["3 months", 63], ["6 months", 126], ["1 year", 250]];

function Readout({ inst, daily, bench, plan, ask }: { inst: Instrument; daily: Bar[]; bench: { symbol: string; bars: Bar[] } | null; plan: PlanId; ask: (p: PlanId, title: string, from: string) => void }) {
  const list = useMemo(() => facts(daily, bench, (v) => fmtPrice(inst, v)), [daily, bench, inst]);
  if (!list.length) return null;
  const mine = list.filter((f) => canUse(plan, f as unknown as Tool));
  const next: PlanId | null = plan === "free" ? "pro" : plan === "pro" ? "elite" : null;
  return (
    <div className="cread">
      <dl className="cread__ret" aria-label="Change over time">
        {PERIODS.map(([label, n]) => {
          const x = changeOver(daily, n);
          return (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={`mono ${x === null ? "t3" : x >= 0 ? "c-long" : "c-short"}`}>{x === null ? "—" : fmtSignedPct(x, 1)}</dd>
            </div>
          );
        })}
      </dl>
      <dl className="cread__facts">
        {mine.map((f) => (
          <div key={f.id}>
            <dt>{f.label}</dt>
            <dd className={f.tone === "up" ? "c-long" : f.tone === "down" ? "c-short" : ""}>{f.value}</dd>
            <dd className="t3">{f.note}</dd>
          </div>
        ))}
        {next && (
          <div className="cread__more">
            <dt>
              <Lock size={12} aria-hidden="true" /> With {PLAN_NAME[next]}
            </dt>
            <dd className="t2">{next === "pro" ? "Momentum, nearest turning points and trend strength" : "Strength against NIFTY, how jumpy it is, and what followed similar days"}</dd>
            <dd>
              <button type="button" className="u-link" onClick={() => ask(next, next === "pro" ? "Read any chart in seconds" : "See what followed days like this one", "readout")}>
                See what's included
              </button>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

const barDate = (t: number, time: boolean) =>
  new Date(t * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "2-digit", ...(time ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: "Asia/Kolkata" });

function useFullscreen(ref: React.RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const f = () => setOn(!!document.fullscreenElement && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, [ref]);
  return {
    on,
    can: typeof document !== "undefined" && document.fullscreenEnabled === true,
    toggle: () => void (document.fullscreenElement ? document.exitFullscreen() : ref.current?.requestFullscreen())?.catch(() => toast("Full screen isn't available here")),
  };
}

function savePicture(h: ChartHandle | null, inst: Instrument, bars: string) {
  const shot = h?.picture();
  if (!shot) return toast("The chart is still loading");
  const k = Math.max(1, shot.width / 900);
  const head = Math.round(56 * k);
  const c = document.createElement("canvas");
  c.width = shot.width;
  c.height = shot.height + head;
  const g = c.getContext("2d");
  if (!g) return toast("The picture couldn't be made here");
  g.fillStyle = "#0A0B0D";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(shot, 0, head);
  g.textBaseline = "middle";
  g.fillStyle = "#EEEAE0";
  g.font = `600 ${Math.round(20 * k)}px "Geist Variable", system-ui, sans-serif`;
  g.fillText(inst.symbol, 16 * k, head / 2);
  const w = g.measureText(inst.symbol).width;
  g.fillStyle = "#807E75";
  g.font = `${Math.round(13 * k)}px "Geist Variable", system-ui, sans-serif`;
  g.fillText(`${bars} · ${barDate(Date.now() / 1000, false)}`, 28 * k + w, head / 2);
  g.textAlign = "right";
  g.fillStyle = "#F5B841";
  g.fillText("tudumm.in", c.width - 16 * k, head / 2);
  c.toBlob((b) => {
    if (!b) return toast("The picture couldn't be made here");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `${inst.symbol}-chart.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    toast("Chart saved as a picture");
  }, "image/png");
}
