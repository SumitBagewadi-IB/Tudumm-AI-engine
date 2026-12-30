import { useCallback, useEffect, useSyncExternalStore } from "react";
import { nseSession, pace } from "../engine/sessions";
import { tooOld } from "../engine/livePush";
import { onFlow } from "./live";

/**
 * Minimal stale-while-revalidate cache.
 * useApi(key, fetcher): returns the cached value immediately (if any), revalidates in the
 * background on mount / key change / every `refreshMs`, and dedupes concurrent requests.
 * `refreshMs` applies while prices move; when the market is shut `pace` slows it down.
 * `pushed` says whether the live connection is delivering this data: then asking every `pushedMs` is enough.
 * key === null disables the request (e.g. signed out).
 */
interface Entry<T = unknown> {
  data: T | undefined;
  error: unknown;
  /** When the data was asked for: it may have been made then, however long the answer took. */
  at: number;
  /** When the request under way was sent. */
  asked: number;
  inflight: Promise<T> | null;
  /** Live prices: true when nothing newer is being pushed, so data that can't be refreshed must go. */
  mayAge?: () => boolean;
  listeners: Set<() => void>;
  snap: Snapshot<T>;
}

export interface Snapshot<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  /** When the data was asked for (0: never). */
  at: number;
}

/** In market hours, prices that can't be refreshed for this long are taken off the page. */
const LIVE_KEEP_MS = 35_000;
const cache = new Map<string, Entry>();

function entry<T>(key: string): Entry<T> {
  let e = cache.get(key) as Entry<T> | undefined;
  if (!e) {
    e = { data: undefined, error: null, at: 0, asked: 0, inflight: null, listeners: new Set(), snap: { data: undefined, error: null, loading: false, at: 0 } };
    cache.set(key, e as Entry);
  }
  return e;
}

function publish<T>(e: Entry<T>) {
  e.snap = { data: e.data, error: e.error, loading: !!e.inflight, at: e.at };
  e.listeners.forEach((l) => l());
}

const expired = (e: Entry) => !!e.mayAge?.() && tooOld(e.at, LIVE_KEEP_MS, Date.now(), nseSession().state === "open");

/** On a timer, because a request can also hang, or never be sent. One just sent may still bring newer prices. */
function dropOld(e: Entry) {
  if (e.data === undefined || !expired(e) || (e.inflight && Date.now() - e.asked < 5_000)) return;
  e.data = undefined;
  publish(e);
}

const everySecond = (f: () => void) => {
  const t = window.setInterval(f, 1_000);
  return () => window.clearInterval(t);
};
/** True once prices asked for at `at` are more than `ms` old in market hours, even if nothing else happens. */
export const useAged = (at: number, ms: number) => useSyncExternalStore(everySecond, () => tooOld(at, ms, Date.now(), nseSession().state === "open"));

export function revalidate<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const e = entry<T>(key);
  if (e.inflight) return e.inflight;
  const asked = (e.asked = Date.now());
  const p = fetcher()
    .then((d) => {
      e.data = d;
      e.error = null;
      e.at = asked;
      return d;
    })
    .catch((err) => {
      e.error = err;
      if (expired(e)) e.data = undefined;
      throw err;
    })
    .finally(() => {
      e.inflight = null;
      publish(e);
    });
  e.inflight = p;
  publish(e);
  return p;
}

/** Overwrite (optimistic) or re-fetch a cached key from anywhere. */
export function mutate<T>(key: string, next: T | ((prev: T | undefined) => T)) {
  const e = entry<T>(key);
  e.data = typeof next === "function" ? (next as (p: T | undefined) => T)(e.data) : next;
  e.error = null;
  publish(e);
}

/** Drop every cached key that starts with `prefix` (e.g. on sign-out). */
export function clearCache(prefix = "") {
  for (const [k, e] of cache) {
    if (!k.startsWith(prefix)) continue;
    e.data = undefined;
    e.error = null;
    e.at = 0;
    publish(e);
  }
}

const EMPTY: Snapshot<never> = { data: undefined, error: null, loading: false, at: 0 };

export function useApi<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  opts: { refreshMs?: number; staleMs?: number; pace?: (ms: number) => number; pushed?: () => boolean; pushedMs?: number } = {},
): Snapshot<T> & { reload: () => Promise<T | undefined>; mutate: (next: T | ((prev: T | undefined) => T)) => void } {
  const { refreshMs, staleMs = 5_000, pace: paced = pace, pushed, pushedMs = 60_000 } = opts;
  const snap = useSyncExternalStore(
    useCallback(
      (l: () => void) => {
        if (!key) return () => undefined;
        const e = entry<T>(key);
        e.listeners.add(l);
        return () => e.listeners.delete(l);
      },
      [key],
    ),
    () => (key ? entry<T>(key).snap : (EMPTY as Snapshot<T>)),
  );

  useEffect(() => {
    if (!key) return;
    const e = entry<T>(key);
    if (Date.now() - e.at > staleMs) revalidate(key, fetcher).catch(() => undefined);
    if (!refreshMs) return;
    if (refreshMs <= 5_000) e.mayAge = () => !pushed?.();
    const offAge = e.mayAge ? everySecond(() => dropOld(e as Entry)) : undefined;
    let t = 0;
    const wait = () => (pushed?.() ? Math.max(pushedMs, paced(refreshMs)) : paced(refreshMs));
    const arm = (ms = wait()) => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        if (document.visibilityState === "visible") revalidate(key, fetcher).catch(() => undefined);
        arm();
      }, ms);
    };
    arm();
    // the live connection started or stopped: ask at the new rhythm, counted from the last answer
    const offFlow = pushed ? onFlow(() => arm(Math.max(0, wait() - (Date.now() - e.at)))) : undefined;
    // back to the tab: refresh now instead of waiting for the next turn
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - e.at < refreshMs) return;
      window.clearTimeout(t);
      revalidate(key, fetcher).catch(() => undefined);
      arm();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      offFlow?.();
      offAge?.();
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // fetcher identity is intentionally not a dependency (callers pass inline closures)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshMs, staleMs, paced, pushedMs]);

  const reload = useCallback(async () => {
    if (!key) return undefined;
    try {
      // a request already under way may have started before the change we were asked to show
      await entry<T>(key).inflight?.catch(() => undefined);
      return await revalidate(key, fetcher);
    } catch {
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const mut = useCallback(
    (next: T | ((prev: T | undefined) => T)) => {
      if (key) mutate(key, next);
    },
    [key],
  );
  return { ...snap, loading: snap.loading || (!!key && snap.data === undefined && !snap.error), reload, mutate: mut };
}
