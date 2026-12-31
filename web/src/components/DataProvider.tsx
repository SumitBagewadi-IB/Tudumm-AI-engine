import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EMPTY_UNIVERSE, setDataset } from "../engine/universe";
import { LiveStore, setActiveLive } from "../engine/live";
import { nseSession, pace } from "../engine/sessions";
import type { Instrument, Universe } from "../engine/types";
import { marketApi, normalizeUniverse, type UnavailableInstrument } from "../api/market";
import { lastPrices, onCalls, onFlow, onPrices, pricesFlow, startLive } from "../api/live";
import { ageInstruments, pushOntoIndices, pushOntoInstruments, type PricePush } from "../engine/livePush";
import { ApiError } from "../api/client";
import { useConfig } from "../api/config";
import { toast } from "./ui";

/**
 * Live market data for the whole app. Prices arrive over one open connection (api/live.ts); GET /api/v1/market/universe
 * brings the calls, about every two minutes and whenever one changes. Without the connection it is polled every 5 s while the tab is visible
 * in
 * market hours, once a minute when the market is shut, and every 5 minutes in a hidden tab (coming back refreshes at once). There is no fallback dataset: until the API answers (or while it can't), `phase` is "loading" / "unavailable" and the UI says so.
 */
export interface DataState {
  phase: "loading" | "ready" | "unavailable";
  /** Why live data is unavailable (phase "unavailable"). */
  reason: string | null;
  /** Instruments in the universe with no data from their source yet (with the API's reason). */
  unavailable: UnavailableInstrument[];
  lastPollAt: number | null;
  /** Data is loaded but the last refresh failed (shown values are from lastPollAt). */
  stale: boolean;
  /** When the next automatic attempt runs (phase "unavailable" or stale). */
  nextRetryAt: number | null;
  retry: () => void;
}

const Ctx = createContext<DataState>({
  phase: "loading",
  reason: null,
  unavailable: [],
  lastPollAt: null,
  stale: false,
  nextRetryAt: null,
  retry: () => undefined,
});

export function useData(): DataState {
  return useContext(Ctx);
}

/** Fast while the tab is visible (live quotes and call status change every few seconds), slow in the background. */
const POLL_VISIBLE_MS = 5_000;
/** While the live connection delivers prices, asking only has to pick up what it doesn't carry. */
const POLL_PUSHED_MS = 120_000;
const POLL_HIDDEN_MS = 300_000;
const RETRY_MAX_MS = 60_000;
/** Nothing on screen may be older than this in market hours, even if this browser stops hearing from us. */
const SHOW_MAX_MS = 17_000; // prices are up to 40 s old when sent and the edge keeps an answer 3 s: a minute in all
const pollMs = () => (typeof document !== "undefined" && document.visibilityState === "hidden" ? POLL_HIDDEN_MS : pricesFlow() ? POLL_PUSHED_MS : pace(POLL_VISIBLE_MS));

/** An answer can be this much older than the last prices sent. */
const BEHIND_MS = 5_000;

async function fetchUniverse() {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), 10_000);
  try {
    return normalizeUniverse(await marketApi.universe(ctrl.signal));
  } finally {
    window.clearTimeout(t);
  }
}

type Core = Omit<DataState, "retry">;

