// What visitors' open connections receive (worker/src/hub.ts). One message goes to everybody, so nothing here
// may depend on who is asking: prices only, never which stocks are on a paid list.
import type { Env } from "../env";
import type { ChainSnapshot } from "./snapshots";
import type { SnapshotRow } from "./types";
import { BY_SYMBOL, nseSessionOpen } from "./instruments";
import { confirmed, isCurrent, LIVE_KEY, LIVE_MAX_SEC, type LiveSnapshot } from "./live";
import { segmentCurrent, segmentSessionOpen } from "./segments";
import { chainView } from "./views";

/** Indices whose option prices change every few seconds; sent only to visitors who are looking at them. */
export const PUSHED_CHAINS = ["NIFTY", "BANKNIFTY"] as const;

export type HubMessage =
  /** Prices: symbol -> [price, change %, last traded (epoch s), previous close]; futures -> [price, last traded, expiry]. */
  | { t: "p"; at: string; q: Record<string, [number, number | null, number, (number | null)?]>; f: Record<string, [number, number, string]> }
  /** Commodity or currency futures, as in GET /market/segments. */
  | { t: "s"; at: string; kind: "commodity" | "currency"; items: unknown[] }
  /** Option chain of one index, as in GET /market/derivatives. */
  | { t: "d"; at: string; symbol: string; view: unknown }
  /** A call was published or changed: fetch the calls again. */
  | { t: "calls"; at: string };

export function hubMessages(snaps: SnapshotRow[], nowMs: number): HubMessage[] {
  const out: HubMessage[] = [];
  const open = nseSessionOpen(nowMs);
  for (const s of snaps) {
    if (s.key === LIVE_KEY) {
      const l = s.json as LiveSnapshot;
      // a page counts from when a message arrives, so one that was held up on the way must not look new
      if (open && !isCurrent(l, nowMs)) continue;
      const ok = ([, x]: [string, { k?: number }]) => !open || confirmed(l, x, nowMs);
      out.push({
        t: "p",
        at: l.at,
        q: Object.fromEntries(Object.entries(l.q ?? {}).filter(ok).map(([k, x]) => [k, x.pc === undefined ? [x.p, x.c, x.a] : [x.p, x.c, x.a, x.pc]])),
        f: Object.fromEntries(Object.entries(l.f ?? {}).filter(ok).map(([k, x]) => [k, [x.p, x.a, x.e]])),
      });
    } else if (s.key === "seg:commodity" || s.key === "seg:currency") {
      const g = s.json as { asOf?: string; seen?: string; items?: unknown[] };
      const kind = s.key === "seg:commodity" ? "commodity" : "currency";
      if (g.asOf && g.items?.length && (!segmentSessionOpen(kind, nowMs) || segmentCurrent({ asOf: g.asOf, seen: g.seen }, nowMs))) out.push({ t: "s", at: g.asOf, kind, items: g.items });
    } else {
      const sym = PUSHED_CHAINS.find((x) => s.key === `deriv:${x}`);
      const def = sym && BY_SYMBOL.get(sym);
      if (def && s.source === "5paisa" && !(open && nowMs - Date.parse(s.asOf) > LIVE_MAX_SEC * 1000)) out.push({ t: "d", at: s.asOf, symbol: def.symbol, view: chainView(def, s.json as ChainSnapshot, nowMs) });
    }
  }
  return out;
}

/** The latest message for somebody who has just connected, with how many ms ago it was first sent. */
export const lateCopy = (text: string, ms: number) => `{"late":${Math.max(0, Math.round(ms))},${text.slice(1)}`;

/** Best effort: visitors fall back to asking when nothing arrives, so a failure here must never fail the caller. */
export async function tellVisitors(env: Env, msgs: HubMessage[]): Promise<void> {
  if (!env.HUB || !msgs.length) return;
  try {
    await env.HUB.get(env.HUB.idFromName("all")).publish(msgs);
  } catch (e) {
    console.warn("live connection hub:", e instanceof Error ? e.message : "failed");
  }
}
