// Bull, neutral or bear for one day, kept as history. The same sums as web/src/engine/mood.ts (moodHistory.test.ts compares them).
export type Side = "bull" | "neutral" | "bear";
export interface MoodInput {
  decision: "trade" | "sit_out";
  direction: string | null;
  lean?: string | null;
  candidate?: string | null;
  sitOutReason?: string | null;
  layers: Record<string, number | null | undefined>;
}
const WEIGHT: Record<string, number> = { price: 35, flow: 20, derivatives: 20, context: 15, fundamentals: 10 };
const LINE = 20;
const STRONG = 45;
const NO_READING = new Set(["stale_data", "insufficient_history", "no_data"]);

/** Null when there isn't enough to judge: that day is left out of the history. */
export function daySide(v: MoodInput): { side: Side; strong: boolean; score: number } | null {
  const trade = v.decision === "trade";
  if (!trade && NO_READING.has(v.sitOutReason ?? "")) return null;
  const toward = trade ? v.direction : (v.lean ?? v.candidate ?? null);
  const flat = !trade && v.sitOutReason === "no_trend";
  const seen = toward ? Object.entries(WEIGHT).flatMap(([k, w]) => (typeof v.layers[k] === "number" && Number.isFinite(v.layers[k]) ? [[v.layers[k] as number, w] as const] : [])) : [];
  if (seen.length < 2) return flat ? { side: "neutral", strong: false, score: 0 } : null;
  const sum = seen.reduce((n, [x, w]) => n + (toward === "SHORT" ? -x : x) * w, 0) / seen.reduce((n, [, w]) => n + w, 0);
  const score = Math.round(sum) || 0;
  const side: Side = flat || Math.abs(score) < LINE ? "neutral" : score > 0 ? "bull" : "bear";
  return { side, strong: side !== "neutral" && Math.abs(score) >= STRONG, score };
}
/** The Indian date a bar belongs to. */
export const dayOfBar = (t: number): string => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);
