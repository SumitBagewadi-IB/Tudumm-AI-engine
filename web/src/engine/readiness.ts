// How far a sit-out is from becoming a call, using the engine's own rules (worker/src/engine/engine.ts):
// a clear trend, momentum that agrees with it, then at least three layers scoring +15 or better.
import type { Direction, LayerId, Signal } from "./types";

/** Same thresholds as the engine. */
export const AGREE = 15;
export const NEED = 3;
export interface Readiness {
  trend: boolean;
  momentum: boolean;
  /** Layers agreeing with the candidate direction. */
  agree: number;
  direction: Direction | null;
  next: string;
  /** 0 to 3; higher is closer to a call. */
  score: number;
}

const ORDER: LayerId[] = ["price", "flow", "derivatives", "fundamentals", "context"];
const NAME: Record<LayerId, string> = { price: "price", flow: "order flow", derivatives: "derivatives", fundamentals: "fundamentals", context: "market context" };

export function readiness(s: Signal): Readiness | null {
  if (s.status !== "sit_out") return null;
  const scored = ORDER.filter((l) => s.layers[l] !== null && s.layers[l] !== undefined);
  const agree = scored.filter((l) => (s.layers[l] as number) >= AGREE).length;
  const step = (trend: boolean, momentum: boolean, next: string, dir: Readiness["direction"] = null): Readiness => ({
    trend,
    momentum,
    agree: momentum ? agree : 0,
    direction: dir,
    next,
    score: (trend ? 1 : 0) + (momentum ? 1 + Math.min(agree, NEED) / NEED : 0),
  });
  switch (s.sitOutReason) {
    case "no_trend":
      return step(false, false, "Needs a clear trend first");
    case "momentum_conflict":
      return step(true, false, "Has a trend; needs momentum to agree");
    case "insufficient_agreement": {
      const missing = NEED - agree;
      const open = scored.filter((l) => (s.layers[l] as number) < AGREE).map((l) => NAME[l]);
      const next = missing === 1 && open.length === 1 ? `Needs ${open[0]} to agree` : `Needs ${missing} more ${missing === 1 ? "layer" : "layers"} to agree`;
      return step(true, true, next, s.candidate ?? null);
    }
    default:
      return null;
  }
}
