// Turns "no call" into plain words, using the engine's own rules (worker/src/engine/engine.ts):
// a clear trend, momentum that agrees with it, then at least three checks scoring +15 or better.
import type { Direction, LayerId, Signal } from "./types";

/** Same thresholds as the engine. */
export const AGREE = 15;
export const NEED = 3;

const ORDER: LayerId[] = ["price", "flow", "derivatives", "fundamentals", "context"];
export const CHECK_NAME: Record<LayerId, string> = { price: "Trend", flow: "Volume", derivatives: "F&O", fundamentals: "Value", context: "Market" };

export type Tone = "up" | "down" | "flat" | "wait";
export interface Verdict {
  tone: Tone;
  /** Two to four words: the answer at a glance. */
  label: string;
  /** One short sentence: why there's no call. */
  why: string;
  /** What would turn it into a call; null when only time or data will. */
  next: string | null;
  direction: Direction | null;
  /** 0 to 3; higher is closer to a call. */
  score: number;
  trend: boolean;
  momentum: boolean;
  agree: number;
}

export interface Check {
  id: LayerId;
  name: string;
  state: "for" | "against" | "neutral" | "none";
}
/** Each check against the direction being considered. Empty while there is no direction to compare with. */
export function checks(s: Signal): Check[] {
  if (s.status === "sit_out" && s.sitOutReason !== "insufficient_agreement" && s.sitOutReason !== "momentum_conflict" && s.sitOutReason !== "needs_analyst") return [];
  return ORDER.map((id) => {
    const v = s.layers[id];
    return { id, name: CHECK_NAME[id], state: v === null || v === undefined ? "none" : v >= AGREE ? "for" : v <= -AGREE ? "against" : "neutral" };
  });
}

const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const WAIT: Record<string, [string, string]> = {
  stale_data: ["Waiting for prices", "The latest prices haven't arrived, so Tudumm won't judge it yet."],
  insufficient_history: ["Too new to judge", "There isn't enough price history yet."],
  event_risk: ["Event ahead", "A scheduled event could move the price sharply."],
  strategy_disabled: ["Paused", "Considerations on this instrument are paused."],
  cooldown: ["Cooling off", "Its last consideration ended recently. It's checked again soon."],
  no_data: ["Waiting for data", "Its first prices are on the way."],
  under_review: ["Consideration under review", "A new setup is being checked before it's published."],
  closed: ["Consideration just closed", "The last consideration has ended. It's checked again after the next close."],
};

export function verdict(s: Signal): Verdict | null {
  if (s.status !== "sit_out") return null;
  const base = { direction: null, score: 0, trend: false, momentum: false, agree: 0, next: null };
  switch (s.sitOutReason) {
    case "no_trend":
      return { ...base, tone: "flat", label: "Sideways", why: "The price isn't clearly moving up or down.", next: "A clear move in one direction" };
    case "momentum_conflict": {
      const down = s.regime === "trending-down" || /points down/.test(s.thesis);
      return { ...base, tone: down ? "down" : "up", score: 1, trend: true, label: down ? "Down, but slowing" : "Up, but slowing", why: `The trend is ${down ? "down" : "up"}, but the latest moves don't back it.`, next: "Recent moves that match the trend" };
    }
    case "insufficient_agreement": {
      const c = checks(s);
      const agree = c.filter((x) => x.state === "for").length;
      const against = c.filter((x) => x.state === "against").map((x) => x.name);
      const open = c.filter((x) => x.state === "neutral" || x.state === "against").map((x) => x.name);
      const down = s.candidate === "SHORT";
      const missing = NEED - agree;
      return {
        tone: down ? "down" : "up",
        label: down ? "Leaning down" : "Leaning up",
        why: `${agree} of the ${NEED} checks a consideration needs ${agree === 1 ? "agrees" : "agree"}.${against.length ? ` Against it: ${list(against)}.` : ""}`,
        next: missing > 0 ? (open.length === missing ? `${list(open)} to agree` : `${missing} more of ${list(open)} to agree`) : null,
        direction: s.candidate ?? null,
        score: 2 + Math.min(agree, NEED) / NEED,
        trend: true,
        momentum: true,
        agree,
      };
    }
    case "needs_analyst": {
      const down = s.candidate === "SHORT";
      const agree = checks(s).filter((x) => x.state === "for").length;
      return { ...base, tone: down ? "down" : "up", label: down ? "Points down" : "Points up", why: `${agree} of 5 checks agree. Waiting for an analyst to decide.`, next: "An analyst's review", direction: s.candidate ?? null, score: 3, trend: true, momentum: true, agree };
    }
    default: {
      const [label, why] = WAIT[s.sitOutReason ?? ""] ?? ["No consideration", "Nothing to act on right now."];
      return { ...base, tone: "wait", label, why };
    }
  }
}
export const closeness = (s: Signal): number => verdict(s)?.score ?? -1;
