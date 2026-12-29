// Worker-only: deliver queued signal events and fresh prices to backend-core's hooks.
// signal_events rows with notified_at NULL form the outbox (written by the cron, runner, ingest or admin).
import type { Env } from "../env";
import { onPricesUpdated, onSignalEvent } from "../api/hooks";
import type { SignalEvent } from "./types";
import { tellVisitors } from "./push";
import type { MarketDb } from "./store";
import { parseJson, stmt } from "./store";

// Each event costs up to 4 queries of the 50 an invocation may use, so a run delivers a few; the live feed
// and crons run it often.
const RETRY_MS = 3_600_000;

export async function dispatchOutbox(env: Env, db: MarketDb, limit = 8): Promise<{ delivered: number; failed: number }> {
  const [rows] = await db.read([stmt(`SELECT e.id, e.signal_id, e.symbol, e.market, e.type, e.direction, e.at, e.detail, s.held, s.published
     FROM signal_events e LEFT JOIN live_signals s ON s.id = e.signal_id WHERE e.notified_at IS NULL ORDER BY e.id LIMIT ?`, limit)]);
  if (!rows?.length) return { delivered: 0, failed: 0 };
  const ok: number[] = [];
  const bad: [number, string][] = [];
  let retry = 0;
  for (const r of rows) {
    // held or unpublished calls are hidden everywhere else: never notify about them
    if (Number(r.held ?? 0) === 1 || (r.published !== null && Number(r.published ?? 1) === 0)) {
      ok.push(Number(r.id));
      continue;
    }
    const ev: SignalEvent = {
      type: r.type as SignalEvent["type"],
      signalId: String(r.signal_id),
      symbol: String(r.symbol),
      market: String(r.market),
      direction: (r.direction as SignalEvent["direction"]) ?? null,
      at: String(r.at),
      detail: parseJson<Record<string, unknown> | undefined>(r.detail, undefined),
    };
    try {
      await onSignalEvent(env, ev);
      ok.push(Number(r.id));
    } catch (e) {
      // stays queued and is retried for an hour (notifications are de-duplicated); then given up, error kept
      if (Date.now() - Date.parse(ev.at) < RETRY_MS) {
        retry++;
        continue;
      }
      bad.push([Number(r.id), e instanceof Error ? e.message.slice(0, 200) : "hook_error"]);
    }
  }
  if (!ok.length && !bad.length) return { delivered: 0, failed: retry };
  const now = new Date().toISOString();
  const writes = [stmt(`UPDATE signal_events SET notified_at = ? WHERE id IN (SELECT value FROM json_each(?))`, now, JSON.stringify([...ok, ...bad.map((b) => b[0])]))];
  if (bad.length) writes.push(stmt(`UPDATE signal_events SET notify_error = json_extract(?, '$."' || id || '"') WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(Object.fromEntries(bad)), JSON.stringify(bad.map((b) => b[0]))));
  await db.write(writes);
  if (ok.length) await tellVisitors(env, [{ t: "calls", at: now }]);
  return { delivered: ok.length, failed: bad.length + retry };
}

/**
 * Call onPricesUpdated with every instrument quote newer than the last delivery watermark
 * (covers prices written by the runner between cron runs).
 */
export async function dispatchPrices(env: Env, db: MarketDb, fresh: Record<string, number> = {}, sweep = true): Promise<number> {
  // A push carries its own prices: deliver those without touching the watermark (a read and a write per
  // push, every 5 s). The crons still sweep everything newer than the watermark.
  if (Object.keys(fresh).length && !sweep) {
    await onPricesUpdated(env, fresh).catch((e) => console.error("onPricesUpdated failed", e instanceof Error ? e.message : "error"));
    return Object.keys(fresh).length;
  }
  const [wm] = await db.read([stmt(`SELECT json FROM snapshots WHERE key = 'meta:prices_hook'`)]);
  const since = parseJson<{ at?: string }>(wm?.[0]?.json, {}).at ?? "1970-01-01T00:00:00.000Z";
  const [rows] = await db.read([stmt(`SELECT q.symbol, q.price, q.updated_at FROM quotes_now q JOIN instruments i ON i.symbol = q.symbol WHERE q.updated_at > ?`, since)]);
  const prices: Record<string, number> = { ...fresh };
  let maxAt = since;
  for (const r of rows ?? []) {
    prices[String(r.symbol)] = Number(r.price);
    if (String(r.updated_at) > maxAt) maxAt = String(r.updated_at);
  }
  if (!Object.keys(prices).length) return 0;
  try {
    await onPricesUpdated(env, prices);
  } catch (e) {
    console.error("onPricesUpdated failed", e instanceof Error ? e.message : "error");
  }
  await db.write([stmt(`INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES ('meta:prices_hook', ?, ?, 'engine', ?)
     ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, updated_at = excluded.updated_at`, JSON.stringify({ at: maxAt }), maxAt, new Date().toISOString())]);
  return Object.keys(prices).length;
}