export function DataProvider({ children }: { children: ReactNode }) {
  const cfg = useConfig();
  const liveFlagOff = cfg.status === "ready" && cfg.config?.capabilities.liveData === false;
  const [state, setState] = useState<Core>({ phase: "loading", reason: null, unavailable: [], lastPollAt: null, stale: false, nextRetryAt: null });
  const storeRef = useRef<LiveStore | null>(null);
  const retryNotBefore = useRef(0);
  const [nonce, setNonce] = useState(0);
  const retry = useCallback(() => {
    retryNotBefore.current = 0;
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    let failures = 0;
    // A lost connection or a sleeping laptop must not leave old prices on screen.
    let last: Instrument[] = [];
    let lastAt = 0;
    let aged = false;
    let missed = false; // prices stopped for a while, so a changed call may have been missed too
    const clear = (reason: string) => {
      storeRef.current = null;
      last = [];
      setDataset(EMPTY_UNIVERSE);
      setActiveLive(new LiveStore([]));
      return reason;
    };
    const schedule = (ms: number) => {
      if (!alive) return;
      timer = window.setTimeout(poll, ms);
      return Date.now() + ms;
    };
    const ageOut = window.setInterval(() => {
      if (aged || !last.length || Date.now() - lastAt < SHOW_MAX_MS || nseSession().state !== "open") return;
      aged = missed = true;
      last = ageInstruments(last);
      lastUniverse = { ...lastUniverse!, instruments: last, indices: lastUniverse!.indices.map((i) => ({ ...i, price: null, changePct: null })) };
      setDataset(lastUniverse);
      storeRef.current?.applyUniverse(last);
      setState((s) => ({ ...s, stale: true }));
    }, 1_000);
    let lastUniverse: Universe | null = null;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await pollOnce();
      } finally {
        inFlight = false;
      }
    };
    const pollOnce = async () => {
      if (liveFlagOff) {
        const reason = clear("Live data is switched off by the Tudumm team right now.");
        setState({ phase: "unavailable", reason, unavailable: [], lastPollAt: null, stale: false, nextRetryAt: null });
        return;
      }
      try {
        const asked = Date.now();
        const u = await fetchUniverse();
        if (!alive) return;
        failures = 0;
        retryNotBefore.current = 0;
        if (u.withData === 0) {
          const reason = clear("The first prices haven't arrived yet.");
          setState({ phase: "unavailable", reason, unavailable: u.unavailable, lastPollAt: Date.now(), stale: false, nextRetryAt: schedule(pollMs()) ?? null });
          return;
        }
        // this answer may be a few seconds older than the last prices sent
        const sent = nseSession().state === "open" ? lastPrices(asked - BEHIND_MS) : null;
        const insts = sent ? pushOntoInstruments(u.universe.instruments, sent.msg) : u.universe.instruments;
        u.universe.instruments = insts;
        if (sent) u.universe.indices = pushOntoIndices(u.universe.indices, sent.msg);
        last = insts;
        lastAt = sent ? Math.min(asked, sent.ms) : asked;
        aged = missed = false;
        lastUniverse = u.universe;
        setDataset(u.universe);
        if (!storeRef.current) {
          const store = new LiveStore(insts);
          storeRef.current = store;
          setActiveLive(store);
        } else {
          const fresh = storeRef.current.applyUniverse(insts);
          for (const f of fresh.slice(0, 3)) {
            const s = f.inst.signal as { direction?: string };
            toast(`New consideration: ${f.symbol} ${s.direction === "SHORT" ? "▼ Drop (sell)" : "▲ Pick (buy)"}`);
          }
        }
        setState({ phase: "ready", reason: null, unavailable: u.unavailable, lastPollAt: Date.now(), stale: false, nextRetryAt: schedule(pollMs()) ?? null });
      } catch (err) {
        if (!alive) return;
        failures++;
        const retryAfter = err instanceof ApiError ? err.retryAfter : null;
        const wait = retryAfter !== null
          ? Math.max(5_000 * 2 ** Math.min(failures - 1, 4), retryAfter * 1000)
          : Math.min(RETRY_MAX_MS, 5_000 * 2 ** Math.min(failures - 1, 4));
        retryNotBefore.current = Date.now() + wait;
        const next = schedule(wait) ?? null;
        const detail = err instanceof ApiError && typeof err.data.detail === "string"
          ? err.data.detail
          : err instanceof ApiError
            ? err.message
            : null;
        if (storeRef.current) {
          setState((s) => ({ ...s, stale: true, reason: detail, nextRetryAt: next }));
        } else {
          const unreachable = (err as { unreachable?: boolean; status?: number })?.unreachable || (err as { status?: number })?.status === 0;
          setState({
            phase: "unavailable",
            reason: detail ?? (unreachable ? "Tudumm's prices can't be reached." : "Prices didn't load."),
            unavailable: [],
            lastPollAt: null,
            stale: false,
            nextRetryAt: next,
          });
        }
      }
    };
    void poll();
    const pollIn = (ms: number) => {
      if (!alive || inFlight || Date.now() + ms < retryNotBefore.current) return;
      window.clearTimeout(timer);
      schedule(ms);
    };
    const offs = liveFlagOff ? [] : [
      startLive(),
      onPrices((p: PricePush) => {
        // the closing prices: the server decides what a closed market shows
        if (nseSession().state !== "open") return pollIn(3_000 + Math.random() * 3_000);
        // nothing to put them on yet: fetch it now that there are prices
        if (!last.length || !lastUniverse || !storeRef.current) return pollIn(500 + Math.random() * 1_500);
        last = pushOntoInstruments(last, p);
        lastAt = Date.now() - (p.late ?? 0);
        aged = false;
        lastUniverse = { ...lastUniverse, instruments: last, indices: pushOntoIndices(lastUniverse.indices, p) };
        setDataset(lastUniverse);
        storeRef.current.applyUniverse(last);
        setState((s) => ({ ...s, phase: "ready", lastPollAt: lastAt, stale: false }));
      }),
      // answers are kept for 3 s at the edge: wait that out, and don't all come at once
      onCalls(() => document.visibilityState === "visible" && pollIn(3_500 + Math.random() * 2_500)),
      onFlow(() => document.visibilityState === "visible" && storeRef.current && pollIn(pricesFlow() && !missed ? POLL_PUSHED_MS : 500 + Math.random() * 1_500)),
    ];
    // back to the tab: refresh now instead of waiting out the background interval
    const onVisible = () => {
      if (!alive || document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      const delay = retryNotBefore.current - Date.now();
      if (delay > 0) {
        timer = window.setTimeout(poll, delay);
        return;
      }
      void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      offs.forEach((off) => off());
      window.clearTimeout(timer);
      window.clearInterval(ageOut);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [liveFlagOff, nonce]);

  const value = useMemo<DataState>(() => ({ ...state, retry }), [state, retry]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
