// What sits around the chart: drawing tools, tap-to-alert, rewind and "test yourself".
import { offerNotifications } from "../api/phone";
import { useEffect, useMemo, useRef, useState } from "react";
import { BellPlus, ChevronLeft, ChevronRight, Crosshair, History, Lock, Minus, Pause, Play, Ruler, Shapes, Trash2, TrendingUp, X } from "lucide-react";
import type { Bar } from "../api/market";
import { ApiError, errorText } from "../api/client";
import { alertsApi } from "../api/endpoints";
import { track } from "../api/events";
import { openSignIn, patchMe, useSession } from "../api/session";
import { useApi } from "../api/useApi";
import { useConfig } from "../api/config";
import { GUESS_AHEAD, guessSpots } from "../chart/model";
import { fullLabel, readShapes, type Shape } from "../chart/scale";
import { fmtLevel, fmtSignedPct } from "../engine/format";
import type { Instrument } from "../engine/types";
import { ALERTS_KEY, offerForLimit } from "./callAlerts";
import { MoodIcon } from "./Mood";
import type { DrawTool } from "./LiveChart";
import { toast } from "./ui";

const get = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const put = (k: string, v: string) => {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    /* private mode: it lasts until the page closes */
  }
};

/* ---------------- drawings, kept on this device ---------------- */
export function useShapes(symbol: string) {
  const key = `tudumm.draw.${symbol}`;
  const [shapes, set] = useState<Shape[]>(() => readShapes(get(key)));
  const [from, setFrom] = useState(key);
  if (from !== key) {
    setFrom(key);
    set(readShapes(get(key)));
  }
  const save = (f: (l: Shape[]) => Shape[]) =>
    set((l) => {
      const next = f(l).slice(-50);
      put(key, JSON.stringify(next));
      return next;
    });
  return { shapes, add: (s: Shape) => save((l) => [...l, s]), remove: (id: string) => save((l) => l.filter((s) => s.id !== id)), clear: () => save(() => []) };
}

const DRAW: { id: DrawTool; name: string; icon: typeof Ruler; tip: string }[] = [
  { id: "measure", name: "Measure", icon: Ruler, tip: "Drag between two points to see the change and how long it took." },
  { id: "line", name: "Trend line", icon: TrendingUp, tip: "Drag from one point to another. It clings to highs and lows." },
  { id: "plan", name: "Mark my own Pick or Drop", icon: Crosshair, tip: "Press on the price you'd trade at, then drag to your Safe (stop-loss). Below is a Pick, above is a Drop." },
  { id: "level", name: "Price line", icon: Minus, tip: "Tap a price to keep a line there." },
];
export function DrawBar({ tool, set, picked, remove, count, clear }: { tool: DrawTool; set: (t: DrawTool) => void; picked: string | null; remove: () => void; count: number; clear: () => void }) {
  return (
    <div className="cdraw" role="group" aria-label="Drawing tools">
      {DRAW.map((d) => (
        <button key={d.id} type="button" className="btn btn--ghost btn--icon btn--sm" aria-pressed={tool === d.id} aria-label={d.name} title={d.name} onClick={() => set(tool === d.id ? "none" : d.id)}>
          <d.icon size={15} />
        </button>
      ))}
      {(picked || count > 0) && (
        <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={picked ? "Remove this drawing" : "Remove all drawings"} title={picked ? "Remove this drawing" : "Remove all drawings"} onClick={() => (picked ? remove() : window.confirm(`Remove all ${count} drawings on this chart?`) && clear())}>
          <Trash2 size={15} />
        </button>
      )}
    </div>
  );
}
export const drawTip = (t: DrawTool) => DRAW.find((d) => d.id === t)?.tip ?? null;

