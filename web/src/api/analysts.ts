// The Analysts page (worker/src/api/analysts.ts).
import { useMemo } from "react";
import { pushOntoRows, withoutPrices } from "../engine/livePush";
import { pricesFlow, usePushed } from "./live";
import { LIST_KEEP_MS, newer, NO_PRICES, type ListPrices } from "./opps";
import type { Direction } from "../engine/types";
import { api } from "./client";
import type { PlanDef } from "./types";
import { useSession } from "./session";
import { useAged, useApi } from "./useApi";

export interface AiRow {
  symbol: string;
  name: string;
  /** Null in market hours when no current price is known. */
  price: number | null;
  changePct: number | null;
}
export interface AiTier {
  id: PlanDef["id"];
  access: boolean;
  count: number;
  record: { from: string; to: string; sessions: number; picks: number; winPct: number; avgPct: number; marketPct: number } | null;
  rows: AiRow[];
}
export interface Person {
  id: string;
  name: string;
  regNo: string | null;
  active: boolean;
  bio: string | null;
  focus: string | null;
  calls: number;
  closed: number;
  wins: number;
  losses: number;
  totalR: number | null;
  lastCallAt: string | null;
  open: { symbol: string; direction: Direction; status: string }[];
}
export interface AnalystsRes {
  ai: { date: string; scanned: number; hold: number; prices: ListPrices; costPct: number; tiers: AiTier[] } | null;
  people: Person[];
}

/** Keyed by user and plan, so an upgrade opens the next list straight away. */
export function useAnalysts() {
  const s = useSession();
  const q = useApi<AnalystsRes>(s.status === "unknown" ? null : `me:analysts:${s.me?.user.id ?? "guest"}:${s.me?.plan.id ?? "free"}`, () => api<AnalystsRes>("/api/v1/analysts"), { refreshMs: 10_000, pushed: pricesFlow });
  const { p } = usePushed();
  const old = useAged(q.at, LIST_KEEP_MS);
  const data = useMemo(() => {
    const d = q.data;
    if (!d?.ai) return d;
    if (!p || !newer(p.at, d.ai.prices)) return old ? { ...d, ai: { ...d.ai, prices: NO_PRICES, tiers: d.ai.tiers.map((t) => ({ ...t, rows: withoutPrices(t.rows) })) } } : d;
    return { ...d, ai: { ...d.ai, prices: { state: "live" as const, asOf: p.at }, tiers: d.ai.tiers.map((t) => ({ ...t, rows: pushOntoRows(t.rows, p) })) } };
  }, [q.data, p, old]);
  return { ...q, data };
}
