import type { Trade } from "../engine/journal";
import { api } from "./client";
export const journalApi = {
  list: () => api<{ items: Trade[]; limit: number }>("/api/v1/journal"),
  save: ({ id, ...t }: Trade) => api<{ trade: Trade }>(`/api/v1/journal/${id}`, { method: "PUT", body: t }),
  remove: (id: string) => api<{ ok: boolean }>(`/api/v1/journal/${id}`, { method: "DELETE" }),
};
