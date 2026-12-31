// How much to buy or sell so that a wrong idea costs no more than the person chose. Pure.
export type Kind = "share" | "future" | "option";
export interface SizeIn {
  kind: Kind;
  capital: number;
  riskPct: number;
  entry: number;
  /** For an option: the price at which they would sell again. Null: they could lose everything they pay. */
  stop: number | null;
  target?: number | null;
  /** Units in one lot. Shares: 1. */
  lot?: number | null;
  /** Shares bought with a broker's margin aren't held to the capital. */
  margin?: boolean;
}
export interface Size {
  side: "buy" | "sell";
  /** Rupees they chose to risk. */
  budget: number;
  perUnit: number;
  qty: number;
  lots: number;
  /** What one lot (or one share) would lose at the stop. */
  oneLoses: number;
  value: number;
  loss: number;
  gain: number | null;
  /** Reward for each rupee risked. */
  ratio: number | null;
  /** The capital, not the risk, set the size. */
  capped: boolean;
}
export type SizeResult = { ok: true; size: Size } | { ok: false; field: "capital" | "riskPct" | "entry" | "stop" | "target" | "lot"; why: string };

const no = (field: Extract<SizeResult, { ok: false }>["field"], why: string): SizeResult => ({ ok: false, field, why });
/** Whole units only, forgiving the last digit of a computer's division (0.3 / 0.1). */
const whole = (x: number) => Math.floor(x + 1e-9);

export function sizeOf(i: SizeIn): SizeResult {
  if (!(i.capital > 0)) return no("capital", "Enter your trading capital.");
  if (!(i.riskPct > 0 && i.riskPct <= 10)) return no("riskPct", "Enter a risk between 0 and 10%.");
  if (!(i.entry > 0)) return no("entry", i.kind === "option" ? "Enter the option's price." : "Enter the price you'll trade at.");
  const lot = i.kind === "share" ? 1 : (i.lot ?? 0);
  if (!(lot >= 1) || lot % 1) return no("lot", "Enter how many units are in one lot. Your broker's app shows it.");
  if (i.stop !== null && !(i.stop > 0)) return no("stop", "Enter a Safe (stop-loss) price above zero.");
  if (i.stop === null && i.kind !== "option") return no("stop", "Enter your Safe (stop-loss): the price that proves the idea wrong.");
  if (i.stop === i.entry) return no("stop", "The Safe price can't be the same as your price.");
  if (i.kind === "option" && i.stop !== null && i.stop > i.entry) return no("stop", "You're buying the option, so the Safe price must be below its price.");
  const stop = i.stop ?? 0;
  const side = stop < i.entry ? "buy" : "sell";
  const target = i.target ?? null;
  if (target !== null && !(side === "buy" ? target > i.entry : target > 0 && target < i.entry)) return no("target", side === "buy" ? "The target must be above your price." : "You're selling first, so the target must be below your price.");
  const budget = (i.capital * i.riskPct) / 100;
  const perUnit = Math.abs(i.entry - stop);
  const byRisk = whole(budget / (perUnit * lot));
  // bought outright: can't spend more than there is. Futures and short sales need margin, which only the broker knows.
  const outright = i.kind === "option" || (i.kind === "share" && side === "buy" && !i.margin);
  const byMoney = outright ? whole(i.capital / (i.entry * lot)) : Infinity;
  const lots = Math.min(byRisk, byMoney);
  const qty = lots * lot;
  return {
    ok: true,
    size: { side, budget, perUnit, qty, lots, oneLoses: perUnit * lot, value: qty * i.entry, loss: qty * perUnit, gain: target === null ? null : qty * Math.abs(target - i.entry), ratio: target === null ? null : Math.abs(target - i.entry) / perUnit, capped: byMoney < byRisk },
  };
}

/** A typed amount: "5,00,000", "₹1 200.50". Empty is null, nonsense is NaN. */
export function amount(x: string): number | null {
  const t = x.replace(/[₹,\s]/g, "");
  return t === "" ? null : /^\d*\.?\d+$|^\d+\.$/.test(t) ? Number(t) : NaN;
}
