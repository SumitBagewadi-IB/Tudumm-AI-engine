// Trade room and invest room (worker/src/rooms/user.ts).
import type { Direction, LiveStatus, TradeSignal } from "../engine/types";
import { isCovered } from "../engine/universe";
import { api } from "./client";
import { useSession } from "./session";
import { useApi } from "./useApi";

export type Stance = "buy" | "hold" | "reduce";
export const STANCE_LABEL: Record<Stance, string> = { buy: "Buy", hold: "Hold", reduce: "Reduce" };

export interface RoomUpdate {
  id: string;
  by: string;
  stance: Stance | null;
  body: string;
  price: number | null;
  at: string;
}
export interface RoomCall extends Omit<TradeSignal, "status"> {
  status: LiveStatus | "closed";
  direction: Direction;
  issuedAt: string;
  barsElapsed: number;
  expiryBars: number;
  followedAt: string | null;
  updateCount: number;
  updates: RoomUpdate[];
  outcome?: string | null;
  r?: number | null;
  closedAt?: string | null;
}
export interface TradeRoomData {
  access: boolean;
  open: RoomCall[];
  closed: RoomCall[];
}
export interface Idea {
  id: string;
  symbol: string;
  title: string;
  analyst: { name: string; regNo: string | null };
  disclosure: string;
  horizonMonths: number;
  publishedAt: string;
  status: "active" | "closed";
  updateCount: number;
  locked: boolean;
  firstStance: Stance | null;
  stance: Stance | null;
  price: number | null;
  priceAsOf: string | null;
  closedAt: string | null;
  closePrice: number | null;
  closePriceAsOf: string | null;
  closeReason: string | null;
  thesis: string | null;
  risks: string | null;
  invalidation: string | null;
  reviewBy: string | null;
  updates: RoomUpdate[];
  saved: boolean;
}
export interface Holding {
  id: string;
  symbol: string;
  ideaId: string | null;
  qty: number;
  buyPrice: number;
  boughtOn: string;
  note: string | null;
  sellPrice: number | null;
  soldOn: string | null;
}
export interface InvestRoomData {
  access: boolean;
  ideas: Idea[];
  holdings: Holding[];
}

const R = "/api/v1/rooms";
const enc = encodeURIComponent;
export const roomsApi = {
  follow: (id: string, on: boolean) => (on ? api(`${R}/trade/${enc(id)}/follow`, { body: {} }) : api(`${R}/trade/${enc(id)}/follow`, { method: "DELETE" })),
  save: (id: string, on: boolean) => (on ? api(`${R}/invest/ideas/${enc(id)}/save`, { body: {} }) : api(`${R}/invest/ideas/${enc(id)}/save`, { method: "DELETE" })),
  add: (h: { symbol: string; qty: number; buyPrice: number; boughtOn: string; note?: string; ideaId?: string | null }) => api(`${R}/invest/holdings`, { body: h }),
  edit: (id: string, h: { qty: number; buyPrice: number; boughtOn: string; note?: string }) => api(`${R}/invest/holdings/${enc(id)}`, { method: "PUT", body: h }),
  sell: (id: string, s: { qty: number; sellPrice: number; soldOn: string }) => api(`${R}/invest/holdings/${enc(id)}/sell`, { body: s }),
  remove: (id: string) => api(`${R}/invest/holdings/${enc(id)}`, { method: "DELETE" }),
};

/** Older entries can be on symbols Tudumm no longer covers. */
const covered = <X extends { symbol: string }>(list: X[]): X[] => list.filter((x) => isCovered(x.symbol));

/** Keyed by user, so signing in or out never shows someone else's room. Waits for the session check. */
function useRoom<T>(room: "trade" | "invest", refreshMs: number, clean: (d: T) => T) {
  const s = useSession();
  return useApi<T>(s.status === "unknown" ? null : `me:rooms:${room}:${s.me?.user.id ?? "guest"}`, () => api<T>(`${R}/${room}`).then(clean), { refreshMs });
}
export const useTradeRoom = () => useRoom<TradeRoomData>("trade", 30_000, (d) => ({ ...d, open: covered(d.open), closed: covered(d.closed) }));
export const useInvestRoom = () => useRoom<InvestRoomData>("invest", 60_000, (d) => ({ ...d, ideas: covered(d.ideas), holdings: covered(d.holdings) }));
