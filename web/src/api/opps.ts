// The nightly opportunity scan (worker/src/api/opps.ts).
import { api } from "./client";
import { useSession } from "./session";
import { useApi } from "./useApi";

export interface OppRow {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  momentumPct: number;
  offHighPct: number;
  upVolPct: number;
  atrPct: number;
  valueCr: number;
  stop: number;
  days: number;
  extra: { market: boolean; month: boolean; calm: boolean; room: boolean; risk: boolean; spike: boolean };
  fut: { buildUp: string; oiChangePct: number; pcr: number | null; lot: number | null } | null;
}
export interface OppsReady {
  available: true;
  access: boolean;
  date: string;
  scanned: number;
  funnel: { liquid: number; uptrend: number; momentum: number; nearHigh: number; listed: number };
  breadthPct: number;
  contracts: number;
  foDate: string | null;
  record: { from: string; to: string; sessions: number; picks: number; winPct: number; avgPct: number; marketPct: number } | null;
  rows: OppRow[];
  locked: number;
  fnoCount: number;
  hold: number;
  costPct: number;
}
export type OppsRes = OppsReady | { available: false; access: boolean };

export const EXTRAS: { id: keyof OppRow["extra"]; yes: string; no: string }[] = [
  { id: "market", yes: "Most stocks are rising with it", no: "Most stocks are below their 50-day average" },
  { id: "month", yes: "Ahead of the typical stock this month", no: "Behind the typical stock this month" },
  { id: "calm", yes: "No overnight jump above 10% lately", no: "Jumped more than 10% overnight recently" },
  { id: "room", yes: "Not stretched above its 20-day average", no: "Stretched far above its 20-day average" },
  { id: "risk", yes: "Exit level is within 10% of the price", no: "Exit level is more than 10% away" },
  { id: "spike", yes: "No sharp move today", no: "Moved 5% or more today" },
];

/** Keyed by user and plan, so an upgrade shows the full list straight away. */
export function useOpps() {
  const s = useSession();
  return useApi<OppsRes>(s.status === "unknown" ? null : `me:opps:${s.me?.user.id ?? "guest"}:${s.me?.plan.id ?? "free"}`, () => api<OppsRes>("/api/v1/opportunities"), { refreshMs: 300_000 });
}