/* ---------------- alerts from the price axis ---------------- */
export function useChartAlerts(symbol: string): number[] {
  const signedIn = useSession().status === "signed_in";
  const q = useApi(signedIn ? ALERTS_KEY : null, () => alertsApi.list(), { staleMs: 20_000 });
  return useMemo(() => (q.data?.items ?? []).flatMap((a) => (a.symbol === symbol && a.active && a.threshold !== null && (a.kind === "price_above" || a.kind === "price_below") ? [a.threshold] : [])), [q.data, symbol]);
}
export function useCanAlert(): boolean {
  const cfg = useConfig();
  const signedIn = useSession().status === "signed_in";
  return cfg.apiReachable && (signedIn || cfg.caps.emailDelivery || cfg.caps.devCodes || cfg.caps.googleSignIn);
}
export function AlertAsk({ inst, price, now, close }: { inst: Instrument; price: number; now: number; close: () => void }) {
  const session = useSession();
  const signedIn = session.status === "signed_in";
  const q = useApi(signedIn ? ALERTS_KEY : null, () => alertsApi.list(), { staleMs: 20_000 });
  const [busy, setBusy] = useState(false);
  const v = Number(price.toFixed(Math.max(0, inst.decimals)));
  const up = v > now;
  const words = `${up ? "rises above" : "falls below"} ${fmtLevel(inst, v)}`;
  const go = async () => {
    if (!signedIn) return openSignIn(`Sign in to be told when ${inst.symbol} ${words}.`);
    setBusy(true);
    try {
      const kind = up ? "price_above" : "price_below";
      const r = await alertsApi.create({ symbol: inst.symbol, kind, threshold: v, oneShot: true });
      q.mutate((p) => ({ limit: p?.limit ?? 50, items: [r.alert, ...(p?.items ?? [])] }));
      if (session.me) patchMe({ counts: { ...session.me.counts, alerts: session.me.counts.alerts + 1 } });
      track("alert_create", { symbol: inst.symbol, kind, from: "chart" });
      toast(`Alert set: ${inst.symbol} ${words}`);
      offerNotifications();
      close();
    } catch (e) {
      if (!offerForLimit(e, "chart-alert")) toast(e instanceof ApiError ? errorText(e) : "The alert didn't save. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  if (!(now > 0)) return null; // nothing to compare with until the price is current
  return (
    <div className="cask" role="group" aria-label="New price alert">
      <span>
        Tell me when {inst.symbol} {words}
      </span>
      <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void go()}>
        <BellPlus size={14} aria-hidden="true" /> {busy ? "Saving…" : "Set alert"}
      </button>
      <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Close" onClick={close}>
        <X size={15} />
      </button>
    </div>
  );
}

/* ---------------- rewind ---------------- */
/** Steps the chart through time. `at` is the last bar shown. */
export function RewindBar({ bars, at, set, close, time }: { bars: Bar[]; at: number; set: (i: number) => void; close: () => void; time: boolean }) {
  const [play, setPlay] = useState(false);
  const last = bars.length - 1;
  const ref = useRef(at);
  ref.current = at;
  useEffect(() => {
    if (!play) return;
    const id = window.setInterval(() => {
      if (ref.current >= last) return setPlay(false);
      set(ref.current + 1);
    }, 350);
    return () => window.clearInterval(id);
  }, [play, last]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (i: number) => (setPlay(false), set(Math.max(30, Math.min(last, i))));
  return (
    <div className="crew" role="group" aria-label="Rewind">
      <b className="crew__date">
        <History size={14} aria-hidden="true" /> {fullLabel(bars[at]!.t, time)}
      </b>
      <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="One bar back" onClick={() => go(at - 1)}>
        <ChevronLeft size={16} />
      </button>
      <button type="button" className="btn btn--icon btn--sm" aria-label={play ? "Pause" : "Play"} onClick={() => setPlay((p) => !p && at < last)}>
        {play ? <Pause size={15} /> : <Play size={15} />}
      </button>
      <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="One bar forward" onClick={() => go(at + 1)}>
        <ChevronRight size={16} />
      </button>
      <input type="range" min={Math.min(30, last)} max={last} value={at} aria-label="Date" aria-valuetext={fullLabel(bars[at]!.t, time)} onChange={(e) => go(Number(e.target.value))} />
      <button type="button" className="btn btn--sm" onClick={close}>
        Back to today
      </button>
    </div>
  );
}

/* ---------------- test yourself ---------------- */
const SCORE = "tudumm.guess";
export function readScore(raw: string | null): { right: number; total: number } {
  try {
    const s = JSON.parse(raw ?? "null") as { right: number; total: number } | null;
    return s && Number.isInteger(s.right) && Number.isInteger(s.total) && s.right >= 0 && s.right <= s.total ? { right: s.right, total: s.total } : { right: 0, total: 0 };
  } catch {
    return { right: 0, total: 0 };
  }
}
/** Shows a past day with the future hidden, takes a guess, then plays what happened. Practice on old prices only. */
export function GuessBar({ bars, symbol, set, close }: { bars: Bar[]; symbol: string; set: (i: number) => void; close: () => void }) {
  const spots = useMemo(() => guessSpots(bars, Date.now() / 1000), [bars]);
  const [spot, setSpot] = useState<number | null>(null); // kept as a time, so a refresh can't move it
  const [guess, setGuess] = useState<"bull" | "bear" | null>(null);
  const [shown, setShown] = useState(0);
  const [score, setScore] = useState(() => readScore(get(SCORE)));
  const i = spot === null ? -1 : bars.findIndex((b) => b.t === spot);
  const next = () => {
    const k = spots[Math.floor(Math.random() * spots.length)];
    if (k === undefined) return;
    setGuess(null);
    setShown(0);
    setSpot(bars[k]!.t);
    set(k);
  };
  useEffect(next, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!guess || i < 0 || shown >= GUESS_AHEAD) return;
    const id = window.setTimeout(() => (set(i + shown + 1), setShown(shown + 1)), 170);
    return () => window.clearTimeout(id);
  }, [guess, shown, i]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spots.length)
    return (
      <div className="crew">
        <span>There isn't enough history here to practise on yet.</span>
        <button type="button" className="btn btn--sm" onClick={close}>Close</button>
      </div>
    );
  if (i < 0) return null;
  const pct = (bars[i + GUESS_AHEAD]!.c / bars[i]!.c - 1) * 100;
  const right = guess === (pct >= 0 ? "bull" : "bear");
  const choose = (g: "bull" | "bear") => {
    setGuess(g);
    const s = { right: score.right + (g === (pct >= 0 ? "bull" : "bear") ? 1 : 0), total: score.total + 1 };
    setScore(s);
    put(SCORE, JSON.stringify(s));
    track("chart_tool", { tool: "guess", symbol });
  };
  const done = guess && shown >= GUESS_AHEAD;
  return (
    <div className="crew crew--guess" role="group" aria-label="Test yourself">
      <span className="crew__say" role="status">
        {!guess ? (
          <>
            <b>{fullLabel(bars[i]!.t, false)}.</b> Where were the next {GUESS_AHEAD} days heading?
          </>
        ) : !done ? (
          "Here's what happened…"
        ) : (
          <>
            <b className={right ? "c-long" : "c-short"}>{right ? "Right." : "Not this time."}</b> It moved {fmtSignedPct(pct, 1)} in {GUESS_AHEAD} days.
          </>
        )}
      </span>
      {!guess && (
        <>
          <button type="button" className="btn crew__bull" onClick={() => choose("bull")}>
            <MoodIcon side="bull" size={20} /> Up
          </button>
          <button type="button" className="btn crew__bear" onClick={() => choose("bear")}>
            <MoodIcon side="bear" size={20} /> Down
          </button>
        </>
      )}
      {done && (
        <button type="button" className="btn btn--primary btn--sm" onClick={next}>
          Try another
        </button>
      )}
      <span className="t3 crew__score">{score.total ? `${score.right} of ${score.total} right` : "Practice on old prices"}</span>
      <button type="button" className="btn btn--ghost btn--sm" onClick={close}>
        Back to today
      </button>
    </div>
  );
}
export const RewindIcon = ({ locked }: { locked: boolean }) => (locked ? <Lock size={12} aria-hidden="true" /> : <History size={14} aria-hidden="true" />);
export const GuessIcon = () => <Shapes size={14} aria-hidden="true" />;
