// Both sides of a reading in plain words, and what it would take to change it. Pure.
import { AGREE } from "./readiness";
import { LINE, WEIGHT, type Mood, type MoodCheck, type Side } from "./mood";
import type { LayerId } from "./types";

const SAYS: Record<LayerId, [up: string, down: string]> = {
  price: ["The price is trending up", "The price is trending down"],
  flow: ["More shares changed hands on days the price rose", "More shares changed hands on days the price fell"],
  derivatives: ["Futures and options traders lean towards a rise", "Futures and options traders lean towards a fall"],
  fundamentals: ["It costs less than usual for what it earns", "It costs more than usual for what it earns"],
  context: ["The wider market is helping", "The wider market is working against it"],
};
const STEADY: Record<LayerId, string> = { price: "The trend", flow: "Volume", derivatives: "F&O positioning", fundamentals: "Value", context: "The wider market" };

export interface Point { id: LayerId; name: string; text: string; clear: boolean }
export interface Cases { bull: Point[]; bear: Point[]; undecided: string[]; missing: string[] }
/** The case for each side, the checks that count the most first. */
export function cases(m: Mood): Cases {
  const force = (c: MoodCheck) => Math.abs(c.score ?? 0) * WEIGHT[c.id];
  const side = (way: "up" | "down") =>
    m.checks
      .filter((c) => c.way === way)
      .sort((a, b) => force(b) - force(a))
      .map((c): Point => ({ id: c.id, name: c.name, text: SAYS[c.id][way === "up" ? 0 : 1], clear: Math.abs(c.score as number) >= 45 }));
  return { bull: side("up"), bear: side("down"), undecided: m.checks.filter((c) => c.way === "flat").map((c) => c.name), missing: m.checks.filter((c) => c.way === "none").map((c) => c.name) };
}

export interface Change { to: Side; id: LayerId; text: string }
/** The side the scores give once one check has moved to `at`. */
const sideWith = (m: Mood, id: LayerId, at: number): Side => {
  const seen = m.checks.filter((c) => c.score !== null);
  const w = seen.reduce((n, c) => n + WEIGHT[c.id], 0);
  const s = Math.round(seen.reduce((n, c) => n + (c.id === id ? at : (c.score as number)) * WEIGHT[c.id], 0) / w);
  return Math.abs(s) < LINE ? "neutral" : s > 0 ? "bull" : "bear";
};
/** Every single check that could change the reading by itself, and the smallest move that would do it. */
export function whatWouldChange(m: Mood, noTrend: boolean): { changes: Change[]; note: string | null } {
  if (m.side === null) return { changes: [], note: null };
  if (noTrend) return { changes: [], note: "The price needs a clear trend first. Until then this stays neutral, whatever the other checks show." };
  const changes: Change[] = [];
  for (const c of m.checks) {
    if (c.score === null) continue;
    // from the mildest move to the hardest: no longer pointing its way, then clearly pointing the other way, then strongly
    const stops: [number, string][] =
      m.side === "bull" || m.side === "bear"
        ? ((d) => [
            ...(c.score * d >= AGREE ? ([[0, "stops pointing"]] as [number, string][]) : []),
            [-30 * d, "turns"],
            [-80 * d, "turns strongly"],
          ])(m.side === "bull" ? 1 : -1)
        : [];
    if (m.side !== "neutral") {
      const back = m.side === "bull" ? "down" : "up";
      const now = m.side === "bull" ? "up" : "down";
      const hit = stops.find(([at]) => (m.side === "bull" ? at < c.score! : at > c.score!) && sideWith(m, c.id, at) !== m.side);
      if (hit) changes.push({ to: sideWith(m, c.id, hit[0]), id: c.id, text: `${STEADY[c.id]} ${hit[1]} ${hit[1] === "stops pointing" ? now : back}` });
      continue;
    }
    for (const [d, word, to] of [[1, "up", "bull"], [-1, "down", "bear"]] as const) {
      const hit = ([[30 * d, "turns"], [80 * d, "turns strongly"]] as [number, string][]).find(([at]) => at * d > c.score! * d && sideWith(m, c.id, at) === to);
      if (hit) changes.push({ to, id: c.id, text: `${STEADY[c.id]} ${hit[1]} ${word}` });
    }
  }
  changes.sort((a, b) => WEIGHT[b.id] - WEIGHT[a.id]);
  return { changes, note: changes.length ? null : "No single check could change this by itself. At least two would have to turn." };
}
