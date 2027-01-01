import { api } from "./client";
export interface PracticePrice { p: number; c: number | null; on: string; live: boolean }
export interface PracticeTrade {
  id: string; symbol: string; name: string; qty: number; state: "waiting" | "open" | "closing" | "closed"; due: string | null; ref: number;
  buy: number | null; boughtOn: string | null; paid: number | null; stop: number | null; target: number | null;
  sell: number | null; soldOn: string | null; soldBy: "you" | "safe" | "target" | null; charges: number;
  reason: string | null; lesson: string | null; at: string; px: PracticePrice | null;
}
export interface PracticeAccount { start: number; startedAt: string; cash: number; nifty: number | null; niftyNow: number | null }
export interface Practice { account: PracticeAccount | null; starts: number[]; trades: PracticeTrade[] }
export interface PracticeQuote extends PracticePrice { symbol: string; name: string; fills: "now" | "open" | "close"; due: string }
export interface PracticeOrder { symbol: string; qty: number; stop: number | null; target: number | null; reason: string | null }
const at = (id: string) => `/api/v1/practice/${id}`;
export const practiceApi = {
  get: () => api<Practice>("/api/v1/practice"),
  start: (cash: number) => api<Practice>("/api/v1/practice/start", { method: "POST", body: { cash } }),
  quote: (symbol: string) => api<PracticeQuote>(`/api/v1/practice/quote?symbol=${encodeURIComponent(symbol)}`),
  buy: (id: string, o: PracticeOrder) => api<Practice>(at(id), { method: "PUT", body: o }),
  change: (id: string, x: { stop?: number | null; target?: number | null; lesson?: string | null }) => api<Practice>(at(id), { method: "PATCH", body: x }),
  sell: (id: string) => api<Practice>(`${at(id)}/sell`, { method: "POST", body: {} }),
  cancel: (id: string) => api<Practice>(at(id), { method: "DELETE" }),
};
